import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { markdownToYDoc, yDocToMarkdown } from '../lexical/wiki-serializer.js';
import {
  markdownHasVisibleText,
  markdownEqualsTemplate,
} from '../lexical/wiki-serializer.js';
import { assertGraphCapacity } from '../graph-capacity.js';



function getTopLevelTypeName(document, changedType) {
  let root = changedType;
  while (root?.parent) root = root.parent;
  const names = document.__sharedTypeNames ??= new WeakMap();
  if (names.has(root)) return names.get(root);
  for (const [name, sharedType] of document.share) {
    names.set(sharedType, name);
  }
  return names.get(root) ?? null;
}

const HYDRATE_ORIGIN = 'typedb:hydrate';

/**
 * WebSocket close event sent when the stored graph of a room could not be read.
 * Also a "Reset Connection", but for the opposite reason: the client's document
 * is fine and the *server* has nothing trustworthy to serve. The frontend maps
 * this reason to its "your graph has not been lost, try again" screen.
 */
export const GRAPH_UNAVAILABLE_CLOSE_EVENT = Object.freeze({
  code: 4205,
  reason: 'GRAPH_DATA_UNAVAILABLE',
});

/** Transactions that came from backend hydration are not user edits. */
function isIgnoredTransaction(transaction) {
  return transaction.origin === HYDRATE_ORIGIN;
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


function canonicalRecord(value, key, idField) {
  const record = structuredClone(toPlainObject(value));
  record[idField] ??= String(key);
  delete record.has_wiki;
  delete record.wiki_content;
  return record;
}

export function trackDocumentChanges(document) {
  if (document.__dirtyConceptVersions) return;
  document.__contentRevision = 0;
  document.__acceptedRevision = 0;
  document.__dirtyConceptVersions = new Map();
  document.__dirtyArrowVersions = new Map();
  document.__dirtyWikiRootVersions = new Map();
  document.__wikiRegistryClears = new Map();
  const changedTransactions = new WeakSet();
  const observeRecords = (name, versions, idField) => {
    const map = document.getMap(name);
    const observer = (event, transaction) => {
      if (isIgnoredTransaction(transaction)) return;
      for (const [key, change] of event.changes.keys) {
        const current = map.get(key);
        if (change.action === 'update' && isDeepStrictEqual(
          canonicalRecord(current, key, idField), canonicalRecord(change.oldValue, key, idField),
        )) continue;
        versions.set(String(key), document.__contentRevision + 1);
        changedTransactions.add(transaction);
      }
    };
    map.observe(observer);
    return () => map.unobserve(observer);
  };
  const detachConcepts = observeRecords('entities', document.__dirtyConceptVersions, 'concept_uuid');
  const detachArrows = observeRecords('edges', document.__dirtyArrowVersions, 'arrow_uuid');
  const registry = document.getMap('wikis');
  const deletedWikiTransactions = new WeakMap();
  const registryObserver = (event, transaction) => {
    if (isIgnoredTransaction(transaction)) return;
    const deleted = new Set();
    for (const [id, change] of event.changes.keys) {
      const rootName = `${WIKI_ROOT_PREFIX}${id}`;
      const root = document.share.get(rootName);
      if (root) document.__sharedTypeNames.set(root, rootName);
      if (!root) continue;
      const version = document.__contentRevision + 1;
      document.__dirtyWikiRootVersions.set(String(id), version);
      if (change.action === 'delete') {
        document.__wikiRegistryClears.set(String(id), version);
        deleted.add(String(id));
      } else {
        document.__wikiRegistryClears.delete(String(id));
      }
      changedTransactions.add(transaction);
    }
    deletedWikiTransactions.set(transaction, deleted);
  };
  registry.observe(registryObserver);
  const afterTransaction = (transaction) => {
    if (isIgnoredTransaction(transaction)) return;
    const roots = new Set();
    for (const type of transaction.changedParentTypes.keys()) {
      const name = getTopLevelTypeName(document, type);
      if (name?.startsWith(WIKI_ROOT_PREFIX)) roots.add(name.slice(WIKI_ROOT_PREFIX.length));
    }
    for (const id of roots) {
      document.__dirtyWikiRootVersions.set(id, document.__contentRevision + 1);
      if (!deletedWikiTransactions.get(transaction)?.has(id)) document.__wikiRegistryClears.delete(id);
    }
    if (roots.size || changedTransactions.has(transaction)) document.__contentRevision += 1;
  };
  // Recovery may enumerate roots once. Ordinary touched-key saves never do.
  document.__sharedTypeNames = new WeakMap([...document.share].map(([name, type]) => [type, name]));
  document.on('afterTransaction', afterTransaction);
  document.on('destroy', () => {
    detachConcepts();
    detachArrows();
    registry.unobserve(registryObserver);
    document.off('afterTransaction', afterTransaction);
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
 * Repeated concept rows are indexed once so the in-memory graph has stable keys.
 *
 * @returns {{ duplicateConcepts: number }} how many repeated concept rows were
 *   skipped so the stored projection can be diagnosed without duplicating state.
 */
export function populateYDocFromGraph(document, concepts = [], arrows = [], templateFor = null, origin = HYDRATE_ORIGIN) {
  assertGraphCapacity(
    new Set(concepts.map((concept) => String(concept.concept_uuid))).size
    + new Set(arrows.map((arrow) => String(arrow.arrow_uuid))).size,
  );
  const entitiesMap = document.getMap('entities');
  const entityIdsArray = document.getArray('entityIds');
  const edgesMap = document.getMap('edges');
  const resolveTemplate = typeof templateFor === 'function' ? templateFor : () => '';
  let duplicateConcepts = 0;

  document.transact(() => {
    entitiesMap.forEach((_, key) => entitiesMap.delete(key));
    while (entityIdsArray.length > 0) {
      entityIdsArray.delete(0, 1);
    }
    edgesMap.forEach((_, key) => edgesMap.delete(key));

    const indexedUuids = new Set();

    for (const concept of concepts) {
      const uuid = String(concept.concept_uuid);
      if (indexedUuids.has(uuid)) {
        duplicateConcepts += 1;
        continue;
      }
      indexedUuids.add(uuid);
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
  }, origin);

  return { duplicateConcepts };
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
export async function hydrateWikiRoots(document, kbSlug, concepts, origin = HYDRATE_ORIGIN) {
  // Full-graph responses already include wiki_content on every concept. Using
  // that payload avoids issuing one extra TypeDB request per concept (476 for
  // Demand), which previously starved unrelated requests such as the header
  // switcher and startup-status probe.
  // Keyed by uuid so a repeated concept hydrates its root once, from the same
  // row that populateYDocFromGraph indexed. Importing twice would otherwise
  // re-parse and overwrite the root with the *last* row, leaving the graph
  // showing one row's label and the wiki another row's content.
  const wikisByUuid = new Map();
  for (const concept of concepts) {
    const uuid = concept?.concept_uuid ? String(concept.concept_uuid) : '';
    if (
      !uuid
      || wikisByUuid.has(uuid)
      || typeof concept.wiki_content !== 'string'
      || !markdownHasVisibleText(concept.wiki_content)
    ) {
      continue;
    }
    wikisByUuid.set(uuid, { concept_uuid: uuid, wiki_content: concept.wiki_content });
  }
  const wikis = [...wikisByUuid.values()];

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
        throw new Error(`Failed to hydrate wiki for ${concept_uuid}`, { cause: error });
      }
    }
  }, origin);

  console.log(
    `[TypeDB Sync] Hydrated ${wikis.length} wiki roots for knowledgebase "${kbSlug}"`,
  );
}

export function captureDocumentChanges(document) {
  const versions = {
    concepts: new Map(document.__dirtyConceptVersions),
    arrows: new Map(document.__dirtyArrowVersions),
    wikis: new Map(document.__dirtyWikiRootVersions),
  };
  const changes = { concepts: [], arrows: [], wikis: [], deleted_concepts: [], deleted_arrows: [] };
  for (const [id] of versions.concepts) {
    const value = document.getMap('entities').get(id);
    if (value) changes.concepts.push(canonicalRecord(value, id, 'concept_uuid'));
    else changes.deleted_concepts.push(id);
  }
  const deletedConcepts = new Set(changes.deleted_concepts);
  for (const [id] of versions.arrows) {
    const value = document.getMap('edges').get(id);
    if (!value) changes.deleted_arrows.push(id);
    else {
      const arrow = canonicalRecord(value, id, 'arrow_uuid');
      if (deletedConcepts.has(arrow.source_concept_uuid) || deletedConcepts.has(arrow.target_concept_uuid)) {
        changes.deleted_arrows.push(id);
      } else changes.arrows.push(arrow);
    }
  }
  const wikiStartedAt = performance.now();
  for (const [id] of versions.wikis) {
    // Only affected roots are serialized. Registry removal explicitly clears.
    const rootName = `${WIKI_ROOT_PREFIX}${id}`;
    if (document.getMap('entities').has(id) && document.share.has(rootName)) {
      changes.wikis.push({ concept_uuid: id, wiki_content: document.__wikiRegistryClears.has(id) ? '' : yDocToMarkdown(document, rootName) });
    }
  }
  if (Object.values(changes).some((values) => values.length > 0)) changes.batch_id = randomUUID();
  return { changes, versions, revision: document.__contentRevision, checkpoint: { ...document.__journalCheckpoint },
    wiki_serialization_ms: performance.now() - wikiStartedAt };
}

export function createDocumentChangeAcceptor({ journalCoordinator, onMemorySnapshot, onTiming, maxPendingAcceptances = 32, assertWritable = () => {} } = {}) {
  if (!journalCoordinator) throw new Error('journalCoordinator is required');
  return function acceptDocumentChanges(documentName, document) {
    let generation;
    try { generation = assertWritable(documentName); }
    catch (error) { return Promise.reject(error); }
    if (document.__graphLoadFailed || !document.__journalCheckpoint) {
      return Promise.reject(Object.assign(new Error('Graph data is unavailable'), { code: 'GRAPH_LOAD_FAILED' }));
    }
    if ((document.__pendingAcceptanceCount ?? 0) >= maxPendingAcceptances) {
      return Promise.reject(Object.assign(new Error('Acceptance capacity exceeded'), { code: 'CAPACITY_EXCEEDED' }));
    }
    try {
      assertGraphCapacity(document.getMap('entities').size + document.getMap('edges').size);
    } catch (error) {
      return Promise.reject(error);
    }
    const startedAt = performance.now();
    const captured = captureDocumentChanges(document);
    onMemorySnapshot?.('accept:capture', {
      documentName, document, duration_ms: performance.now() - startedAt,
      concepts: captured.changes.concepts.length, arrows: captured.changes.arrows.length,
      wikis: captured.changes.wikis.length,
    });
    onTiming?.('capture', { kb_id: captured.checkpoint.kb_id, data_epoch: captured.checkpoint.data_epoch,
      duration_ms: performance.now() - startedAt, wiki_serialization_ms: captured.wiki_serialization_ms,
      concepts: captured.changes.concepts.length, arrows: captured.changes.arrows.length, wikis: captured.changes.wikis.length });
    document.__pendingAcceptanceCount = (document.__pendingAcceptanceCount ?? 0) + 1;
    const previous = document.__acceptPromise ?? Promise.resolve();
    const acceptance = previous.catch(() => undefined).then(async () => {
      assertWritable(documentName, generation);
      const receipt = await journalCoordinator.accept(getKnowledgebaseSlug(documentName), captured.checkpoint, captured.changes);
      for (const [kind, current] of [
        ['concepts', document.__dirtyConceptVersions],
        ['arrows', document.__dirtyArrowVersions],
        ['wikis', document.__dirtyWikiRootVersions],
      ]) {
        for (const [id, version] of captured.versions[kind]) {
          if (current.get(id) === version) current.delete(id);
        }
      }
      for (const [id, version] of captured.versions.wikis) {
        if (document.__wikiRegistryClears.get(id) === version) document.__wikiRegistryClears.delete(id);
      }
      document.__acceptedRevision = Math.max(document.__acceptedRevision, captured.revision);
      document.__acceptanceReceipt = receipt;
      document.__storeFailed = false;
      return receipt;
    }).catch((error) => {
      document.__storeFailed = true;
      throw error;
    }).finally(() => { document.__pendingAcceptanceCount -= 1; });
    document.__acceptPromise = acceptance;
    return acceptance;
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


/**
 * Create the TypeDB sync extension for Hocuspocus.
 */
export function createTypeDBSyncExtension({
  backendClient,
  journalCoordinator,
  onMemorySnapshot,
  onTiming,
  assertWritable = () => {},
  assertAcceptWritable = () => {},
  closeConnections = defaultCloseConnections,
  logError = console.error,
  storeRetryDelayMs = 1_000,
} = {}) {
  if (!backendClient) {
    throw new Error('backendClient is required');
  }
  const acceptDocumentChanges = createDocumentChangeAcceptor({
    journalCoordinator, onMemorySnapshot, onTiming, assertWritable: assertAcceptWritable,
  });
  const retryDelayMs = Number.isFinite(storeRetryDelayMs) && storeRetryDelayMs >= 0
    ? storeRetryDelayMs
    : 1_000;


  function scheduleUnloadRetry(documentName, document, instance) {
    if (!instance || document.__storeRetryTimer) return;
    document.__storeRetryTimer = setTimeout(() => {
      document.__storeRetryTimer = null;
      if (
        document.getConnectionsCount?.() === 0
        && instance.documents.get(documentName) === document
      ) {
        void instance.unloadDocument(document);
      }
    }, retryDelayMs);
  }

  async function attemptStore({
    document,
    documentName,
    clientsCount = 0,
    instance = null,
    retryUnloadOnFailure = false,
  }) {
    document.__pendingStoreCount = (document.__pendingStoreCount ?? 0) + 1;
    onMemorySnapshot?.('store:queued', {
      documentName,
      document,
      clientsCount,
      pending_stores: document.__pendingStoreCount,
    });
    const currentStore = acceptDocumentChanges(documentName, document);

    try {
      await currentStore;
      document.__storeFailed = false;
    } catch (error) {
      document.__storeFailed = true;
      logError(
        `[TypeDB Sync] Store failed for "${documentName}"; keeping the document dirty `
        + `for the next attempt: ${error.message}`,
      );
      if (retryUnloadOnFailure || clientsCount === 0) {
        scheduleUnloadRetry(documentName, document, instance);
      }
      throw error;
    } finally {
      document.__pendingStoreCount -= 1;
      onMemorySnapshot?.('store:settled', {
        documentName,
        document,
        clientsCount,
        pending_stores: document.__pendingStoreCount,
      });
    }
  }
  return {
    acceptDocumentChanges,
    async onLoadDocument({ document, documentName }) {
      const loadStartedAt = Date.now();
      onMemorySnapshot?.('load:start', { documentName, document });
      const generation = assertWritable(documentName);
      const kbSlug = getKnowledgebaseSlug(documentName);
      let templates = new Map();

      try {
        templates = await fetchKnowledgebaseConceptTemplates(backendClient, kbSlug);
      } catch (error) {
        console.error(
          `[TypeDB Sync] Failed to load templates for knowledgebase "${kbSlug}": ${error.message}`,
        );
      }

      assertWritable(documentName, generation);
      const templateFor = makeTemplateResolver(templates);
      try {
        const graph = await journalCoordinator.recover(kbSlug);
        assertWritable(documentName, generation);
        if (!graph || !Array.isArray(graph.concepts) || !Array.isArray(graph.arrows)) {
          document.__graphLoadInvalid = true;
          throw new Error('Structured graph response must contain concepts and arrows arrays');
        }
        document.__loadState = graphHasData(graph) || graph.accepted_sequence > 0
          || graph.checkpoint?.applied_sequence > 0 ? 'loaded' : 'missing';
        if (!graph.checkpoint?.kb_id || !graph.checkpoint?.data_epoch) {
          throw new Error('Recovered graph must contain a persistent stream checkpoint');
        }
        document.__journalCheckpoint = { ...graph.checkpoint };
        document.__acceptanceReceipt = {
          kb_id: graph.checkpoint.kb_id, data_epoch: graph.checkpoint.data_epoch,
          accepted_sequence: graph.accepted_sequence, applied_sequence: graph.checkpoint.applied_sequence,
          batch_id: graph.checkpoint.applied_batch_id, accepted_at: null,
        };
        if (graphHasData(graph)) {
          console.log(
            `[TypeDB Sync] Loaded ${graph.concepts.length} concepts and ${graph.arrows.length} arrows for knowledgebase "${kbSlug}"`,
          );
          const { duplicateConcepts } = populateYDocFromGraph(
            document, graph.concepts, graph.arrows, templateFor,
          );
          if (duplicateConcepts > 0) {
            logError(
              `[TypeDB Sync] The stored graph of knowledgebase "${kbSlug}" repeats `
              + `${duplicateConcepts} concept uuid(s). The room was loaded with each concept once, `
              + 'so clients are unaffected, but the stored graph needs deduplicating.',
            );
          }
          await hydrateWikiRoots(document, kbSlug, graph.concepts);
          assertWritable(documentName, generation);
        } else if (document.__loadState === 'missing') {
          console.log(
            `[TypeDB Sync] No structured graph found for knowledgebase "${kbSlug}"; seed fallback remains enabled`,
          );
        }
      } catch (error) {
        // A room that could not read its stored graph is indistinguishable from
        // an empty one, and the seed fallback would fill it with demo content
        // that the next successful store would write over the real data. Mark
        // the document unusable and send everyone away to retry instead.
        document.__graphLoadFailed = true;
        logError(
          `[TypeDB Sync] Failed to load graph for knowledgebase "${kbSlug}": ${error.message}. `
          + 'Serving nothing and asking clients to retry rather than seeding over stored data.',
        );
        // Connections are attached to the document only after this hook returns,
        // so the close has to wait a tick to reach anyone.
        setImmediate(() => closeConnections(document, GRAPH_UNAVAILABLE_CLOSE_EVENT));
      }

      assertWritable(documentName, generation);
      trackDocumentChanges(document);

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

    // A client that reaches a graph-load-failed room is sent away. Normal
    // generation validation happens synchronously in the runtime before sync.
    async connected({ documentName, document, instance }) {
      assertWritable(documentName);
      const room = document ?? instance?.documents?.get?.(documentName);
      if (!room) {
        return;
      }
      if (room.__graphLoadFailed === true) {
        closeConnections(room, GRAPH_UNAVAILABLE_CLOSE_EVENT);
      }
    },

    async onStoreDocument({ document, documentName, clientsCount, instance }) {
      // __graphLoadFailed stays set for the lifetime of the document on purpose:
      // its clients have been sent away, so it is unloaded and reloaded from
      // scratch once the backend answers again.
      if (document.__graphLoadFailed === true) {
        return;
      }
      await attemptStore({ document, documentName, clientsCount, instance });
    },

    async beforeUnloadDocument({ document, documentName, instance }) {
      if (
        document.__forceRoomUnload === true
        || document.__graphLoadFailed === true
      ) {
        return;
      }
      await attemptStore({
        document,
        documentName,
        clientsCount: 0,
        instance,
        retryUnloadOnFailure: true,
      });
    },
  };
}
