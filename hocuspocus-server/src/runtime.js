import http from 'http';
import { Server } from '@hocuspocus/server';
import { createControlRequestHandler } from './control-server.js';
import { createMemoryDiagnostics } from './memory-diagnostics.js';
import {
  createTypeDBSyncExtension,
  createStoreTracker,
  fetchKnowledgebaseConceptTemplates,
  hydrateWikiRoots,
  getKnowledgebaseSlug,
  populateYDocFromGraph,
} from './extensions/typedb-sync.js';
import { createRoomRegistry } from './room-registry.js';
import { createStableSnapshotOperation } from './stable-snapshot.js';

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
  verifyToken,
  seedDataBySchema = new Map(),
  serverFactory = (options) => new Server(options),
  httpServerFactory = (handler) => http.createServer(handler),
  serviceToken = process.env.HOCUSPOCUS_SERVICE_TOKEN || '',
  roomIdleTtlMs = process.env.ROOM_IDLE_TTL_MS || 600_000,
  roomIdleMaxWarmDocuments = process.env.ROOM_IDLE_MAX_WARM_DOCUMENTS,
  pendingAuthenticationTtlMs,
  storeSettleTimeoutMs,
  allowTestReset = process.env.ALLOW_TEST_RESET === 'true',
} = {}) {
  if (!backendClient) {
    throw new Error('backendClient is required');
  }
  if (typeof verifyToken !== 'function') {
    throw new Error('verifyToken must be a function');
  }

  let ready = false;
  const storeTracker = createStoreTracker();
  const documentsNeedingWikiSeed = new Map();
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

  async function onAfterStore(documentName, kbSlug) {
    const schemaName = documentsNeedingWikiSeed.get(documentName);
    if (!schemaName) return;
    const seed = seedDataBySchema.get(schemaName);
    if (seed?.wikis?.length) {
      await backendClient.persistWiki(kbSlug, seed.wikis);
    }
    documentsNeedingWikiSeed.delete(documentName);
  }
  const syncExtension = createTypeDBSyncExtension({
    backendClient,
    onAfterStore,
    storeTracker,
    onMemorySnapshot: logMemorySnapshot,
  });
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

    async onAuthenticate({
      token,
      documentName,
      connectionConfig,
      requestParameters,
      socketId,
    }) {
      let auth;
      try {
        auth = await verifyToken(token, documentName);
      } catch {
        const error = new Error('Authentication failed');
        error.code = 'AUTHENTICATION_FAILED';
        error.reason = 'AUTHENTICATION_FAILED';
        throw error;
      }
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
      roomRegistry.beforeSync(payload);
    },

    async onConnect({ requestHeaders }) {
      if (process.env.DEBUG) {
        console.log('  Headers:', redactRequestHeaders(requestHeaders));
      }
    },

    async connected({ context, documentName, instance, socketId, connection }) {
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
      if (document.getArray('entityIds').length > 0 || seedDataBySchema.size === 0) {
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

      const seed = schemaName ? seedDataBySchema.get(schemaName) : null;
      if (!seed) {
        memoryDiagnostics?.snapshot('seed-check:no-seed', {
          documentName,
          document,
          duration_ms: Date.now() - loadStartedAt,
        });
        return document;
      }

      populateYDocFromGraph(document, seed.entities, seed.edges);
      await hydrateWikiRoots(document, kbSlug, seed.wikis);
      if (seed.wikis.length > 0) {
        documentsNeedingWikiSeed.set(documentName, schemaName);
      }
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

  const persistStableSnapshot = createStableSnapshotOperation({
    persistDocumentSnapshot: syncExtension.persistDocumentSnapshot,
    waitForStoreQuiescence: (documentName) => storeTracker.waitForQuiescence(documentName),
    deadlineMs: storeSettleTimeoutMs ?? 30_000,
  });
  roomRegistry = createRoomRegistry({
    hocuspocus,
    persistDocumentSnapshot: (documentName, document) => persistStableSnapshot({
      documentName,
      document,
    }),
    waitForStoreQuiescence: (documentName) => storeTracker.waitForQuiescence(documentName),
    idleTtlMs: roomIdleTtlMs,
    maxWarmDocuments: roomIdleMaxWarmDocuments,
    pendingAuthenticationTtlMs,
    storeSettleTimeoutMs,
  });
  const fetchTemplates = (kbSlug) => fetchKnowledgebaseConceptTemplates(backendClient, kbSlug);
  const controlHandler = createControlRequestHandler({
    documents: hocuspocus.documents,
    isReady: () => ready,
    serviceToken,
    backendClient,
    persistDocumentSnapshot: syncExtension.persistDocumentSnapshot,
    verifyToken,
    fetchTemplates,
    waitForStoreQuiescence: (documentName) => storeTracker.waitForQuiescence(documentName),
    openRoom: async (documentName, auth) => roomRegistry.openForStartup(documentName, {
      user: { name: auth.username, kbSlug: auth.kb_slug },
      auth,
    }),
    evictRoom: (documentName, options = {}) => roomRegistry.evict(documentName, {
      reason: options.reason ?? 'explicit',
      force: options.force === true,
      skipPersistence: options.skipPersistence === true,
      drain: options.drain === true,
    }),
    roomRecords: roomRegistry.rooms,
    allowTestReset,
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
      await closeHttpServer(healthServer);
    },
  };
}
