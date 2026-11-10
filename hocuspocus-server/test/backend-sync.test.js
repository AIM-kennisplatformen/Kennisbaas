import test from 'node:test';
import assert from 'node:assert/strict';
import { Document, Hocuspocus } from '@hocuspocus/server';
import * as Y from 'yjs';
import { createBackendClient } from '../src/backend-client.js';
import { yDocToMarkdown } from '../src/lexical/wiki-serializer.js';
import { createTypeDBSyncExtension, populateYDocFromGraph } from '../src/extensions/typedb-sync.js';
import { readGraphRecord } from '../src/graph-records.js';
import { graphSchema, schemaBackend, entityRecord } from './graph-fixtures.js';

const checkpoint = { kb_id: 'immutable-kb', data_epoch: 'epoch', applied_sequence: 0, applied_batch_id: null };
const backendClient = schemaBackend;
function extensionFor(graph, options = {}) {
  return createTypeDBSyncExtension({
    backendClient, logError: () => {}, ...options,
    journalCoordinator: {
      async recover() { return { ...graph, checkpoint, accepted_sequence: 0 }; },
      async accept() { return { kb_id: checkpoint.kb_id, data_epoch: checkpoint.data_epoch, accepted_sequence: 1, applied_sequence: 0, batch_id: 'batch', accepted_at: '2026-10-08T12:00:00.000Z' }; },
      ...options.journalCoordinator,
    },
  });
}

test('backend client preserves one-read checkpoints and posts only delta batches with service authentication', async () => {
  const requests = [];
  const batch = {
    format_version: 1, kb_id: checkpoint.kb_id, data_epoch: checkpoint.data_epoch, sequence: 1, batch_id: 'batch',
    concepts: [{ concept_uuid: 'one', position_x: 42 }], arrows: [], wikis: [], deleted_concepts: [], deleted_arrows: [],
  };
  const client = createBackendClient({ backendUrl: 'http://backend.test/', serviceToken: 'secret', fetchImpl: async (url, options) => {
    requests.push({ url, options });
    return new Response(JSON.stringify(requests.length === 1 ? { concepts: [], arrows: [], checkpoint } : { checkpoint: { ...checkpoint, applied_sequence: 1 }, timings: { commit_ms: 1 } }));
  } });
  assert.deepEqual((await client.fetchGraph('music/live')).checkpoint, checkpoint);
  assert.equal((await client.applyDelta('music', batch)).checkpoint.applied_sequence, 1);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].url, 'http://backend.test/internal/knowledgebases/music%2Flive/graph');
  assert.equal(requests[1].url, 'http://backend.test/internal/knowledgebases/music/delta');
  assert.equal(requests[1].options.method, 'POST');
  assert.deepEqual(JSON.parse(requests[1].options.body), batch);
  assert.equal(requests[1].options.headers.Authorization, 'Bearer secret');
});

test('backend failures redact credentials rather than exposing service bearer values', async () => {
  const client = createBackendClient({ backendUrl: 'http://backend.test', serviceToken: 'service-secret',
    fetchImpl: async () => new Response(JSON.stringify({ detail: 'missing', token: 'service-secret' }), { status: 404 }) });
  await assert.rejects(client.fetchGraph('missing'), (error) => {
    assert.match(error.message, /HTTP 404/);
    assert.doesNotMatch(error.message, /service-secret/);
    return true;
  });
});

test('malformed backend graph data is rejected rather than normalized into seedable emptiness', async () => {
  const client = createBackendClient({ backendUrl: 'http://backend.test', serviceToken: 'secret',
    fetchImpl: async () => new Response(JSON.stringify({ concepts: null, arrows: [], checkpoint })) });
  await assert.rejects(client.fetchGraph('music'), /concepts and arrows arrays/);
});

test('room load uses recovered semantic values and deduplicates matching graph and wiki rows', async () => {
  const errors = [];
  const extension = extensionFor({ concepts: [
    { concept_uuid: 'one', type_name: 'person', label: 'Accepted', wiki_content: '# Accepted wiki' },
    { concept_uuid: 'one', type_name: 'person', label: 'Duplicate', wiki_content: '# Duplicate wiki' },
  ], arrows: [] }, { logError: (message) => errors.push(message) });
  const document = new Y.Doc();
  await extension.onLoadDocument({ document, documentName: 'kb-music' });
  assert.deepEqual(document.getArray('entityIds').toArray(), ['one']);
  assert.equal(readGraphRecord(document.getMap('entities').get('one')).label, 'Accepted');
  assert.equal(yDocToMarkdown(document, 'wiki-root-one'), '# Accepted wiki');
  assert.equal(errors.length, 1);
  document.destroy();
});

test('unreadable recovery never serves an empty graph or overwrites durable values', async () => {
  let accepted = false;
  const extension = extensionFor({ concepts: [], arrows: [] }, { journalCoordinator: {
    async recover() { throw new Error('Graph unavailable'); },
    async accept() { accepted = true; },
  } });
  const document = new Y.Doc();
  const closed = [];
  document.getConnections = () => [{ close: (event) => closed.push(event) }];
  await extension.onLoadDocument({ document, documentName: 'kb-music' });
  await new Promise((resolve) => setImmediate(resolve));
  await extension.onStoreDocument({ document, documentName: 'kb-music' });
  assert.equal(accepted, false);
  assert.equal(document.__graphLoadFailed, true);
  assert.deepEqual(closed, [{ code: 4205, reason: 'GRAPH_DATA_UNAVAILABLE' }]);
  document.destroy();
});

test('v4 store runner retains a failed room and retries its captured changes', async () => {
  let attempts = 0;
  const capturedChanges = [];
  const extension = extensionFor({ concepts: [], arrows: [] }, { journalCoordinator: {
    async accept(_slug, _checkpoint, changes) {
      capturedChanges.push(structuredClone(changes));
      attempts += 1;
      if (attempts === 1) throw new Error('Journal unavailable');
      return { ...checkpoint, accepted_sequence: 1, batch_id: 'batch', accepted_at: '2026-10-08T12:00:00.000Z' };
    },
  } });
  const instance = new Hocuspocus({ extensions: [extension], debounce: 0, maxDebounce: 0 });
  const document = new Document('kb-music');
  await extension.onLoadDocument({ document, documentName: document.name });
  document.isLoading = false;
  instance.documents.set(document.name, document);
  document.getMap('entities').set('one', entityRecord({ concept_uuid: 'one', label: 'One' }));
  const payload = { document, documentName: document.name, clientsCount: 1, instance, lastContext: {}, lastTransactionOrigin: { source: 'connection', connection: {} } };
  const previousError = console.error;
  console.error = () => {};
  try {
    await instance.storeDocumentHooks(document, payload, true);
    assert.equal(instance.documents.get(document.name), document);
    assert.equal(document.__storeFailed, true);
    assert.equal(capturedChanges[0].concepts[0].concept_uuid, 'one');
    assert.equal(capturedChanges[0].concepts[0].label, 'One');
    assert.equal(capturedChanges[0].concepts[0].type_name, 'person');
    await instance.storeDocumentHooks(document, payload, true);
    assert.equal(attempts, 2);
    assert.deepEqual(capturedChanges[1].concepts, capturedChanges[0].concepts);
    assert.equal(document.__storeFailed, false);
    await extension.acceptDocumentChanges(document.name, document);
    assert.deepEqual(capturedChanges[2], { format_version: 3, concepts: [], arrows: [], wikis: [], deleted_concepts: [], deleted_arrows: [], inputs: [] });
  } finally {
    console.error = previousError;
    instance.documents.delete(document.name);
    document.destroy();
  }
});

test('population indexes each UUID once and normalizes rendering fields', () => {
  const document = new Y.Doc();
  document.__graphSchema = graphSchema;
  const result = populateYDocFromGraph(document, [{ concept_uuid: 'one', type_name: 'person', label: 'First' }, { concept_uuid: 'one', type_name: 'person', label: 'Duplicate' }], [{ arrow_uuid: 'edge', type_name: 'generic_arrow', source_concept_uuid: 'one', target_concept_uuid: 'one' }]);
  assert.deepEqual(result, { duplicateConcepts: 1 });
  assert.deepEqual(document.getArray('entityIds').toArray(), ['one']);
  assert.equal(document.getMap('entities').get('one').get('is_unplaced'), false);
  assert.equal(document.getMap('edges').get('edge').get('flipped_direction'), false);
  document.destroy();
});

test('schema catalogue is required and a failed schema load cannot initialize or persist a room', async () => {
  let recovered = false;
  let accepted = false;
  const extension = extensionFor({ concepts: [], arrows: [] }, {
    backendClient: { async fetchConceptTemplates() { throw new Error('Schema unavailable'); } },
    journalCoordinator: {
      async recover() { recovered = true; },
      async accept() { accepted = true; },
    },
  });
  const document = new Y.Doc();
  try {
    await extension.onLoadDocument({ document, documentName: 'kb-music' });
    await extension.onStoreDocument({ document, documentName: 'kb-music' });
    assert.equal(document.__graphLoadFailed, true);
    assert.equal(recovered, false);
    assert.equal(accepted, false);
    assert.throws(() => populateYDocFromGraph(document, [], []), /schema is required/i);
  } finally { document.destroy(); }
});

test('an empty recovered graph still requires complete structural schema metadata', async () => {
  let recovered = false;
  const document = new Y.Doc();
  const extension = extensionFor({ concepts: [], arrows: [] }, {
    backendClient: { async fetchConceptTemplates() { return { ...graphSchema, base_attributes: [] }; } },
    journalCoordinator: { async recover() { recovered = true; return { concepts: [], arrows: [], checkpoint, accepted_sequence: 0 }; } },
  });
  try {
    await extension.onLoadDocument({ document, documentName: 'kb-music' });
    assert.equal(document.__graphLoadFailed, true);
    assert.equal(recovered, false);
  } finally { document.destroy(); }
});

test('one full schema response supplies both structural mapping and templates across room loads', async () => {
  let fetched = 0;
  const client = { async fetchConceptTemplates() { fetched += 1; return graphSchema; } };
  const graph = { concepts: [{ concept_uuid: 'one', type_name: 'person', label: 'Template', wiki_content: '# Biography template', birth_year: 1950 }], arrows: [] };
  const extension = extensionFor(graph, { backendClient: client });
  const first = new Y.Doc();
  const second = new Y.Doc();
  try {
    await extension.onLoadDocument({ document: first, documentName: 'kb-music' });
    await extension.onLoadDocument({ document: second, documentName: 'kb-music' });
    assert.equal(fetched, 1);
    assert.equal(first.__graphSchema, graphSchema);
    assert.equal(second.getMap('entities').get('one').get('typed').get('birth_year'), 1950);
    assert.equal(second.getMap('entities').get('one').get('has_wiki'), false);
    assert.equal(second.__contentRevision, 0);
  } finally { first.destroy(); second.destroy(); }
});

test('recovery omits source-only null tombstones and rejects unknown stored non-null attributes', async () => {
  const valid = new Y.Doc();
  const invalid = new Y.Doc();
  try {
    await extensionFor({ concepts: [{ concept_uuid: 'one', type_name: 'band', label: 'Band', formed_year: 1980, birth_year: null }], arrows: [] })
      .onLoadDocument({ document: valid, documentName: 'kb-music' });
    assert.equal(valid.__graphLoadFailed, undefined);
    assert.equal(valid.getMap('entities').get('one').get('typed').has('birth_year'), false);
    await extensionFor({ concepts: [{ concept_uuid: 'one', type_name: 'band', label: 'Band', birth_year: 1950 }], arrows: [] })
      .onLoadDocument({ document: invalid, documentName: 'kb-music' });
    assert.equal(invalid.__graphLoadFailed, true);
  } finally { valid.destroy(); invalid.destroy(); }
});

test('seed-origin population uses nested builders and captures full creations while hydration stays clean', async () => {
  const document = new Y.Doc();
  const batches = [];
  const extension = extensionFor({ concepts: [], arrows: [] }, { journalCoordinator: {
    async accept(_slug, _checkpoint, changes) { batches.push(changes); return { accepted_sequence: batches.length }; },
  } });
  try {
    await extension.onLoadDocument({ document, documentName: 'kb-music' });
    populateYDocFromGraph(document, [{ concept_uuid: 'seed', type_name: 'person', label: 'Seed', birth_year: 1950 }], [], null, 'typedb:seed');
    assert.ok(document.getMap('entities').get('seed') instanceof Y.Map);
    assert.equal(document.getMap('entities').get('seed').get('typed').get('birth_year'), 1950);
    await extension.acceptDocumentChanges('kb-music', document);
    assert.equal(batches[0].concepts[0].type_name, 'person');
    assert.equal(batches[0].concepts[0].label, 'Seed');
    assert.equal(batches[0].concepts[0].birth_year, 1950);
    assert.equal(document.__contentRevision, 1);
  } finally { document.destroy(); }
});

test('wiki projection updates derived metadata in place without clobbering user fields or dirtying graph content', { timeout: 5_000 }, async () => {
  const document = new Y.Doc();
  try {
    const extension = extensionFor({ concepts: [{ concept_uuid: 'one', type_name: 'person', label: 'Before' }], arrows: [] });
    await extension.onLoadDocument({ document, documentName: 'kb-music' });
    const entity = document.getMap('entities').get('one');
    entity.set('label', 'Edited');
    const { markdownToYDoc } = await import('../src/lexical/wiki-serializer.js');
    const projected = new Promise((resolve) => {
      entity.observe((event) => {
        if (event.keysChanged.has('has_wiki') && entity.get('has_wiki')) resolve();
      });
    });
    markdownToYDoc('# Authored', document, 'wiki-root-one');
    const revision = document.__contentRevision;
    await projected;
    assert.equal(document.getMap('entities').get('one'), entity);
    assert.equal(entity.get('label'), 'Edited');
    assert.equal(entity.get('has_wiki'), true);
    assert.equal(document.__contentRevision, revision);
  } finally { document.destroy(); }
});

for (const status of [409, 503]) {
  test(`backend startup negotiates lifecycle capture and classifies HTTP ${status}`, async () => {
    const client = createBackendClient({ backendUrl: 'http://backend.test', serviceToken: 'startup-secret',
      fetchImpl: async (url, options) => {
        const requested = new URL(url);
        assert.equal(requested.pathname, '/internal/knowledgebases/music%2Flive/startup-status');
        assert.equal(requested.searchParams.get('activity_capture_format'), '4');
        assert.equal(options.headers.Authorization, 'Bearer startup-secret');
        return new Response(JSON.stringify({ detail: { errorCode: 'ACTIVITY_BACKEND_INCOMPATIBLE' }, token: 'startup-secret' }), { status });
      },
    });
    await assert.rejects(client.inspectStartup('music/live'), (error) => {
      assert.equal(error.code, status === 409 ? 'ACTIVITY_BACKEND_INCOMPATIBLE' : undefined);
      assert.doesNotMatch(error.message, /startup-secret/);
      return true;
    });
  });
}
