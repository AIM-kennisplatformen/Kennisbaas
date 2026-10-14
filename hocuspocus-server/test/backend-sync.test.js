import test from 'node:test';
import assert from 'node:assert/strict';
import { Document, Hocuspocus } from '@hocuspocus/server';
import * as Y from 'yjs';
import { createBackendClient } from '../src/backend-client.js';
import { yDocToMarkdown } from '../src/lexical/wiki-serializer.js';
import { createTypeDBSyncExtension, populateYDocFromGraph } from '../src/extensions/typedb-sync.js';

const checkpoint = { kb_id: 'immutable-kb', data_epoch: 'epoch', applied_sequence: 0, applied_batch_id: null };
const backendClient = { async fetchConceptTemplates() { return { concept_types: [] }; } };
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

test('room load uses recovered semantic values and deduplicates matching graph and wiki rows', async () => {
  const errors = [];
  const extension = extensionFor({ concepts: [
    { concept_uuid: 'one', label: 'Accepted', wiki_content: '# Accepted wiki' },
    { concept_uuid: 'one', label: 'Duplicate', wiki_content: '# Duplicate wiki' },
  ], arrows: [] }, { logError: (message) => errors.push(message) });
  const document = new Y.Doc();
  await extension.onLoadDocument({ document, documentName: 'kb-music' });
  assert.deepEqual(document.getArray('entityIds').toArray(), ['one']);
  assert.equal(document.getMap('entities').get('one').label, 'Accepted');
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
  document.getMap('entities').set('one', { concept_uuid: 'one', label: 'One' });
  const payload = { document, documentName: document.name, clientsCount: 1, instance, lastContext: {}, lastTransactionOrigin: { source: 'connection', connection: {} } };
  const previousError = console.error;
  console.error = () => {};
  try {
    await instance.storeDocumentHooks(document, payload, true);
    assert.equal(instance.documents.get(document.name), document);
    assert.equal(document.__storeFailed, true);
    assert.deepEqual(capturedChanges[0].concepts, [{ concept_uuid: 'one', label: 'One' }]);
    await instance.storeDocumentHooks(document, payload, true);
    assert.equal(attempts, 2);
    assert.deepEqual(capturedChanges[1].concepts, [{ concept_uuid: 'one', label: 'One' }]);
    assert.equal(document.__storeFailed, false);
    await extension.acceptDocumentChanges(document.name, document);
    assert.deepEqual(capturedChanges[2], { concepts: [], arrows: [], wikis: [], deleted_concepts: [], deleted_arrows: [] });
  } finally {
    console.error = previousError;
    instance.documents.delete(document.name);
    document.destroy();
  }
});

test('population indexes each UUID once and normalizes legacy rendering fields', () => {
  const document = new Y.Doc();
  const result = populateYDocFromGraph(document, [{ concept_uuid: 'one', label: 'First' }, { concept_uuid: 'one', label: 'Duplicate' }], [{ arrow_uuid: 'edge', source_concept_uuid: 'one', target_concept_uuid: 'one' }]);
  assert.deepEqual(result, { duplicateConcepts: 1 });
  assert.deepEqual(document.getArray('entityIds').toArray(), ['one']);
  assert.equal(document.getMap('entities').get('one').is_unplaced, false);
  assert.equal(document.getMap('edges').get('edge').flipped_direction, false);
  document.destroy();
});
