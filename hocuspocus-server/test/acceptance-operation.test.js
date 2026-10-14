import test from 'node:test';
import assert from 'node:assert/strict';
import { createAcceptanceOperation } from '../src/acceptance-operation.js';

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
