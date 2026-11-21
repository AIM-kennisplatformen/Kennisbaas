import http from 'http';
import { Server } from '@hocuspocus/server';
import { createControlRequestHandler } from './control-server.js';
import { createMemoryDiagnostics } from './memory-diagnostics.js';
import {
  createTypeDBSyncExtension,
  fetchKnowledgebaseConceptTemplates,
  hydrateWikiRoots,
  getKnowledgebaseSlug,
  populateYDocFromGraph,
} from './extensions/typedb-sync.js';
import { createRoomRegistry, ROOM_STORE_SETTLE_TIMEOUT_MS } from './room-registry.js';
import { createAcceptanceOperation, acceptanceError } from './acceptance-operation.js';
import { createJournalCoordinator } from './journal-coordinator.js';
import { createGraphCapacityGuard } from './graph-capacity.js';

const ALLOWED_DEBUG_HEADERS = new Set([
  'host',
  'origin',
  'user-agent',
  'x-forwarded-for',
]);

const DEFAULT_MEMORY_LOG_INTERVAL_MS = 30_000;

const DEFAULT_MEMORY_EVENTS = new Set([
  'load:start',
  'load:complete',
  'store:wiki:start',
  'store:wiki-root:start',
  'store:wiki-root:complete',
  'store:wiki:complete',
  'seed-check:graph-unavailable',
]);

export function redactRequestHeaders(headers = {}) {
  const entries = typeof headers?.entries === 'function'
    ? headers.entries()
    : Object.entries(headers);
  return Object.fromEntries(
    [...entries]
      .map(([name, value]) => [name.toLowerCase(), value])
      .filter(([name]) => ALLOWED_DEBUG_HEADERS.has(name)),
  );
}

function closeHttpServer(server) {
  return new Promise((resolve, reject) => {
    if (!server?.listening) {
      resolve();
      return;
    }
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

export function createRuntime({
  backendClient,
  journalCoordinator = null,
  journalPath = process.env.JOURNAL_PATH || './data/journal.sqlite',
  verifyToken,
  seedDataBySchema = new Map(),
  serverFactory = (options) => new Server(options),
  httpServerFactory = (handler) => http.createServer(handler),
  serviceToken = process.env.HOCUSPOCUS_SERVICE_TOKEN || '',
  roomIdleTtlMs = process.env.ROOM_IDLE_TTL_MS || 600_000,
  roomIdleMaxWarmDocuments = process.env.ROOM_IDLE_MAX_WARM_DOCUMENTS,
  pendingAuthenticationTtlMs,
  storeSettleTimeoutMs = ROOM_STORE_SETTLE_TIMEOUT_MS,
  evictionDrainTimeoutMs,
} = {}) {
  if (!backendClient) {
    throw new Error('backendClient is required');
  }
  if (typeof verifyToken !== 'function') {
    throw new Error('verifyToken must be a function');
  }

  let ready = false;
  const journal = journalCoordinator ?? createJournalCoordinator({
    backendClient, path: journalPath,
    onTiming: (event, details) => console.log(`[PERSISTENCE] ${JSON.stringify({ event, ...details })}`),
  });
  const maintenanceDocuments = new Set();
  const maintenanceOwnership = new Map();
  const assertBackupWritable = (_documentName, generation) => journal.assertBackupWritable?.(generation);
  const assertWritable = (documentName, generation) => {
    const currentGeneration = assertBackupWritable(documentName, generation);
    if (maintenanceDocuments.has(documentName)) throw acceptanceError('MAINTENANCE_IN_PROGRESS');
    return currentGeneration;
  };
  let memoryDiagnostics = null;
  let roomRegistry = null;
  const detailedMemoryLogging = process.env.MEMORY_LOG_DETAIL === 'true';
  const logMemorySnapshot = (event, details) => {
    const pendingStores = details?.pending_stores ?? 0;
    if (
      detailedMemoryLogging
      || DEFAULT_MEMORY_EVENTS.has(event)
      || (event === 'store:queued' && pendingStores > 1)
      || (event === 'store:settled' && pendingStores > 0)
    ) {
      memoryDiagnostics?.snapshot(event, details);
    }
  };

  function onStateless({ document, documentName, connection, context = connection?.context, payload }) {
    let request;
    let record;
    let reserved = false;
    const respond = (message) => connection.sendStateless(JSON.stringify(message));
    try {
      if (typeof payload !== 'string' || payload.length > 16_384) throw acceptanceError('INVALID_REQUEST');
      request = JSON.parse(payload);
      if (!['accept', 'projection-status'].includes(request.type)
        || typeof request.request_id !== 'string' || request.request_id.length === 0
        || request.request_id.length > 128) throw acceptanceError('INVALID_REQUEST');
      if (context?.auth?.kb_slug !== getKnowledgebaseSlug(documentName)) throw acceptanceError('AUTHENTICATION_FAILED');
      assertWritable(documentName);
      roomRegistry.beforeSync({ document, documentName, context });
      if (request.room_generation !== context.roomGeneration) throw acceptanceError('ROOM_GENERATION_CHANGED');
      record = roomRegistry.rooms.get(documentName);
      if ((record.statelessPending ?? 0) >= 32) throw acceptanceError('CAPACITY_EXCEEDED');
      record.statelessPending = (record.statelessPending ?? 0) + 1;
      record.protectedOperations += 1;
      reserved = true;
      const assertCurrent = () => {
        assertWritable(documentName);
        roomRegistry.beforeSync({ document, documentName, context });
      };
      const operation = request.type === 'accept'
        ? acceptRevision({ documentName, document, assertCurrent })
        : journal.status(document.__journalCheckpoint.kb_id, document.__journalCheckpoint.data_epoch);
      return operation.then((receipt) => {
        assertCurrent();
        respond({ ...receipt, type: request.type === 'accept' ? 'acceptance' : 'projection-status',
          request_id: request.request_id, room_generation: request.room_generation, status: 'ok' });
      }).catch((error) => {
        respond({ type: request.type === 'accept' ? 'acceptance' : 'projection-status',
          request_id: request.request_id, room_generation: request.room_generation,
          status: 'error', errorCode: error?.code ?? 'PERSISTENCE_FAILED' });
      }).finally(() => {
        record.statelessPending -= 1;
        record.protectedOperations -= 1;
      });
    } catch (error) {
      if (reserved) {
        record.statelessPending -= 1;
        record.protectedOperations -= 1;
      }
      respond({ type: request?.type === 'projection-status' ? 'projection-status' : 'acceptance',
        request_id: request?.request_id, room_generation: request?.room_generation,
        status: 'error', errorCode: error?.code ?? 'INVALID_REQUEST' });
      return Promise.resolve();
    }
  }
  const syncExtension = createTypeDBSyncExtension({
    backendClient,
    journalCoordinator: journal,
    assertWritable,
    assertAcceptWritable: assertBackupWritable,
    onTiming: (event, details) => console.log(`[PERSISTENCE] ${JSON.stringify({ event, ...details })}`),
    onMemorySnapshot: logMemorySnapshot,
  });
  const acceptRevision = createAcceptanceOperation({
    acceptDocumentChanges: syncExtension.acceptDocumentChanges,
    deadlineMs: storeSettleTimeoutMs,
  });
  const graphCapacity = createGraphCapacityGuard();
  const server = serverFactory({
    name: 'hocuspocus-collab-server',
    port: Number.parseInt(process.env.PORT || '1234', 10),
    extensions: [syncExtension],
    debounce: 100,
    maxDebounce: 500,
    timeout: 30_000,
    stopOnSignals: false,
    flushDelay: false,
    unloadImmediately: true,
    quiet: process.env.NODE_ENV === 'production',
    beforeHandleMessage: graphCapacity.beforeHandleMessage,
    afterHandleMessage: graphCapacity.afterHandleMessage,

    async onAuthenticate({
      token,
      documentName,
      connectionConfig,
      requestParameters,
      socketId,
    }) {
      let auth;
      const generationAtAuthentication = assertWritable(documentName);
      try {
        auth = await verifyToken(token, documentName);
      } catch {
        const error = new Error('Authentication failed');
        error.code = 'AUTHENTICATION_FAILED';
        error.reason = 'AUTHENTICATION_FAILED';
        throw error;
      }
      assertWritable(documentName, generationAtAuthentication);
      const generation = requestParameters?.get('roomGeneration');
      roomRegistry.authenticate(documentName, generation, socketId);
      connectionConfig.readOnly = false;
      return {
        user: { name: auth.username, kbSlug: auth.kb_slug },
        auth,
        roomGeneration: generation,
      };
    },

    beforeSync(payload) {
      assertWritable(payload.documentName);
      roomRegistry.beforeSync(payload);
      graphCapacity.beforeSync(payload);
    },

    onStateless,

    async onConnect({ requestHeaders }) {
      if (process.env.DEBUG) {
        console.log('  Headers:', redactRequestHeaders(requestHeaders));
      }
    },

    async connected({ context, documentName, instance, socketId, connection }) {
      const generationAtConnection = assertWritable(documentName);
      const registeredDocument = instance.documents.get(documentName);
      if (context?.roomGeneration) {
        await roomRegistry.connected({
          context,
          documentName,
          document: registeredDocument,
          socketId,
          connection,
        });
      }
      assertWritable(documentName, generationAtConnection);
      // The library hook chain defers callbacks. Install the public callback
      // directly so the ordered stateless frame captures before later updates.
      connection?.onStatelessCallback?.(onStateless);
      const document = instance.documents.get(documentName);
      const clientsCount = document?.getConnectionsCount?.() ?? 0;
      console.log(
        `[CONNECT] Client connected to document: ${documentName}`
        + ` as ${context?.user?.name || 'unknown-user'}`,
      );
      memoryDiagnostics?.snapshot('connection:opened', {
        documentName,
        document,
        clientsCount,
      });
    },

    async onLoadDocument({ documentName, document, context }) {
      const loadStartedAt = Date.now();
      memoryDiagnostics?.snapshot('seed-check:start', { documentName, document });
      const kbSlug = getKnowledgebaseSlug(documentName);
      const generationAtLoad = assertWritable(documentName);
      // An unreadable graph is not an empty one. Seeding here would hand the
      // room demo content and the next successful store would write it over
      // whatever is actually stored for this knowledgebase.
      if (document.__graphLoadFailed === true) {
        memoryDiagnostics?.snapshot('seed-check:graph-unavailable', {
          documentName,
          document,
          duration_ms: Date.now() - loadStartedAt,
        });
        return document;
      }
      if (document.__loadState === 'loaded' || document.getArray('entityIds').length > 0 || seedDataBySchema.size === 0) {
        memoryDiagnostics?.snapshot('seed-check:skipped', {
          documentName,
          document,
          duration_ms: Date.now() - loadStartedAt,
        });
        return document;
      }

      let schemaName = context?.auth?.schema_name;
      if (!schemaName) {
        try {
          const schemaPayload = await backendClient.fetchConceptTemplates(kbSlug);
          schemaName = typeof schemaPayload?.schema_name === 'string'
            ? schemaPayload.schema_name
            : null;
        } catch {
          schemaName = null;
        }
      }
      assertWritable(documentName, generationAtLoad);

      const seed = schemaName ? seedDataBySchema.get(schemaName) : null;
      if (!seed) {
        memoryDiagnostics?.snapshot('seed-check:no-seed', {
          documentName,
          document,
          duration_ms: Date.now() - loadStartedAt,
        });
        return document;
      }

      assertWritable(documentName, generationAtLoad);
      populateYDocFromGraph(document, seed.entities, seed.edges, null, 'typedb:seed');
      await hydrateWikiRoots(document, kbSlug, seed.wikis, 'typedb:seed');
      assertWritable(documentName, generationAtLoad);
      await acceptRevision({ documentName, document });
      assertWritable(documentName, generationAtLoad);
      memoryDiagnostics?.snapshot('seed-check:complete', {
        documentName,
        document,
        duration_ms: Date.now() - loadStartedAt,
      });
      return document;
    },

    async onDisconnect({ context, documentName, document, clientsCount, socketId }) {
      await roomRegistry.disconnected({ documentName, socketId });
      console.log(
        `[DISCONNECT] Client disconnected from: ${documentName}`
        + ` as ${context?.user?.name || 'unknown-user'}`,
      );
      memoryDiagnostics?.snapshot('connection:closed', {
        documentName,
        document,
        clientsCount,
      });
    },

    async afterUnloadDocument({ documentName }) {
      roomRegistry.afterUnload(documentName);
      console.log(`[DESTROY] Document destroyed: ${documentName}`);
      memoryDiagnostics?.snapshot('document:destroyed', { documentName });
    },
  });
  const hocuspocus = server?.hocuspocus;
  if (
    !hocuspocus?.documents
    || typeof hocuspocus.documents.get !== 'function'
    || typeof hocuspocus.getConnectionsCount !== 'function'
  ) {
    throw new Error(
      'serverFactory must return a v4 Server wrapper exposing '
      + 'hocuspocus.documents and hocuspocus.getConnectionsCount()',
    );
  }
  // Number() rather than parseInt() on purpose: parseInt("30s") is 30, so a
  // plausible typo would poll every 30 milliseconds instead of every 30 seconds
  // and bury the very logs it was set to produce. Anything that is not a whole
  // non-negative number of milliseconds is a mistake worth saying out loud —
  // and 0 stays a valid way to turn the periodic snapshots off.
  const rawMemoryInterval = process.env.MEMORY_LOG_INTERVAL_MS;
  const parsedMemoryInterval = rawMemoryInterval === undefined || rawMemoryInterval.trim() === ''
    ? DEFAULT_MEMORY_LOG_INTERVAL_MS
    : Number(rawMemoryInterval);
  const memoryIntervalIsUsable = Number.isInteger(parsedMemoryInterval) && parsedMemoryInterval >= 0;
  const configuredMemoryInterval = memoryIntervalIsUsable
    ? parsedMemoryInterval
    : DEFAULT_MEMORY_LOG_INTERVAL_MS;
  if (!memoryIntervalIsUsable) {
    console.warn(
      `[MEMORY] Ignoring MEMORY_LOG_INTERVAL_MS="${rawMemoryInterval}": expected a whole `
      + `number of milliseconds. Falling back to ${DEFAULT_MEMORY_LOG_INTERVAL_MS} ms.`,
    );
  }
  memoryDiagnostics = createMemoryDiagnostics({
    documents: hocuspocus.documents,
    getConnectionsCount: () => hocuspocus.getConnectionsCount(),
    intervalMs: configuredMemoryInterval,
  });

  async function acquireMaintenance(documentName, kbId, ownershipId) {
    assertBackupWritable(documentName);
    for (const [otherKbId, ownership] of maintenanceOwnership) {
      if (ownership.ownership_id === ownershipId && otherKbId !== kbId) {
        throw acceptanceError('MAINTENANCE_OWNERSHIP_MISMATCH');
      }
    }
    const existing = maintenanceOwnership.get(kbId);
    if (existing) {
      if (existing.documentName !== documentName || existing.ownership_id !== ownershipId) {
        throw acceptanceError('MAINTENANCE_IN_PROGRESS');
      }
      return await existing.promise;
    }
    if (maintenanceDocuments.has(documentName)) throw acceptanceError('MAINTENANCE_IN_PROGRESS');
    const ownership = { documentName, ownership_id: ownershipId, promise: null };
    maintenanceDocuments.add(documentName);
    maintenanceOwnership.set(kbId, ownership);
    ownership.promise = (async () => {
      const leases = await journal.leases();
      if (leases.some((lease) => (lease.slug === getKnowledgebaseSlug(documentName) || lease.kb_id === kbId || lease.ownership_id === ownershipId)
        && (lease.ownership_id !== ownershipId || lease.kb_id !== kbId || lease.slug !== getKnowledgebaseSlug(documentName)))) {
        maintenanceOwnership.delete(kbId);
        maintenanceDocuments.delete(documentName);
        throw acceptanceError('MAINTENANCE_IN_PROGRESS');
      }
      await roomRegistry.finishLoading(documentName);
      const document = hocuspocus.documents.get(documentName);
      if (document && !document.__graphLoadFailed) {
        if (document.__journalCheckpoint.kb_id !== kbId) throw acceptanceError('KB_ID_MISMATCH');
        await acceptRevision({ documentName, document });
      }
      const lease = await journal.acquire(getKnowledgebaseSlug(documentName), kbId, ownershipId);
      if (roomRegistry.rooms.has(documentName)) {
        const evicted = await roomRegistry.evict(documentName, { force: true, skipPersistence: true, reason: 'maintenance' });
        if (!evicted) throw acceptanceError('MAINTENANCE_FAILED');
      }
      return lease;
    })();
    return await ownership.promise;
  }

  async function releaseMaintenance(documentName, kbId, ownershipId) {
    const ownership = maintenanceOwnership.get(kbId);
    if (ownership && (ownership.documentName !== documentName || ownership.ownership_id !== ownershipId)) {
      throw acceptanceError('MAINTENANCE_OWNERSHIP_MISMATCH');
    }
    // Cancellation must wait for this request's capture/drain/eviction to stop.
    if (ownership) await ownership.promise.catch(() => {});
    await journal.release(kbId, ownershipId, getKnowledgebaseSlug(documentName));
    maintenanceOwnership.delete(kbId);
    maintenanceDocuments.delete(documentName);
  }
  roomRegistry = createRoomRegistry({
    hocuspocus,
    acceptDocumentChanges: (documentName, document) => acceptRevision({ documentName, document }),
    idleTtlMs: roomIdleTtlMs,
    maxWarmDocuments: roomIdleMaxWarmDocuments,
    pendingAuthenticationTtlMs,
    storeSettleTimeoutMs,
    evictionDrainTimeoutMs,
  });
  const fetchTemplates = (kbSlug) => fetchKnowledgebaseConceptTemplates(backendClient, kbSlug);
  const controlHandler = createControlRequestHandler({
    documents: hocuspocus.documents,
    isReady: () => ready,
    serviceToken,
    backendClient,
    acceptDocumentChanges: syncExtension.acceptDocumentChanges,
    journalCoordinator: journal,
    acquireMaintenance,
    releaseMaintenance,
    maintenanceOwnership,
    acquireBackupMaintenance: (ownershipId) => {
      if (maintenanceOwnership.size || maintenanceDocuments.size) throw acceptanceError('MAINTENANCE_IN_PROGRESS');
      return journal.acquireBackup(ownershipId, { timeoutMs: storeSettleTimeoutMs });
    },
    checkBackupMaintenance: (ownershipId) => journal.checkBackup(ownershipId, { timeoutMs: storeSettleTimeoutMs }),
    releaseBackupMaintenance: (ownershipId) => journal.releaseBackup(ownershipId),
    flushDeadlineMs: storeSettleTimeoutMs,
    verifyToken,
    openRoom: async (documentName, auth) => {
      const generation = assertWritable(documentName);
      const room = await roomRegistry.openForStartup(documentName, {
        user: { name: auth.username, kbSlug: auth.kb_slug }, auth,
      });
      assertWritable(documentName, generation);
      return room;
    },
    evictRoom: (documentName, options = {}) => roomRegistry.evict(documentName, {
      reason: options.reason ?? 'explicit',
      force: options.force === true,
      skipPersistence: options.skipPersistence === true,
      drain: options.drain === true,
    }),
    roomRecords: roomRegistry.rooms,
  });
  const healthServer = httpServerFactory(controlHandler);

  return {
    server,
    healthServer,
    setReady(nextReady = true) {
      ready = Boolean(nextReady);
      if (ready) {
        memoryDiagnostics.snapshot('runtime:ready');
        memoryDiagnostics.start();
      } else {
        memoryDiagnostics.stop();
      }
    },
    async close() {
      ready = false;
      memoryDiagnostics.stop();
      memoryDiagnostics.snapshot('runtime:shutdown:start');
      await roomRegistry.shutdown();
      await server.destroy();
      memoryDiagnostics.snapshot('runtime:shutdown:complete');
      await journal.close();
      await closeHttpServer(healthServer);
    },
  };
}
