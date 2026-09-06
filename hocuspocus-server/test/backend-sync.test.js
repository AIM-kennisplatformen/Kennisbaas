import test from 'node:test';
import assert from 'node:assert/strict';
import { Connection, Document, Hocuspocus, Server } from '@hocuspocus/server';
import * as Y from 'yjs';
import { createBackendClient } from '../src/backend-client.js';
import { markdownToYDoc, yDocToMarkdown } from '../src/lexical/wiki-serializer.js';
import {
  createTypeDBSyncExtension,
  createStoreTracker,
  graphFingerprint,
  populateYDocFromGraph,
} from '../src/extensions/typedb-sync.js';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function nextTurn() {
  return new Promise((resolve) => setImmediate(resolve));
}

test('store tracker catches a store that starts after quiescence waiting begins', async () => {
  const tracker = createStoreTracker({ quietPeriodMs: 20 });
  let releaseStore;
  let waitFinished = false;
  const wait = tracker.waitForQuiescence().then(() => { waitFinished = true; });

  setTimeout(() => {
    const store = new Promise((resolve) => { releaseStore = resolve; });
    tracker.track('kb-music', store);
  }, 1);
  await new Promise((resolve) => setTimeout(resolve, 25));

  assert.equal(waitFinished, false);
  releaseStore();
  await wait;
  assert.equal(waitFinished, true);
});

test('backend client uses internal KB URLs, service bearer, methods, and bodies', async () => {
  const requests = [];
  const responses = [
    { concepts: [{ concept_uuid: 'c1' }], arrows: [] },
    { status: 'ok', has_graph_data: true },
    { status: 'ok' },
    { schema_name: 'music', concept_types: [{ type_name: 'person', wiki_template: '# Person' }] },
    { status: 'ok' },
  ];
  const client = createBackendClient({
    backendUrl: 'http://backend.test/',
    serviceToken: 'service-secret',
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return jsonResponse(responses.shift());
    },
  });

  assert.equal((await client.fetchGraph('music/live')).concepts[0].concept_uuid, 'c1');
  assert.equal((await client.inspectStartup('music')).has_graph_data, true);
  await client.persistGraph('music', { concepts: [{ concept_uuid: 'c2' }], arrows: [] });
  assert.equal((await client.fetchConceptTemplates('music')).schema_name, 'music');
  await client.persistWiki('music', [{ concept_uuid: 'c2', wiki_content: '# Wiki' }]);

  assert.deepEqual(requests.map(({ url, options }) => [url, options.method]), [
    ['http://backend.test/internal/knowledgebases/music%2Flive/graph', 'GET'],
    ['http://backend.test/internal/knowledgebases/music/startup-status', 'GET'],
    ['http://backend.test/internal/knowledgebases/music/graph', 'POST'],
    ['http://backend.test/schema/internal/knowledgebases/music/concept-types', 'GET'],
    ['http://backend.test/internal/knowledgebases/music/wiki/bulk', 'POST'],
  ]);
  for (const { options } of requests) {
    assert.equal(options.headers.Authorization, 'Bearer service-secret');
  }
  assert.deepEqual(JSON.parse(requests[2].options.body), {
    concepts: [{ concept_uuid: 'c2' }],
    arrows: [],
  });
  assert.deepEqual(JSON.parse(requests[4].options.body), {
    wikis: [{ concept_uuid: 'c2', wiki_content: '# Wiki' }],
  });
});

test('backend client throws for every non-2xx response and redacts sensitive response fields', async () => {
  const client = createBackendClient({
    backendUrl: 'http://backend.test',
    serviceToken: 'service-secret',
    fetchImpl: async () => jsonResponse({ detail: 'missing', token: 'service-secret' }, 404),
  });

  await assert.rejects(client.fetchGraph('missing'), (error) => {
    assert.match(error.message, /HTTP 404/);
    assert.match(error.message, /missing/);
    assert.doesNotMatch(error.message, /service-secret/);
    return true;
  });
});

test('TypeDB extension hydrates graph and projects only changed wiki roots', async () => {
  const document = new Y.Doc();
  const backendClient = {
    async fetchConceptTemplates() {
      return {
        concept_types: [{ type_name: 'person', wiki_template: '# Empty template' }],
      };
    },
    async fetchGraph(kbSlug) {
      assert.equal(kbSlug, 'music');
      return {
        concepts: [{
          concept_uuid: 'concept-1',
          type_name: 'person',
          label: 'Alice',
          wiki_content: '# Biography',
        }],
        arrows: [],
      };
    },
    async persistGraph() {},
    async persistWiki() {},
  };
  const extension = createTypeDBSyncExtension({ backendClient });

  await extension.onLoadDocument({ document, documentName: 'kb-music' });

  assert.equal(document.getArray('entityIds').get(0), 'concept-1');
  assert.equal(document.getMap('entities').get('concept-1').label, 'Alice');
  assert.equal(document.getMap('wikis').get('concept-1'), 'registered');
  assert.ok(document.share.has('wiki-root-concept-1'));

  const entities = document.getMap('entities');
  entities.set('concept-1', { ...entities.get('concept-1'), has_wiki: false });
  await new Promise((resolve) => setTimeout(resolve, 350));
  assert.equal(entities.get('concept-1').has_wiki, false);

  markdownToYDoc('# Updated biography', document, 'wiki-root-concept-1');
  await new Promise((resolve) => setTimeout(resolve, 350));
  assert.equal(entities.get('concept-1').has_wiki, true);
  document.destroy();
});

test('TypeDB extension refuses a stale client merge and resets its connections instead of persisting duplicates', async () => {
  const graph = {
    concepts: [
      { concept_uuid: 'concept-1', type_name: 'person', label: 'Alice', wiki_content: '# Alice bio' },
      { concept_uuid: 'concept-2', type_name: 'person', label: 'Bob', wiki_content: '# Bob bio' },
    ],
    arrows: [],
  };
  const persistedWikis = [];
  const backendClient = {
    async fetchConceptTemplates() { return { concept_types: [] }; },
    async fetchGraph() { return graph; },
    async persistGraph() {},
    async persistWiki(_kbSlug, wikis) { persistedWikis.push(...wikis); },
  };
  const errors = [];
  const extension = createTypeDBSyncExtension({
    backendClient,
    logError: (message) => errors.push(message),
  });

  // Session 1: the room is loaded, a client syncs it, then the room is unloaded.
  const firstLoad = new Y.Doc();
  await extension.onLoadDocument({ document: firstLoad, documentName: 'kb-music' });
  const staleClientState = Y.encodeStateAsUpdate(firstLoad);
  firstLoad.destroy();

  // Session 2: the room is hydrated again from TypeDB (new Y.js ids) and the same
  // client reconnects, pushing the state it still holds from session 1.
  const closed = [];
  const sent = [];
  const document = new Document('kb-music');
  const connection = new Connection(
    { readyState: 1, send: (message) => sent.push(message), close() {} },
    new Request('http://localhost/kb-music'),
    document,
    'socket-1',
    {},
  );
  connection.onClose((_closedDocument, event) => closed.push(event));
  await extension.onLoadDocument({ document, documentName: 'kb-music' });
  assert.equal(document.getArray('entityIds').length, 2);

  Y.applyUpdate(document, staleClientState, { source: 'connection', connection: {} });
  await nextTurn();

  assert.equal(document.getArray('entityIds').length, 4, 'the merge itself duplicates the index');
  assert.equal(document.__staleMergeDetected, true);
  assert.equal(document.__discardOnDestroy, true);
  assert.deepEqual(closed, [{ code: 4205, reason: 'STALE_DOCUMENT' }]);
  assert.equal(document.getConnectionsCount(), 0);
  assert.equal(sent.some((message) => Buffer.from(message).includes(Buffer.from('STALE_DOCUMENT'))), true);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /stale client state/i);
  assert.match(errors[0], /kb-music|"music"/);

  // Neither the dirty tracker nor a subsequent store may write the doubled wikis back.
  assert.equal(document.__dirtyWikiRootVersions.size, 0);
  await extension.onStoreDocument({ document, documentName: 'kb-music' });
  assert.equal(persistedWikis.length, 0);

  // The has_wiki projection must not queue a rescan of hundreds of doubled roots either.
  assert.equal(document.__wikiProjectionManager._pendingRootNames.size, 0);
  document.destroy();
});

test('a knowledgebase whose stored index is already duplicated loads deduplicated and keeps its clients', async () => {
  // The graph that was persisted before the stale-merge guard existed: concept-1 twice.
  const graph = {
    concepts: [
      { concept_uuid: 'concept-1', type_name: 'person', label: 'Alice', wiki_content: '# Alice bio' },
      { concept_uuid: 'concept-2', type_name: 'person', label: 'Bob', wiki_content: '# Bob bio' },
      { concept_uuid: 'concept-1', type_name: 'person', label: 'Alice (repeated row)', wiki_content: '# Repeated Alice bio' },
    ],
    arrows: [],
  };
  const backendClient = {
    async fetchConceptTemplates() { return { concept_types: [] }; },
    async fetchGraph() { return graph; },
    async persistGraph() {},
    async persistWiki() {},
  };
  const errors = [];
  const extension = createTypeDBSyncExtension({
    backendClient,
    logError: (message) => errors.push(message),
  });

  const closed = [];
  const document = new Y.Doc();
  document.getConnections = () => [{ close: (event) => closed.push(event) }];
  await extension.onLoadDocument({ document, documentName: 'kb-music' });

  assert.deepEqual(document.getArray('entityIds').toArray(), ['concept-1', 'concept-2']);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /repeats 1 concept uuid/i);
  // Graph and wiki must agree on which of the repeated rows won.
  assert.equal(document.getMap('entities').get('concept-1').label, 'Alice');
  assert.match(yDocToMarkdown(document, 'wiki-root-concept-1'), /# Alice bio/);

  // The stored duplicate must not be charged to the next client edit: without the
  // load-time cleanup this edit would reset the room, which would reload the same
  // duplicated graph and reset again on the next edit, forever.
  document.transact(() => {
    document.getArray('entityIds').push(['concept-3']);
    document.getMap('entities').set('concept-3', { concept_uuid: 'concept-3', label: 'Carol' });
  }, 'connection');
  await nextTurn();

  assert.equal(document.__staleMergeDetected, undefined);
  assert.equal(document.__discardOnDestroy, undefined);
  assert.deepEqual(closed, []);
  assert.equal(errors.length, 1);
  document.destroy();
});

test('a room whose stored graph cannot be read serves nothing, persists nothing, and sends its clients away', async () => {
  const backendClient = {
    async fetchConceptTemplates() { return { concept_types: [] }; },
    async fetchGraph() { throw new Error('HTTP 404: Knowledgebase not found'); },
    async persistGraph() { throw new Error('persistGraph must not be called'); },
    async persistWiki() { throw new Error('persistWiki must not be called'); },
  };
  const errors = [];
  const extension = createTypeDBSyncExtension({
    backendClient,
    logError: (message) => errors.push(message),
  });

  const closed = [];
  const document = new Y.Doc();
  document.getConnections = () => [{ close: (event) => closed.push(event) }];
  await extension.onLoadDocument({ document, documentName: 'kb-music' });

  assert.equal(document.__graphLoadFailed, true);
  assert.equal(document.getArray('entityIds').length, 0);
  assert.match(errors[0], /failed to load graph/i);

  // The close reaches the client only after Hocuspocus has attached it.
  assert.deepEqual(closed, []);
  await nextTurn();
  assert.deepEqual(closed, [{ code: 4205, reason: 'GRAPH_DATA_UNAVAILABLE' }]);

  // A store would otherwise write the empty (or seeded) room over the stored graph.
  await extension.onStoreDocument({ document, documentName: 'kb-music' });
  document.destroy();
});

test('a client that joins an unusable room after the load failed is sent away too', async () => {
  const backendClient = {
    async fetchConceptTemplates() { return { concept_types: [] }; },
    async fetchGraph() { throw new Error('HTTP 404: Knowledgebase not found'); },
    async persistGraph() {},
    async persistWiki() {},
  };
  const extension = createTypeDBSyncExtension({ backendClient, logError: () => {} });

  const closed = [];
  const document = new Document('kb-music');
  document.addConnection({
    socketId: 'socket-1',
    messageAddress: 'kb-music',
    send() {},
    close: (event) => closed.push(event),
  });
  const instance = new Hocuspocus();
  instance.documents.set('kb-music', document);
  await extension.onLoadDocument({ document, documentName: 'kb-music' });
  await nextTurn();
  closed.length = 0;

  // The room stays loaded until its last client leaves, so a client can attach
  // after the one-off close from onLoadDocument has already gone out. Without
  // this it would sit in an empty room and lose every edit to the store guard.
  await extension.connected({ documentName: 'kb-music', instance });
  assert.deepEqual(closed, [{ code: 4205, reason: 'GRAPH_DATA_UNAVAILABLE' }]);
  document.destroy();
});

test('a client that joins a room discarded for a stale merge is asked to reset as well', async () => {
  const backendClient = {
    async fetchConceptTemplates() { return { concept_types: [] }; },
    async fetchGraph() {
      return { concepts: [{ concept_uuid: 'concept-1', label: 'Alice' }], arrows: [] };
    },
    async persistGraph() {},
    async persistWiki() {},
  };
  const extension = createTypeDBSyncExtension({ backendClient, logError: () => {} });

  const closed = [];
  const document = new Y.Doc();
  document.getConnections = () => [{ close: (event) => closed.push(event) }];
  await extension.onLoadDocument({ document, documentName: 'kb-music' });
  document.transact(() => {
    document.getArray('entityIds').push(['concept-1']);
  }, 'connection');
  await nextTurn();
  assert.equal(document.__staleMergeDetected, true);
  closed.length = 0;

  await extension.connected({ documentName: 'kb-music', document });
  assert.deepEqual(closed, [{ code: 4205, reason: 'STALE_DOCUMENT' }]);
  document.destroy();
});

test('a healthy room lets its clients connect', async () => {
  const backendClient = {
    async fetchConceptTemplates() { return { concept_types: [] }; },
    async fetchGraph() {
      return { concepts: [{ concept_uuid: 'concept-1', label: 'Alice' }], arrows: [] };
    },
    async persistGraph() {},
    async persistWiki() {},
  };
  const extension = createTypeDBSyncExtension({ backendClient, logError: () => {} });

  const closed = [];
  const document = new Y.Doc();
  document.getConnections = () => [{ close: (event) => closed.push(event) }];
  await extension.onLoadDocument({ document, documentName: 'kb-music' });

  await extension.connected({ documentName: 'kb-music', document });
  // An unknown room is not this hook's business either.
  await extension.connected({ documentName: 'kb-absent', instance: { documents: new Map() } });
  assert.deepEqual(closed, []);
  document.destroy();
});

test('a failing store rejects after logging and keeps graph state retryable', async () => {
  const graph = {
    concepts: [{ concept_uuid: 'concept-1', type_name: 'person', label: 'Alice', wiki_content: '# Alice bio' }],
    arrows: [],
  };
  const backendClient = {
    async fetchConceptTemplates() { return { concept_types: [] }; },
    async fetchGraph() { return graph; },
    async persistGraph() { throw new Error('HTTP 404: Knowledgebase not found'); },
    async persistWiki() {},
  };
  const errors = [];
  const extension = createTypeDBSyncExtension({
    backendClient,
    logError: (message) => errors.push(message),
  });

  const document = new Y.Doc();
  await extension.onLoadDocument({ document, documentName: 'kb-music' });
  const fingerprintAfterLoad = document.__lastPersistedGraphFingerprint;
  document.transact(() => {
    document.getMap('entities').set('concept-1', { concept_uuid: 'concept-1', label: 'Alice renamed' });
  }, { source: 'connection', connection: {} });

  await assert.rejects(
    extension.onStoreDocument({ document, documentName: 'kb-music' }),
    /Knowledgebase not found/,
  );

  assert.equal(errors.length, 1);
  assert.match(errors[0], /store failed for "kb-music"/i);
  assert.equal(document.__lastPersistedGraphFingerprint, fingerprintAfterLoad);
  document.destroy();
});

test('v4 store runner keeps a failed room loaded and available for retry', async () => {
  const emptyFingerprint = graphFingerprint({ concepts: [], arrows: [] });
  let attempts = 0;
  const extension = createTypeDBSyncExtension({
    backendClient: {
      async fetchConceptTemplates() { return { concept_types: [] }; },
      async fetchGraph() { return { concepts: [], arrows: [] }; },
      async persistGraph() {
        attempts += 1;
        if (attempts === 1) throw new Error('temporary persistence failure');
      },
      async persistWiki() {},
    },
    logError: () => {},
  });
  const instance = new Hocuspocus({
    extensions: [extension],
    debounce: 0,
    maxDebounce: 0,
  });
  const document = new Document('kb-music');
  document.isLoading = false;
  document.__lastPersistedGraphFingerprint = emptyFingerprint;
  document.getMap('entities').set('one', { concept_uuid: 'one', label: 'One' });
  document.getArray('entityIds').push(['one']);
  instance.documents.set('kb-music', document);
  const payload = {
    clientsCount: 0,
    document,
    documentName: 'kb-music',
    instance,
    lastContext: {},
    lastTransactionOrigin: { source: 'connection', connection: {} },
  };
  const errors = [];
  const previousError = console.error;
  console.error = (...values) => errors.push(values);

  try {
    await instance.storeDocumentHooks(document, payload, true);
    assert.equal(attempts, 1);
    assert.equal(instance.documents.get('kb-music'), document);
    assert.equal(document.__lastPersistedGraphFingerprint, emptyFingerprint);
    assert.equal(errors.some((values) => String(values[0]).includes('Document stays in memory')), true);

    await instance.storeDocumentHooks(document, payload, true);
    assert.equal(attempts, 2);
    assert.notEqual(document.__lastPersistedGraphFingerprint, emptyFingerprint);
  } finally {
    console.error = previousError;
    instance.documents.delete('kb-music');
    document.destroy();
  }
});

test('v4 unload retries a failed store before destroying the dirty room', async () => {
  const emptyFingerprint = graphFingerprint({ concepts: [], arrows: [] });
  let attempts = 0;
  const extension = createTypeDBSyncExtension({
    backendClient: {
      async fetchConceptTemplates() { return { concept_types: [] }; },
      async fetchGraph() { return { concepts: [], arrows: [] }; },
      async persistGraph() {
        attempts += 1;
        if (attempts < 3) throw new Error(`temporary failure ${attempts}`);
      },
      async persistWiki() {},
    },
    logError: () => {},
    storeRetryDelayMs: 0,
  });
  const instance = new Hocuspocus({ extensions: [extension], debounce: 0, maxDebounce: 0 });
  const document = new Document('kb-music');
  document.isLoading = false;
  document.__lastPersistedGraphFingerprint = emptyFingerprint;
  document.getMap('entities').set('one', { concept_uuid: 'one', label: 'One' });
  document.getArray('entityIds').push(['one']);
  instance.documents.set(document.name, document);
  const connection = new Connection(
    { readyState: 1, send() {}, close() {} },
    new Request('http://localhost/kb-music'),
    document,
    'socket-1',
    {},
  );
  const payload = {
    clientsCount: 1,
    document,
    documentName: document.name,
    instance,
    lastContext: {},
    lastTransactionOrigin: { source: 'connection', connection },
  };

  await instance.storeDocumentHooks(document, payload, true);
  assert.equal(attempts, 1);
  assert.equal(instance.documents.get(document.name), document);

  connection.close();
  await instance.unloadDocument(document);
  await new Promise((resolve) => setTimeout(resolve, 30));

  assert.equal(attempts, 3);
  assert.equal(instance.documents.has(document.name), false);
  assert.equal(document.isDestroyed, true);
});

test('v4 server shutdown waits for a failed store retry before unloading', async () => {
  const emptyFingerprint = graphFingerprint({ concepts: [], arrows: [] });
  let attempts = 0;
  const extension = createTypeDBSyncExtension({
    backendClient: {
      async fetchConceptTemplates() { return { concept_types: [] }; },
      async fetchGraph() { return { concepts: [], arrows: [] }; },
      async persistGraph() {
        attempts += 1;
        if (attempts === 1) throw new Error('temporary shutdown failure');
      },
      async persistWiki() {},
    },
    logError: () => {},
    storeRetryDelayMs: 0,
  });
  const server = new Server({
    port: 0,
    stopOnSignals: false,
    extensions: [extension],
    debounce: 0,
    maxDebounce: 0,
  });
  await server.listen();
  const instance = server.hocuspocus;
  const document = new Document('kb-music');
  document.isLoading = false;
  document.__lastPersistedGraphFingerprint = emptyFingerprint;
  document.getMap('entities').set('one', { concept_uuid: 'one', label: 'One' });
  document.getArray('entityIds').push(['one']);
  instance.documents.set(document.name, document);
  const connection = new Connection(
    { readyState: 1, send() {}, close() {} },
    new Request('http://localhost/kb-music'),
    document,
    'socket-1',
    {},
  );
  connection.onClose(() => { void instance.unloadDocument(document); });
  const payload = {
    clientsCount: 1,
    document,
    documentName: document.name,
    instance,
    lastContext: {},
    lastTransactionOrigin: { source: 'connection', connection },
  };
  const previousError = console.error;
  console.error = () => {};

  try {
    await instance.storeDocumentHooks(document, payload, true);
    await server.destroy();
  } finally {
    console.error = previousError;
  }

  assert.equal(attempts, 2);
  assert.equal(instance.documents.size, 0);
  assert.equal(document.isDestroyed, true);
});

test('a stale merge aborts wiki serialization already waiting behind graph persistence', async () => {
  const graph = {
    concepts: [{ concept_uuid: 'concept-1', type_name: 'person', label: 'Alice', wiki_content: '# Alice' }],
    arrows: [],
  };
  let releaseGraphStore;
  const persistedWikis = [];
  const backendClient = {
    async fetchConceptTemplates() { return { concept_types: [] }; },
    async fetchGraph() { return graph; },
    persistGraph() { return new Promise((resolve) => { releaseGraphStore = resolve; }); },
    async persistWiki(_kbSlug, wikis) { persistedWikis.push(...wikis); },
  };
  const extension = createTypeDBSyncExtension({ backendClient, logError: () => {} });

  const firstLoad = new Y.Doc();
  await extension.onLoadDocument({ document: firstLoad, documentName: 'kb-music' });
  const staleClientState = Y.encodeStateAsUpdate(firstLoad);
  firstLoad.destroy();

  const document = new Y.Doc();
  document.getConnections = () => [];
  await extension.onLoadDocument({ document, documentName: 'kb-music' });
  document.transact(() => {
    document.getMap('entities').set('concept-1', { concept_uuid: 'concept-1', label: 'Alice edited' });
  }, { source: 'connection', connection: {} });
  markdownToYDoc('# Edited wiki', document, 'wiki-root-concept-1');
  const store = extension.onStoreDocument({ document, documentName: 'kb-music' });
  await nextTurn();

  Y.applyUpdate(document, staleClientState, { source: 'connection', connection: {} });
  await nextTurn();
  releaseGraphStore();
  await store;

  assert.equal(document.__discardOnDestroy, true);
  assert.deepEqual(persistedWikis, []);
  document.destroy();
});

test('graph population indexes every concept uuid exactly once and reports the repeats', () => {
  const document = new Y.Doc();
  const result = populateYDocFromGraph(document, [
    { concept_uuid: 'concept-1', label: 'Alice' },
    { concept_uuid: 'concept-1', label: 'Alice (repeated row)' },
    { concept_uuid: 'concept-2', label: 'Bob' },
  ], []);

  assert.deepEqual(result, { duplicateConcepts: 1 });
  assert.deepEqual(document.getArray('entityIds').toArray(), ['concept-1', 'concept-2']);
  assert.equal(document.getMap('entities').get('concept-1').label, 'Alice');
  document.destroy();
});

test('Yjs population normalizes legacy records before exposing exact IDs', () => {
  const document = new Y.Doc();
  const legacyConcepts = [{
    concept_uuid: 'legacy-concept',
    type_name: 'person',
    label: 'Legacy concept',
  }];
  const legacyArrows = [{
    arrow_uuid: 'legacy-arrow',
    source_concept_uuid: 'legacy-concept',
    target_concept_uuid: 'other-concept',
  }];
  assert.equal(Object.hasOwn(legacyConcepts[0], 'is_unplaced'), false);
  assert.equal(Object.hasOwn(legacyArrows[0], 'flipped_direction'), false);

  populateYDocFromGraph(document, legacyConcepts, legacyArrows);

  const entities = [...document.getMap('entities').entries()];
  const arrows = [...document.getMap('edges').entries()];
  assert.equal(entities.length, 1);
  assert.equal(arrows.length, 1);
  assert.equal(entities[0][0], 'legacy-concept');
  assert.equal(entities[0][1].is_unplaced, false);
  assert.equal(arrows[0][0], 'legacy-arrow');
  assert.equal(arrows[0][1].source_concept_uuid, 'legacy-concept');
  assert.equal(arrows[0][1].target_concept_uuid, 'other-concept');
  assert.equal(arrows[0][1].flipped_direction, false);
  document.destroy();
});

test('TypeDB extension serializes overlapping stores per document', async () => {
  const document = new Y.Doc();
  document.__lastPersistedGraphFingerprint = graphFingerprint({ concepts: [], arrows: [] });
  const pending = [];
  const persisted = [];
  const backendClient = {
    async fetchConceptTemplates() { return { concept_types: [] }; },
    async fetchGraph() { return { concepts: [], arrows: [] }; },
    persistGraph(_kbSlug, graph) {
      persisted.push(graph);
      return new Promise((resolve) => pending.push(resolve));
    },
    async persistWiki() {},
  };
  const extension = createTypeDBSyncExtension({ backendClient });

  document.getMap('entities').set('one', { concept_uuid: 'one', label: 'One' });
  document.getArray('entityIds').push(['one']);
  const firstStore = extension.onStoreDocument({ document, documentName: 'kb-music' });
  await nextTurn();

  document.getMap('entities').set('two', { concept_uuid: 'two', label: 'Two' });
  document.getArray('entityIds').push(['two']);
  const secondStore = extension.onStoreDocument({ document, documentName: 'kb-music' });
  await nextTurn();
  assert.equal(persisted.length, 1);

  pending[0]();
  await firstStore;
  await nextTurn();
  assert.equal(persisted.length, 2);
  assert.equal(persisted[1].concepts.length, 2);
  pending[1]();
  await secondStore;
  document.destroy();
});

test('TypeDB extension retries a graph after a persistence error', async () => {
  const document = new Y.Doc();
  const emptyFingerprint = graphFingerprint({ concepts: [], arrows: [] });
  document.__lastPersistedGraphFingerprint = emptyFingerprint;
  document.getMap('entities').set('one', { concept_uuid: 'one', label: 'One' });
  document.getArray('entityIds').push(['one']);
  let attempts = 0;
  const backendClient = {
    async fetchConceptTemplates() { return { concept_types: [] }; },
    async fetchGraph() { return { concepts: [], arrows: [] }; },
    async persistGraph() {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('temporary failure');
      }
    },
    async persistWiki() {},
  };
  const errors = [];
  const extension = createTypeDBSyncExtension({
    backendClient,
    logError: (message) => errors.push(message),
  });

  await assert.rejects(
    extension.onStoreDocument({ document, documentName: 'kb-music' }),
    /temporary failure/,
  );
  assert.match(errors[0], /temporary failure/);
  assert.equal(document.__lastPersistedGraphFingerprint, emptyFingerprint);
  await extension.onStoreDocument({ document, documentName: 'kb-music' });
  assert.equal(attempts, 2);
  assert.notEqual(document.__lastPersistedGraphFingerprint, emptyFingerprint);
  document.destroy();
});

test('TypeDB extension keeps a wiki root dirty when its persistence fails', async () => {
  const document = new Y.Doc();
  document.__lastPersistedGraphFingerprint = graphFingerprint({ concepts: [], arrows: [] });
  document.__dirtyWikiRootVersions = new Map([['one', 1]]);
  document.getMap('wikis').set('one', 'registered');
  markdownToYDoc('# Changed wiki', document, 'wiki-root-one');
  const backendClient = {
    async fetchConceptTemplates() { return { concept_types: [] }; },
    async fetchGraph() { return { concepts: [], arrows: [] }; },
    async persistGraph() {},
    async persistWiki() { throw new Error('wiki persistence failed'); },
  };
  const errors = [];
  const extension = createTypeDBSyncExtension({
    backendClient,
    logError: (message) => errors.push(message),
  });

  await assert.rejects(
    extension.onStoreDocument({ document, documentName: 'kb-music' }),
    /wiki persistence failed/,
  );
  assert.match(errors[0], /wiki persistence failed/);
  assert.equal(document.__dirtyWikiRootVersions.get('one'), 1);
  document.destroy();
});
