import { Worker } from 'node:worker_threads';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { ROOM_STORE_SETTLE_TIMEOUT_MS } from './room-registry.js';

function overlaySnapshot(snapshot, tail) {
  const concepts = new Map(snapshot.concepts.map((value) => [value.concept_uuid, { ...value }]));
  const arrows = new Map(snapshot.arrows.map((value) => [value.arrow_uuid, { ...value }]));
  for (const batch of tail) {
    for (const id of batch.deleted_arrows) arrows.delete(id);
    for (const id of batch.deleted_concepts) {
      concepts.delete(id);
      for (const [arrowId, arrow] of arrows) {
        if (arrow.source_concept_uuid === id || arrow.target_concept_uuid === id) arrows.delete(arrowId);
      }
    }
    for (const value of batch.concepts) concepts.set(value.concept_uuid, { ...concepts.get(value.concept_uuid), ...value });
    for (const value of batch.arrows) arrows.set(value.arrow_uuid, { ...arrows.get(value.arrow_uuid), ...value });
    for (const wiki of batch.wikis) {
      const concept = concepts.get(wiki.concept_uuid);
      if (!concept) throw new Error(`Journal wiki targets missing concept ${wiki.concept_uuid}`);
      concepts.set(wiki.concept_uuid, { ...concept, wiki_content: wiki.wiki_content });
    }
  }
  return { concepts: [...concepts.values()], arrows: [...arrows.values()] };
}

export function createJournalCoordinator({
  backendClient, path, onTiming = () => {}, retryMs = 1_000,
  maxPendingBytes = 64 * 1024 * 1024,
  maxPendingAppends = 32,
} = {}) {
  if (!backendClient || !path) throw new Error('backendClient and persistent journal path are required');
  const worker = new Worker(new URL('./journal-worker.js', import.meta.url), {
    workerData: { path: resolve(path), maxPendingBytes },
  });
  const pending = new Map();
  const pumps = new Map();
  const timers = new Map();
  const maintenance = new Map();
  const accepting = new Map();
  const recovering = new Set();
  const releasedBackupOwners = new Set();
  const holds = new Map();
  let backupOwnership = null;
  let backupGeneration = 0;
  const waiters = new Set();
  const projectionListeners = new Set();
  let nextId = 0;
  let closed = false;
  let closing = false;
  let fatalError = null;
  let closePromise = null;
  const streamKey = (kbId, epoch) => JSON.stringify([kbId, epoch]);
  let pendingAppends = 0;

  function failWorker(error) {
    fatalError = error;
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
    for (const waiter of waiters) waiter.reject(error);
    waiters.clear();
  }
  worker.on('error', failWorker);
  worker.on('exit', (code) => {
    if (!closed) failWorker(new Error(`Journal worker exited (${code})`));
  });
  worker.on('message', ({ id, value, error, code }) => {
    const request = pending.get(id);
    if (!request) return;
    pending.delete(id);
    if (error) {
      const failure = new Error(error);
      failure.code = code;
      request.reject(failure);
    } else request.resolve(value);
  });
  function call(op, args = {}) {
    if (fatalError) return Promise.reject(fatalError);
    if (closed) return Promise.reject(new Error('Journal is closed'));
    if (closing && op !== 'close') return Promise.reject(new Error('Journal is closing'));
    const id = ++nextId;
    return new Promise((resolveRequest, reject) => {
      pending.set(id, { resolve: resolveRequest, reject });
      worker.postMessage({ id, op, args });
    });
  }
  function signalApplied(kbId, epoch, sequence) {
    for (const waiter of waiters) {
      if (waiter.kbId === kbId && waiter.epoch === epoch && waiter.sequence <= sequence) {
        waiters.delete(waiter);
        waiter.resolve();
      }
    }
  }
  function kick(kbId, epoch) {
    const key = streamKey(kbId, epoch);
    if (closing || backupOwnership?.settling || pumps.has(key)) return;
    if (timers.has(key)) { clearTimeout(timers.get(key)); timers.delete(key); }
    const pump = (async () => {
      while (!closing) {
        if (holds.get(key)?.limitSequence === null) break;
        const next = await call('next', { kb_id: kbId, data_epoch: epoch });
        if (!next) break;
        // A publication hold may arrive while the read was in flight. The
        // check is synchronous with the decision to project this batch.
        const hold = holds.get(key);
        if (hold && (hold.limitSequence === null || next.batch.sequence > hold.limitSequence)) break;
        const started = performance.now();
        const queueMs = Date.now() - Date.parse(next.accepted_at);
        const response = await backendClient.applyDelta(next.slug, next.batch);
        const checkpoint = response.checkpoint ?? response;
        if (checkpoint.kb_id !== kbId || checkpoint.data_epoch !== epoch
          || checkpoint.applied_sequence < next.batch.sequence
          || (checkpoint.applied_sequence === next.batch.sequence && checkpoint.applied_batch_id !== next.batch.batch_id)) {
          throw new Error('TypeDB returned a mismatched applied checkpoint');
        }
        const checkpointStarted = performance.now();
        const receipt = await call('applied', { checkpoint });
        onTiming('projection', { kb_id: kbId, data_epoch: epoch, sequence: next.batch.sequence,
          queue_ms: queueMs, duration_ms: performance.now() - started,
          applied_checkpoint_ack_ms: performance.now() - checkpointStarted, timings: response.timings });
        signalApplied(kbId, epoch, receipt.applied_sequence);
        if (Number.isSafeInteger(response.activity_revision) && response.activity_revision >= 0) {
          const event = Object.freeze({ slug: next.slug, kb_id: kbId, data_epoch: epoch, revision: response.activity_revision });
          for (const listener of projectionListeners) {
            try {
              Promise.resolve(listener(event)).catch(() => console.warn('[CHANGES] Applied notification delivery failed'));
            } catch {
              console.warn('[CHANGES] Applied notification delivery failed');
            }
          }
        }
      }
    })();
    const settlement = pump.catch((error) => {
      onTiming('projection-failed', { kb_id: kbId, data_epoch: epoch, error_code: error.code ?? 'PROJECTION_FAILED' });
      if (!closing) {
        const timer = setTimeout(() => { timers.delete(key); kick(kbId, epoch); }, retryMs);
        timer.unref?.();
        timers.set(key, timer);
      }
    }).finally(() => { pumps.delete(key); });
    pumps.set(key, settlement);
  }
  function resumeProjection(kbId, epoch) {
    const running = pumps.get(streamKey(kbId, epoch));
    // A pump that already decided to stop must settle before a new one starts.
    if (running) void running.then(() => kick(kbId, epoch));
    else kick(kbId, epoch);
  }
  function cancelHolds(predicate) {
    for (const hold of [...holds.values()]) if (predicate(hold)) hold.end(true);
  }
  const startup = call('leases').then(async (leases) => {
    for (const lease of leases) maintenance.set(lease.ownership_id, { slug: lease.slug, kbId: lease.kb_id });
    for (const stream of await call('pending')) kick(stream.kb_id, stream.data_epoch);
  });
  void startup.catch(() => {});

  async function status(kbId, epoch, { allowMissing = false, slug } = {}) {
    return await call('status', { kb_id: kbId, data_epoch: epoch, allowMissing, slug });
  }
  async function waitForApplied(kbId, epoch, sequence, { timeoutMs = 30_000 } = {}) {
    await startup;
    if ((await status(kbId, epoch)).applied_sequence >= sequence) return;
    const waiter = { kbId, epoch, sequence };
    let timer;
    const promise = new Promise((resolveWait, reject) => {
      waiter.resolve = resolveWait;
      waiter.reject = reject;
      waiters.add(waiter);
      timer = setTimeout(() => reject(backupError('TIMEOUT')), timeoutMs);
    });
    try {
      if ((await status(kbId, epoch)).applied_sequence >= sequence) waiter.resolve();
      kick(kbId, epoch);
      await promise;
    } finally { clearTimeout(timer); waiters.delete(waiter); }
  }
  function backupError(code) {
    return Object.assign(new Error(code), { code });
  }
  function validateBackupOwner(ownershipId) {
    if (typeof ownershipId !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ownershipId)) {
      throw backupError('INVALID_REQUEST');
    }
  }
  function assertBackupWritable(generation = backupGeneration) {
    if (backupOwnership || generation !== backupGeneration) throw backupError('MAINTENANCE_IN_PROGRESS');
    return backupGeneration;
  }
  function assertBackupOwner(ownership) {
    if (ownership.cancelled || backupOwnership !== ownership) throw backupError('MAINTENANCE_OWNERSHIP_RELEASED');
    if (closing) throw new Error('Journal is closing');
    if (fatalError) throw fatalError;
  }
  async function withinBackupDeadline(promise, deadline) {
    let timer;
    try {
      const result = await Promise.race([
        promise,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(backupError('TIMEOUT')), Math.max(0, deadline - Date.now()));
        }),
      ]);
      if (Date.now() >= deadline) throw backupError('TIMEOUT');
      return result;
    } finally { clearTimeout(timer); }
  }
  async function drainBackup(ownership, deadline) {
    const wait = async (promise) => {
      const result = await withinBackupDeadline(promise, deadline);
      assertBackupOwner(ownership);
      return result;
    };
    await wait(startup);
    if (maintenance.size || (await wait(call('leases'))).length) {
      if (backupOwnership === ownership) backupOwnership = null;
      throw backupError('MAINTENANCE_IN_PROGRESS');
    }
    await wait(Promise.allSettled([
      ...[...accepting.values()].flatMap((active) => [...active]), ...recovering,
    ]));
    const streams = await wait(call('pending'));
    await wait(Promise.all(streams.map((stream) => waitForApplied(
      stream.kb_id, stream.data_epoch, stream.accepted_sequence,
      { timeoutMs: Math.max(1, deadline - Date.now()) },
    ))));
    ownership.settling = true;
    while (pumps.size) await wait(Promise.allSettled([...pumps.values()]));
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
    await wait(call('backup-settle'));
    ownership.drained = true;
    return { ownership_id: ownership.id };
  }
  function holdProjection(kbId, epoch) {
    if (closing || backupOwnership || [...maintenance.values()].some((lease) => lease.kbId === kbId)) {
      throw backupError('PUBLISH_BLOCKED');
    }
    const key = streamKey(kbId, epoch);
    if (holds.has(key)) throw backupError('PUBLISH_BLOCKED');
    const cancellation = Promise.withResolvers();
    const hold = {
      kbId, epoch, limitSequence: null, ended: false, cancelled: cancellation.promise,
      limit(sequence) {
        if (hold.ended) return;
        if (!Number.isSafeInteger(sequence) || sequence < 0) throw backupError('INVALID_REQUEST');
        hold.limitSequence = sequence;
        resumeProjection(kbId, epoch);
      },
      release() { hold.end(false); },
      end(cancelled) {
        if (hold.ended) return;
        hold.ended = true;
        if (holds.get(key) === hold) holds.delete(key);
        if (cancelled) cancellation.resolve();
        if (!closing) resumeProjection(kbId, epoch);
      },
    };
    holds.set(key, hold);
    return hold;
  }
  function assertWritable(slug, kbId) {
    if (closing) throw new Error('Journal is closing');
    assertBackupWritable();
    if ([...maintenance.values()].some((lease) => lease.slug === slug || lease.kbId === kbId)) {
      throw new Error('Knowledgebase maintenance owns this stream');
    }
  }

  return {
    onProjected(listener) {
      projectionListeners.add(listener);
      return () => projectionListeners.delete(listener);
    },
    recover(slug) {
      let generation;
      try {
        assertWritable(slug);
        generation = backupGeneration;
      } catch (error) { return Promise.reject(error); }
      const recovery = (async () => {
        const started = performance.now();
        await call('pin', { slug });
        const pinMs = performance.now() - started;
        try {
          assertBackupWritable(generation);
          const snapshotStarted = performance.now();
          const snapshot = await backendClient.fetchGraph(slug);
          const snapshotMs = performance.now() - snapshotStarted;
          assertBackupWritable(generation);
          assertWritable(slug, snapshot.checkpoint?.kb_id);
          const recovered = await call('recover', { slug, checkpoint: snapshot.checkpoint });
          assertBackupWritable(generation);
          const replayStarted = performance.now();
          const values = overlaySnapshot(snapshot, recovered.tail);
          kick(recovered.kb_id, recovered.data_epoch);
          onTiming('recovery', { kb_id: recovered.kb_id, batches: recovered.tail.length, pin_ms: pinMs, snapshot_ms: snapshotMs,
            journal_read_ms: replayStarted - snapshotStarted - snapshotMs, replay_ms: performance.now() - replayStarted,
            duration_ms: performance.now() - started });
          return { ...values, checkpoint: snapshot.checkpoint, accepted_sequence: recovered.accepted_sequence };
        } finally {
          await call('unpin', { slug });
          assertBackupWritable(generation);
        }
      })();
      recovering.add(recovery);
      void recovery.finally(() => { recovering.delete(recovery); }).catch(() => {});
      return recovery;
    },
    accept(slug, checkpoint, changes) {
      try { assertWritable(slug, checkpoint.kb_id); } catch (error) { return Promise.reject(error); }
      if (pendingAppends >= maxPendingAppends) return Promise.reject(new Error('Journal append capacity exceeded'));
      pendingAppends += 1;
      const receiptStarted = performance.now();
      const promise = call('append', { slug, checkpoint, changes, batchId: changes.batch_id ?? randomUUID() })
        .then((receipt) => {
          kick(receipt.kb_id, receipt.data_epoch);
          onTiming('journal-acceptance', { kb_id: receipt.kb_id, sequence: receipt.accepted_sequence,
            append_ms: receipt.append_ms, serialization_ms: receipt.serialization_ms, commit_ms: receipt.commit_ms,
            receipt_ms: performance.now() - receiptStarted });
          return receipt;
        });
      void promise.finally(() => { pendingAppends -= 1; }).catch(() => {});
      let active = accepting.get(checkpoint.kb_id);
      if (!active) { active = new Set(); accepting.set(checkpoint.kb_id, active); }
      active.add(promise);
      void promise.finally(() => { active.delete(promise); if (!active.size) accepting.delete(checkpoint.kb_id); }).catch(() => {});
      return promise;
    },
    status,
    waitForApplied,
    holdProjection,
    assertBackupWritable,
    acquireBackup(ownershipId, { timeoutMs = ROOM_STORE_SETTLE_TIMEOUT_MS } = {}) {
      try {
        validateBackupOwner(ownershipId);
        if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) throw backupError('INVALID_REQUEST');
        if (releasedBackupOwners.has(ownershipId)) throw backupError('MAINTENANCE_OWNERSHIP_RELEASED');
        if (backupOwnership) {
          if (backupOwnership.id !== ownershipId || backupOwnership.cancelled) throw backupError('MAINTENANCE_OWNERSHIP_MISMATCH');
          return backupOwnership.promise;
        }
        if (maintenance.size) throw backupError('MAINTENANCE_IN_PROGRESS');
        if (closing) throw new Error('Journal is closing');
        const ownership = { id: ownershipId, settling: false, drained: false, cancelled: false, promise: null };
        backupOwnership = ownership;
        backupGeneration += 1;
        // A capture hold would stall the drain below; its owner is told to retry.
        cancelHolds(() => true);
        ownership.promise = drainBackup(ownership, Date.now() + timeoutMs);
        return ownership.promise;
      } catch (error) { return Promise.reject(error); }
    },
    async checkBackup(ownershipId, { timeoutMs = ROOM_STORE_SETTLE_TIMEOUT_MS } = {}) {
      validateBackupOwner(ownershipId);
      const ownership = backupOwnership;
      if (!ownership || ownership.id !== ownershipId || ownership.cancelled) throw backupError('MAINTENANCE_OWNERSHIP_MISMATCH');
      const deadline = Date.now() + timeoutMs;
      await withinBackupDeadline(ownership.promise, deadline);
      assertBackupOwner(ownership);
      if (!ownership.drained || accepting.size || recovering.size || pumps.size || timers.size) throw backupError('MAINTENANCE_NOT_DRAINED');
      await withinBackupDeadline(call('backup-settle'), deadline);
      assertBackupOwner(ownership);
      return { ownership_id: ownershipId };
    },
    async releaseBackup(ownershipId) {
      validateBackupOwner(ownershipId);
      const ownership = backupOwnership;
      if (ownership && ownership.id !== ownershipId) throw backupError('MAINTENANCE_OWNERSHIP_MISMATCH');
      releasedBackupOwners.add(ownershipId);
      if (!ownership) return;
      ownership.cancelled = true;
      await ownership.promise.catch(() => {});
      if (backupOwnership === ownership) backupOwnership = null;
    },
    async leases() {
      await startup;
      return await call('leases');
    },
    async acquire(slug, kbId, ownershipId) {
      if (typeof ownershipId !== 'string' || !ownershipId) throw new Error('Maintenance ownership ID is required');
      if (closing) throw new Error('Journal is closing');
      assertBackupWritable();
      const previous = maintenance.get(ownershipId);
      if ((previous && (previous.slug !== slug || previous.kbId !== kbId))
        || [...maintenance.entries()].some(([id, lease]) => id !== ownershipId && (lease.slug === slug || lease.kbId === kbId))) {
        throw new Error('Knowledgebase maintenance owns this stream');
      }
      const reservation = previous ?? { slug, kbId };
      maintenance.set(ownershipId, reservation);
      cancelHolds((hold) => hold.kbId === kbId);
      try {
        await startup;
        await call('acquire', { slug, kb_id: kbId, ownership_id: ownershipId });
        await Promise.all([...(accepting.get(kbId) ?? [])]);
        const streams = await call('pending');
        await Promise.all(streams.filter((stream) => stream.kb_id === kbId)
          .map((stream) => waitForApplied(kbId, stream.data_epoch, stream.accepted_sequence)));
        // A cancellation received while draining must not grant ownership.
        return await call('acquire', { slug, kb_id: kbId, ownership_id: ownershipId });
      } catch (error) {
        if (['OWNERSHIP_CONFLICT', 'OWNERSHIP_RELEASED'].includes(error.code) && maintenance.get(ownershipId) === reservation) {
          maintenance.delete(ownershipId);
        }
        // Ambiguous failures remain fenced until the caller releases its known ID.
        throw error;
      }
    },
    async release(kbId, ownershipId, slug) {
      if (!slug || !kbId || !ownershipId) throw new Error('Exact maintenance ownership is required');
      assertBackupWritable();
      await startup;
      assertBackupWritable();
      await call('release', { kb_id: kbId, ownership_id: ownershipId, slug });
      maintenance.delete(ownershipId);
    },
    close() {
      if (closePromise) return closePromise;
      closing = true;
      cancelHolds(() => true);
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      projectionListeners.clear();
      for (const waiter of waiters) waiter.reject(new Error('Journal is closing'));
      waiters.clear();
      closePromise = (async () => {
        // Projection HTTP work does not own journal durability and must not delay shutdown.
        await Promise.allSettled([...accepting.values()].flatMap((active) => [...active]));
        try { await call('close'); } finally { closed = true; await worker.terminate(); }
      })();
      return closePromise;
    },
  };
}
