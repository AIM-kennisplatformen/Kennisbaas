import http from 'http';
import { Server } from '@hocuspocus/server';
import { createControlRequestHandler } from './control-server.js';
import {
  createTypeDBSyncExtension,
  createStoreTracker,
  fetchKnowledgebaseConceptTemplates,
  getKnowledgebaseSlug,
  populateYDocFromGraph,
} from './extensions/typedb-sync.js';

const ALLOWED_DEBUG_HEADERS = new Set([
  'host',
  'origin',
  'user-agent',
  'x-forwarded-for',
]);

export function redactRequestHeaders(headers = {}) {
  return Object.fromEntries(
    Object.entries(headers)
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
  serverFactory = (options) => Server.configure(options),
  httpServerFactory = (handler) => http.createServer(handler),
  serviceToken = process.env.HOCUSPOCUS_SERVICE_TOKEN || '',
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
  });
  const server = serverFactory({
    name: 'hocuspocus-collab-server',
    port: Number.parseInt(process.env.PORT || '1234', 10),
    extensions: [syncExtension],
    debounce: 100,
    maxDebounce: 500,
    timeout: 30_000,
    quiet: process.env.NODE_ENV === 'production',

    async onAuthenticate({ token, documentName, connection }) {
      const auth = await verifyToken(token, documentName);
      connection.readOnly = false;
      return {
        user: { name: auth.username, kbSlug: auth.kb_slug },
        auth,
      };
    },

    async onConnect({ context, documentName, requestHeaders }) {
      console.log(
        `[CONNECT] Client connected to document: ${documentName}`
        + ` as ${context?.user?.name || 'unknown-user'}`,
      );
      if (process.env.DEBUG) {
        console.log('  Headers:', redactRequestHeaders(requestHeaders));
      }
    },

    async onLoadDocument({ documentName, document, context }) {
      const kbSlug = getKnowledgebaseSlug(documentName);
      if (document.getArray('entityIds').length > 0 || seedDataBySchema.size === 0) {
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
        return document;
      }

      populateYDocFromGraph(document, seed.entities, seed.edges);
      if (seed.wikis.length > 0) {
        documentsNeedingWikiSeed.set(documentName, schemaName);
      }
      return document;
    },

    async onDisconnect({ context, documentName }) {
      console.log(
        `[DISCONNECT] Client disconnected from: ${documentName}`
        + ` as ${context?.user?.name || 'unknown-user'}`,
      );
    },

    async onDestroy({ documentName }) {
      console.log(`[DESTROY] Document destroyed: ${documentName}`);
    },

    async onError({ error, documentName }) {
      console.error(`[ERROR] Document: ${documentName}`, error);
    },
  });

  const fetchTemplates = (kbSlug) => fetchKnowledgebaseConceptTemplates(backendClient, kbSlug);
  const controlHandler = createControlRequestHandler({
    documents: server.documents,
    isReady: () => ready,
    serviceToken,
    backendClient,
    persistDocumentSnapshot: syncExtension.persistDocumentSnapshot,
    verifyToken,
    fetchTemplates,
    waitForStoreQuiescence: (documentName) => storeTracker.waitForQuiescence(documentName),
  });
  const healthServer = httpServerFactory(controlHandler);

  return {
    server,
    healthServer,
    setReady(nextReady = true) {
      ready = Boolean(nextReady);
    },
    async close() {
      ready = false;
      await server.destroy();
      await closeHttpServer(healthServer);
    },
  };
}
