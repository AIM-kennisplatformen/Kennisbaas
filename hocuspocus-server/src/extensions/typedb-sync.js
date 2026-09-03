import * as Y from 'yjs';
import { markdownToYDoc, yDocToMarkdown } from '../lexical/wiki-serializer.js';
import {
  markdownHasVisibleText,
  markdownEqualsTemplate,
} from '../lexical/wiki-serializer.js';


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

const HYDRATE_ORIGIN = 'typedb:hydrate';
const STALE_MERGE_META_KEY = 'typedb:staleMerge';

/**
 * WebSocket close event sent to every client of a room whose document has been
 * polluted by a stale client state (see {@link installStaleMergeGuard}).
 * 4205 is Hocuspocus' "Reset Connection": the server asks the client to drop
 * its view of the document and start over. The frontend recognises the reason.
 */
export const STALE_DOCUMENT_CLOSE_EVENT = Object.freeze({ code: 4205, reason: 'STALE_DOCUMENT' });

/**
 * Transactions that must not be treated as user edits: backend hydration and a
 * detected stale-client merge (which is about to be discarded).
 */
function isIgnoredTransaction(transaction) {
  return transaction.origin === HYDRATE_ORIGIN
    || transaction.meta.get(STALE_MERGE_META_KEY) === true;
}

function hasDuplicateEntityIds(entityIdsArray) {
  const ids = entityIdsArray.toArray();
  return new Set(ids).size !== ids.length;
}

function defaultCloseConnections(document, event) {
  for (const connection of document.getConnections?.() ?? []) {
    try {
      connection.close(event);
    } catch (error) {
      console.error(`[TypeDB Sync] Failed to close a connection: ${error.message}`);
    }
  }
}

/**
 * Detect a stale client state being merged into a freshly loaded room.
 *
 * Every room load hydrates the Y.Doc from TypeDB and therefore mints new Y.js
 * item ids. A client that kept its Y.Doc across a disconnect (auto-reconnect,
 * token refresh, manual reconnect) pushes the previous load's items back on
 * sync. Y.js keeps both: the entity index and every wiki root are doubled, and
 * without this guard the doubled markdown would be written back to TypeDB and
 * compound on the next reconnect until the server runs out of memory.
 *
 * The one reliable fingerprint of such a merge is a duplicate concept uuid in
 * `entityIds`: uuids are unique, so no legitimate edit can produce one. When it
 * appears, the transaction is flagged for the other observers (nothing is
 * marked dirty, nothing is rescanned), the document is marked as discarded so
 * no store persists it, and all clients are asked to reset their document so
 * the room reloads clean from TypeDB.
 */
function installStaleMergeGuard(document, { kbSlug, closeConnections, logError, onDetected } = {}) {
  if (document.__staleMergeGuardInstalled) {
    return;
  }
  document.__staleMergeGuardInstalled = true;
  const entityIdsArray = document.getArray('entityIds');

  const onAfterTransaction = (transaction) => {
    if (
      transaction.origin === HYDRATE_ORIGIN
      || document.__staleMergeDetected === true
      || !transaction.changed.has(entityIdsArray)
      || !hasDuplicateEntityIds(entityIdsArray)
    ) {
      return;
    }

    transaction.meta.set(STALE_MERGE_META_KEY, true);
    document.__staleMergeDetected = true;
    document.__discardOnDestroy = true;

    const connections = document.getConnections?.() ?? [];
    logError(
      `[TypeDB Sync] Stale client state merged into knowledgebase "${kbSlug}": `
      + `entity index has ${entityIdsArray.length} entries for ${document.getMap('entities').size} entities. `
      + `Discarding this document and resetting ${connections.length} connection(s) so clients reload it.`,
    );
    onDetected?.({ entityIndexLength: entityIdsArray.length, connections: connections.length });

    // Leave the current sync message handler before tearing the sockets down.
    setImmediate(() => closeConnections(document, STALE_DOCUMENT_CLOSE_EVENT));
  };

  document.on('afterTransaction', onAfterTransaction);
  document.on('destroy', () => {
    document.off('afterTransaction', onAfterTransaction);
  });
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
    if (isIgnoredTransaction(transaction)) {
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

/** @type {WeakMap<object, Map<string, Map<string, string>>>} */
const _templateCacheByKnowledgebase = new WeakMap();

export async function fetchKnowledgebaseConceptTemplates(backendClient, kbSlug) {
  let clientCache = _templateCacheByKnowledgebase.get(backendClient);
  if (!clientCache) {
    clientCache = new Map();
    _templateCacheByKnowledgebase.set(backendClient, clientCache);
  }
  if (clientCache.has(kbSlug)) {
    return clientCache.get(kbSlug);
  }

  const templates = new Map();
  const payload = await backendClient.fetchConceptTemplates(kbSlug);
  for (const conceptType of payload?.concept_types ?? []) {
    if (
      conceptType
      && typeof conceptType.type_name === 'string'
      && typeof conceptType.wiki_template === 'string'
    ) {
      templates.set(conceptType.type_name, conceptType.wiki_template);
    }
  }

  clientCache.set(kbSlug, templates);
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
export function getKnowledgebaseSlug(documentName) {
  if (typeof documentName !== 'string' || !documentName.startsWith('kb-')) {
    throw new Error(`Invalid knowledgebase document name: ${String(documentName)}`);
  }

  const kbSlug = documentName.slice(3);
  if (!kbSlug.trim()) {
    throw new Error('Invalid knowledgebase document name: slug is empty');
  }

  return kbSlug;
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

      const cleaned = {
        ...rest,
        has_wiki: derivedHasWiki,
        is_unplaced: rest.is_unplaced ?? false,
      };
      entitiesMap.set(uuid, cleaned);
      entityIdsArray.push([uuid]);
    }

    for (const arrow of arrows) {
      const uuid = String(arrow.arrow_uuid);
      edgesMap.set(uuid, {
        ...arrow,
        flipped_direction: arrow.flipped_direction ?? false,
      });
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

    if (!value || seenConceptIds.has(key)) {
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


/**
 * Hydrate Y.XmlElement wiki roots from backend wiki content.
 *
 * For each concept with non-empty wiki content, imports the markdown into
 * the Y.Doc using the headless Lexical serializer and registers the entity
 * in the wikisMap.
 *
 * @param {Y.Doc} document
 * @param {string} kbSlug
 * @param {Array<{concept_uuid: string}>} concepts
 */
async function hydrateWikiRoots(document, kbSlug, concepts) {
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
  }, HYDRATE_ORIGIN);

  console.log(
    `[TypeDB Sync] Hydrated ${wikis.length} wiki roots for knowledgebase "${kbSlug}"`,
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
 * @param {object} backendClient
 * @param {Y.Doc} document
 * @param {string} kbSlug
 */
async function serializeAndPersistWikiRoots(
  backendClient,
  document,
  kbSlug,
  entityIds = null,
  onMemorySnapshot = null,
) {
  const wikisMap = document.getMap('wikis');
  if (wikisMap.size === 0) return 0;

  const wikis = [];
  const registeredEntityIds = entityIds === null
    ? [...wikisMap.keys()]
    : entityIds.filter((entityId) => wikisMap.has(entityId));

  let serializedWikiRoots = 0;
  for (let index = 0; index < registeredEntityIds.length; index += 1) {
    const entityId = registeredEntityIds[index];
    const rootName = `wiki-root-${entityId}`;
    if (!document.share.get(rootName)) continue;
    if (serializedWikiRoots === 0 || serializedWikiRoots % 10 === 0) {
      onMemorySnapshot?.('store:wiki-root:start', {
        wiki_root_index: serializedWikiRoots + 1,
        wiki_roots_total: registeredEntityIds.length,
      });
    }
    const markdown = yDocToMarkdown(document, rootName);
    wikis.push({ concept_uuid: entityId, wiki_content: markdown });
    serializedWikiRoots += 1;
    if (serializedWikiRoots % 10 === 0 || index === registeredEntityIds.length - 1) {
      onMemorySnapshot?.('store:wiki-root:complete', {
        wiki_roots_serialized: serializedWikiRoots,
        wiki_roots_total: registeredEntityIds.length,
      });
    }
  }

  if (wikis.length === 0) return 0;
  await backendClient.persistWiki(kbSlug, wikis);

  const clearCount = wikis.filter((wiki) => !wiki.wiki_content).length;
  const message = clearCount > 0
    ? `Persisted ${wikis.length} wiki entries (${clearCount} clear${clearCount === 1 ? '' : 's'}) for knowledgebase "${kbSlug}"`
    : `Persisted ${wikis.length} wiki entries for knowledgebase "${kbSlug}"`;
  console.log(`[TypeDB Sync] ${message}`);
  return wikis.length;
}

function countWikiRoots(document) {
  let count = 0;
  for (const entityId of document.getMap('wikis').keys()) {
    if (document.share.has(`wiki-root-${entityId}`)) count += 1;
  }
  return count;
}

export function createDocumentSnapshotPersister({
  backendClient,
  onAfterStore,
  onMemorySnapshot,
} = {}) {
  if (!backendClient) throw new Error('backendClient is required');

  return async function persistDocumentSnapshot(documentName, document) {
    const startedAt = Date.now();
    const memorySnapshot = (event, details = {}) => onMemorySnapshot?.(event, {
      documentName,
      document,
      ...details,
    });
    const kbSlug = getKnowledgebaseSlug(documentName);
    memorySnapshot('store:snapshot:start', {
      dirty_wiki_roots: document.__dirtyWikiRootVersions?.size ?? 0,
    });
    const graph = extractGraphFromYDoc(document);
    const nextGraphFingerprint = graphFingerprint(graph);
    const graphChanged = nextGraphFingerprint !== document.__lastPersistedGraphFingerprint;
    memorySnapshot('store:graph-extracted', {
      concepts: graph.concepts.length,
      arrows: graph.arrows.length,
      graph_changed: graphChanged,
    });
    if (graphChanged) {
      console.log(
        `[TypeDB Sync] Persisting ${graph.concepts.length} concepts and ${graph.arrows.length} arrows for knowledgebase "${kbSlug}"`,
      );
      await backendClient.persistGraph(kbSlug, graph);
      document.__lastPersistedGraphFingerprint = nextGraphFingerprint;
      memorySnapshot('store:graph-persisted', {
        concepts: graph.concepts.length,
        arrows: graph.arrows.length,
      });
    }

    if (typeof onAfterStore === 'function') await onAfterStore(documentName, kbSlug);

    const dirtyWikiVersions = new Map(document.__dirtyWikiRootVersions ?? []);
    if (dirtyWikiVersions.size > 0) {
      memorySnapshot('store:wiki:start', { dirty_wiki_roots: dirtyWikiVersions.size });
      await serializeAndPersistWikiRoots(
        backendClient,
        document,
        kbSlug,
        [...dirtyWikiVersions.keys()],
        (event, details) => memorySnapshot(event, details),
      );
      memorySnapshot('store:wiki:complete', { dirty_wiki_roots: dirtyWikiVersions.size });
      for (const [entityId, persistedVersion] of dirtyWikiVersions) {
        if (document.__dirtyWikiRootVersions?.get(entityId) === persistedVersion) {
          document.__dirtyWikiRootVersions.delete(entityId);
        }
      }
    }
    memorySnapshot('store:snapshot:complete', {
      duration_ms: Date.now() - startedAt,
      concepts: graph.concepts.length,
      arrows: graph.arrows.length,
    });

    return {
      entities: graph.concepts.length,
      arrows: graph.arrows.length,
      wikis: countWikiRoots(document),
      state_vector: Buffer.from(Y.encodeStateVector(document)).toString('base64'),
    };
  };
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
  constructor(options = {}) {
    this._document = null;
    this._rescanTimer = null;
    this._transactionHandler = null;
    this._pendingRootNames = new Set();
    this._templateFor =
      typeof options.templateFor === 'function' ? options.templateFor : () => '';
  }

  attach(document) {
    this._document = document;
    this._transactionHandler = (transaction) => {
      if (isIgnoredTransaction(transaction)) {
        return;
      }

      for (const changedType of transaction.changedParentTypes.keys()) {
        const rootName = getTopLevelTypeName(document, changedType);
        if (rootName?.startsWith(WIKI_ROOT_PREFIX)) {
          this._pendingRootNames.add(rootName);
        }
      }

      if (this._pendingRootNames.size > 0) {
        this._scheduleRescan();
      }
    };

    document.on('afterTransaction', this._transactionHandler);
    document.on('destroy', () => this.destroy());
  }

  _scheduleRescan() {
    clearTimeout(this._rescanTimer);

    this._rescanTimer = setTimeout(() => {
      this._rescanTimer = null;
      this._rescanWikiRoots();
    }, WIKI_PROJECTION_DEBOUNCE_MS);
  }

  _rescanWikiRoots() {
    const document = this._document;
    if (!document) return;

    const rootNames = [...this._pendingRootNames];
    this._pendingRootNames.clear();
    const entitiesMap = document.getMap('entities');

    for (const rootName of rootNames) {
      const entityId = rootName.slice(WIKI_ROOT_PREFIX.length);
      if (!entityId) continue;

      const currentEntity = entitiesMap.get(entityId);
      if (!currentEntity) continue;

      const currentValue = toPlainObject(currentEntity);
      const root = document.share.get(rootName);
      const markdown = yDocToMarkdown(document, rootName);
      const template = this._templateFor(currentValue.type_name);
      const hasWiki = wikiCountsAsPresent(markdown, template);
      const rootLength = typeof root?.length === 'number' ? root.length : 0;

      if (!hasWiki && currentValue.has_wiki && rootLength === 0) {
        continue;
      }

      if (currentValue.has_wiki !== hasWiki) {
        entitiesMap.set(entityId, { ...currentValue, has_wiki: hasWiki });
      }
    }
  }

  destroy() {
    if (this._rescanTimer) {
      clearTimeout(this._rescanTimer);
      this._rescanTimer = null;
    }

    if (this._document && this._transactionHandler) {
      this._document.off('afterTransaction', this._transactionHandler);
    }

    this._pendingRootNames.clear();
    this._document = null;
    this._transactionHandler = null;
  }
}

export function createStoreTracker({ quietPeriodMs = 600 } = {}) {
  const states = new Map();
  let globalVersion = 0;

  function stateFor(documentName) {
    let state = states.get(documentName);
    if (!state) {
      state = { active: new Set(), version: 0 };
      states.set(documentName, state);
    }
    return state;
  }

  return {
    track(documentName, storePromise) {
      const state = stateFor(documentName);
      state.version += 1;
      globalVersion += 1;
      state.active.add(storePromise);
      const remove = () => state.active.delete(storePromise);
      storePromise.then(remove, remove);
    },

    async waitForQuiescence(documentName) {
      while (true) {
        const selectedStates = documentName
          ? [states.get(documentName)].filter(Boolean)
          : [...states.values()];
        const observedVersion = documentName
          ? states.get(documentName)?.version ?? 0
          : globalVersion;
        const activeStores = selectedStates.flatMap((state) => [...state.active]);
        await Promise.allSettled(activeStores);
        await new Promise((resolve) => setTimeout(resolve, quietPeriodMs));

        const currentStates = documentName
          ? [states.get(documentName)].filter(Boolean)
          : [...states.values()];
        const currentVersion = documentName
          ? states.get(documentName)?.version ?? 0
          : globalVersion;
        if (currentVersion === observedVersion && currentStates.every((state) => state.active.size === 0)) {
          return;
        }
      }
    },
  };
}

/**
 * Create the TypeDB sync extension for Hocuspocus.
 */
export function createTypeDBSyncExtension({
  backendClient,
  onAfterStore,
  storeTracker,
  onMemorySnapshot,
  closeConnections = defaultCloseConnections,
  logError = console.error,
} = {}) {
  if (!backendClient) {
    throw new Error('backendClient is required');
  }
  const persistDocumentSnapshot = createDocumentSnapshotPersister({
    backendClient,
    onAfterStore,
    onMemorySnapshot,
  });
  return {
    persistDocumentSnapshot,
    async onLoadDocument({ document, documentName }) {
      const loadStartedAt = Date.now();
      onMemorySnapshot?.('load:start', { documentName, document });
      const kbSlug = getKnowledgebaseSlug(documentName);
      let templates = new Map();

      try {
        templates = await fetchKnowledgebaseConceptTemplates(backendClient, kbSlug);
      } catch (error) {
        console.error(
          `[TypeDB Sync] Failed to load templates for knowledgebase "${kbSlug}": ${error.message}`,
        );
      }

      const templateFor = makeTemplateResolver(templates);
      try {
        const graph = await backendClient.fetchGraph(kbSlug);
        if (graphHasData(graph)) {
          console.log(
            `[TypeDB Sync] Loaded ${graph.concepts.length} concepts and ${graph.arrows.length} arrows for knowledgebase "${kbSlug}"`,
          );
          populateYDocFromGraph(document, graph.concepts, graph.arrows, templateFor);
          await hydrateWikiRoots(document, kbSlug, graph.concepts);
        } else {
          console.log(
            `[TypeDB Sync] No structured graph found for knowledgebase "${kbSlug}"; seed fallback remains enabled`,
          );
        }
      } catch (error) {
        console.error(
          `[TypeDB Sync] Failed to load graph for knowledgebase "${kbSlug}": ${error.message}`,
        );
      }

      document.__lastPersistedGraphFingerprint = graphFingerprint(extractGraphFromYDoc(document));
      // Must observe transactions before the dirty tracker and the projection
      // manager so that a detected stale merge is flagged before they run.
      installStaleMergeGuard(document, {
        kbSlug,
        closeConnections,
        logError,
        onDetected: (details) => onMemorySnapshot?.('stale-merge:detected', {
          documentName,
          document,
          ...details,
        }),
      });
      trackDirtyWikiRoots(document);

      if (!document.__wikiProjectionManager) {
        const manager = new WikiProjectionManager({ templateFor });
        manager.attach(document);
        document.__wikiProjectionManager = manager;
      }
      onMemorySnapshot?.('load:complete', {
        documentName,
        document,
        duration_ms: Date.now() - loadStartedAt,
      });
    },

    async onStoreDocument({ document, documentName, clientsCount }) {
      if (document.__discardOnDestroy === true) {
        return;
      }
      document.__pendingStoreCount = (document.__pendingStoreCount ?? 0) + 1;
      onMemorySnapshot?.('store:queued', {
        documentName,
        document,
        clientsCount,
        pending_stores: document.__pendingStoreCount,
      });
      const previousStore = document.__storePromise ?? Promise.resolve();
      const currentStore = previousStore.catch(() => undefined).then(
        () => persistDocumentSnapshot(documentName, document),
      );

      document.__storePromise = currentStore;
      storeTracker?.track(documentName, currentStore);
      try {
        await currentStore;
      } finally {
        document.__pendingStoreCount -= 1;
        onMemorySnapshot?.('store:settled', {
          documentName,
          document,
          clientsCount,
          pending_stores: document.__pendingStoreCount,
        });
      }
    },
  };
}
