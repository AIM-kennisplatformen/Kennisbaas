import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { createJournalCoordinator } from '../src/journal-coordinator.js';
import * as Y from 'yjs';
import { Connection, Document, OutgoingMessage } from '@hocuspocus/server';
import { createTypeDBSyncExtension, captureDocumentChanges } from '../src/extensions/typedb-sync.js';
import { readGraphRecord, setGraphField, setGraphPosition, replaceGraphType } from '../src/graph-records.js';
import { graphSchema } from './graph-fixtures.js';
import { markdownToYDoc, yDocToMarkdown } from '../src/lexical/wiki-serializer.js';

const checkpoint = { kb_id: 'kb-id', data_epoch: 'epoch-1', applied_sequence: 0, applied_batch_id: null };
const coordinate = { concepts: [{ concept_uuid: 'a', position_x: 42 }], arrows: [], wikis: [], deleted_concepts: [], deleted_arrows: [] };

async function fixture(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'kb-journal-'));
  const path = join(directory, 'journal.sqlite');
  const clients = [];
  t.after(async () => {
    await Promise.all(clients.map((client) => client.close()));
    await rm(directory, { recursive: true, force: true });
  });
  const backendClient = {
    fetchGraph: async () => ({ concepts: [{ concept_uuid: 'a', label: 'Original', position_x: 1 }], arrows: [], checkpoint }),
    applyDelta: async () => { throw new Error('TypeDB unavailable'); },
    ...options.backendClient,
  };
  const open = () => {
    const client = createJournalCoordinator({ path, retryMs: 60_000, ...options, backendClient });
    clients.push(client);
    return client;
  };
  return { open, path };
}

test('accepted values recover from the same journal when projection never committed', async (t) => {
  const { open } = await fixture(t);
  const first = open();
  const accepted = await first.accept('demand', checkpoint, {
    ...coordinate,
    wikis: [{ concept_uuid: 'a', wiki_content: '' }],
  });
  assert.equal(accepted.accepted_sequence, 1);
  assert.equal(accepted.applied_sequence, 0);
  await first.close();
  const restarted = open();
  const restored = await restarted.recover('demand');
  assert.deepEqual(restored.concepts, [{ concept_uuid: 'a', label: 'Original', position_x: 42, wiki_content: '' }]);
  assert.equal(restored.accepted_sequence, 1);
});

test('stable batch retry deduplicates and a deletion survives reopening', async (t) => {
  const { open } = await fixture(t);
  const journal = open();
  const changes = { ...coordinate, concepts: [], deleted_concepts: ['a'], batch_id: 'delete-a' };
  const receipt = await journal.accept('demand', checkpoint, changes);
  const retry = await journal.accept('demand', checkpoint, changes);
  assert.equal(receipt.accepted_sequence, 1);
  assert.equal(retry.accepted_sequence, 1);
  assert.deepEqual((await journal.recover('demand')).concepts, []);
  await journal.close();
  const restarted = open();
  const restored = await restarted.recover('demand');
  assert.deepEqual(restored.concepts, []);
  assert.equal(restored.accepted_sequence, 1);
  const restartedRetry = await restarted.accept('demand', checkpoint, changes);
  assert.equal(restartedRetry.accepted_sequence, 1);
  assert.equal(restartedRetry.batch_id, receipt.batch_id);
  assert.deepEqual((await restarted.recover('demand')).concepts, []);
});

test('no-op acceptance allocates no sequence and immutable batch retry rejects conflicting values', async (t) => {
  const { open } = await fixture(t);
  const journal = open();
  const empty = { concepts: [], arrows: [], wikis: [], deleted_concepts: [], deleted_arrows: [] };
  assert.equal((await journal.accept('demand', checkpoint, empty)).accepted_sequence, 0);
  await journal.accept('demand', checkpoint, { ...coordinate, batch_id: 'stable' });
  await assert.rejects(journal.accept('demand', checkpoint, {
    ...coordinate, concepts: [{ concept_uuid: 'a', position_x: 99 }], batch_id: 'stable',
  }), /conflict/i);
});

test('pending journal capacity rejects without losing the accepted tail', async (t) => {
  const { open } = await fixture(t, { maxPendingBytes: 700 });
  const journal = open();
  await journal.accept('demand', checkpoint, coordinate);
  await assert.rejects(journal.accept('demand', checkpoint, {
    ...coordinate, wikis: [{ concept_uuid: 'a', wiki_content: 'x'.repeat(1000) }],
  }), /capacity/i);
  assert.equal((await journal.status('kb-id', 'epoch-1')).accepted_sequence, 1);
  assert.equal((await journal.recover('demand')).concepts[0].position_x, 42);
});

test('projection advances in order and never blocks independent streams', async (t) => {
  let release;
  const stalled = new Promise((resolve) => { release = resolve; });
  const applied = [];
  const { open } = await fixture(t, { backendClient: {
    applyDelta: async (slug, batch) => {
      if (slug === 'demand') await stalled;
      applied.push([slug, batch.sequence]);
      return { kb_id: batch.kb_id, data_epoch: batch.data_epoch, applied_sequence: batch.sequence, applied_batch_id: batch.batch_id };
    },
  } });
  const journal = open();
  await journal.accept('demand', checkpoint, coordinate);
  await journal.accept('demand', checkpoint, { ...coordinate, concepts: [{ concept_uuid: 'a', position_x: 43 }] });
  const music = { ...checkpoint, kb_id: 'music-id' };
  const receipt = await journal.accept('music', music, coordinate);
  await journal.waitForApplied('music-id', 'epoch-1', receipt.accepted_sequence);
  assert.deepEqual(applied, [['music', 1]]);
  release();
  await journal.waitForApplied('kb-id', 'epoch-1', 2);
  assert.deepEqual(applied, [['music', 1], ['demand', 1], ['demand', 2]]);
});

test('in-flight append capacity rejects rather than queuing unbounded work', async (t) => {
  const { open } = await fixture(t, { maxPendingAppends: 1 });
  const journal = open();
  const first = journal.accept('demand', checkpoint, coordinate);
  await assert.rejects(journal.accept('demand', checkpoint, coordinate), /capacity/i);
  assert.equal((await first).accepted_sequence, 1);
  assert.equal((await journal.status('kb-id', 'epoch-1')).accepted_sequence, 1);
});

test('maintenance drains acceptance before granting ownership and fences edits until release', async (t) => {
  let releaseProjection;
  const projection = new Promise((resolve) => { releaseProjection = resolve; });
  let projectionStarted;
  const started = new Promise((resolve) => { projectionStarted = resolve; });
  const order = [];
  let appliedCheckpoint = checkpoint;
  const { open } = await fixture(t, { backendClient: {
    fetchGraph: async () => ({ concepts: [{ concept_uuid: 'a', label: 'Original', position_x: 42 }], arrows: [], checkpoint: appliedCheckpoint }),
    applyDelta: async (_slug, batch) => {
      order.push('projection-started');
      projectionStarted();
      await projection;
      order.push('projection-completed');
      appliedCheckpoint = { ...checkpoint, applied_sequence: batch.sequence, applied_batch_id: batch.batch_id };
      return { checkpoint: appliedCheckpoint };
    },
  } });
  const journal = open();
  const append = journal.accept('demand', checkpoint, coordinate);
  let ownershipGranted = false;
  const leasePromise = journal.acquire('demand', 'kb-id', 'draining-owner').then((lease) => {
    ownershipGranted = true;
    order.push('ownership-granted');
    return lease;
  });
  await assert.rejects(journal.accept('demand', checkpoint, coordinate), /maintenance/i);
  assert.equal((await append).accepted_sequence, 1);
  await started;
  // A worker round trip drains queued acquisition work while projection stays blocked.
  assert.equal((await journal.status('kb-id', 'epoch-1')).applied_sequence, 0);
  assert.equal(ownershipGranted, false);
  assert.deepEqual(order, ['projection-started']);
  releaseProjection();
  const lease = await leasePromise;
  assert.deepEqual(order, ['projection-started', 'projection-completed', 'ownership-granted']);
  assert.equal((await journal.status('kb-id', 'epoch-1')).applied_sequence, 1);
  await assert.rejects(journal.recover('demand'), /maintenance/i);
  await journal.release('kb-id', lease.ownership_id, 'demand');
  assert.equal((await journal.recover('demand')).accepted_sequence, 1);
});

test('an unusable journal directory never yields durable acceptance', async () => {
  const journal = createJournalCoordinator({
    backendClient: { applyDelta: async () => { throw new Error('must not apply'); } },
    path: '/dev/null/journal.sqlite',
  });
  await assert.rejects(journal.accept('demand', checkpoint, coordinate), /ENOTDIR|EEXIST/);
  await journal.close().catch(() => {});
});

test('SIGKILL immediately after a receipt preserves the journal WAL and accepted values', async (t) => {
  const { open, path } = await fixture(t);
  const moduleUrl = new URL('../src/journal-coordinator.js', import.meta.url).href;
  const child = spawn(process.execPath, ['--eval', `
    (async () => {
      const { createJournalCoordinator } = await import(${JSON.stringify(moduleUrl)});
      const journal = createJournalCoordinator({
        path: ${JSON.stringify(path)},
        backendClient: { applyDelta: () => new Promise(() => {}) },
      });
      const receipt = await journal.accept('demand', ${JSON.stringify(checkpoint)}, ${JSON.stringify(coordinate)});
      process.stdout.write(JSON.stringify(receipt) + '\\n');
    })().catch(error => { console.error(error); process.exit(1); });
  `], { stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => child.kill('SIGKILL'));
  const exit = once(child, 'exit');
  const receipt = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error('Child never durably accepted edit')), 5000);
    child.stdout.on('data', (data) => {
      output += data;
      if (output.includes('\n')) { clearTimeout(timer); resolve(JSON.parse(output.trim())); }
    });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Journal child exited before receipt: ${code}`)); });
  });
  assert.equal(receipt.accepted_sequence, 1);
  child.kill('SIGKILL');
  assert.deepEqual(await exit, [null, 'SIGKILL']);
  const restored = await open().recover('demand');
  assert.equal(restored.concepts[0].position_x, 42);
  assert.equal(restored.accepted_sequence, 1);
});

test('maintenance ownership survives HP restart until the backend releases the exact lease', async (t) => {
  const { open } = await fixture(t);
  const first = open();
  const lease = await first.acquire('demand', 'kb-id', 'restart-owner');
  await first.close();
  const restarted = open();
  await assert.rejects(restarted.accept('demand', checkpoint, coordinate), /maintenance/i);
  await assert.rejects(restarted.recover('demand'), /maintenance/i);
  await assert.rejects(restarted.release('kb-id', 'wrong-lease', 'demand'), /ownership/i);
  await restarted.release('kb-id', lease.ownership_id, 'demand');
  assert.equal((await restarted.accept('demand', checkpoint, coordinate)).accepted_sequence, 1);
});

test('applied payload retirement keeps immutable retry identity and the newest durable watermark', async (t) => {
  let snapshot = { concepts: [{ concept_uuid: 'a', label: 'Original', position_x: 1 }], arrows: [], checkpoint };
  const { open } = await fixture(t, { backendClient: {
    fetchGraph: async () => structuredClone(snapshot),
    applyDelta: async (_slug, batch) => {
      snapshot = { ...snapshot,
        concepts: [{ ...snapshot.concepts[0], ...batch.concepts[0] }],
        checkpoint: { ...checkpoint, applied_sequence: batch.sequence, applied_batch_id: batch.batch_id },
      };
      return { checkpoint: snapshot.checkpoint };
    },
  } });
  const journal = open();
  const firstChanges = { ...coordinate, batch_id: 'first-retired' };
  await journal.accept('demand', checkpoint, firstChanges);
  await journal.waitForApplied('kb-id', 'epoch-1', 1);
  await journal.accept('demand', checkpoint, { ...coordinate, concepts: [{ concept_uuid: 'a', position_x: 43 }] });
  await journal.waitForApplied('kb-id', 'epoch-1', 2);
  assert.equal((await journal.status('kb-id', 'epoch-1')).retired_sequence, 2);
  const retried = await journal.accept('demand', checkpoint, firstChanges);
  assert.equal(retried.accepted_sequence, 2);
  assert.equal(retried.applied_sequence, 2);
  assert.equal((await journal.recover('demand')).concepts[0].position_x, 43);
  await assert.rejects(journal.accept('demand', checkpoint, {
    ...firstChanges, concepts: [{ concept_uuid: 'a', position_x: 99 }],
  }), /conflict/i);
});

test('a delayed base snapshot pins its accepted tail until recovery copies the latest values', async (t) => {
  const captured = Promise.withResolvers();
  const releaseSnapshot = Promise.withResolvers();
  let firstRead = true;
  let snapshot = { concepts: [{ concept_uuid: 'a', label: 'Original', position_x: 1 }], arrows: [], checkpoint };
  const { open } = await fixture(t, { backendClient: {
    fetchGraph: async () => {
      const copy = structuredClone(snapshot);
      if (firstRead) {
        firstRead = false;
        captured.resolve();
        await releaseSnapshot.promise;
      }
      return copy;
    },
    applyDelta: async (_slug, batch) => {
      snapshot = { ...snapshot,
        concepts: [{ ...snapshot.concepts[0], ...batch.concepts[0] }],
        checkpoint: { ...checkpoint, applied_sequence: batch.sequence, applied_batch_id: batch.batch_id },
      };
      return { checkpoint: snapshot.checkpoint };
    },
  } });
  const journal = open();
  const recovery = journal.recover('demand');
  await captured.promise;
  await journal.accept('demand', checkpoint, coordinate);
  await journal.waitForApplied('kb-id', 'epoch-1', 1);
  assert.equal((await journal.status('kb-id', 'epoch-1')).retired_sequence, 0);
  releaseSnapshot.resolve();
  assert.equal((await recovery).concepts[0].position_x, 42);
  assert.equal((await journal.status('kb-id', 'epoch-1')).retired_sequence, 1);
});

test('version-one journals migrate without losing accepted values or immutable batch identity', async (t) => {
  const { open, path } = await fixture(t);
  const legacy = new DatabaseSync(path);
  legacy.exec(`
    CREATE TABLE journal_meta (version INTEGER NOT NULL);
    INSERT INTO journal_meta VALUES (1);
    CREATE TABLE streams (kb_id TEXT, data_epoch TEXT, slug TEXT, accepted_sequence INTEGER,
      applied_sequence INTEGER, accepted_at TEXT, PRIMARY KEY (kb_id,data_epoch));
    CREATE TABLE batches (kb_id TEXT, data_epoch TEXT, sequence INTEGER, batch_id TEXT UNIQUE,
      payload TEXT, bytes INTEGER, accepted_at TEXT, PRIMARY KEY (kb_id,data_epoch,sequence));
  `);
  const payload = JSON.stringify({ format_version: 1, kb_id: 'kb-id', data_epoch: 'epoch-1', batch_id: 'legacy',
    concepts: [{ concept_uuid: 'a', position_x: 42 }], arrows: [], wikis: [], deleted_concepts: [], deleted_arrows: [], sequence: 1 });
  legacy.prepare('INSERT INTO streams VALUES (?,?,?,?,?,?)').run('kb-id', 'epoch-1', 'demand', 1, 0, '2026-10-08T12:00:00Z');
  legacy.prepare('INSERT INTO batches VALUES (?,?,?,?,?,?,?)').run('kb-id', 'epoch-1', 1, 'legacy', payload, Buffer.byteLength(payload), '2026-10-08T12:00:00Z');
  legacy.close();
  const journal = open();
  assert.equal((await journal.recover('demand')).concepts[0].position_x, 42);
  assert.equal((await journal.accept('demand', checkpoint, { ...coordinate, batch_id: 'legacy' })).accepted_sequence, 1);
  assert.equal((await journal.status('kb-id', 'epoch-1')).retired_sequence, 0);
});

test('caller-owned acquisition can be retried after restart without unfencing the stream', async (t) => {
  const { open } = await fixture(t);
  const first = open();
  assert.deepEqual(await first.acquire('demand', 'kb-id', 'recoverable-owner'), { ownership_id: 'recoverable-owner' });
  await first.close();
  const restarted = open();
  assert.deepEqual(await restarted.leases(), [{ ownership_id: 'recoverable-owner', kb_id: 'kb-id', slug: 'demand' }]);
  assert.deepEqual(await restarted.acquire('demand', 'kb-id', 'recoverable-owner'), { ownership_id: 'recoverable-owner' });
  await assert.rejects(restarted.accept('demand', checkpoint, coordinate), /maintenance/i);
  await restarted.release('kb-id', 'recoverable-owner', 'demand');
  await restarted.release('kb-id', 'recoverable-owner', 'demand');
  await assert.rejects(restarted.acquire('demand', 'kb-id', 'recoverable-owner'), /released|cancelled/i);
  assert.equal((await restarted.accept('demand', checkpoint, coordinate)).accepted_sequence, 1);
});

test('cancelling a request before acquisition prevents a delayed request from leaving a lease', async (t) => {
  const { open } = await fixture(t);
  const first = open();
  await first.release('kb-id', 'cancelled-owner', 'demand');
  await first.close();
  const restarted = open();
  await assert.rejects(restarted.acquire('demand', 'kb-id', 'cancelled-owner'), /released|cancelled/i);
  assert.deepEqual(await restarted.leases(), []);
  assert.equal((await restarted.accept('demand', checkpoint, coordinate)).accepted_sequence, 1);
});

test('shutdown during acquisition preserves an inspectable lease instead of losing ownership', { timeout: 5_000 }, async (t) => {
  const { open } = await fixture(t, { backendClient: { applyDelta: () => new Promise(() => {}) } });
  const first = open();
  await first.accept('demand', checkpoint, coordinate);
  const acquisition = first.acquire('demand', 'kb-id', 'interrupted-owner');
  const failure = assert.rejects(acquisition);
  assert.deepEqual(await first.leases(), [{ ownership_id: 'interrupted-owner', kb_id: 'kb-id', slug: 'demand' }]);
  const shutdown = first.close();
  await assert.rejects(first.status('kb-id', 'epoch-1'));
  await shutdown;
  await failure;
  const restarted = open();
  assert.deepEqual(await restarted.leases(), [{ ownership_id: 'interrupted-owner', kb_id: 'kb-id', slug: 'demand' }]);
  await assert.rejects(restarted.recover('demand'), /maintenance/i);
  await restarted.release('kb-id', 'interrupted-owner', 'demand');
  assert.equal((await restarted.recover('demand')).concepts[0].position_x, 42);
});

test('a delayed duplicate release cannot unfence a newer maintenance operation', async (t) => {
  const { open } = await fixture(t);
  const journal = open();
  await journal.acquire('demand', 'kb-id', 'completed-owner');
  await journal.release('kb-id', 'completed-owner', 'demand');
  await journal.acquire('demand', 'kb-id', 'current-owner');
  await journal.release('kb-id', 'completed-owner', 'demand');
  assert.deepEqual(await journal.leases(), [{ ownership_id: 'current-owner', kb_id: 'kb-id', slug: 'demand' }]);
  await assert.rejects(journal.accept('demand', checkpoint, coordinate), /maintenance/i);
  await journal.release('kb-id', 'current-owner', 'demand');
  assert.equal((await journal.accept('demand', checkpoint, coordinate)).accepted_sequence, 1);
});

test('real server sparse captures survive SQLite close and reopen with clears, types, wiki and deletion', async (t) => {
  const snapshot = {
    concepts: [
      { concept_uuid: 'a', type_name: 'person', label: 'Original', description: 'Independent', position_x: 1, position_y: 2, birth_year: 1950, tags: ['old'], wiki_content: '# Original wiki' },
      { concept_uuid: 'b', type_name: 'person', label: 'Deleted', position_x: 3, position_y: 4, wiki_content: '# Deleted wiki' },
    ],
    arrows: [
      { arrow_uuid: 'kept', type_name: 'generic_arrow', source_concept_uuid: 'a', target_concept_uuid: 'a', label_forward: 'Kept', label_backward: '', flipped_direction: false, code: 'old', tags: ['old'] },
      { arrow_uuid: 'cascade', type_name: 'generic_arrow', source_concept_uuid: 'a', target_concept_uuid: 'b', label_forward: '', label_backward: '', flipped_direction: false },
    ],
    checkpoint,
  };
  const backendClient = {
    async fetchConceptTemplates() { return graphSchema; },
    async fetchGraph() { return structuredClone(snapshot); },
    async applyDelta() { throw new Error('Projection unavailable during restart proof'); },
  };
  const { open } = await fixture(t, { backendClient });
  const journal = open();
  const original = new Y.Doc();
  const restarted = new Y.Doc();
  t.after(() => { original.destroy(); restarted.destroy(); });
  const extension = createTypeDBSyncExtension({ backendClient, journalCoordinator: journal });
  await extension.onLoadDocument({ document: original, documentName: 'kb-demand' });
  assert.notEqual(original.__graphLoadFailed, true);
  const entity = original.getMap('entities').get('a');
  const arrow = original.getMap('edges').get('kept');
  original.transact(() => {
    setGraphField(entity, 'label', 'Accepted', graphSchema);
    setGraphField(entity, 'birth_year', null, graphSchema);
    setGraphField(entity, 'tags', [], graphSchema);
    setGraphPosition(entity, { x: 40, y: 50 });
    setGraphField(arrow, 'code', null, graphSchema);
    setGraphField(arrow, 'tags', [], graphSchema);
    markdownToYDoc('# Accepted wiki', original, 'wiki-root-a');
  });
  assert.equal((await extension.acceptDocumentChanges('kb-demand', original)).accepted_sequence, 1);
  original.transact(() => {
    replaceGraphType(entity, 'band', graphSchema, { formed_year: 1980 });
    markdownToYDoc('', original, 'wiki-root-a');
    original.getMap('entities').delete('b');
  });
  assert.equal((await extension.acceptDocumentChanges('kb-demand', original)).accepted_sequence, 2);
  await journal.close();

  const reopened = open();
  const recovered = await reopened.recover('demand');
  assert.equal(recovered.accepted_sequence, 2);
  assert.equal(recovered.concepts.length, 1);
  assert.deepEqual(recovered.concepts[0], {
    concept_uuid: 'a', type_name: 'band', label: 'Accepted', description: 'Independent', position_x: 40, position_y: 50,
    birth_year: null, tags: [], formed_year: 1980, wiki_content: '',
  });
  assert.deepEqual(recovered.arrows, [{
    arrow_uuid: 'kept', type_name: 'generic_arrow', source_concept_uuid: 'a', target_concept_uuid: 'a',
    label_forward: 'Kept', label_backward: '', flipped_direction: false, code: null, tags: [],
  }]);
  const restartedExtension = createTypeDBSyncExtension({ backendClient, journalCoordinator: reopened });
  await restartedExtension.onLoadDocument({ document: restarted, documentName: 'kb-demand' });
  assert.notEqual(restarted.__graphLoadFailed, true);
  const restored = restarted.getMap('entities').get('a');
  assert.equal(readGraphRecord(restored).label, 'Accepted');
  assert.equal(readGraphRecord(restored).description, 'Independent');
  assert.deepEqual(restored.get('position'), { x: 40, y: 50 });
  assert.equal(restored.get('typed').get('type_name'), 'band');
  assert.equal(restored.get('typed').get('formed_year'), 1980);
  assert.equal(restored.get('typed').has('birth_year'), false);
  assert.deepEqual(restored.get('typed').get('tags'), []);
  assert.equal(yDocToMarkdown(restarted, 'wiki-root-a'), '');
  assert.equal(restarted.getMap('entities').has('b'), false);
  assert.equal(restarted.getMap('edges').has('cascade'), false);
  assert.equal(restarted.__contentRevision, 0);
  assert.equal((await restartedExtension.acceptDocumentChanges('kb-demand', restarted)).accepted_sequence, 2);
});


test('captured action inputs survive real SQLite restart and reach the semantic format-two backend consumer', { timeout: 10_000 }, async (t) => {
  const conceptId = '2d6c7c1d-3fd4-4d65-87ec-c3cf11021270';
  const actorId = '1f50f919-6ef8-4673-b20e-21b92e311271';
  let projectionAvailable = false;
  const unavailableProjection = Promise.withResolvers();
  let receivedBatch;
  let stored = {
    concepts: [{ concept_uuid: conceptId, type_name: 'person', label: 'Miles Davis', description: 'Trumpeter.',
      position_x: 12, position_y: 34, birth_year: 1926, wiki_content: '# Jazz profile' }],
    arrows: [], checkpoint: { ...checkpoint },
  };
  const backendClient = {
    async fetchConceptTemplates() { return graphSchema; },
    async inspectStartup() {
      return { status: 'ok', has_graph_database: true, has_graph_data: true, supported_semantic_formats: [1, 2] };
    },
    async fetchGraph() { return structuredClone(stored); },
    async applyDelta(_slug, batch) {
      if (!projectionAvailable) {
        unavailableProjection.resolve();
        throw new Error('Projection unavailable before coordinator replacement');
      }
      receivedBatch = structuredClone(batch);
      stored = {
        concepts: [{ ...stored.concepts[0], ...batch.concepts[0] }], arrows: [],
        checkpoint: { kb_id: batch.kb_id, data_epoch: batch.data_epoch,
          applied_sequence: batch.sequence, applied_batch_id: batch.batch_id },
      };
      return { checkpoint: stored.checkpoint };
    },
  };
  const { open } = await fixture(t, { backendClient });
  const first = open();
  const document = new Document('kb-music');
  const client = new Y.Doc();
  let connection;
  t.after(() => { connection?.close(); client.destroy(); document.destroy(); });
  const extension = createTypeDBSyncExtension({ backendClient, journalCoordinator: first });
  await extension.onLoadDocument({ document, documentName: 'kb-music' });
  connection = new Connection(
    { readyState: 1, send() {}, close() {} }, new Request('http://localhost/kb-music'), document, 'journal-actor',
    { auth: { user_id: actorId, kb_id: checkpoint.kb_id, username: 'Hana de Vries', schema_name: 'music', kb_slug: 'music',
      team_id: 'ce11d96d-ff85-4f74-b849-e94667021270', is_admin_context: false } },
  );
  Y.applyUpdate(client, Y.encodeStateAsUpdate(document));
  let vector = Y.encodeStateVector(client);
  assert.equal(setGraphPosition(client.getMap('entities').get(conceptId), { x: 22, y: 34 }), true);
  connection.handleMessage(new OutgoingMessage('kb-music').createSyncMessage()
    .writeUpdate(Y.encodeStateAsUpdate(client, vector)).toUint8Array());
  await connection.waitForPendingMessages();
  vector = Y.encodeStateVector(client);
  assert.equal(setGraphPosition(client.getMap('entities').get(conceptId), { x: 37, y: 34 }), true);
  connection.handleMessage(new OutgoingMessage('kb-music').createSyncMessage()
    .writeUpdate(Y.encodeStateAsUpdate(client, vector)).toUint8Array());
  await connection.waitForPendingMessages();
  const captured = captureDocumentChanges(document).changes;
  assert.deepEqual(captured.concepts, [{ concept_uuid: conceptId, position_x: 37, position_y: 34 }]);
  assert.equal(captured.actions.length, 2);
  assert.deepEqual(captured.actions.map((action) => ({
    actor: action.actor.user_id, targets: action.target_ids, before: action.changes[0].before, after: action.changes[0].after,
  })), [
    { actor: actorId, targets: [conceptId], before: { x: 12, y: 34 }, after: { x: 22, y: 34 } },
    { actor: actorId, targets: [conceptId], before: { x: 22, y: 34 }, after: { x: 37, y: 34 } },
  ]);
  const accepted = await extension.acceptDocumentChanges('kb-music', document);
  assert.equal(accepted.accepted_sequence, 1);
  assert.equal(accepted.applied_sequence, 0);
  await unavailableProjection.promise;
  assert.equal((await first.status(checkpoint.kb_id, checkpoint.data_epoch)).applied_sequence, 0);
  await first.close();

  projectionAvailable = true;
  const restarted = open();
  await restarted.waitForApplied(checkpoint.kb_id, checkpoint.data_epoch, 1);
  assert.equal(receivedBatch.format_version, 2);
  assert.equal(receivedBatch.kb_id, checkpoint.kb_id);
  assert.equal(receivedBatch.data_epoch, checkpoint.data_epoch);
  assert.equal(receivedBatch.sequence, 1);
  assert.equal(receivedBatch.batch_id, accepted.batch_id);
  assert.deepEqual(receivedBatch.concepts, [{ concept_uuid: conceptId, position_x: 37, position_y: 34 }]);
  assert.deepEqual(receivedBatch.actions, captured.actions);
  assert.equal(new Set(receivedBatch.actions.map((action) => action.action_id)).size, 2);
  assert.equal(new Set(receivedBatch.actions.map((action) => action.command_id)).size, 2);
  assert.deepEqual(receivedBatch.actions.map((action) => action.action_ordinal), [1, 2]);
  assert.equal(receivedBatch.actions[0].actor.name, 'Hana de Vries');
  assert.equal(receivedBatch.actions[0].actor.avatar.initials, 'Ha');
  assert.equal(receivedBatch.actions[0].changes[0].label, 'Miles Davis');
  const recovered = await restarted.recover('music');
  assert.equal(recovered.accepted_sequence, 1);
  assert.deepEqual(recovered.concepts, [{ concept_uuid: conceptId, type_name: 'person', label: 'Miles Davis', description: 'Trumpeter.',
    position_x: 37, position_y: 34, birth_year: 1926, wiki_content: '# Jazz profile' }]);
  assert.equal(recovered.checkpoint.applied_sequence, 1);
  assert.equal(recovered.checkpoint.applied_batch_id, accepted.batch_id);
});
