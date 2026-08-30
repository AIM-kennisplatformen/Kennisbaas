import 'dotenv/config';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { v5 as uuidv5, v7 as uuidv7 } from 'uuid';
import { Server } from '@hocuspocus/server';
import {
  createTypeDBSyncExtension,
  extractGraphFromYDoc,
  fetchGraphFromBackend,
  inspectGraphBackend,
  fetchTeamConceptTemplates,
  graphFingerprint,
  graphHasData,
  getTeamSlug,
  makeTemplateResolver,
  persistGraphToBackend,
  persistWikiToBackend,
  populateYDocFromGraph,
} from './extensions/typedb-sync.js';
import { verifyTokenWithBackend } from './extensions/auth.js';
import { markdownHasVisibleText } from './lexical/wiki-serializer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = parseInt(process.env.PORT || '1234', 10);
const HEALTH_PORT = parseInt(process.env.HEALTH_PORT || String(PORT + 1), 10);
const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';
const SERVICE_TOKEN = process.env.HOCUSPOCUS_SERVICE_TOKEN || '';
const GENERIC_ARROW_TYPE_NAME = 'generic_arrow';
const UNKNOWN_CONCEPT_TYPE_NAME = 'unidentified_flying_concept';
const SEED_CONCEPT_NAMESPACE = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
const SEED_ARROW_NAMESPACE = '6ba7b811-9dad-11d1-80b4-00c04fd430c8';

let isWebSocketReady = false;

/**
 * Normalize the legacy seed type names to backend schema-aligned type names.
 */
function normalizeConceptType(typeName) {
  if (!typeName || typeName === 'nugget') {
    return UNKNOWN_CONCEPT_TYPE_NAME;
  }

  return typeName;
}

function toFiniteNumber(value, fallback = 0) {
  const numericValue = Number(value);
  return Number.isFinite(numericValue) ? numericValue : fallback;
}

function transformSeedData(knowledgeGraph) {
  const rawEntities = Array.isArray(knowledgeGraph?.nuggets)
    ? knowledgeGraph.nuggets
    : Array.isArray(knowledgeGraph?.entities)
      ? knowledgeGraph.entities
      : [];

  const rawEdges = Array.isArray(knowledgeGraph?.relationships)
    ? knowledgeGraph.relationships
    : Array.isArray(knowledgeGraph?.edges)
      ? knowledgeGraph.edges
      : [];

  const oldIdToUuid = new Map();
  for (const entity of rawEntities) {
    oldIdToUuid.set(entity.id, uuidv5(String(entity.id), SEED_CONCEPT_NAMESPACE));
  }

  const wikis = [];

  const entities = rawEntities.map((entity) => {
    const {
      id,
      title,
      type,
      description = '',
      wiki_content,
      position,
      ...domainAttributes
    } = entity;

    const concept_uuid = oldIdToUuid.get(id);

    // Collect wiki content separately — it is NOT stored in Y.js entitiesMap.
    // It is persisted directly to TypeDB via the wiki bulk API.
    const hasVisibleWiki = markdownHasVisibleText(wiki_content);

    if (hasVisibleWiki) {
      wikis.push({ concept_uuid, wiki_content });
    }

    return {
      concept_uuid,
      type_name: normalizeConceptType(type),
      label: title ?? '',
      description,
      position_x: toFiniteNumber(position?.x),
      position_y: toFiniteNumber(position?.y),
      has_wiki: hasVisibleWiki,
      is_unplaced: false,
      ...domainAttributes,
    };
  });

  const edges = rawEdges.flatMap((edge) => {
    const sourceId = edge.source_id ?? edge.source;
    const targetId = edge.target_id ?? edge.target;
    const sourceConceptUuid = oldIdToUuid.get(sourceId);
    const targetConceptUuid = oldIdToUuid.get(targetId);

    if (!sourceConceptUuid || !targetConceptUuid) {
      console.warn(
        `[SEED] Skipping edge ${edge.id} because source ${sourceId} or target ${targetId} is missing from the seed graph`,
      );
      return [];
    }

    return [{
      arrow_uuid: uuidv5(String(edge.id), SEED_ARROW_NAMESPACE),
      type_name: GENERIC_ARROW_TYPE_NAME,
      source_concept_uuid: sourceConceptUuid,
      target_concept_uuid: targetConceptUuid,
      label_forward: edge.label_forward ?? '',
      label_backward: edge.label_backward ?? '',
      flipped_direction: false,
      description: edge.description ?? '',
    }];
  });

  return { entities, edges, wikis, oldIdToUuid };
}

/**
 * Map of schema name → seed file name within the knowledge-graph/ directory.
 * Every registered schema that ships with seed data should have an entry here.
 */
const SEED_FILES = {
  music: 'music-seed-data.json',
  culinary: 'culinary-seed-data.json',
  demand: 'demand-seed-data.json',
};

/**
 * Load and transform seed data for every known schema.
 * Returns a Map<schemaName, transformedSeedData>.
 */
function loadAllSeedData() {
  const seedDir = path.join(__dirname, '../../knowledge-graph');
  /** @type {Map<string, ReturnType<typeof transformSeedData>>} */
  const result = new Map();

  for (const [schemaName, filename] of Object.entries(SEED_FILES)) {
    const seedPath = path.join(seedDir, filename);

    if (!fs.existsSync(seedPath)) {
      console.warn(`[SEED] Seed data file not found for schema "${schemaName}": ${seedPath}`);
      continue;
    }

    try {
      const rawData = fs.readFileSync(seedPath, 'utf-8');
      const transformed = transformSeedData(JSON.parse(rawData));
      result.set(schemaName, transformed);

      console.log(
        `[SEED] Loaded schema "${schemaName}": ${transformed.entities.length} entities, ${transformed.edges.length} edges, ${transformed.wikis.length} wikis`,
      );
    } catch (error) {
      console.error(`[SEED] Error loading seed data for schema "${schemaName}":`, error);
    }
  }

  return result;
}

/** @type {Map<string, ReturnType<typeof transformSeedData>>} */
const seedDataBySchema = loadAllSeedData();

/**
 * Track documents that were freshly seeded and still need wiki content
 * persisted to the backend.  Maps documentName → schemaName so the right
 * wiki dataset is used.  Cleared after the first onStoreDocument
 * successfully persists wiki content.
 */
const documentsNeedingWikiSeed = new Map();

/**
 * Called by the TypeDB sync extension after each successful graph store.
 * If the document was freshly seeded, persist seed wiki content to TypeDB
 * and clear the flag so it only runs once per seeded document.
 */
async function handleAfterStore(documentName, teamSlug) {
  const schemaName = documentsNeedingWikiSeed.get(documentName);
  if (!schemaName) {
    return;
  }

  documentsNeedingWikiSeed.delete(documentName);

  const seed = seedDataBySchema.get(schemaName);
  if (!seed?.wikis?.length) {
    return;
  }

  try {
    await persistWikiToBackend(teamSlug, seed.wikis);
    console.log(`[SEED WIKI] Persisted ${seed.wikis.length} wiki entries (schema "${schemaName}") for team "${teamSlug}"`);
  } catch (error) {
    console.error(`[SEED WIKI] Failed to persist wiki content for "${teamSlug}": ${error.message}`);
  }
}

/**
 * Fetch the knowledgebase schema name from the backend.
 * Used as a fallback when the auth context is not available during document load.
 *
 * @param {string} teamSlug
 * @returns {Promise<string|null>}
 */
async function fetchTeamSchema(teamSlug) {
  try {
    const response = await fetch(
      `${BACKEND_URL}/schema/internal/knowledgebases/${encodeURIComponent(teamSlug)}/concept-types`,
      { headers: { Authorization: `Bearer ${SERVICE_TOKEN}` } },
    );
    if (!response.ok) return null;
    const payload = await response.json();
    return typeof payload?.schema_name === 'string' ? payload.schema_name : null;
  } catch {
    return null;
  }
}

/**
 * Populate a Y.js document with schema-specific seed data.
 * Uses schema-aligned UUID keys and field names.
 * Wiki content is NOT put into Y.js — it is persisted to TypeDB separately.
 *
 * @param {import('yjs').Doc} document
 * @param {string} documentName
 * @param {string} schemaName
 */
function seedDocument(document, documentName, schemaName) {
  const seed = seedDataBySchema.get(schemaName);
  if (!seed) {
    console.warn(`[SEED] No seed data available for schema "${schemaName}"`);
    return;
  }

  populateYDocFromGraph(document, seed.entities, seed.edges);
  console.log(
    `[SEED] Document "${documentName}" seeded with ${seed.entities.length} entities and ${seed.edges.length} edges (schema "${schemaName}")`,
  );

  if (seed.wikis.length > 0) {
    documentsNeedingWikiSeed.set(documentName, schemaName);
    console.log(`[SEED] ${seed.wikis.length} wiki entries queued for backend persistence after first store`);
  }
}

function buildRuntimeConcept(label) {
  const now = new Date().toISOString();

  return {
    concept_uuid: uuidv7(),
    type_name: UNKNOWN_CONCEPT_TYPE_NAME,
    label,
    description: 'E2E created entity',
    position_x: 100 + Math.random() * 200,
    position_y: 100 + Math.random() * 200,
    has_wiki: false,
    created_at: now,
    updated_at: now,
  };
}

function findConceptByLabel(document, label) {
  const entitiesMap = document.getMap('entities');

  for (const [conceptUuid, conceptValue] of entitiesMap.entries()) {
    const concept = typeof conceptValue?.toJSON === 'function'
      ? conceptValue.toJSON()
      : conceptValue;

    if (concept?.label === label || concept?.title === label) {
      return { conceptUuid, concept };
    }
  }

  return null;
}

function writeJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
    'access-control-allow-headers': 'Authorization, Content-Type',
    'content-type': 'application/json',
  });
  response.end(JSON.stringify(payload));
}

function writeNotReady(response, payload = {}) {
  writeJson(response, 503, {
    status: 'starting',
    errorCode: 'WS_LISTENER_NOT_READY',
    ...payload,
  });
}

function isAuthorizedServiceRequest(request) {
  const authorization = request.headers.authorization || '';
  return Boolean(SERVICE_TOKEN) && authorization === `Bearer ${SERVICE_TOKEN}`;
}

const healthServer = http.createServer(async (request, response) => {
  if (request.method === 'OPTIONS') {
    response.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'Authorization, Content-Type',
    });
    response.end();
    return;
  }

  if (request.url === '/health') {
    if (!isWebSocketReady) {
      writeNotReady(response);
      return;
    }

    writeJson(response, 200, { status: 'ok' });
    return;
  }

  const startupMatch = request.url?.match(/^\/startup-status\/([^?]+)$/);
  if (startupMatch && request.method === 'GET') {
    const documentName = decodeURIComponent(startupMatch[1]);
    const teamSlug = getTeamSlug(documentName);

    if (!isWebSocketReady) {
      writeNotReady(response, { documentName });
      return;
    }

    try {
      const authorization = request.headers.authorization || '';
      const token = authorization.startsWith('Bearer ')
        ? authorization.slice('Bearer '.length)
        : '';
      await verifyTokenWithBackend(token, documentName);
      const backendStatus = await inspectGraphBackend(teamSlug);
      writeJson(response, 200, {
        status: 'ok',
        documentName,
        loadState: backendStatus?.has_graph_data ? 'loaded' : 'missing',
      });
    } catch (error) {
      console.error(`[STARTUP] Failed to inspect graph state for ${documentName}: ${error.message}`);
      const isAuthFailure = /Authentication|session|token|access/i.test(error.message);
      writeJson(response, isAuthFailure ? 401 : 503, {
        status: 'error',
        documentName,
        errorCode: isAuthFailure ? 'AUTHENTICATION_FAILED' : 'STRUCTURED_SYNC_UNAVAILABLE',
      });
    }

    return;
  }

  // POST /flush/<documentName> — force-persist a document to the backend.
  // Used by e2e tests to ensure persistence is complete before restarting.
  // POST /flush/<documentName>?waitFor=<title> — force-persist a document.
  // If waitFor is provided, polls the document until that entity title appears
  // (allowing time for WebSocket sync from client to server).
  const flushMatch = request.url?.match(/^\/flush\/([^?]+)(\?.*)?$/);
  if (flushMatch && request.method === 'POST') {
    const docName = decodeURIComponent(flushMatch[1]);
    const params = new URLSearchParams(flushMatch[2] || '');
    const waitForTitle = params.get('waitFor');
    const teamSlug = getTeamSlug(docName);

    // Poll until document exists and (optionally) has the expected title
    const maxWaitMs = 10000;
    const pollMs = 200;
    const startWait = Date.now();
    let doc = null;

    while (Date.now() - startWait < maxWaitMs) {
      doc = server.documents.get(docName);
      if (doc) {
        if (!waitForTitle) break;
        const found = Boolean(findConceptByLabel(doc, waitForTitle));
        if (found) break;
      }
      await new Promise(r => setTimeout(r, pollMs));
    }

    if (!doc) {
      writeJson(response, 404, { error: 'Document not found', docName, available: [...server.documents.keys()] });
      return;
    }
    try {
      // Serialize against the extension's own debounced onStoreDocument
      // persistence chain (`doc.__storePromise`). Without this, a manual
      // flush issued right after a client-side write (e.g. the auto-seeded
      // layout's position sync) can race the debounced auto-store: both
      // read-modify-persist the SAME TypeDB database concurrently, and
      // TypeDB rejects the loser's commit with an isolation conflict
      // ("[STC2] ... Transaction deletes data a concurrent commit
      // requires"). Chaining onto `__storePromise` — and replacing it with
      // our own persist so a subsequent debounced store waits for THIS
      // flush in turn — keeps every persist to this document's database
      // strictly sequential, matching onStoreDocument's own chaining
      // pattern (typedb-sync.js).
      const previousStore = doc.__storePromise ?? Promise.resolve();
      const flushPromise = previousStore.catch(() => undefined).then(async () => {
        const graph = extractGraphFromYDoc(doc);
        const entityCount = graph.concepts.length;
        const entityIds = doc.getArray('entityIds').length;
        await persistGraphToBackend(teamSlug, graph);
        doc.__lastPersistedGraphFingerprint = graphFingerprint(graph);
        return { entityCount, arrowCount: graph.arrows.length, entityIds };
      });
      doc.__storePromise = flushPromise;

      const { entityCount, arrowCount, entityIds } = await flushPromise;
      const elapsed = Date.now() - startWait;
      console.log(`[FLUSH] Persisted structured graph (${entityCount} entities, ${arrowCount} edges) for ${docName} (waited ${elapsed}ms)`);
      writeJson(response, 200, {
        status: 'ok',
        entities: entityCount,
        arrows: arrowCount,
        entityIds,
        waitedMs: elapsed,
      });
    } catch (err) {
      console.error(`[FLUSH] Failed for ${docName}:`, err.message);
      writeJson(response, 500, { error: err.message });
    }
    return;
  }

  // POST /mutate/<documentName> — apply a mutation directly on the server's document.
  // Body: JSON with { action: "create"|"rename", title?, currentTitle?, newTitle? }
  // This bypasses client→server WebSocket sync timing issues.
  const mutateMatch = request.url?.match(/^\/mutate\/([^?]+)$/);
  if (mutateMatch && request.method === 'POST') {
    const docName = decodeURIComponent(mutateMatch[1]);

    // Wait for document to exist AND have seed data loaded
    const maxWaitMs = 10000;
    const pollMs = 200;
    const waitStart = Date.now();
    let doc = null;
    while (Date.now() - waitStart < maxWaitMs) {
      doc = server.documents.get(docName);
      if (doc && doc.getMap('entities').size > 0) break;
      doc = null;
      await new Promise(r => setTimeout(r, pollMs));
    }

    if (!doc) {
      writeJson(response, 404, { error: 'Document not found or empty', docName, available: [...server.documents.keys()] });
      return;
    }

    let body = '';
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      try {
        const mutation = JSON.parse(body);
        const entitiesMap = doc.getMap('entities');
        const entityIds = doc.getArray('entityIds');

        if (mutation.action === 'create') {
          const entity = buildRuntimeConcept(mutation.title);
          doc.transact(() => {
            entitiesMap.set(entity.concept_uuid, entity);
            entityIds.push([entity.concept_uuid]);
          });
          console.log(`[MUTATE] Created entity "${mutation.title}" (uuid=${entity.concept_uuid}) in ${docName}`);
          writeJson(response, 200, {
            status: 'ok',
            action: 'create',
            concept_uuid: entity.concept_uuid,
            entities: entitiesMap.size,
          });
        } else if (mutation.action === 'rename') {
          const currentLabel = mutation.currentLabel || mutation.currentTitle;
          const newLabel = mutation.newLabel || mutation.newTitle;
          const match = findConceptByLabel(doc, currentLabel);

          if (!match) {
            writeJson(response, 404, { error: `Entity "${mutation.currentTitle}" not found` });
            return;
          }

          entitiesMap.set(match.conceptUuid, {
            ...match.concept,
            label: newLabel,
            updated_at: new Date().toISOString(),
          });

          console.log(`[MUTATE] Renamed "${currentLabel}" → "${newLabel}" in ${docName}`);
          writeJson(response, 200, { status: 'ok', action: 'rename', entities: entitiesMap.size });
        } else {
          writeJson(response, 400, { error: `Unknown action: ${mutation.action}` });
        }
      } catch (err) {
        writeJson(response, 500, { error: err.message });
      }
    });
    return;
  }

  // POST /reload-from-backend/<documentName> — re-fetch the structured graph
  // from the backend and apply it to the in-memory document.
  const reloadMatch = request.url?.match(/^\/reload-from-backend\/([^?]+)$/);
  if (reloadMatch && request.method === 'POST') {
    const docName = decodeURIComponent(reloadMatch[1]);
    const teamSlug = getTeamSlug(docName);
    const doc = server.documents.get(docName);
    if (!doc) {
      writeJson(response, 404, { error: 'Document not found', docName });
      return;
    }
    try {
      const graph = await fetchGraphFromBackend(teamSlug);

      if (!graphHasData(graph)) {
        writeJson(response, 404, { error: 'No data in backend for ' + teamSlug });
        return;
      }

      const templates = await fetchTeamConceptTemplates(teamSlug);
      populateYDocFromGraph(doc, graph.concepts, graph.arrows, makeTemplateResolver(templates));

      console.log(
        `[RELOAD] Applied structured graph from backend → ${graph.concepts.length} entities, ${graph.arrows.length} edges for ${docName}`,
      );
      writeJson(response, 200, {
        status: 'ok',
        entities: graph.concepts.length,
        arrows: graph.arrows.length,
      });
    } catch (err) {
      writeJson(response, 500, { error: err.message });
    }
    return;
  }

  // POST /unload/<documentName> — evict a room/document from memory (issue #44,
  // AC-7). Called by the backend when a knowledgebase is deleted so the live
  // Y.js room is cleaned up alongside its TypeDB database. Idempotent: a room
  // that is not loaded is treated as already-cleaned.
  const unloadMatch = request.url?.match(/^\/unload\/([^?]+)$/);
  if (unloadMatch && request.method === 'POST') {
    if (!isAuthorizedServiceRequest(request)) {
      writeJson(response, 401, { error: 'Service authentication is required' });
      return;
    }
    const docName = decodeURIComponent(unloadMatch[1]);
    try {
      const doc = server.documents.get(docName);
      if (!doc) {
        writeJson(response, 200, { status: 'ok', unloaded: false, docName });
        return;
      }
      // Prefer the Hocuspocus document-unload API when available; fall back to
      // removing it from the in-memory map so it is no longer served.
      if (typeof server.documents.delete === 'function') {
        server.documents.delete(docName);
      }
      if (doc && typeof doc.destroy === 'function') {
        try {
          doc.destroy();
        } catch {
          /* best-effort */
        }
      }
      console.log(`[UNLOAD] Evicted room ${docName} (knowledgebase deleted)`);
      writeJson(response, 200, { status: 'ok', unloaded: true, docName });
    } catch (err) {
      writeJson(response, 500, { error: err.message });
    }
    return;
  }

  // E2E-only control operation: evict every loaded document before the shared
  // TypeDB registry is reset. The backend only calls this from its separately
  // guarded /auth/test-reset endpoint.
  if (request.url === '/test-unload-all' && request.method === 'POST') {
    if (!isAuthorizedServiceRequest(request)) {
      writeJson(response, 401, { error: 'Service authentication is required' });
      return;
    }
    const documents = [...server.documents.entries()];
    for (const [docName, doc] of documents) {
      server.documents.delete(docName);
      try {
        doc?.destroy?.();
      } catch {
        // Best-effort cleanup for test isolation.
      }
    }
    writeJson(response, 200, { status: 'ok', unloaded: documents.length });
    return;
  }

  response.writeHead(404, { 'content-type': 'text/plain' });
  response.end('Not Found');
});

const server = Server.configure({
  name: 'hocuspocus-collab-server',
  port: PORT,
  extensions: [createTypeDBSyncExtension({ onAfterStore: handleAfterStore })],

  /**
   * Debounce for onStoreDocument in milliseconds.
   * Default is 2000ms. Set low so persistence flushes quickly
   * after Y.js mutations — critical for e2e tests that restart
   * services right after making changes.
   * NOTE: 0 may disable the callback entirely in some Hocuspocus versions.
   */
  debounce: 100,
  maxDebounce: 500,

  /**
   * Timeout for inactive connections.
   * Clients that don't respond to pings are disconnected.
   */
  timeout: 30000,

  /**
   * Enable debug logging in development.
   */
  quiet: process.env.NODE_ENV === 'production',

  /**
   * Authenticate collaborative WebSocket connections via the FastAPI backend.
   */
  async onAuthenticate({ token, documentName, connection }) {
    const auth = await verifyTokenWithBackend(token, documentName);

    connection.readOnly = false;

    return {
      user: {
        name: auth.username,
        teamSlug: auth.team_slug,
      },
      auth,
    };
  },

  /**
   * Called when a new connection is established.
   */
  async onConnect({ connection, context, documentName, requestHeaders }) {
    console.log(
      `[CONNECT] Client connected to document: ${documentName}` +
      ` as ${context?.user?.name || 'unknown-user'}`,
    );

    // Log headers for debugging (useful for auth in Phase 4)
    if (process.env.DEBUG) {
      console.log('  Headers:', Object.fromEntries(
        Object.entries(requestHeaders).filter(([k]) => !k.startsWith('sec-'))
      ));
    }

  },

  /**
   * Called when a document is loaded.
   * The TypeDB sync extension handles backend loading. This hook only seeds
   * an empty graph so load order stays safe regardless of extension order.
   *
   * The team's schema is resolved from the authenticating client's context
   * (populated by onAuthenticate) so the correct seed dataset is used.
   * Falls back to a backend query when the context is not available.
   */
  async onLoadDocument({ documentName, document, context }) {
    console.log(`[LOAD] Document loaded: ${documentName}`);

    const existingCount = document.getArray('entityIds').length;

    if (existingCount === 0 && seedDataBySchema.size > 0) {
      const teamSlug = getTeamSlug(documentName);
      const schemaName =
        context?.auth?.schema_name || await fetchTeamSchema(teamSlug);

      if (!schemaName) {
        console.warn(`[LOAD] Cannot determine schema for "${documentName}"; skipping seed`);
        return document;
      }

      console.log(`[LOAD] No graph data in memory for "${documentName}"; seeding with schema "${schemaName}"`);
      seedDocument(document, documentName, schemaName);
    } else if (existingCount > 0) {
      console.log(`[LOAD] Document "${documentName}" already has ${existingCount} entities, skipping seed`);
    }

    return document;
  },

  // Persistence is handled by createTypeDBSyncExtension() in extensions above.

  /**
   * Called when a client disconnects.
   */
  async onDisconnect({ context, documentName }) {
    console.log(
      `[DISCONNECT] Client disconnected from: ${documentName}` +
      ` as ${context?.user?.name || 'unknown-user'}`,
    );
  },

  /**
   * Called when a document has no more connections.
   * We could clean up the document from memory here.
   */
  async onDestroy({ documentName }) {
    console.log(`[DESTROY] Document destroyed: ${documentName}`);
  },

  /**
   * Called on server errors.
   */
  async onError({ error, documentName }) {
    console.error(`[ERROR] Document: ${documentName}`, error);
  },
});

const listenForHealthChecks = () =>
  new Promise((resolve, reject) => {
    const handleError = (error) => {
      healthServer.off('listening', handleListening);
      reject(error);
    };

    const handleListening = () => {
      healthServer.off('error', handleError);
      console.log(`[HEALTH] Listening on http://localhost:${HEALTH_PORT}/health`);
      resolve();
    };

    healthServer.once('error', handleError);
    healthServer.once('listening', handleListening);
    healthServer.listen(HEALTH_PORT);
  });

// Start the server
server.listen()
  .then(async () => {
    isWebSocketReady = true;
    await listenForHealthChecks();

    console.log('');
    console.log('='.repeat(60));
    console.log('  🚀 Hocuspocus Server - Phase 4 (Structured TypeDB Sync)');
    console.log('='.repeat(60));
    console.log('');
    console.log(`  WebSocket URL: ws://localhost:${PORT}`);
    console.log(`  Health Check: http://localhost:${HEALTH_PORT}/health`);
    console.log('  Auth: FastAPI JWT verification');
    console.log(`  Persistence: Structured graph sync via ${BACKEND_URL}`);
    console.log(`  Seed Data: ${seedDataBySchema.size} schema(s) loaded: [${[...seedDataBySchema.keys()].join(', ')}]`);
    console.log('');
    console.log('  Expected client connection format:');
    console.log('    Room name: kb-{kbSlug}');
    console.log('    Example: ws://localhost:1234/kb-alpha');
    console.log('');
    console.log('='.repeat(60));
    console.log('');
  })
  .catch(async (error) => {
    isWebSocketReady = false;
    console.error('[STARTUP] Failed to start Hocuspocus server:', error);

    try {
      await closeHealthServer();
    } catch (closeError) {
      console.error('[STARTUP] Failed to close health server after startup error:', closeError);
    }

    process.exit(1);
  });

const closeHealthServer = () =>
  new Promise((resolve, reject) => {
    if (!healthServer.listening) {
      resolve();
      return;
    }

    healthServer.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });

// Graceful shutdown
process.on('SIGINT', async () => {
  console.log('\n[SHUTDOWN] Stopping server...');
  isWebSocketReady = false;
  await server.destroy();
  await closeHealthServer();
  console.log('[SHUTDOWN] Server stopped.');
  process.exit(0);
});

process.on('SIGTERM', async () => {
  console.log('\n[SHUTDOWN] Stopping server...');
  isWebSocketReady = false;
  await server.destroy();
  await closeHealthServer();
  console.log('[SHUTDOWN] Server stopped.');
  process.exit(0);
});
