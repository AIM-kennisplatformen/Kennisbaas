import test from 'node:test';
import assert from 'node:assert/strict';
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
  await journal.releaseBackup(backupOwner);
  releaseProjection.resolve();
  await journal.waitForApplied('kb-id', 'epoch-1', 1);
  assert.equal((await journal.accept('music', { ...checkpoint, kb_id: 'music-id' }, coordinate)).accepted_sequence, 1);
  await assert.rejects(journal.acquireBackup(backupOwner), /released|cancelled/i);
});

test('backup ownership drains every stream, checks without regranting, and excludes stream maintenance', async (t) => {
  const { open, path } = await fixture(t, { backendClient: {
    applyDelta: async (_slug, batch) => ({ ...checkpoint, kb_id: batch.kb_id,
      applied_sequence: batch.sequence, applied_batch_id: batch.batch_id }),
  } });
  const journal = open();
  const demand = journal.accept('demand', checkpoint, coordinate);
  const music = journal.accept('music', { ...checkpoint, kb_id: 'music-id' }, coordinate);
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
  const acquisition = journal.acquireBackup(backupOwner);
  const failedAcquisition = assert.rejects(acquisition, /released|cancelled/i);
  const release = journal.releaseBackup(backupOwner);
  releaseSnapshot.resolve();
  await Promise.all([failedRecovery, failedAcquisition, release]);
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
  assert.equal((await request('acquire', backupOwner, '')).status, 401);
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
  templates.resolve({ concept_types: [] });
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
