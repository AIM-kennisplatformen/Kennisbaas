import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import * as Y from 'yjs';
import { createRuntime } from '../src/runtime.js';
import { createJournalCoordinator } from '../src/journal-coordinator.js';
import { Connection, Document, OutgoingMessage } from '@hocuspocus/server';
import { createTypeDBSyncExtension, captureDocumentChanges } from '../src/extensions/typedb-sync.js';
import { readGraphRecord, setGraphField, setGraphPosition, replaceGraphType } from '../src/graph-records.js';
import { graphSchema } from './graph-fixtures.js';
import { markdownToYDoc, yDocToMarkdown } from '../src/lexical/wiki-serializer.js';
import { ACTIVITY_CAPTURE_FORMAT } from '../src/room-registry.js';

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
  const inspected = new DatabaseSync(path, { readOnly: true });
  try {
    const row = inspected.prepare('SELECT payload,payload_hash FROM batches WHERE batch_id=?').get('legacy');
    assert.equal(row.payload, payload);
    assert.equal(row.payload_hash, createHash('sha256').update(payload).digest('hex'));
  } finally { inspected.close(); }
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


test('captured action inputs survive real SQLite restart and replay unchanged to the backend-client boundary', { timeout: 10_000 }, async (t) => {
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
      return { status: 'ok', has_graph_database: true, has_graph_data: true, supported_semantic_formats: [1, 2, 3], activity_capture_format: ACTIVITY_CAPTURE_FORMAT };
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
  assert.equal(captured.inputs.length, 2);
  assert.deepEqual(captured.inputs.map((action) => ({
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
  assert.equal(receivedBatch.format_version, 3);
  assert.equal(receivedBatch.kb_id, checkpoint.kb_id);
  assert.equal(receivedBatch.data_epoch, checkpoint.data_epoch);
  assert.equal(receivedBatch.sequence, 1);
  assert.equal(receivedBatch.batch_id, accepted.batch_id);
  assert.deepEqual(receivedBatch.concepts, [{ concept_uuid: conceptId, position_x: 37, position_y: 34 }]);
  assert.deepEqual(receivedBatch.inputs, captured.inputs);
  assert.equal(new Set(receivedBatch.inputs.map((action) => action.action_id)).size, 2);
  assert.equal(new Set(receivedBatch.inputs.map((action) => action.command_id)).size, 2);
  assert.deepEqual(receivedBatch.inputs.map((action) => action.capture_ordinal), [1, 2]);
  assert.equal(receivedBatch.inputs[0].actor.name, 'Hana de Vries');
  assert.equal(receivedBatch.inputs[0].actor.avatar.initials, 'Ha');
  assert.equal(receivedBatch.inputs[0].changes[0].label, 'Miles Davis');
  const recovered = await restarted.recover('music');
  assert.equal(recovered.accepted_sequence, 1);
  assert.deepEqual(recovered.concepts, [{ concept_uuid: conceptId, type_name: 'person', label: 'Miles Davis', description: 'Trumpeter.',
    position_x: 37, position_y: 34, birth_year: 1926, wiki_content: '# Jazz profile' }]);
  assert.equal(recovered.checkpoint.applied_sequence, 1);
  assert.equal(recovered.checkpoint.applied_batch_id, accepted.batch_id);
});

test('format-three lifecycle-only input survives SQLite restart and retires only after matched projection', { timeout: 10_000 }, async (t) => {
  const unavailable = Promise.withResolvers();
  const mismatchRejected = Promise.withResolvers();
  let online = false;
  let matches = false;
  let projected;
  const stored = { concepts: [{ concept_uuid: 'a', label: 'Original', position_x: 1 }], arrows: [], checkpoint };
  const { open, path } = await fixture(t, {
    onTiming(type) {
      if (type === 'projection-failed' && projected && !matches) mismatchRejected.resolve();
    },
    backendClient: {
      fetchGraph: async () => structuredClone(stored),
      applyDelta: async (_slug, batch) => {
        if (!online) { unavailable.resolve(); throw new Error('Projection is offline'); }
        projected = structuredClone(batch);
        if (!matches) return { checkpoint: { kb_id: batch.kb_id, data_epoch: batch.data_epoch,
          applied_sequence: batch.sequence, applied_batch_id: 'another-batch' } };
        stored.checkpoint = { kb_id: batch.kb_id, data_epoch: batch.data_epoch,
          applied_sequence: batch.sequence, applied_batch_id: batch.batch_id };
        return { checkpoint: stored.checkpoint };
      },
    },
  });
  const changes = {
    format_version: 3, batch_id: 'label-input-commit-only',
    concepts: [], arrows: [], wikis: [], deleted_concepts: [], deleted_arrows: [],
    inputs: [{ kind: 'label-input-commit', capture_id: '22f4481d-2494-4f17-aa5f-5b35fd4d6128', capture_ordinal: 3,
      actor: { user_id: 'aa4a5c7f-afd0-460b-8edc-5489c1ac0128', name: 'Alice Vermeer',
        avatar: { initials: 'Al', color: '#14B8A6' } }, occurred_at: '2026-11-09T12:00:00.000Z',
      label_input_id: '5ba0385d-55c2-474b-8122-f392bffe0128', room_generation: 'A'.repeat(32),
      object_id: 'a', object_kind: 'concept', property: 'label' }],
  };
  const first = open();
  const receipt = await first.accept('demand', checkpoint, changes);
  assert.equal(receipt.accepted_sequence, 1);
  assert.equal(receipt.applied_sequence, 0);
  await unavailable.promise;
  await first.close();
  const readPayload = () => {
    const database = new DatabaseSync(path, { readOnly: true });
    try { return database.prepare('SELECT payload,bytes,payload_hash FROM batches WHERE batch_id=?').get(changes.batch_id); }
    finally { database.close(); }
  };
  const saved = readPayload();
  const accepted = JSON.parse(saved.payload);
  assert.equal(accepted.format_version, 3);
  assert.equal(Object.hasOwn(accepted, 'actions'), false);
  assert.deepEqual(accepted.inputs, changes.inputs);
  assert.equal(saved.bytes, Buffer.byteLength(saved.payload));
  assert.equal(saved.payload_hash, createHash('sha256').update(saved.payload).digest('hex'));
  online = true;
  const restarted = open();
  const recovered = await restarted.recover('demand');
  assert.deepEqual(recovered.concepts, stored.concepts);
  assert.equal(recovered.accepted_sequence, 1);
  assert.equal(recovered.checkpoint.applied_sequence, 0);
  assert.deepEqual(readPayload(), saved);
  const retry = await restarted.accept('demand', checkpoint, changes);
  assert.equal(retry.accepted_sequence, 1);
  assert.equal(retry.batch_id, receipt.batch_id);
  assert.deepEqual(readPayload(), saved);
  await mismatchRejected.promise;
  const rejected = await restarted.status(checkpoint.kb_id, checkpoint.data_epoch);
  assert.equal(rejected.applied_sequence, 0);
  assert.equal(rejected.retired_sequence, 0);
  assert.deepEqual(readPayload(), saved);
  matches = true;
  await restarted.waitForApplied(checkpoint.kb_id, checkpoint.data_epoch, 1);
  assert.deepEqual(projected, accepted);
  const retired = readPayload();
  assert.equal(retired.payload, '');
  assert.equal(retired.bytes, 0);
  assert.equal(retired.payload_hash, saved.payload_hash);
  assert.equal((await restarted.status(checkpoint.kb_id, checkpoint.data_epoch)).retired_sequence, 1);
});

test('accepted format-two payload bytes and hashes remain immutable under the format-three reader', async (t) => {
  const { open, path } = await fixture(t);
  const legacy = new DatabaseSync(path);
  legacy.exec(`
    CREATE TABLE journal_meta (version INTEGER NOT NULL);
    INSERT INTO journal_meta VALUES (2);
    CREATE TABLE streams (kb_id TEXT, data_epoch TEXT, slug TEXT, accepted_sequence INTEGER,
      applied_sequence INTEGER, accepted_at TEXT, retired_sequence INTEGER, PRIMARY KEY (kb_id,data_epoch));
    CREATE TABLE batches (kb_id TEXT, data_epoch TEXT, sequence INTEGER, batch_id TEXT UNIQUE,
      payload TEXT, bytes INTEGER, accepted_at TEXT, payload_hash TEXT, PRIMARY KEY (kb_id,data_epoch,sequence));
  `);
  const payload = JSON.stringify({ format_version: 2, kb_id: 'kb-id', data_epoch: 'epoch-1', batch_id: 'legacy-format-two',
    concepts: [{ concept_uuid: 'a', position_x: 42 }], arrows: [], wikis: [], deleted_concepts: [], deleted_arrows: [],
    actions: [], sequence: 1 });
  const hash = createHash('sha256').update(payload).digest('hex');
  legacy.prepare('INSERT INTO streams VALUES (?,?,?,?,?,?,?)')
    .run('kb-id', 'epoch-1', 'demand', 1, 0, '2026-11-09T12:00:00Z', 0);
  legacy.prepare('INSERT INTO batches VALUES (?,?,?,?,?,?,?,?)')
    .run('kb-id', 'epoch-1', 1, 'legacy-format-two', payload, Buffer.byteLength(payload), '2026-11-09T12:00:00Z', hash);
  legacy.close();
  const journal = open();
  const recovered = await journal.recover('demand');
  assert.deepEqual(recovered.concepts, [{ concept_uuid: 'a', label: 'Original', position_x: 42 }]);
  assert.equal(recovered.accepted_sequence, 1);
  const retry = await journal.accept('demand', checkpoint, {
    ...coordinate, format_version: 2, batch_id: 'legacy-format-two', actions: [],
  });
  assert.equal(retry.accepted_sequence, 1);
  assert.equal(retry.batch_id, 'legacy-format-two');
  await journal.close();
  const inspected = new DatabaseSync(path, { readOnly: true });
  try {
    const row = inspected.prepare('SELECT payload,bytes,payload_hash FROM batches WHERE batch_id=?').get('legacy-format-two');
    assert.equal(row.payload, payload);
    assert.equal(row.bytes, Buffer.byteLength(payload));
    assert.equal(row.payload_hash, hash);
    assert.equal(inspected.prepare('SELECT version FROM journal_meta').get().version, 2);
  } finally { inspected.close(); }
});

for (const variant of [
  { name: 'legacy-one inputs', metadata: { format_version: 1, inputs: [] } },
  { name: 'legacy-two inputs', metadata: { format_version: 2, actions: [], inputs: [] } },
  { name: 'format-three actions', metadata: { format_version: 3, actions: [], inputs: [] } },
  { name: 'format-three missing inputs', metadata: { format_version: 3 } },
  { name: 'format-three non-array inputs', metadata: { format_version: 3, inputs: {} } },
]) {
  test(`invalid semantic metadata ${variant.name} cannot acknowledge or change content`, async (t) => {
    const { open } = await fixture(t);
    const journal = open();
    await journal.accept('demand', checkpoint, { ...coordinate, batch_id: 'valid-baseline' });
    const before = await journal.status(checkpoint.kb_id, checkpoint.data_epoch);
    await assert.rejects(journal.accept('demand', checkpoint, {
      ...coordinate, concepts: [{ concept_uuid: 'a', position_x: 99 }],
      batch_id: 'invalid-metadata', ...variant.metadata,
    }));
    assert.deepEqual(await journal.status(checkpoint.kb_id, checkpoint.data_epoch), before);
    assert.deepEqual((await journal.recover('demand')).concepts,
      [{ concept_uuid: 'a', label: 'Original', position_x: 42 }]);
  });
}

test('retention barrier drains a fixed accepted prefix without loading an unloaded graph', { timeout: 10_000 }, async (t) => {
  const cutoff = '2026-11-08T12:00:00.000Z';
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(cutoff) });
  const firstProjection = Promise.withResolvers();
  const laterProjection = Promise.withResolvers();
  const statusRead = Promise.withResolvers();
  t.after(() => { firstProjection.resolve(); laterProjection.resolve(); });
  let graphFetches = 0;
  const backendClient = {
    async fetchGraph() { graphFetches += 1; throw new Error('Retention must not fetch graph content'); },
    async applyDelta(_slug, batch) {
      await (batch.sequence === 1 ? firstProjection.promise : laterProjection.promise);
      return { checkpoint: { kb_id: batch.kb_id, data_epoch: batch.data_epoch,
        applied_sequence: batch.sequence, applied_batch_id: batch.batch_id } };
    },
  };
  const { open } = await fixture(t, { backendClient });
  const journal = open();
  await journal.accept('demand', checkpoint, { ...coordinate, batch_id: 'retention-prefix' });
  let control;
  const runtime = createRuntime({
    backendClient, journalCoordinator: { ...journal,
      async status(...args) { const value = await journal.status(...args); statusRead.resolve(value); return value; },
    },
    roomIdleMaxWarmDocuments: 2, serviceToken: 'service-token',
    verifyToken: async () => { throw new Error('Retention is not a KB-entry operation'); },
    httpServerFactory: (handler) => { control = handler; return { listening: false }; },
  });
  t.after(() => runtime.close());
  runtime.setReady();
  const request = async (token) => {
    let status;
    let body;
    const payload = Buffer.from(JSON.stringify({ kb_id: checkpoint.kb_id,
      data_epoch: checkpoint.data_epoch, applied_sequence: 0 }));
    await control({ url: '/retention-barrier/kb-demand', method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      async *[Symbol.asyncIterator]() { yield payload; },
    }, { writeHead(value) { status = value; }, end(value) { body = JSON.parse(value); } });
    return { status, body };
  };
  assert.equal((await request('kb-token')).status, 401);
  let settled = false;
  const barrier = request('service-token').then((value) => { settled = true; return value; });
  const prefix = await Promise.race([statusRead.promise, barrier.then((value) => {
    assert.fail(`Retention returned HTTP ${value.status} before draining the pending prefix`);
  })]);
  assert.equal(prefix.accepted_sequence, 1);
  assert.equal(settled, false);
  t.mock.timers.setTime(Date.parse(cutoff) + 1_000);
  const later = await journal.accept('demand', checkpoint, {
    ...coordinate, concepts: [{ concept_uuid: 'a', position_x: 99 }], batch_id: 'after-retention-cutoff',
  });
  assert.equal(later.accepted_sequence, 2);
  firstProjection.resolve();
  const result = await barrier;
  assert.equal(result.status, 200);
  assert.equal(result.body.status, 'ok');
  assert.equal(result.body.kb_id, checkpoint.kb_id);
  assert.equal(result.body.data_epoch, checkpoint.data_epoch);
  assert.equal(result.body.accepted_sequence, 1);
  assert.equal(result.body.cutoff, cutoff);
  assert.equal((await journal.status(checkpoint.kb_id, checkpoint.data_epoch)).applied_sequence, 1);
  assert.equal(graphFetches, 0);
  assert.equal(runtime.server.hocuspocus.documents.size, 0);
});

test('retention barrier accepts a fully seeded warm room whose initial graph was missing', { timeout: 10_000 }, async (t) => {
  let runtime;
  t.after(() => runtime?.close());
  let graphFetches = 0;
  const projected = [];
  const backendClient = {
    async inspectStartup() { return { has_graph_database: true, has_graph_data: false, supported_semantic_formats: [1, 2, 3], activity_capture_format: ACTIVITY_CAPTURE_FORMAT }; },
    async fetchConceptTemplates() { return { ...graphSchema, schema_name: 'music' }; },
    async fetchGraph() { graphFetches += 1; return { concepts: [], arrows: [], wikis: [], checkpoint }; },
    async applyDelta(_slug, batch) {
      projected.push(batch);
      return { checkpoint: { kb_id: batch.kb_id, data_epoch: batch.data_epoch,
        applied_sequence: batch.sequence, applied_batch_id: batch.batch_id } };
    },
  };
  const { open } = await fixture(t, { backendClient });
  const journal = open();
  let control;
  runtime = createRuntime({
    backendClient, journalCoordinator: journal, serviceToken: 'service-token',
    roomIdleMaxWarmDocuments: 2,
    seedDataBySchema: new Map([['music', { entities: [{ concept_uuid: 'a', type_name: 'person',
      label: 'Seeded current concept', description: '', position_x: 1, position_y: 2 }], edges: [], wikis: [] }]]),
    verifyToken: async () => ({ user_id: '1f50f919-6ef8-4673-b20e-21b92e311271', kb_id: checkpoint.kb_id,
      username: 'Alice', kb_slug: 'demand', schema_name: 'music', team_id: 'team', is_admin_context: false }),
    httpServerFactory: (handler) => { control = handler; return { listening: false }; },
  });
  runtime.setReady();
  const request = async (url, method, value, token = 'service-token') => {
    let status;
    let body;
    await control({ url, method, headers: { authorization: `Bearer ${token}` },
      async *[Symbol.asyncIterator]() { if (value) yield Buffer.from(JSON.stringify(value)); },
    }, { writeHead(code) { status = code; }, end(value) { body = JSON.parse(value); } });
    return { status, body };
  };
  const startup = await request('/startup-status/kb-demand', 'GET', null, 'kb-token');
  assert.equal(startup.status, 200);
  assert.equal(startup.body.loadState, 'missing');
  const document = runtime.server.hocuspocus.documents.get('kb-demand');
  assert.equal(readGraphRecord(document.getMap('entities').get('a')).label, 'Seeded current concept');
  const accepted = await journal.status(checkpoint.kb_id, checkpoint.data_epoch);
  await journal.waitForApplied(checkpoint.kb_id, checkpoint.data_epoch, accepted.accepted_sequence);
  const payload = { kb_id: checkpoint.kb_id, data_epoch: checkpoint.data_epoch,
    applied_sequence: accepted.accepted_sequence };
  const result = await request('/retention-barrier/kb-demand', 'POST', payload);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.accepted_sequence, accepted.accepted_sequence);
  assert.equal((await journal.status(checkpoint.kb_id, checkpoint.data_epoch)).applied_sequence, accepted.accepted_sequence);
  assert.equal(graphFetches, 1);
  assert.equal(projected[0].concepts[0].label, 'Seeded current concept');
  assert.equal(runtime.server.hocuspocus.documents.get('kb-demand'), document);
  const foreign = await request('/retention-barrier/kb-demand', 'POST', { ...payload, data_epoch: 'foreign-epoch' });
  assert.equal(foreign.body.errorCode, 'CHECKPOINT_MISMATCH');
  document.__graphLoadInvalid = true;
  try {
    const invalid = await request('/retention-barrier/kb-demand', 'POST', payload);
    assert.equal(invalid.body.errorCode, 'CHECKPOINT_MISMATCH');
  } finally { document.__graphLoadInvalid = false; }
});

const backupOwner = '96e2b0ab-767e-4bb4-bde4-192089702b4f';
const otherBackupOwner = '05b435c9-a511-4787-8413-8b48649a410b';

test('backup projection timeout keeps new accepts fenced until the exact owner releases', async (t) => {
  const projectionStarted = Promise.withResolvers();
  const releaseProjection = Promise.withResolvers();
  const { open } = await fixture(t, { backendClient: {
    applyDelta: async (_slug, batch) => {
      projectionStarted.resolve();
      await releaseProjection.promise;
      return { ...checkpoint, applied_sequence: batch.sequence, applied_batch_id: batch.batch_id };
    },
  } });
  const journal = open();
  await journal.accept('demand', checkpoint, coordinate);
  await projectionStarted.promise;
  await assert.rejects(journal.acquireBackup(backupOwner, { timeoutMs: 25 }), { code: 'TIMEOUT' });
  await assert.rejects(journal.checkBackup(backupOwner));
  await assert.rejects(journal.accept('music', { ...checkpoint, kb_id: 'music-id' }, coordinate), /maintenance/i);
  await assert.rejects(journal.recover('music'), /maintenance/i);
  await assert.rejects(journal.releaseBackup(otherBackupOwner), /ownership/i);
  releaseProjection.resolve();
  await journal.waitForApplied('kb-id', 'epoch-1', 1);
  // Neither another owner's release nor the late projection lifts the fence.
  await assert.rejects(journal.accept('music', { ...checkpoint, kb_id: 'music-id' }, coordinate), /maintenance/i);
  await journal.releaseBackup(backupOwner);
  assert.equal((await journal.accept('music', { ...checkpoint, kb_id: 'music-id' }, coordinate)).accepted_sequence, 1);
  await assert.rejects(journal.acquireBackup(backupOwner), /released|cancelled/i);
});

test('backup ownership drains every stream, checks without regranting, and excludes stream maintenance', async (t) => {
  const musicFailed = Promise.withResolvers();
  let failMusic = true;
  const { open, path } = await fixture(t, {
    onTiming: (event, details) => {
      if (event === 'projection-failed' && details.kb_id === 'music-id') musicFailed.resolve();
    },
    backendClient: {
      applyDelta: async (_slug, batch) => {
        if (batch.kb_id === 'music-id' && failMusic) { failMusic = false; throw new Error('TypeDB unavailable'); }
        return { ...checkpoint, kb_id: batch.kb_id, applied_sequence: batch.sequence, applied_batch_id: batch.batch_id };
      },
    },
  });
  const journal = open();
  const demand = journal.accept('demand', checkpoint, coordinate);
  const music = journal.accept('music', { ...checkpoint, kb_id: 'music-id' }, coordinate);
  await musicFailed.promise;
  await new Promise((resolve) => setImmediate(resolve)); // music now sits in its 60 s retry backoff with no running pump
  const acquisition = journal.acquireBackup(backupOwner);
  await assert.rejects(journal.accept('demand', checkpoint, coordinate), /maintenance/i);
  await assert.rejects(journal.acquire('demand', 'kb-id', 'stream-owner'), /maintenance/i);
  await Promise.all([demand, music]);
  await assert.rejects(journal.release('kb-id', 'unused-owner', 'demand'), /maintenance/i);
  assert.deepEqual(await acquisition, { ownership_id: backupOwner });
  assert.deepEqual(await journal.checkBackup(backupOwner), { ownership_id: backupOwner });
  await assert.rejects(journal.checkBackup(otherBackupOwner), /ownership/i);
  const db = new DatabaseSync(path);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM streams WHERE accepted_sequence != applied_sequence').get().count, 0);
  db.close();
  await journal.releaseBackup(backupOwner);
  await journal.releaseBackup(backupOwner);
  await assert.rejects(journal.checkBackup(backupOwner), /ownership/i);
  await journal.acquire('demand', 'kb-id', 'stream-owner');
  await assert.rejects(journal.acquireBackup(otherBackupOwner), /maintenance/i);
  await journal.release('kb-id', 'stream-owner', 'demand');
});

test('backup release cancels an in-flight recovery and no delayed acquire can regrant its owner', async (t) => {
  const snapshotStarted = Promise.withResolvers();
  const releaseSnapshot = Promise.withResolvers();
  const { open } = await fixture(t, { backendClient: {
    fetchGraph: async () => {
      snapshotStarted.resolve();
      await releaseSnapshot.promise;
      return { concepts: [], arrows: [], checkpoint };
    },
  } });
  const journal = open();
  const recovery = journal.recover('demand');
  const failedRecovery = assert.rejects(recovery, /maintenance/i);
  await snapshotStarted.promise;
  // The drain cannot finish while the recovery is parked, so its deadline ends the acquisition;
  // the release then clears the ownership completely before the snapshot returns.
  const acquisition = journal.acquireBackup(backupOwner, { timeoutMs: 25 });
  await assert.rejects(acquisition, { code: 'TIMEOUT' });
  await journal.releaseBackup(backupOwner);
  releaseSnapshot.resolve();
  // No ownership is left to fence it: only the generation guard can still fail the recovery.
  await failedRecovery;
  await assert.rejects(journal.acquireBackup(backupOwner), /released|cancelled/i);
  await assert.rejects(journal.checkBackup(backupOwner), /ownership/i);
  assert.equal((await journal.recover('demand')).accepted_sequence, 0);
  await journal.releaseBackup(otherBackupOwner);
  await assert.rejects(journal.acquireBackup(otherBackupOwner), /released|cancelled/i);
});

test('backup refuses a persisted per-stream lease after coordinator restart', async (t) => {
  const { open } = await fixture(t);
  const first = open();
  await first.acquire('demand', 'kb-id', 'stream-owner');
  await first.close();
  const journal = open();
  await assert.rejects(journal.acquireBackup(backupOwner), /maintenance/i);
  await journal.release('kb-id', 'stream-owner', 'demand');
  assert.deepEqual(await journal.acquireBackup(otherBackupOwner), { ownership_id: otherBackupOwner });
  await journal.releaseBackup(otherBackupOwner);
});

async function backupRuntimeFixture(t, options = {}) {
  const { open } = await fixture(t);
  const journal = open();
  const captured = {};
  const hocuspocus = {
    documents: new Map(), getConnectionsCount: () => 0,
    openDirectConnection: async () => { throw new Error('Unexpected room load'); },
  };
  const runtime = createRuntime({
    journalCoordinator: journal,
    backendClient: { fetchConceptTemplates: async () => ({ concept_types: [] }) },
    verifyToken: async () => ({ kb_slug: 'demand', username: 'alice' }),
    serviceToken: 'backup-secret', roomIdleMaxWarmDocuments: 2,
    serverFactory: (configuration) => {
      captured.configuration = configuration;
      return { hocuspocus, destroy: async () => {} };
    },
    httpServerFactory: (handler) => {
      captured.handler = handler;
      return { listening: false };
    },
    ...options,
  });
  t.after(() => runtime.close());
  const request = async (action, ownershipId = backupOwner, authorization = 'Bearer backup-secret', extra = {}) => {
    const incoming = Readable.from([Buffer.from(JSON.stringify({ ownership_id: ownershipId, ...extra }))]);
    Object.assign(incoming, { url: action.startsWith('/') ? action : `/backup-maintenance/${action}`, method: 'POST', headers: { authorization } });
    let status;
    let body;
    await captured.handler(incoming, {
      writeHead: (value) => { status = value; },
      end: (value) => { body = JSON.parse(value); },
    });
    return { status, body };
  };
  return { ...captured, journal, request };
}

test('backup HTTP controls require service authentication and exact UUID ownership', async (t) => {
  const { request } = await backupRuntimeFixture(t);
  for (const action of ['acquire', 'check', 'release']) {
    assert.equal((await request(action, backupOwner, '')).status, 401);
    assert.equal((await request(action, backupOwner, 'Bearer kb-token')).status, 401);
  }
  assert.equal((await request('acquire', 'not-a-uuid')).status, 400);
  assert.deepEqual(await request('acquire'), { status: 200, body: { status: 'ok', ownership_id: backupOwner } });
  assert.deepEqual(await request('check'), { status: 200, body: { status: 'ok', ownership_id: backupOwner } });
  assert.equal((await request('release', otherBackupOwner)).status, 503);
  assert.equal((await request('check')).status, 200);
  assert.equal((await request('release')).status, 200);
  assert.equal((await request('release')).status, 200);
  assert.equal((await request('check')).status, 503);
  assert.equal((await request('acquire')).status, 503);
});

test('backup fences loaded sync and store callbacks and authentication already awaiting verification', async (t) => {
  const verificationStarted = Promise.withResolvers();
  const verification = Promise.withResolvers();
  const { configuration, request } = await backupRuntimeFixture(t, {
    verifyToken: async () => {
      verificationStarted.resolve();
      return await verification.promise;
    },
  });
  const authentication = configuration.onAuthenticate({
    token: 'user-token', documentName: 'kb-demand', connectionConfig: {},
    requestParameters: new URLSearchParams(), socketId: 'pending-auth',
  });
  const failedAuthentication = assert.rejects(authentication, { code: 'MAINTENANCE_IN_PROGRESS' });
  await verificationStarted.promise;
  assert.equal((await request('acquire')).status, 200);
  assert.throws(() => configuration.beforeSync({ documentName: 'kb-demand' }), { code: 'MAINTENANCE_IN_PROGRESS' });
  const extension = configuration.extensions[0];
  await assert.rejects(extension.acceptDocumentChanges('kb-demand', {}), { code: 'MAINTENANCE_IN_PROGRESS' });
  await assert.rejects(extension.connected({ documentName: 'kb-demand' }), { code: 'MAINTENANCE_IN_PROGRESS' });
  await assert.rejects(configuration.connected({ documentName: 'kb-demand' }), { code: 'MAINTENANCE_IN_PROGRESS' });
  assert.equal((await request('release')).status, 200);
  verification.resolve({ kb_slug: 'demand', username: 'alice' });
  await failedAuthentication;
});

test('an asynchronous room load cannot resume hydration after the backup owner releases', async (t) => {
  const templatesStarted = Promise.withResolvers();
  const templates = Promise.withResolvers();
  const { configuration, request } = await backupRuntimeFixture(t, {
    backendClient: { fetchConceptTemplates: async () => {
      templatesStarted.resolve();
      return await templates.promise;
    } },
  });
  const document = new Y.Doc();
  t.after(() => document.destroy());
  const loading = configuration.extensions[0].onLoadDocument({ documentName: 'kb-demand', document });
  const failedLoad = assert.rejects(loading, { code: 'MAINTENANCE_IN_PROGRESS' });
  await templatesStarted.promise;
  assert.equal((await request('acquire')).status, 200);
  assert.equal((await request('release')).status, 200);
  templates.resolve(graphSchema);
  await failedLoad;
  assert.equal(document.getMap('entities').size, 0);
  assert.equal(document.__journalCheckpoint, undefined);
});

test('backup HTTP acquisition refuses stream maintenance before its SQLite lease exists', async (t) => {
  const { journal, request } = await backupRuntimeFixture(t);
  const leaseRead = Promise.withResolvers();
  const releaseLeaseRead = Promise.withResolvers();
  const leases = journal.leases;
  journal.leases = async () => {
    leaseRead.resolve();
    await releaseLeaseRead.promise;
    return await leases();
  };
  const streamAcquisition = request('/maintenance/kb-demand/acquire', 'stream-owner', 'Bearer backup-secret', { kb_id: 'kb-id' });
  await leaseRead.promise;
  assert.equal((await request('acquire')).status, 503);
  releaseLeaseRead.resolve();
  assert.equal((await streamAcquisition).status, 200);
  journal.leases = leases;
  assert.equal((await request('acquire')).status, 503);
  assert.equal((await request('/maintenance/kb-demand/release', 'stream-owner', 'Bearer backup-secret', { kb_id: 'kb-id' })).status, 200);
  assert.equal((await request('acquire')).status, 200);
  assert.equal((await request('release')).status, 200);
});
