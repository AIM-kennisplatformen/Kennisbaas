import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createJournalCoordinator } from '../src/journal-coordinator.js';

const checkpoint = { kb_id: 'kb-id', data_epoch: 'epoch-1', applied_sequence: 0, applied_batch_id: null };
const change = (value) => ({ concepts: [{ concept_uuid: 'a', position_x: value }], arrows: [], wikis: [], deleted_concepts: [], deleted_arrows: [] });
const backupOwner = '11111111-1111-4111-8111-111111111111';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'kb-journal-hold-'));
  const applied = [];
  const backendClient = {
    fetchGraph: async () => ({ concepts: [], arrows: [], checkpoint }),
    applyDelta: async (_slug, batch) => {
      applied.push(batch.sequence);
      return { ...checkpoint, applied_sequence: batch.sequence, applied_batch_id: batch.batch_id };
    },
  };
  const journal = createJournalCoordinator({ path: join(directory, 'journal.sqlite'), backendClient, retryMs: 60_000 });
  t.after(async () => { await journal.close(); await rm(directory, { recursive: true, force: true }); });
  return { journal, applied };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 40));

test('a hold without a limit applies nothing, and a limit applies exactly through its sequence', async (t) => {
  const { journal, applied } = await fixture(t);
  const hold = journal.holdProjection('kb-id', 'epoch-1');
  await journal.accept('demand', checkpoint, change(1));
  const barrier = await journal.accept('demand', checkpoint, change(2));
  await settle();
  assert.deepEqual(applied, []);
  hold.limit(barrier.accepted_sequence);
  const later = await journal.accept('demand', checkpoint, change(3));
  await journal.waitForApplied('kb-id', 'epoch-1', barrier.accepted_sequence);
  await settle();
  assert.deepEqual(applied, [1, 2]);
  assert.equal((await journal.status('kb-id', 'epoch-1')).applied_sequence, 2);
  hold.release();
  await journal.waitForApplied('kb-id', 'epoch-1', later.accepted_sequence);
  assert.deepEqual(applied, [1, 2, 3]);
});

test('a limit equal to the applied sequence is already satisfied and later batches wait for release', async (t) => {
  const { journal, applied } = await fixture(t);
  const first = await journal.accept('demand', checkpoint, change(1));
  await journal.waitForApplied('kb-id', 'epoch-1', first.accepted_sequence);
  const hold = journal.holdProjection('kb-id', 'epoch-1');
  hold.limit(first.accepted_sequence);
  await journal.waitForApplied('kb-id', 'epoch-1', first.accepted_sequence);
  const later = await journal.accept('demand', checkpoint, change(2));
  await settle();
  assert.deepEqual(applied, [1]);
  hold.release();
  await journal.waitForApplied('kb-id', 'epoch-1', later.accepted_sequence);
  assert.deepEqual(applied, [1, 2]);
});

test('a hold installed while a batch is projecting lets that batch finish and stops the next', async (t) => {
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const applied = [];
  const directory = await mkdtemp(join(tmpdir(), 'kb-journal-hold-'));
  const journal = createJournalCoordinator({ path: join(directory, 'journal.sqlite'), retryMs: 60_000, backendClient: {
    applyDelta: async (_slug, batch) => {
      started.resolve();
      if (batch.sequence === 1) await finish.promise;
      applied.push(batch.sequence);
      return { ...checkpoint, applied_sequence: batch.sequence, applied_batch_id: batch.batch_id };
    },
  } });
  t.after(async () => { await journal.close(); await rm(directory, { recursive: true, force: true }); });
  await journal.accept('demand', checkpoint, change(1));
  await started.promise;
  const hold = journal.holdProjection('kb-id', 'epoch-1');
  await journal.accept('demand', checkpoint, change(2));
  finish.resolve();
  await journal.waitForApplied('kb-id', 'epoch-1', 1);
  await settle();
  assert.deepEqual(applied, [1]);
  hold.limit(2);
  await journal.waitForApplied('kb-id', 'epoch-1', 2);
  assert.deepEqual(applied, [1, 2]);
  hold.release();
});

test('a second hold on the same stream is refused while the first is active and allowed after release', async (t) => {
  const { journal } = await fixture(t);
  const hold = journal.holdProjection('kb-id', 'epoch-1');
  assert.throws(() => journal.holdProjection('kb-id', 'epoch-1'), { code: 'PUBLISH_BLOCKED' });
  const other = journal.holdProjection('kb-id', 'epoch-2');
  other.release();
  hold.release();
  journal.holdProjection('kb-id', 'epoch-1').release();
});

test('holds are refused while backup or stream maintenance owns the journal', async (t) => {
  const { journal } = await fixture(t);
  await journal.acquireBackup(backupOwner);
  assert.throws(() => journal.holdProjection('kb-id', 'epoch-1'), { code: 'PUBLISH_BLOCKED' });
  await journal.releaseBackup(backupOwner);
  await journal.acquire('demand', 'kb-id', 'stream-owner');
  assert.throws(() => journal.holdProjection('kb-id', 'epoch-1'), { code: 'PUBLISH_BLOCKED' });
  journal.holdProjection('other-kb', 'epoch-1').release();
  await journal.release('kb-id', 'stream-owner', 'demand');
  journal.holdProjection('kb-id', 'epoch-1').release();
});

test('backup acquisition cancels an unlimited hold instead of waiting for it, and the drain completes', async (t) => {
  const { journal, applied } = await fixture(t);
  const hold = journal.holdProjection('kb-id', 'epoch-1');
  await journal.accept('demand', checkpoint, change(1));
  let cancelled = false;
  void hold.cancelled.then(() => { cancelled = true; });
  const acquisition = journal.acquireBackup(backupOwner, { timeoutMs: 5_000 });
  assert.deepEqual(await acquisition, { ownership_id: backupOwner });
  assert.equal(cancelled, true);
  assert.deepEqual(applied, [1]);
  hold.limit(5);
  hold.release();
  await journal.releaseBackup(backupOwner);
});

test('stream maintenance acquisition cancels the hold on that knowledgebase only', async (t) => {
  const { journal } = await fixture(t);
  const mine = journal.holdProjection('kb-id', 'epoch-1');
  const other = journal.holdProjection('other-kb', 'epoch-1');
  let mineCancelled = false;
  let otherCancelled = false;
  void mine.cancelled.then(() => { mineCancelled = true; });
  void other.cancelled.then(() => { otherCancelled = true; });
  await journal.acquire('demand', 'kb-id', 'stream-owner');
  await settle();
  assert.equal(mineCancelled, true);
  assert.equal(otherCancelled, false);
  other.release();
  await journal.release('kb-id', 'stream-owner', 'demand');
});

test('closing the journal cancels active holds', async (t) => {
  const { journal } = await fixture(t);
  const hold = journal.holdProjection('kb-id', 'epoch-1');
  const cancelled = hold.cancelled;
  await journal.close();
  await cancelled;
  assert.throws(() => journal.holdProjection('kb-id', 'epoch-1'), { code: 'PUBLISH_BLOCKED' });
});
