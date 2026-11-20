import test from 'node:test';
import assert from 'node:assert/strict';
import { createAcceptanceOperation } from '../src/acceptance-operation.js';
import * as Y from 'yjs';
import { createTypeDBSyncExtension } from '../src/extensions/typedb-sync.js';
import { setGraphField } from '../src/graph-records.js';
import { graphSchema, schemaBackend } from './graph-fixtures.js';

test('acceptance captures synchronously and returns its receipt despite later edits', async () => {
  const document = { revision: 1 };
  let captured;
  let release;
  const committed = new Promise((resolve) => { release = resolve; });
  const operation = createAcceptanceOperation({ acceptDocumentChanges: (_name, current) => {
    captured = current.revision;
    return committed;
  } });
  const acceptance = operation({ documentName: 'kb-music', document });
  document.revision = 2;
  release({ accepted_sequence: 4, applied_sequence: 1 });
  assert.equal(captured, 1);
  assert.deepEqual(await acceptance, { accepted_sequence: 4, applied_sequence: 1 });
});

test('deadline rejects an unconfirmed barrier without cancelling the underlying durable append', async () => {
  let expire;
  let release;
  let durable = false;
  const append = new Promise((resolve) => { release = () => { durable = true; resolve({ accepted_sequence: 1 }); }; });
  const operation = createAcceptanceOperation({ acceptDocumentChanges: () => append,
    setTimer: (callback) => { expire = callback; return 'timer'; }, clearTimer: () => {} });
  const pending = operation({ documentName: 'kb-music', document: {} });
  expire();
  await assert.rejects(pending, (error) => error.code === 'TIMEOUT');
  assert.equal(durable, false);
  release();
  assert.deepEqual(await append, { accepted_sequence: 1 });
});

test('a timed-out real capture never acknowledges a later field value', async () => {
  const waiting = Promise.withResolvers();
  const batches = [];
  let expire;
  const checkpoint = { kb_id: 'kb', data_epoch: 'epoch', applied_sequence: 0, applied_batch_id: null };
  const extension = createTypeDBSyncExtension({ backendClient: schemaBackend, journalCoordinator: {
    async recover() { return { concepts: [{ concept_uuid: 'one', type_name: 'person', label: 'Before' }], arrows: [], checkpoint, accepted_sequence: 0 }; },
    async accept(_slug, _base, changes) {
      batches.push(structuredClone(changes));
      await waiting.promise;
      return { accepted_sequence: batches.length, applied_sequence: 0 };
    },
  } });
  const document = new Y.Doc();
  try {
    await extension.onLoadDocument({ document, documentName: 'kb-music' });
    const entity = document.getMap('entities').get('one');
    setGraphField(entity, 'label', 'Captured', graphSchema);
    const operation = createAcceptanceOperation({ acceptDocumentChanges: extension.acceptDocumentChanges,
      setTimer: (callback) => { expire = callback; return 'timer'; }, clearTimer: () => {} });
    const pending = operation({ documentName: 'kb-music', document });
    setGraphField(entity, 'label', 'Later', graphSchema);
    expire();
    await assert.rejects(pending, (error) => error.code === 'TIMEOUT');
    waiting.resolve();
    await document.__acceptPromise;
    await extension.acceptDocumentChanges('kb-music', document);
    assert.deepEqual(batches[0].concepts, [{ concept_uuid: 'one', label: 'Captured' }]);
    assert.deepEqual(batches[1].concepts, [{ concept_uuid: 'one', label: 'Later' }]);
  } finally { document.destroy(); }
});
