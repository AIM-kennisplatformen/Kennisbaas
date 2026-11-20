import test from 'node:test';
import assert from 'node:assert/strict';
import { Document, Hocuspocus } from '@hocuspocus/server';

import { ACTIVITY_CAPTURE_FORMAT, createRoomRegistry } from '../src/room-registry.js';

function createClock() {
  let current = 0;
  const timers = new Set();
  return {
    now: () => current,
    setTimer(callback, delay) {
      const timer = { at: current + delay, callback, cancelled: false };
      timers.add(timer);
      return timer;
    },
    clearTimer(timer) {
      if (timer) timer.cancelled = true;
      timers.delete(timer);
    },
    async advance(milliseconds) {
      current += milliseconds;
      while (true) {
        const due = [...timers]
          .filter((timer) => !timer.cancelled && timer.at <= current)
          .sort((left, right) => left.at - right.at)[0];
        if (!due) break;
        timers.delete(due);
        due.callback();
        for (let turn = 0; turn < 12; turn += 1) await Promise.resolve();
      }
      for (let turn = 0; turn < 12; turn += 1) await Promise.resolve();
    },
  };
}

function createHocuspocusFake() {
  const documents = new Map();
  const opened = [];
  const unloaded = [];
  return {
    documents,
    opened,
    unloaded,
    async openDirectConnection(documentName) {
      let document = documents.get(documentName);
      if (!document) {
        document = new Document(documentName);
        document.isLoading = false;
        document.__loadState = 'loaded';
        documents.set(documentName, document);
      }
      document.addDirectConnection();
      const lease = {
        document,
        async disconnect() {
          if (!this.document) return;
          this.document.removeDirectConnection();
          this.document = null;
        },
      };
      opened.push({ documentName, document, lease });
      return lease;
    },
    flushPendingStores() {},
    async unloadDocument(document) {
      if (document.getConnectionsCount() > 0) return;
      documents.delete(document.name);
      unloaded.push(document.name);
      document.destroy();
    },
  };
}

function createRegistry({
  clock = createClock(),
  hocuspocus = createHocuspocusFake(),
  maxWarmDocuments = 2,
  acceptDocumentChanges = async () => ({}),
  storeSettleTimeoutMs = 30,
  evictionDrainTimeoutMs = 50,
} = {}) {
  let generation = 0;
  const registry = createRoomRegistry({
    hocuspocus,
    acceptDocumentChanges,
    idleTtlMs: 10,
    maxWarmDocuments,
    pendingAuthenticationTtlMs: 20,
    storeSettleTimeoutMs,
    evictionDrainTimeoutMs,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    generateGeneration: () => String(++generation).padStart(32, 'A'),
    logError() {},
  });
  return { clock, hocuspocus, registry };
}

test('only the negotiated graph format can reserve a room or pass its sync fence', async () => {
  const { registry } = createRegistry();
  const room = await registry.openForStartup('kb-music', {});
  for (const format of [undefined, '1', '2', '03', '3.0']) {
    assert.throws(() => registry.authenticate(room.documentName, room.generation, 'rejected', format, String(ACTIVITY_CAPTURE_FORMAT)),
      (error) => error.reason === 'GRAPH_FORMAT_MISMATCH');
  }
  assert.equal(room.pendingAuthentications.size, 0);
  registry.authenticate(room.documentName, room.generation, 'matching', '3', String(ACTIVITY_CAPTURE_FORMAT));
  for (const format of [undefined, 1, 2, '3']) {
    assert.throws(() => registry.beforeSync({
      context: { roomGeneration: room.generation, graphRecordFormat: format, activityCaptureFormat: ACTIVITY_CAPTURE_FORMAT },
      document: room.document, documentName: room.documentName,
    }), (error) => error.reason === 'GRAPH_FORMAT_MISMATCH');
  }
  assert.doesNotThrow(() => registry.beforeSync({
    context: { roomGeneration: room.generation, graphRecordFormat: 3, activityCaptureFormat: ACTIVITY_CAPTURE_FORMAT },
    document: room.document, documentName: room.documentName,
  }));
  await registry.shutdown();
});

test('the direct lease survives browser disconnect until the warm TTL expires', async () => {
  const { clock, hocuspocus, registry } = createRegistry();
  const room = await registry.openForStartup('kb-music', {});
  registry.authenticate('kb-music', room.generation, 'socket-1', '3', String(ACTIVITY_CAPTURE_FORMAT));
  await registry.connected({
    context: { roomGeneration: room.generation, graphRecordFormat: 3, activityCaptureFormat: ACTIVITY_CAPTURE_FORMAT },
    document: room.document,
    documentName: room.documentName,
    socketId: 'socket-1',
    connection: {},
  });
  await registry.disconnected({ documentName: room.documentName, socketId: 'socket-1' });

  assert.equal(room.document.directConnectionsCount, 1);
  assert.equal(room.state, 'warm');
  await clock.advance(9);
  assert.equal(hocuspocus.documents.get(room.documentName), room.document);
  await clock.advance(1);
  assert.equal(hocuspocus.documents.has(room.documentName), false);
  await registry.shutdown();
});

test('a pending authentication delays TTL eviction but cannot retain the room indefinitely', async () => {
  const { clock, hocuspocus, registry } = createRegistry();
  const room = await registry.openForStartup('kb-music', {});
  registry.authenticate('kb-music', room.generation, 'socket-1', '3', String(ACTIVITY_CAPTURE_FORMAT));

  await clock.advance(10);
  assert.equal(hocuspocus.documents.get(room.documentName), room.document);
  await clock.advance(10);
  assert.equal(hocuspocus.documents.has(room.documentName), false);
  await registry.shutdown();
});

test('warm-room capacity evicts the least-recently-used eligible room', async () => {
  const { clock, hocuspocus, registry } = createRegistry({ maxWarmDocuments: 2 });
  await registry.openForStartup('kb-first', {});
  await clock.advance(1);
  await registry.openForStartup('kb-second', {});
  await clock.advance(1);
  await registry.openForStartup('kb-third', {});

  assert.deepEqual([...hocuspocus.documents.keys()].sort(), ['kb-second', 'kb-third']);
  assert.deepEqual(hocuspocus.unloaded, ['kb-first']);
  await registry.shutdown();
});

test('capacity rejects a new warm room when pending authentications protect every candidate', async () => {
  const { registry } = createRegistry({ maxWarmDocuments: 2 });
  const first = await registry.openForStartup('kb-first', {});
  const second = await registry.openForStartup('kb-second', {});
  registry.authenticate(first.documentName, first.generation, 'socket-1', '3', String(ACTIVITY_CAPTURE_FORMAT));
  registry.authenticate(second.documentName, second.generation, 'socket-2', '3', String(ACTIVITY_CAPTURE_FORMAT));

  await assert.rejects(
    registry.openForStartup('kb-third', {}),
    (error) => error.code === 'WARM_ROOM_CAPACITY_EXCEEDED',
  );
  await registry.shutdown();
});

test('failed final acceptance retains the warm room and lease for a later retry', async () => {
  let fails = true;
  const { registry, hocuspocus } = createRegistry({
    acceptDocumentChanges: async () => {
      if (fails) throw Object.assign(new Error('secret journal detail'), { code: 'PERSISTENCE_FAILED' });
    },
  });
  const room = await registry.openForStartup('kb-music', {});
  assert.equal(await registry.evict(room.documentName, { reason: 'capacity' }), false);
  assert.equal(room.document.directConnectionsCount, 1);
  assert.equal(hocuspocus.documents.get(room.documentName), room.document);
  assert.deepEqual(room.lastPersistenceFailure, { at: 0, code: 'PERSISTENCE_FAILED' });
  fails = false;
  assert.equal(await registry.evict(room.documentName), true);
  await registry.shutdown();
});

test('shutdown unloads rooms after the persistence bound expires', async () => {
  const clock = createClock();
  const hocuspocus = createHocuspocusFake();
  const { registry } = createRegistry({
    clock,
    hocuspocus,
    acceptDocumentChanges: async () => new Promise(() => {}),
  });
  await registry.openForStartup('kb-music', {});

  const shutdown = registry.shutdown();
  await clock.advance(30);
  await shutdown;

  assert.equal(hocuspocus.documents.size, 0);
});

async function connectBrowser(registry, room, socketId) {
  registry.authenticate(room.documentName, room.generation, socketId, '3', String(ACTIVITY_CAPTURE_FORMAT));
  await registry.connected({
    context: { roomGeneration: room.generation, graphRecordFormat: 3, activityCaptureFormat: ACTIVITY_CAPTURE_FORMAT },
    document: room.document,
    documentName: room.documentName,
    socketId,
    connection: {},
  });
}

test('a draining eviction waits for a closing tab to disconnect, then unloads', async () => {
  const { clock, hocuspocus, registry } = createRegistry();
  const room = await registry.openForStartup('kb-music', {});
  await connectBrowser(registry, room, 'socket-1');

  let settled = false;
  const eviction = registry.evict(room.documentName, { drain: true }).then((result) => {
    settled = true;
    return result;
  });
  await clock.advance(25);
  assert.equal(settled, false);
  assert.equal(room.state, 'active');

  await registry.disconnected({ documentName: room.documentName, socketId: 'socket-1' });
  await clock.advance(25);

  assert.equal(await eviction, true);
  assert.equal(hocuspocus.documents.has(room.documentName), false);
  await registry.shutdown();
});

test('a draining eviction refuses a client that stays connected and leaves the room usable', async () => {
  const { clock, hocuspocus, registry } = createRegistry();
  const room = await registry.openForStartup('kb-music', {});
  await connectBrowser(registry, room, 'socket-1');

  const eviction = registry.evict(room.documentName, { drain: true });
  await clock.advance(50);

  assert.equal(await eviction, false);
  assert.equal(hocuspocus.documents.get(room.documentName), room.document);
  assert.notEqual(room.state, 'evicting');
  assert.doesNotThrow(() => registry.beforeSync({
    context: { roomGeneration: room.generation, graphRecordFormat: 3, activityCaptureFormat: ACTIVITY_CAPTURE_FORMAT },
    document: room.document,
    documentName: room.documentName,
  }));
  await registry.shutdown();
});

test('a draining eviction blocks new work and waits for an in-flight protected operation', async () => {
  const { clock, hocuspocus, registry } = createRegistry();
  const room = await registry.openForStartup('kb-music', {});
  room.protectedOperations = 1;

  let settled = false;
  const eviction = registry.evict(room.documentName, { drain: true }).then((result) => {
    settled = true;
    return result;
  });
  await clock.advance(25);
  assert.equal(settled, false);
  assert.equal(room.state, 'evicting');
  assert.throws(
    () => registry.authenticate(room.documentName, room.generation, 'socket-late', '3', String(ACTIVITY_CAPTURE_FORMAT)),
    (error) => error.code === 'ROOM_GENERATION_CHANGED',
  );

  room.protectedOperations = 0;
  await clock.advance(25);

  assert.equal(await eviction, true);
  assert.equal(hocuspocus.documents.has(room.documentName), false);
  await registry.shutdown();
});

test('a draining eviction gives up on a stuck protected operation and restores the room', async () => {
  const { clock, hocuspocus, registry } = createRegistry();
  const room = await registry.openForStartup('kb-music', {});
  room.protectedOperations = 1;

  const eviction = registry.evict(room.documentName, { drain: true });
  await clock.advance(30);
  await clock.advance(50);

  assert.equal(await eviction, false);
  assert.equal(room.state, 'warm');
  assert.equal(hocuspocus.documents.get(room.documentName), room.document);
  room.protectedOperations = 0;
  await registry.shutdown();
});

test('forced maintenance does not inherit a refused ordinary drain or persist again', async () => {
  let accepted = 0;
  let closed = 0;
  const { clock, registry, hocuspocus } = createRegistry({
    acceptDocumentChanges: async () => { accepted += 1; },
  });
  const room = await registry.openForStartup('kb-music', {});
  await connectBrowser(registry, room, 'browser');
  room.browserConnections.set('browser', { close: () => { closed += 1; } });
  registry.authenticate(room.documentName, room.generation, 'pending', '3', String(ACTIVITY_CAPTURE_FORMAT));

  const ordinary = registry.evict(room.documentName, { drain: true });
  const forced = registry.evict(room.documentName, {
    force: true, skipPersistence: true, reason: 'maintenance',
  });
  assert.notEqual(forced, ordinary);
  await clock.advance(50);

  assert.equal(await ordinary, false);
  assert.equal(await forced, true);
  assert.equal(accepted, 0);
  assert.equal(closed, 1);
  assert.equal(room.pendingAuthentications.size, 0);
  assert.equal(room.document.directConnectionsCount, 0);
  assert.equal(hocuspocus.documents.size, 0);
  await registry.shutdown();
});

test('shutdown overlapping an ordinary drain still accepts and releases the direct lease', async () => {
  let accepted = 0;
  const { clock, registry, hocuspocus } = createRegistry({
    acceptDocumentChanges: async () => { accepted += 1; },
  });
  const room = await registry.openForStartup('kb-music', {});
  await connectBrowser(registry, room, 'browser');
  const ordinary = registry.evict(room.documentName, { drain: true });
  const shutdown = registry.shutdown();
  await clock.advance(50);
  assert.equal(await ordinary, false);
  await shutdown;

  assert.equal(accepted, 1);
  assert.equal(room.document.directConnectionsCount, 0);
  assert.equal(room.lease.document, null);
  assert.equal(hocuspocus.documents.size, 0);
});

test('queued force requests never unload a replacement room generation', async () => {
  const { clock, registry, hocuspocus } = createRegistry();
  const oldRoom = await registry.openForStartup('kb-music', {});
  await connectBrowser(registry, oldRoom, 'browser');
  const ordinary = registry.evict(oldRoom.documentName, { drain: true });
  const firstForce = registry.evict(oldRoom.documentName, {
    force: true, skipPersistence: true, reason: 'maintenance',
  });
  const secondForce = registry.evict(oldRoom.documentName, { force: true, reason: 'shutdown' });
  const replacement = firstForce.then(() => registry.openForStartup(oldRoom.documentName, {}));
  await clock.advance(50);

  assert.equal(await ordinary, false);
  assert.equal(await firstForce, true);
  assert.equal(await secondForce, true);
  const newRoom = await replacement;
  assert.notEqual(newRoom.generation, oldRoom.generation);
  assert.equal(registry.rooms.get(newRoom.documentName), newRoom);
  assert.equal(hocuspocus.documents.get(newRoom.documentName), newRoom.document);
  assert.equal(newRoom.document.directConnectionsCount, 1);
  await registry.shutdown();
});

test('unload covers browser drain, protected work and final acceptance within its compound bound', async () => {
  const clock = createClock();
  let finalAcceptanceStarted = false;
  const { registry, hocuspocus } = createRegistry({
    clock,
    storeSettleTimeoutMs: 30_000,
    evictionDrainTimeoutMs: 5_000,
    acceptDocumentChanges: () => {
      finalAcceptanceStarted = true;
      return new Promise((resolve) => clock.setTimer(resolve, 29_975));
    },
  });
  const room = await registry.openForStartup('kb-music', {});
  await connectBrowser(registry, room, 'browser');
  room.protectedOperations = 1;
  const eviction = registry.evict(room.documentName, { drain: true });
  await clock.advance(4_975);
  await registry.disconnected({ documentName: room.documentName, socketId: 'browser' });
  await clock.advance(25);
  await clock.advance(29_975);
  room.protectedOperations = 0;
  await clock.advance(25);
  assert.equal(finalAcceptanceStarted, true);
  await clock.advance(29_975);

  assert.equal(await eviction, true);
  assert.equal(clock.now(), 64_975);
  assert.equal(hocuspocus.documents.size, 0);
  await registry.shutdown();
});

test('a stuck final acceptance refuses unload at the compound deadline without releasing its lease', async () => {
  const { clock, registry, hocuspocus } = createRegistry({
    acceptDocumentChanges: () => new Promise(() => {}),
  });
  const room = await registry.openForStartup('kb-music', {});
  const eviction = registry.evict(room.documentName, { drain: true });
  await clock.advance(0);
  await clock.advance(30);

  assert.equal(await eviction, false);
  assert.equal(hocuspocus.documents.get(room.documentName), room.document);
  assert.equal(room.document.directConnectionsCount, 1);
  assert.equal(room.state, 'warm');
  const shutdown = registry.shutdown();
  await clock.advance(30);
  await shutdown;
  assert.equal(room.document.directConnectionsCount, 0);
});

test('shutdown keeps its final acceptance when a later maintenance force requests skipping persistence', async () => {
  let accepted = 0;
  const { clock, registry } = createRegistry({
    acceptDocumentChanges: async () => { accepted += 1; },
  });
  const room = await registry.openForStartup('kb-music', {});
  await connectBrowser(registry, room, 'browser');
  const ordinary = registry.evict(room.documentName, { drain: true });
  const shutdown = registry.shutdown();
  const maintenance = registry.evict(room.documentName, {
    force: true, skipPersistence: true, reason: 'maintenance',
  });
  await clock.advance(50);

  assert.equal(await ordinary, false);
  await shutdown;
  assert.equal(await maintenance, true);
  assert.equal(accepted, 1);
  assert.equal(room.document.directConnectionsCount, 0);
});

test('shutdown releases the direct lease without starting another unbounded disconnect store', async () => {
  const { clock, registry, hocuspocus } = createRegistry({
    acceptDocumentChanges: () => new Promise(() => {}),
  });
  const room = await registry.openForStartup('kb-music', {});
  let duplicateStores = 0;
  room.lease.disconnect = () => {
    duplicateStores += 1;
    return new Promise(() => {});
  };
  let completed = false;
  const shutdown = registry.shutdown().then(() => { completed = true; });
  await clock.advance(30);

  assert.equal(completed, true);
  assert.equal(duplicateStores, 0);
  assert.equal(room.document.directConnectionsCount, 0);
  assert.equal(room.lease.document, null);
  assert.equal(hocuspocus.documents.size, 0);
  await shutdown;
});

test('concurrent shutdown callers wait for the same lease release', async () => {
  const { clock, registry } = createRegistry({
    acceptDocumentChanges: () => new Promise(() => {}),
  });
  const room = await registry.openForStartup('kb-music', {});
  const first = registry.shutdown();
  const second = registry.shutdown();
  assert.equal(first, second);
  assert.equal(room.document.directConnectionsCount, 1);
  await clock.advance(30);
  await second;
  assert.equal(room.document.directConnectionsCount, 0);
});

test('real Hocuspocus releases its lease after bounded shutdown without another onStoreDocument', { timeout: 1_000 }, async () => {
  let stores = 0;
  const hocuspocus = new Hocuspocus({
    onLoadDocument({ document }) { document.__loadState = 'loaded'; },
    onStoreDocument() {
      stores += 1;
      return new Promise(() => {});
    },
  });
  const { clock, registry } = createRegistry({
    hocuspocus,
    acceptDocumentChanges: () => new Promise(() => {}),
  });
  const room = await registry.openForStartup('kb-music', {});
  const shutdown = registry.shutdown();
  await clock.advance(30);
  await shutdown;

  assert.equal(stores, 0);
  assert.equal(room.document.directConnectionsCount, 0);
  assert.equal(room.lease.document, null);
  assert.equal(room.document.isDestroyed, true);
  assert.equal(hocuspocus.documents.size, 0);
});

test('shutdown also releases a lease whose room was still loading when shutdown began', async () => {
  const hocuspocus = createHocuspocusFake();
  const opened = Promise.withResolvers();
  const releaseLoad = Promise.withResolvers();
  const open = hocuspocus.openDirectConnection.bind(hocuspocus);
  hocuspocus.openDirectConnection = async (documentName) => {
    const lease = await open(documentName);
    opened.resolve();
    await releaseLoad.promise;
    return lease;
  };
  const { registry } = createRegistry({ hocuspocus });
  const loading = registry.openForStartup('kb-music', {});
  await opened.promise;
  const shutdown = registry.shutdown();
  releaseLoad.resolve();
  const room = await loading;
  await shutdown;

  assert.equal(room.document.directConnectionsCount, 0);
  assert.equal(hocuspocus.documents.size, 0);
});

test('a queued shutdown bounds the ordinary drain and its own final acceptance together', async () => {
  let accepted = 0;
  const { clock, registry, hocuspocus } = createRegistry({
    acceptDocumentChanges: () => { accepted += 1; return new Promise(() => {}); },
  });
  const room = await registry.openForStartup('kb-music', {});
  await connectBrowser(registry, room, 'browser');
  room.protectedOperations = 1;
  const ordinary = registry.evict(room.documentName, { drain: true });
  const shutdown = registry.shutdown();
  await clock.advance(49);
  await registry.disconnected({ documentName: room.documentName, socketId: 'browser' });
  await clock.advance(1);
  await clock.advance(29);
  room.protectedOperations = 0;
  await clock.advance(1);
  await clock.advance(30);
  assert.equal(await ordinary, false);
  await clock.advance(30);
  await shutdown;

  assert.equal(clock.now(), 140); // D + 3*S = 50 + 3*30.
  assert.equal(accepted, 2);
  assert.equal(room.document.directConnectionsCount, 0);
  assert.equal(hocuspocus.documents.size, 0);
});


test('activity capture protocol fences registry admission and later sync independently of graph format', async (t) => {
  const { registry } = createRegistry();
  t.after(() => registry.shutdown());
  const room = await registry.openForStartup('kb-music', {});
  for (const format of [undefined, '0', '1', '2', '3', '4', '5', '7', '06', '6.0']) {
    assert.throws(() => registry.authenticate(room.documentName, room.generation, 'bad-activity', '3', format),
      (error) => error.code === 'ACTIVITY_FORMAT_MISMATCH' && error.reason === 'ACTIVITY_FORMAT_MISMATCH');
  }
  assert.equal(registry.authenticate(room.documentName, room.generation, 'matched-activity', '3', String(ACTIVITY_CAPTURE_FORMAT)).document, room.document);
  for (const format of [undefined, 0, 1, 2, 3, 4, 5, 7, '6']) {
    assert.throws(() => registry.beforeSync({
      context: { roomGeneration: room.generation, graphRecordFormat: 3, activityCaptureFormat: format },
      document: room.document, documentName: room.documentName,
    }), (error) => error.code === 'ACTIVITY_FORMAT_MISMATCH' && error.reason === 'ACTIVITY_FORMAT_MISMATCH');
  }
  assert.doesNotThrow(() => registry.beforeSync({
    context: { roomGeneration: room.generation, graphRecordFormat: 3, activityCaptureFormat: ACTIVITY_CAPTURE_FORMAT },
    document: room.document, documentName: room.documentName,
  }));
  assert.throws(() => registry.authenticate(room.documentName, room.generation, 'both-mismatched', '1', '7'),
    (error) => error.reason === 'GRAPH_FORMAT_MISMATCH');
  assert.throws(() => registry.beforeSync({
    context: { roomGeneration: room.generation, graphRecordFormat: 1, activityCaptureFormat: 7 },
    document: room.document, documentName: room.documentName,
  }), (error) => error.reason === 'GRAPH_FORMAT_MISMATCH');
});
