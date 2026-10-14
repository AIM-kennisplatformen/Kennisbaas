import crypto from 'node:crypto';

const GENERATION_PATTERN = /^[A-Za-z0-9_-]{32}$/;
const DEFAULT_IDLE_TTL_MS = 600_000;
const DEFAULT_PENDING_AUTH_TTL_MS = 10_000;
const DEFAULT_STORE_SETTLE_TIMEOUT_MS = 30_000;
const DEFAULT_EVICTION_DRAIN_TIMEOUT_MS = 5_000;
const EVICTION_DRAIN_POLL_MS = 25;
const DEFAULT_MAX_PENDING_AUTHENTICATIONS = 100;

export const RoomFailureReason = Object.freeze({
  AUTHENTICATION_FAILED: 'AUTHENTICATION_FAILED',
  GRAPH_LOAD_FAILED: 'GRAPH_LOAD_FAILED',
  ROOM_GENERATION_MISSING: 'ROOM_GENERATION_MISSING',
  ROOM_GENERATION_INVALID: 'ROOM_GENERATION_INVALID',
  ROOM_GENERATION_CHANGED: 'ROOM_GENERATION_CHANGED',
  STARTUP_STATUS_UNAVAILABLE: 'STARTUP_STATUS_UNAVAILABLE',
  WARM_ROOM_CAPACITY_EXCEEDED: 'WARM_ROOM_CAPACITY_EXCEEDED',
  PENDING_AUTHENTICATION_LIMIT: 'PENDING_AUTHENTICATION_LIMIT',
});

export function roomError(reason, message = reason) {
  const error = new Error(message);
  error.code = reason;
  error.reason = reason;
  return error;
}

export function isValidRoomGeneration(value) {
  return typeof value === 'string' && GENERATION_PATTERN.test(value);
}

function positiveInteger(value, name) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}

function nonNegativeInteger(value, name) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`${name} must be a non-negative integer`);
  }
  return parsed;
}

function safeFailureCode(error) {
  if (typeof error?.code === 'string' && /^[A-Z0-9_]+$/.test(error.code)) {
    return error.code;
  }
  return error?.name === 'Error' ? 'ERROR' : 'UNKNOWN_ERROR';
}

function documentLoadedSuccessfully(document) {
  return Boolean(document)
    && document.__graphLoadFailed !== true
    && document.__graphLoadInvalid !== true
    && typeof document.getMap === 'function'
    && typeof document.getArray === 'function'
    && typeof document.getConnections === 'function';
}

export function createRoomRegistry({
  hocuspocus,
  acceptDocumentChanges,
  idleTtlMs = DEFAULT_IDLE_TTL_MS,
  maxWarmDocuments,
  pendingAuthenticationTtlMs = DEFAULT_PENDING_AUTH_TTL_MS,
  storeSettleTimeoutMs = DEFAULT_STORE_SETTLE_TIMEOUT_MS,
  evictionDrainTimeoutMs = DEFAULT_EVICTION_DRAIN_TIMEOUT_MS,
  maxPendingAuthentications = DEFAULT_MAX_PENDING_AUTHENTICATIONS,
  now = () => Date.now(),
  setTimer = (callback, delay) => setTimeout(callback, delay),
  clearTimer = (timer) => clearTimeout(timer),
  generateGeneration = () => crypto.randomBytes(24).toString('base64url').slice(0, 32),
  logError = console.error,
} = {}) {
  if (!hocuspocus?.documents || typeof hocuspocus.openDirectConnection !== 'function') {
    throw new Error('A Hocuspocus 4.6 collaboration core is required');
  }
  if (typeof acceptDocumentChanges !== 'function') {
    throw new Error('acceptDocumentChanges is required');
  }

  const ttlMs = nonNegativeInteger(idleTtlMs, 'ROOM_IDLE_TTL_MS');
  const warmLimit = positiveInteger(maxWarmDocuments, 'ROOM_IDLE_MAX_WARM_DOCUMENTS');
  const pendingTtlMs = positiveInteger(
    pendingAuthenticationTtlMs,
    'pendingAuthenticationTtlMs',
  );
  const settleTimeoutMs = positiveInteger(storeSettleTimeoutMs, 'storeSettleTimeoutMs');
  const drainTimeoutMs = positiveInteger(evictionDrainTimeoutMs, 'evictionDrainTimeoutMs');
  const pendingLimit = positiveInteger(maxPendingAuthentications, 'maxPendingAuthentications');
  const rooms = new Map();
  const loadingRooms = new Map();
  let stopped = false;

  function clearIdleTimer(record) {
    if (record.idleTimer !== null) {
      clearTimer(record.idleTimer);
      record.idleTimer = null;
    }
  }

  function releasePendingAuthentication(record, socketId) {
    const pending = record?.pendingAuthentications.get(socketId);
    if (!pending) return false;
    clearTimer(pending.timer);
    record.pendingAuthentications.delete(socketId);
    return true;
  }

  function scheduleIdle(record) {
    clearIdleTimer(record);
    if (record.state === 'evicting' || record.browserConnections.size > 0) return;
    record.state = 'warm';
    record.lastUsed = now();
    record.idleDeadline = record.lastUsed + ttlMs;
    record.idleTimer = setTimer(() => {
      record.idleTimer = null;
      void evict(record.documentName, { reason: 'ttl' });
    }, ttlMs);
  }

  function withSettleTimeout(promise) {
    let timer;
    return Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimer(() => reject(roomError('TIMEOUT')), settleTimeoutMs);
      }),
    ]).finally(() => clearTimer(timer));
  }

  async function forceActualUnload(record) {
    const { document, documentName } = record;
    if (hocuspocus.documents.get(documentName) !== document) return;

    await hocuspocus.unloadDocument(document);
    if (hocuspocus.documents.get(documentName) !== document) return;

    // A store that exceeded the shutdown bound keeps Hocuspocus' save mutex
    // locked, so unloadDocument correctly refuses to destroy it. The registry
    // has already called that API and deliberately completes forced eviction.
    hocuspocus.documents.delete(documentName);
    document.destroy();
    await hocuspocus.hooks?.('afterUnloadDocument', { instance: hocuspocus, documentName });
  }

  async function waitUntil(predicate, timeoutMs) {
    const deadline = now() + timeoutMs;
    while (!predicate()) {
      if (now() >= deadline) return false;
      await new Promise((resolve) => setTimer(resolve, EVICTION_DRAIN_POLL_MS));
    }
    return true;
  }

  async function runEviction(
    record,
    {
      force = false,
      reason = 'explicit',
      skipPersistence = false,
      drain = false,
    } = {},
  ) {
    if (rooms.get(record.documentName) !== record) return false;
    if (drain && !force) {
      // A tab that just closed stays registered until its socket close reaches
      // onDisconnect. Wait for that without touching the room, so a client
      // that really stays connected keeps syncing and the eviction is refused
      // after a bounded delay.
      await waitUntil(
        () => record.browserConnections.size === 0 && record.pendingAuthentications.size === 0,
        drainTimeoutMs,
      );
      if (rooms.get(record.documentName) !== record) return false;
    }
    if (!force && (
      record.browserConnections.size > 0
      || record.pendingAuthentications.size > 0
      || (!drain && record.protectedOperations > 0)
    )) {
      return false;
    }

    // `evicting` first: new authentications, syncs and acceptances are
    // refused from here on, so the drain below can only shrink.
    record.state = 'evicting';
    record.evictionReason = reason;
    clearIdleTimer(record);

    // A protected operation (an in-flight stateless acceptance or projection
    // status request) outlives the tab that started it. Now that the room is
    // evicting it fails its next beforeSync check and releases the room.
    if (drain && !force && !await waitUntil(
      () => record.protectedOperations === 0,
      settleTimeoutMs,
    )) {
      record.state = 'warm';
      record.evictionReason = null;
      scheduleIdle(record);
      return false;
    }

    if (force) {
      for (const connection of record.browserConnections.values()) {
        try {
          connection.close?.({ code: 4205, reason: RoomFailureReason.STARTUP_STATUS_UNAVAILABLE });
        } catch {
          // The socket close path will be observed separately when available.
        }
      }
      record.browserConnections.clear();
      for (const socketId of [...record.pendingAuthentications.keys()]) {
        releasePendingAuthentication(record, socketId);
      }
    }

    if (skipPersistence && force) {
      record.document.__forceRoomUnload = true;
      record.document.removeDirectConnection();
      record.lease.document = null;
    } else {
      try {
        await withSettleTimeout(acceptDocumentChanges(record.documentName, record.document));
      } catch (error) {
        record.lastPersistenceFailure = {
          at: now(),
          code: safeFailureCode(error),
        };
        logError(
          `[RoomRegistry] Final persistence failed for "${record.documentName}" during ${reason}: `
          + record.lastPersistenceFailure.code,
        );
        if (!force || reason !== 'shutdown') {
          scheduleIdle(record);
          return false;
        }
      }

      record.document.__forceRoomUnload = true;
      try {
        await record.lease.disconnect({ unloadImmediately: false });
      } catch (error) {
        logError(
          `[RoomRegistry] Lease release failed for "${record.documentName}": ${safeFailureCode(error)}`,
        );
      }

    }
    await forceActualUnload(record);

    if (hocuspocus.documents.get(record.documentName) !== record.document) {
      rooms.delete(record.documentName);
      return true;
    }
    return false;
  }

  function evict(documentName, options = {}) {
    const record = rooms.get(documentName);
    if (!record) return Promise.resolve(false);
    if (record.evictionPromise) return record.evictionPromise;

    record.evictionPromise = runEviction(record, options).finally(() => {
      record.evictionPromise = null;
    });
    return record.evictionPromise;
  }

  function eligibleWarmRooms(exceptDocumentName = null) {
    return [...rooms.values()]
      .filter((record) => record.documentName !== exceptDocumentName)
      .filter((record) => record.state === 'warm')
      .filter((record) => record.protectedOperations === 0)
      .filter((record) => record.browserConnections.size === 0)
      .filter((record) => record.pendingAuthentications.size === 0)
      .sort((left, right) => left.lastUsed - right.lastUsed);
  }

  async function ensureWarmCapacity(exceptDocumentName = null, reservedSlots = 0) {
    while (
      [...rooms.values()].filter((record) => record.state === 'warm').length + reservedSlots
      > warmLimit
    ) {
      const candidate = eligibleWarmRooms(exceptDocumentName)[0];
      if (!candidate) {
        throw roomError(RoomFailureReason.WARM_ROOM_CAPACITY_EXCEEDED);
      }
      const unloaded = await evict(candidate.documentName, { reason: 'capacity' });
      if (!unloaded) {
        throw roomError(RoomFailureReason.WARM_ROOM_CAPACITY_EXCEEDED);
      }
    }
  }

  async function openForStartup(documentName, context) {
    if (stopped) throw roomError(RoomFailureReason.STARTUP_STATUS_UNAVAILABLE);
    const current = rooms.get(documentName);
    if (current) {
      if (current.state === 'evicting') {
        throw roomError(RoomFailureReason.STARTUP_STATUS_UNAVAILABLE);
      }
      if (current.browserConnections.size === 0) scheduleIdle(current);
      return current;
    }
    const loading = loadingRooms.get(documentName);
    if (loading) return loading;

    const load = (async () => {
      await ensureWarmCapacity(documentName, 1);
      const lease = await hocuspocus.openDirectConnection(documentName, context);
      const document = lease.document;
      if (!documentLoadedSuccessfully(document)) {
        try {
          await lease.disconnect({ unloadImmediately: true });
        } catch {
          // The failed load is already represented by the safe startup error.
        }
        throw roomError(RoomFailureReason.GRAPH_LOAD_FAILED);
      }

      const generation = generateGeneration();
      if (!isValidRoomGeneration(generation)) {
        await lease.disconnect({ unloadImmediately: true });
        throw new Error('Generation source returned an invalid value');
      }
      const loadedAt = now();
      const record = {
        documentName,
        generation,
        document,
        lease,
        state: 'warm',
        browserConnections: new Map(),
        pendingAuthentications: new Map(),
        idleDeadline: null,
        idleTimer: null,
        lastUsed: loadedAt,
        evictionPromise: null,
        evictionReason: null,
        lastPersistenceFailure: null,
        loadState: document.__loadState === 'loaded' ? 'loaded' : 'missing',
        protectedOperations: 0,
      };
      rooms.set(documentName, record);
      scheduleIdle(record);
      return record;
    })().finally(() => loadingRooms.delete(documentName));

    loadingRooms.set(documentName, load);
    return load;
  }

  function authenticate(documentName, generation, socketId) {
    if (generation === undefined || generation === null || generation === '') {
      throw roomError(RoomFailureReason.ROOM_GENERATION_MISSING);
    }
    if (!isValidRoomGeneration(generation)) {
      throw roomError(RoomFailureReason.ROOM_GENERATION_INVALID);
    }
    const record = rooms.get(documentName);
    if (
      stopped
      || !record
      || record.state === 'evicting'
      || record.generation !== generation
      || hocuspocus.documents.get(documentName) !== record.document
    ) {
      throw roomError(RoomFailureReason.ROOM_GENERATION_CHANGED);
    }
    if (!record.pendingAuthentications.has(socketId)
      && record.pendingAuthentications.size >= pendingLimit) {
      throw roomError(RoomFailureReason.PENDING_AUTHENTICATION_LIMIT);
    }

    releasePendingAuthentication(record, socketId);
    const timer = setTimer(() => {
      record.pendingAuthentications.delete(socketId);
      if (record.state !== 'warm' || record.pendingAuthentications.size > 0) return;
      if (record.idleDeadline !== null && now() >= record.idleDeadline) {
        void evict(record.documentName, { reason: 'ttl' });
      } else {
        void ensureWarmCapacity().catch(() => undefined);
      }
    }, pendingTtlMs);
    record.pendingAuthentications.set(socketId, { timer, expiresAt: now() + pendingTtlMs });
    return record;
  }

  function beforeSync({ context, document, documentName }) {
    const record = rooms.get(documentName);
    if (
      !record
      || record.state === 'evicting'
      || context?.roomGeneration !== record.generation
      || document !== record.document
      || hocuspocus.documents.get(documentName) !== record.document
    ) {
      throw roomError(RoomFailureReason.ROOM_GENERATION_CHANGED);
    }
  }

  async function connected({ context, document, documentName, socketId, connection }) {
    beforeSync({ context, document, documentName });
    const record = rooms.get(documentName);
    releasePendingAuthentication(record, socketId);
    record.browserConnections.set(socketId, connection);
    clearIdleTimer(record);
    record.idleDeadline = null;
    record.lastUsed = now();
    record.state = 'active';
  }

  async function disconnected({ documentName, socketId }) {
    const record = rooms.get(documentName);
    if (!record) return;
    releasePendingAuthentication(record, socketId);
    record.browserConnections.delete(socketId);
    if (record.state !== 'evicting' && record.browserConnections.size === 0) {
      scheduleIdle(record);
      try {
        await ensureWarmCapacity();
      } catch {
        // Existing warm rooms remain bounded whenever an eligible room exists.
      }
    }
  }

  function afterUnload(documentName) {
    const record = rooms.get(documentName);
    if (record && hocuspocus.documents.get(documentName) !== record.document) {
      clearIdleTimer(record);
      for (const socketId of [...record.pendingAuthentications.keys()]) {
        releasePendingAuthentication(record, socketId);
      }
      rooms.delete(documentName);
    }
  }

  async function shutdown() {
    if (stopped) return;
    stopped = true;
    for (const record of rooms.values()) {
      clearIdleTimer(record);
      for (const socketId of [...record.pendingAuthentications.keys()]) {
        releasePendingAuthentication(record, socketId);
      }
    }
    await Promise.allSettled(
      [...rooms.keys()].map((documentName) => evict(documentName, {
        force: true,
        reason: 'shutdown',
      })),
    );
  }

  return {
    rooms,
    finishLoading: (documentName) => loadingRooms.get(documentName)?.catch(() => undefined) ?? Promise.resolve(),
    openForStartup,
    authenticate,
    beforeSync,
    connected,
    disconnected,
    afterUnload,
    evict,
    shutdown,
  };
}
