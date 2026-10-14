import test from 'node:test';
import assert from 'node:assert/strict';
import { Document } from '@hocuspocus/server';

import { createRoomRegistry } from '../src/room-registry.js';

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
} = {}) {
  let generation = 0;
  const registry = createRoomRegistry({
    hocuspocus,
    acceptDocumentChanges,
    idleTtlMs: 10,
    maxWarmDocuments,
    pendingAuthenticationTtlMs: 20,
    storeSettleTimeoutMs: 30,
    evictionDrainTimeoutMs: 50,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    generateGeneration: () => String(++generation).padStart(32, 'A'),
    logError() {},
  });
  return { clock, hocuspocus, registry };
}

test('the direct lease survives browser disconnect until the warm TTL expires', async () => {
  const { clock, hocuspocus, registry } = createRegistry();
  const room = await registry.openForStartup('kb-music', {});
  registry.authenticate('kb-music', room.generation, 'socket-1');
  await registry.connected({
    context: { roomGeneration: room.generation },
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
  registry.authenticate('kb-music', room.generation, 'socket-1');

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
  registry.authenticate(first.documentName, first.generation, 'socket-1');
  registry.authenticate(second.documentName, second.generation, 'socket-2');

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
  registry.authenticate(room.documentName, room.generation, socketId);
  await registry.connected({
    context: { roomGeneration: room.generation },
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
    context: { roomGeneration: room.generation },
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
    () => registry.authenticate(room.documentName, room.generation, 'socket-late'),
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
