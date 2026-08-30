import * as Y from 'yjs';
import { markdownToYDoc, yDocToMarkdown } from '../lexical/wiki-serializer.js';
import {
  markdownHasVisibleText,
  markdownEqualsTemplate,
} from '../lexical/wiki-serializer.js';

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';
const SERVICE_TOKEN = process.env.HOCUSPOCUS_SERVICE_TOKEN || '';

function serviceHeaders(extra = {}) {
  return {
    Authorization: `Bearer ${SERVICE_TOKEN}`,
    ...extra,
  };
}

function buildGraphUrl(kbSlug) {
  return `${BACKEND_URL}/internal/knowledgebases/${encodeURIComponent(kbSlug)}/graph`;
}

function buildStartupStatusUrl(kbSlug) {
  return `${BACKEND_URL}/internal/knowledgebases/${encodeURIComponent(kbSlug)}/startup-status`;
}

export function graphFingerprint(graph) {
  return JSON.stringify({
    concepts: Array.isArray(graph?.concepts) ? graph.concepts : [],
    arrows: Array.isArray(graph?.arrows) ? graph.arrows : [],
  });
}

function getTopLevelTypeName(document, changedType) {
  let topLevelType = changedType;
  while (topLevelType?.parent) {
    topLevelType = topLevelType.parent;
  }

  for (const [name, sharedType] of document.share.entries()) {
    if (sharedType === topLevelType) {
      return name;
    }
  }

  return null;
}

/**
 * Track only user-originated wiki-root mutations. Backend hydration populates
 * hundreds of roots when a large room opens; those writes already came from
 * TypeDB and must not be written straight back on the next store callback.
 */
function trackDirtyWikiRoots(document) {
  if (document.__dirtyWikiRootVersions) {
    return;
  }

  const versions = new Map();
  document.__dirtyWikiRootVersions = versions;

  const onAfterTransaction = (transaction) => {
    if (transaction.origin === 'typedb:hydrate') {
      return;
    }

    for (const changedType of transaction.changedParentTypes.keys()) {
      const rootName = getTopLevelTypeName(document, changedType);
      if (!rootName?.startsWith(WIKI_ROOT_PREFIX)) {
        continue;
      }

      const entityId = rootName.slice(WIKI_ROOT_PREFIX.length);
      versions.set(entityId, (versions.get(entityId) ?? 0) + 1);
    }
  };

  document.on('afterTransaction', onAfterTransaction);
  document.on('destroy', () => {
    document.off('afterTransaction', onAfterTransaction);
  });
}

// ---------------------------------------------------------------------------
// Per-concept-type wiki templates
// ---------------------------------------------------------------------------
//
// A node is considered to "have a wiki" only when its wiki content contains
// real, user-authored text. Content that is empty OR still equal to the
// concept type's prefill template (modulo whitespace) counts as "no wiki".
//
// Templates are owned by the backend (Python domain modules) and served via
// the internal KB schema endpoint. We fetch them once per knowledgebase and
// cache the resulting Map<type_name, wiki_template>.

/** @type {Map<string, Map<string, string>>} teamSlug -> (type_name -> template) */
const _templateCacheByTeam = new Map();

/**
 * Fetch the per-concept-type wiki templates for a team from the backend.
 * Memoized per teamSlug. Returns an empty Map on any failure so callers can
 * safely treat "no templates" as "only empty content counts as no wiki".
 *
 * @param {string} teamSlug
 * @returns {Promise<Map<string, string>>}
 */
export async function fetchTeamConceptTemplates(teamSlug) {
  if (_templateCacheByTeam.has(teamSlug)) {
    return _templateCacheByTeam.get(teamSlug);
  }

  const templates = new Map();
  try {
    const response = await fetch(
      `${BACKEND_URL}/schema/internal/knowledgebases/${encodeURIComponent(teamSlug)}/concept-types`,
      { headers: serviceHeaders() },
    );
    if (response.ok) {
      const payload = await response.json();
      for (const conceptType of payload?.concept_types ?? []) {
        if (
          conceptType
          && typeof conceptType.type_name === 'string'
          && typeof conceptType.wiki_template === 'string'
        ) {
          templates.set(conceptType.type_name, conceptType.wiki_template);
        }
      }
    } else {
      console.warn(
        `[TypeDB Sync] Could not fetch concept templates for team "${teamSlug}": HTTP ${response.status}`,
      );
    }
  } catch (error) {
    console.warn(
      `[TypeDB Sync] Failed to fetch concept templates for team "${teamSlug}": ${error.message}`,
    );
  }

  _templateCacheByTeam.set(teamSlug, templates);
  return templates;
}

/**
 * Build a resolver that maps a concept type_name to its wiki template string.
 * A missing type or missing template resolves to '' (nothing to match).
 *
 * @param {Map<string, string> | null | undefined} templates
 * @returns {(typeName: string | null | undefined) => string}
 */
export function makeTemplateResolver(templates) {
  return (typeName) => {
    if (!templates || !typeName) {
      return '';
    }
    return templates.get(typeName) ?? '';
  };
}

/**
 * Decide whether a wiki markdown string represents real, user-authored
 * content for a node of the given type. Empty content and template-only
 * content both count as "no wiki".
 *
 * @param {string | null | undefined} markdown
 * @param {string | null | undefined} template
 * @returns {boolean}
 */
function wikiCountsAsPresent(markdown, template) {
  if (!markdownHasVisibleText(markdown)) {
    return false;
  }
  if (markdownEqualsTemplate(markdown, template)) {
    return false;
  }
  return true;
}

function toPlainObject(value) {
  if (value && typeof value.toJSON === 'function') {
    return value.toJSON();
  }

  if (value instanceof Map) {
    return Object.fromEntries(value.entries());
  }

  if (value && typeof value === 'object') {
    return { ...value };
  }

  return {};
}

/**
 * Extract a knowledgebase slug from a Hocuspocus document name.
 * Document names follow the pattern "kb-{slug}".
 */
export function getTeamSlug(documentName) {
  if (!documentName) {
    return 'default';
  }

  if (documentName.startsWith('kb-')) {
    return documentName.slice(3) || 'default';
  }

  return documentName;
}

export function graphHasData(graph) {
  return Boolean(graph)
    && ((graph.concepts?.length || 0) > 0 || (graph.arrows?.length || 0) > 0);
}

/**
 * Populate a Y.Doc from structured graph data (from backend API).
 * Uses schema-aligned field names throughout.
 */
export function populateYDocFromGraph(document, concepts = [], arrows = [], templateFor = null) {
  const entitiesMap = document.getMap('entities');
  const entityIdsArray = document.getArray('entityIds');
  const edgesMap = document.getMap('edges');
  const resolveTemplate = typeof templateFor === 'function' ? templateFor : () => '';

  document.transact(() => {
    entitiesMap.forEach((_, key) => entitiesMap.delete(key));
    while (entityIdsArray.length > 0) {
      entityIdsArray.delete(0, 1);
    }
    edgesMap.forEach((_, key) => edgesMap.delete(key));

    for (const concept of concepts) {
      const uuid = String(concept.concept_uuid);
      const { wiki_content, has_wiki: incomingHasWiki, ...rest } = concept;

      // If wiki_content is present (backend load path), derive from the durable
      // source of truth.  Otherwise preserve the incoming has_wiki value (seed
      // path where transformSeedData already computed it).  Default to false.
      // Content that still equals the type's prefill template counts as "no wiki".
      const derivedHasWiki =
        typeof wiki_content === 'string'
          ? wikiCountsAsPresent(wiki_content, resolveTemplate(rest.type_name))
          : Boolean(incomingHasWiki);

      const cleaned = { ...rest, has_wiki: derivedHasWiki };
      entitiesMap.set(uuid, cleaned);
      entityIdsArray.push([uuid]);
    }

    for (const arrow of arrows) {
      const uuid = String(arrow.arrow_uuid);
      edgesMap.set(uuid, arrow);
    }
  });
}

/**
 * Extract structured graph data from a Y.Doc (for backend API).
 * Returns { concepts: [...], arrows: [...] } using schema-aligned field names.
 */
export function extractGraphFromYDoc(document) {
  const entitiesMap = document.getMap('entities');
  const entityIdsArray = document.getArray('entityIds');
  const edgesMap = document.getMap('edges');

  const concepts = [];
  const seenConceptIds = new Set();

  for (const entityId of entityIdsArray.toArray()) {
    const key = String(entityId);
    const value = entitiesMap.get(key);

    if (!value) {
      continue;
    }

    const concept = toPlainObject(value);
    if (!concept.concept_uuid) {
      concept.concept_uuid = key;
    }
    delete concept.has_wiki;

    concepts.push(concept);
    seenConceptIds.add(key);
  }

  entitiesMap.forEach((value, key) => {
    if (seenConceptIds.has(key)) {
      return;
    }

    const concept = toPlainObject(value);
    if (!concept.concept_uuid) {
      concept.concept_uuid = key;
    }
    delete concept.has_wiki;

    concepts.push(concept);
  });

  const arrows = [];
  edgesMap.forEach((value, key) => {
    const arrow = toPlainObject(value);
    if (!arrow.arrow_uuid) {
      arrow.arrow_uuid = key;
    }

    arrows.push(arrow);
  });

  return { concepts, arrows };
}

export async function fetchGraphFromBackend(teamSlug) {
  let response;

  try {
    response = await fetch(buildGraphUrl(teamSlug), { headers: serviceHeaders() });
  } catch (error) {
    throw new Error(`Could not reach backend for team ${teamSlug}: ${error.message}`);
  }

  if (response.status === 404) {
    return { concepts: [], arrows: [] };
  }

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(
      `Backend could not provide graph for ${teamSlug}: ${response.status} ${response.statusText} ${errorText}`.trim(),
    );
  }

  const payload = await response.json().catch(() => ({}));
  return {
    concepts: Array.isArray(payload?.concepts) ? payload.concepts : [],
    arrows: Array.isArray(payload?.arrows) ? payload.arrows : [],
  };
}

export async function inspectGraphBackend(teamSlug) {
  let response;
  try {
    response = await fetch(buildStartupStatusUrl(teamSlug), { headers: serviceHeaders() });
  } catch (error) {
    throw new Error(`Could not reach backend for team ${teamSlug}: ${error.message}`);
  }

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(
      `Backend startup check failed for ${teamSlug}: ${response.status} ${errorText}`.trim(),
    );
  }

  return response.json().catch(() => ({ status: 'ok' }));
}

export async function persistGraphToBackend(teamSlug, graph) {
  const concepts = Array.isArray(graph?.concepts) ? graph.concepts : [];
  const arrows = Array.isArray(graph?.arrows) ? graph.arrows : [];

  let response;

  try {
    response = await fetch(buildGraphUrl(teamSlug), {
      method: 'POST',
      headers: serviceHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ concepts, arrows }),
    });
  } catch (error) {
    throw new Error(`Could not persist graph for ${teamSlug}: ${error.message}`);
  }

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(
      `Failed to persist graph for ${teamSlug}: ${response.status} ${response.statusText} ${errorText}`.trim(),
    );
  }

  return response;
}

/**
 * Hydrate Y.XmlElement wiki roots from backend wiki content.
 *
 * For each concept with non-empty wiki content, imports the markdown into
 * the Y.Doc using the headless Lexical serializer and registers the entity
 * in the wikisMap.
 *
 * @param {Y.Doc} document     The Hocuspocus shared Y.Doc
 * @param {string} teamSlug
 * @param {Array<{concept_uuid: string}>} concepts
 */
async function hydrateWikiRoots(document, teamSlug, concepts) {
  // Full-graph responses already include wiki_content on every concept. Using
  // that payload avoids issuing one extra TypeDB request per concept (476 for
  // Demand), which previously starved unrelated requests such as the header
  // switcher and startup-status probe.
  const wikis = concepts
    .filter((concept) => (
      concept?.concept_uuid
      && typeof concept.wiki_content === 'string'
      && markdownHasVisibleText(concept.wiki_content)
    ))
    .map((concept) => ({
      concept_uuid: String(concept.concept_uuid),
      wiki_content: concept.wiki_content,
    }));

  if (wikis.length === 0) {
    return;
  }

  const wikisMap = document.getMap('wikis');

  document.transact(() => {
    for (const { concept_uuid, wiki_content } of wikis) {
      const rootName = `wiki-root-${concept_uuid}`;

      try {
        markdownToYDoc(wiki_content, document, rootName);
        wikisMap.set(concept_uuid, 'registered');
      } catch (error) {
        console.error(
          `[TypeDB Sync] Failed to hydrate wiki for ${concept_uuid}: ${error.message}`,
        );
      }
    }
  }, 'typedb:hydrate');

  console.log(
    `[TypeDB Sync] Hydrated ${wikis.length} wiki roots for team "${teamSlug}"`,
  );
}

/**
 * Serialize all wiki roots in the Y.Doc to markdown and persist to the backend.
 *
 * Scans the wikisMap for registered entities, checks whether a real wiki root
 * exists in `document.share`, and only serializes + persists entries that have
 * an actual shared root.  Empty-string results ARE persisted so the backend can
 * clear wiki content (and set `has_wiki: false`) on reload.
 *
 * Registry-only entries (present in wikisMap but without a corresponding
 * `wiki-root-*` in `document.share`) are skipped entirely.
 *
 * @param {Y.Doc} document     The Hocuspocus shared Y.Doc
 * @param {string} teamSlug
 */
async function serializeAndPersistWikiRoots(document, teamSlug, entityIds = null) {
  const wikisMap = document.getMap('wikis');

  if (wikisMap.size === 0) {
    return;
  }

  const wikis = [];

  const registeredEntityIds = entityIds === null
    ? [...wikisMap.keys()]
    : entityIds.filter((entityId) => wikisMap.has(entityId));

  for (const entityId of registeredEntityIds) {
    const rootName = `wiki-root-${entityId}`;

    // Only process entries whose actual wiki root exists in the Y.Doc.
    // Registry-only entries (no shared root) are skipped — they must not
    // trigger empty-string clears on the backend.
    const actualRoot = document.share.get(rootName);
    if (!actualRoot) {
      continue;
    }

    try {
      const markdown = yDocToMarkdown(document, rootName);

      // Persist regardless of whether markdown is empty — an empty string
      // signals that the user cleared all wiki content.
      wikis.push({ concept_uuid: entityId, wiki_content: markdown });
    } catch (error) {
      console.error(
        `[TypeDB Sync] Failed to serialize wiki for ${entityId}: ${error.message}`,
      );
    }
  }

  if (wikis.length === 0) {
    return;
  }

  try {
    await persistWikiToBackend(teamSlug, wikis);

    const clearCount = wikis.filter(w => !w.wiki_content).length;
    const msg = clearCount > 0
      ? `Persisted ${wikis.length} wiki entries (${clearCount} clear${clearCount !== 1 ? 's' : ''}) for team "${teamSlug}"`
      : `Persisted ${wikis.length} wiki entries for team "${teamSlug}"`;
    console.log(`[TypeDB Sync] ${msg}`);
  } catch (error) {
    console.error(
      `[TypeDB Sync] Failed to persist wiki content for "${teamSlug}": ${error.message}`,
    );
  }
}

/**
 * Persist wiki content to the backend via the bulk API.
 * @param {string} teamSlug
 * @param {Array<{concept_uuid: string, wiki_content: string}>} wikis
 */
export async function persistWikiToBackend(teamSlug, wikis) {
  if (!wikis || wikis.length === 0) {
    return;
  }

  const url = `${BACKEND_URL}/internal/knowledgebases/${encodeURIComponent(teamSlug)}/wiki/bulk`;

  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: serviceHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ wikis }),
    });
  } catch (error) {
    throw new Error(`Could not persist wiki content for ${teamSlug}: ${error.message}`);
  }

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(
      `Failed to persist wiki content for ${teamSlug}: ${response.status} ${response.statusText} ${errorText}`.trim(),
    );
  }

  return response;
}

// ---------------------------------------------------------------------------
// WikiProjectionManager — server-side runtime maintenance of entity.has_wiki
// ---------------------------------------------------------------------------

const WIKI_PROJECTION_DEBOUNCE_MS = 300;
const WIKI_ROOT_PREFIX = 'wiki-root-';

/**
 * Observes Y.Doc mutations and keeps each entity's `has_wiki` boolean in
 * sync with whether its corresponding wiki root contains visible text.
 *
 * Designed to run on the Hocuspocus server so that `has_wiki` is always
 * authoritative, regardless of which client edited the wiki.
 */
class WikiProjectionManager {
  /**
   * @param {Object} [options]
   * @param {(typeName: string | null | undefined) => string} [options.templateFor]
   *   Resolves a concept type_name to its wiki template string. Content that
   *   still equals this template (modulo whitespace) counts as "no wiki".
   */
  constructor(options = {}) {
    /** @type {Y.Doc | null} */
    this._document = null;
    /** @type {NodeJS.Timeout | null} */
    this._rescanTimer = null;
    /** @type {(() => void) | null} */
    this._updateHandler = null;
    /** @type {(typeName: string | null | undefined) => string} */
    this._templateFor =
      typeof options.templateFor === 'function' ? options.templateFor : () => '';
  }

  /**
   * Start observing the document for wiki-root mutations.
   * @param {Y.Doc} document
   */
  attach(document) {
    this._document = document;

    const existingWikiRoots = [];
    for (const [name] of document.share.entries()) {
      if (name.startsWith(WIKI_ROOT_PREFIX)) {
        existingWikiRoots.push(name);
      }
    }

    console.log('[Wiki Projection] attach', {
      existingWikiRootCount: existingWikiRoots.length,
      existingWikiRoots,
      entityCount: document.getMap('entities').size,
    });

    this._updateHandler = () => {
      this._scheduleRescan();
    };

    document.on('update', this._updateHandler);
    document.on('destroy', () => this.destroy());

    // Kick off an initial rescan so any wiki roots that already exist at
    // attach-time are evaluated (e.g. after hydrateWikiRoots completes).
    this._scheduleRescan();
  }

  /** Debounce rescans so rapid typing doesn't thrash entity writes. */
  _scheduleRescan() {
    if (this._rescanTimer) {
      clearTimeout(this._rescanTimer);
    }

    this._rescanTimer = setTimeout(() => {
      this._rescanTimer = null;
      this._rescanWikiRoots();
    }, WIKI_PROJECTION_DEBOUNCE_MS);
  }

  /**
   * Walk every existing `wiki-root-*` shared type and reconcile the
   * owning entity's `has_wiki` flag.  Only writes when the value changes.
   */
  _rescanWikiRoots() {
    const document = this._document;
    if (!document) return;

    const entitiesMap = document.getMap('entities');
    const wikiRootNames = [];

    for (const [name] of document.share.entries()) {
      if (name.startsWith(WIKI_ROOT_PREFIX)) {
        wikiRootNames.push(name);
      }
    }

    console.log('[Wiki Projection] rescan start', {
      wikiRootCount: wikiRootNames.length,
      entityCount: entitiesMap.size,
      wikiRootNames,
    });

    for (const name of wikiRootNames) {

      const entityId = name.slice(WIKI_ROOT_PREFIX.length);
      if (!entityId) continue;

      const currentEntity = entitiesMap.get(entityId);
      if (!currentEntity) continue;

      const currentValue = toPlainObject(currentEntity);
      const currentHasWiki = currentValue.has_wiki;
      const root = document.share.get(name);
      const rootString = typeof root?.toString === 'function' ? root.toString() : '';

      // Serialize the root once and decide whether it counts as real content.
      // Empty content and template-only content both mean "no wiki".
      const markdown = yDocToMarkdown(document, name);
      const template = this._templateFor(currentValue.type_name);
      const hasWiki = wikiCountsAsPresent(markdown, template);

      console.log('[Wiki Projection] root state', {
        entityId,
        rootName: name,
        label: currentValue.label ?? null,
        typeName: currentValue.type_name ?? null,
        currentHasWiki,
        derivedHasWiki: hasWiki,
        matchesTemplate: markdownEqualsTemplate(markdown, template),
        rootLength: typeof root?.length === 'number' ? root.length : null,
        rootStringLength: rootString.length,
      });

      // Skip downgrading true → false when the root has no children at all
      // (length === 0).  An empty root means it was just created by the
      // client-side editor binding and hasn't been populated with content
      // yet (lazy bootstrap).  A user-cleared root will always have at
      // least one Lexical paragraph node (length > 0), so the distinction
      // is reliable.
      const rootLength = typeof root?.length === 'number' ? root.length : 0;
      if (!hasWiki && currentHasWiki && rootLength === 0) {
        console.log(
          `[Wiki Projection] Skipping ${entityId} true→false (root length 0, likely bootstrapping)`,
        );
        continue;
      }

      // Idempotent — only write when the derived value differs
      if (currentHasWiki !== hasWiki) {
        entitiesMap.set(entityId, { ...currentValue, has_wiki: hasWiki });
        console.log(
          `[Wiki Projection] Entity ${entityId} has_wiki: ${currentHasWiki} → ${hasWiki}`,
        );
      }
    }
  }

  /** Tear down listeners and pending timers. */
  destroy() {
    if (this._rescanTimer) {
      clearTimeout(this._rescanTimer);
      this._rescanTimer = null;
    }

    if (this._document && this._updateHandler) {
      this._document.off('update', this._updateHandler);
    }

    this._document = null;
    this._updateHandler = null;
  }
}

/**
 * Create the TypeDB sync extension for Hocuspocus.
 *
 * @param {Object} [options]
 * @param {(documentName: string, teamSlug: string) => Promise<void>} [options.onAfterStore]
 *   Optional callback invoked after a successful graph store. Used by
 *   index.js to persist seed wiki content after the first store cycle.
 */
export function createTypeDBSyncExtension(options = {}) {
  const { onAfterStore } = options;

  return {
    /**
     * On initial document load: fetch structured data from TypeDB backend.
     * If no data exists (empty graph), seeding is handled by src/index.js.
     * After loading the graph, hydrate Y.XmlElement wiki roots from backend
     * wiki content so collaborative editors have content immediately.
     */
    async onLoadDocument({ document, documentName }) {
      const teamSlug = getTeamSlug(documentName);

      // Per-concept-type wiki templates for this team. Used to treat
      // template-only wiki content as "no wiki" when deriving has_wiki.
      const templates = await fetchTeamConceptTemplates(teamSlug);
      const templateFor = makeTemplateResolver(templates);

      try {
        const graph = await fetchGraphFromBackend(teamSlug);

        if (graphHasData(graph)) {
          console.log(
            `[TypeDB Sync] Loaded ${graph.concepts.length} concepts and ${graph.arrows.length} arrows for team "${teamSlug}"`,
          );
          populateYDocFromGraph(document, graph.concepts, graph.arrows, templateFor);

          // Hydrate wiki roots from backend wiki content.
          // This runs in the background so it doesn't block the document load.
          hydrateWikiRoots(document, teamSlug, graph.concepts).catch((error) => {
            console.error(
              `[TypeDB Sync] Wiki hydration failed for team "${teamSlug}": ${error.message}`,
            );
          });
        } else {
          console.log(`[TypeDB Sync] No structured graph found for team "${teamSlug}"; seed fallback remains enabled`);
        }
      } catch (error) {
        console.error(`[TypeDB Sync] Failed to load graph for team "${teamSlug}": ${error.message}`);
      }

      // Store callbacks are triggered by every Y.Doc mutation, including the
      // wiki registry and server-side wiki hydration. Remember the structured
      // state loaded from TypeDB so those wiki-only changes do not launch an
      // expensive no-op reconciliation of the complete graph.
      document.__lastPersistedGraphFingerprint = graphFingerprint(
        extractGraphFromYDoc(document),
      );
      trackDirtyWikiRoots(document);

      // Attach the wiki projection manager so that entity.has_wiki stays
      // in sync with actual wiki-root content for the lifetime of this doc.
      if (!document.__wikiProjectionManager) {
        const manager = new WikiProjectionManager({ templateFor });
        manager.attach(document);
        document.__wikiProjectionManager = manager;
      }
    },

    /**
     * On store (debounced): full graph reconciliation to TypeDB.
     * Extracts the complete graph from Y.Doc and upserts everything.
     * After a successful store, fires onAfterStore for wiki seed persistence,
     * then serializes all wiki roots and bulk-persists to the backend.
     */
    async onStoreDocument({ document, documentName }) {
      const teamSlug = getTeamSlug(documentName);
      const previousStore = document.__storePromise ?? Promise.resolve();

      const currentStore = previousStore.catch(() => undefined).then(async () => {
        const graph = extractGraphFromYDoc(document);
        const nextGraphFingerprint = graphFingerprint(graph);
        const graphChanged = nextGraphFingerprint !== document.__lastPersistedGraphFingerprint;

        try {
          if (graphChanged) {
            console.log(
              `[TypeDB Sync] Persisting ${graph.concepts.length} concepts and ${graph.arrows.length} arrows for team "${teamSlug}"`,
            );

            await persistGraphToBackend(teamSlug, graph);
            document.__lastPersistedGraphFingerprint = nextGraphFingerprint;
            console.log(`[TypeDB Sync] Successfully persisted graph for team "${teamSlug}"`);

            if (typeof onAfterStore === 'function') {
              try {
                await onAfterStore(documentName, teamSlug);
              } catch (afterStoreError) {
                console.error(`[TypeDB Sync] onAfterStore callback error for "${teamSlug}": ${afterStoreError.message}`);
              }
            }
          } else {
            console.log(`[TypeDB Sync] Structured graph unchanged for team "${teamSlug}"; skipping full persistence`);
          }

          // Persist only roots changed by a collaborator. Initial TypeDB
          // hydration and registry-only writes intentionally leave this empty.
          const dirtyWikiVersions = new Map(document.__dirtyWikiRootVersions ?? []);
          if (dirtyWikiVersions.size > 0) {
            try {
              await serializeAndPersistWikiRoots(
                document,
                teamSlug,
                [...dirtyWikiVersions.keys()],
              );

              for (const [entityId, persistedVersion] of dirtyWikiVersions) {
                if (document.__dirtyWikiRootVersions?.get(entityId) === persistedVersion) {
                  document.__dirtyWikiRootVersions.delete(entityId);
                }
              }
            } catch (wikiError) {
              console.error(
                `[TypeDB Sync] Wiki serialization failed for "${teamSlug}": ${wikiError.message}`,
              );
            }
          }
        } catch (error) {
          console.error(`[TypeDB Sync] Error persisting graph for team "${teamSlug}": ${error.message}`);
        }
      });

      document.__storePromise = currentStore;
      await currentStore;
    },
  };
}
