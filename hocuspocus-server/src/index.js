/**
 * Minimal Hocuspocus Server - Phase 1
 *
 * This is a minimal Y.js collaboration server with:
 * - WebSocket support for Y.js document sync
 * - CORS enabled for development
 * - No authentication (Phase 4 will add JWT)
 * - No persistence (in-memory only, Phase 2 will add TypeDB)
 * - Server-side seed data initialization (prevents client-side duplicate keys)
 *
 * Data survives only while server is running. Restart = data loss.
 * This is intentional for Phase 1 - we're validating the sync architecture first.
 */

import 'dotenv/config';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import * as Y from 'yjs';
import { Server } from '@hocuspocus/server';
import { createPersistenceExtension, storeYdoc, fetchYdoc } from './extensions/persistence.js';

// Get __dirname equivalent for ES modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = parseInt(process.env.PORT || '1234', 10);
const HEALTH_PORT = parseInt(process.env.HEALTH_PORT || String(PORT + 1), 10);
const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';

/**
 * Load and transform seed data from knowledge-graph/example-data.json
 * This is the single source of truth for initial data.
 */
function loadSeedData() {
  const seedPath = path.join(__dirname, '../../knowledge-graph/example-data.json');
  
  if (!fs.existsSync(seedPath)) {
    console.warn('[SEED] Seed data file not found:', seedPath);
    return null;
  }
  
  try {
    const rawData = fs.readFileSync(seedPath, 'utf-8');
    const knowledgeGraph = JSON.parse(rawData);
    
    // Transform nuggets to entities format (matching client transformation in main.jsx)
    const entities = knowledgeGraph.nuggets.map(nugget => {
      let displayYear = 'N/A';
      if (nugget.release_year) displayYear = nugget.release_year;
      else if (nugget.formed_year) displayYear = nugget.formed_year;
      else if (nugget.birth_year) displayYear = nugget.birth_year;

      // Generate random initial position
      const randomPosition = {
        x: Math.random() * 1500,
        y: Math.random() * 1500,
      };

      return {
        ...nugget,
        id: nugget.id,
        title: nugget.title,
        released: displayYear,
        type: nugget.type || 'nugget',
        description: nugget.description || '',
        position: randomPosition,
      };
    });

    // Transform relationships to edges format
    const nuggetMap = new Map(knowledgeGraph.nuggets.map(n => [n.id, n]));
    const edges = knowledgeGraph.relationships.map(rel => {
      const sourceEntity = nuggetMap.get(rel.source_id);
      const targetEntity = nuggetMap.get(rel.target_id);

      return {
        id: rel.id,
        source: rel.source_id,
        target: rel.target_id,
        label_forward: rel.label_forward,
        label_backward: rel.label_backward,
        description: rel.description || '',
        sourceTitle: sourceEntity?.title || '',
        targetTitle: targetEntity?.title || ''
      };
    });

    console.log(`[SEED] Loaded ${entities.length} entities and ${edges.length} edges from seed data`);
    return { entities, edges };
  } catch (error) {
    console.error('[SEED] Error loading seed data:', error);
    return null;
  }
}

// Load seed data once at startup
const seedData = loadSeedData();

/**
 * Populate a Y.js document with seed data.
 * This uses the same structure as the client's useGraphYjsBinding.
 */
function seedDocument(document) {
  if (!seedData) {
    console.warn('[SEED] No seed data available');
    return;
  }

  const entitiesMap = document.getMap('entities');
  const entityIdsArray = document.getArray('entityIds');
  const edgesMap = document.getMap('edges');

  document.transact(() => {
    // Add entities
    const ids = [];
    for (const entity of seedData.entities) {
      entitiesMap.set(String(entity.id), entity);
      ids.push(entity.id);
    }
    // Push all IDs at once to avoid duplicates
    entityIdsArray.push(ids);

    // Add edges
    for (const edge of seedData.edges) {
      edgesMap.set(String(edge.id), edge);
    }
  });

  console.log(`[SEED] Document seeded with ${seedData.entities.length} entities`);
}

const healthServer = http.createServer(async (request, response) => {
  if (request.url === '/health') {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ status: 'ok' }));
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
    const teamSlug = docName.replace(/^team-/, '') || 'default';

    // Poll until document exists and (optionally) has the expected title
    const maxWaitMs = 10000;
    const pollMs = 200;
    const startWait = Date.now();
    let doc = null;

    while (Date.now() - startWait < maxWaitMs) {
      doc = server.documents.get(docName);
      if (doc) {
        if (!waitForTitle) break;
        // Check if the expected title exists in the document
        const entitiesMap = doc.getMap('entities');
        let found = false;
        for (const [, entity] of entitiesMap.entries()) {
          const data = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
          if (data?.title === waitForTitle) { found = true; break; }
        }
        if (found) break;
      }
      await new Promise(r => setTimeout(r, pollMs));
    }

    if (!doc) {
      response.writeHead(404, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: 'Document not found', docName, available: [...server.documents.keys()] }));
      return;
    }
    try {
      const update = Y.encodeStateAsUpdate(doc);
      const entityCount = doc.getMap('entities').size;
      const entityIds = doc.getArray('entityIds').length;
      await storeYdoc(teamSlug, update);
      const elapsed = Date.now() - startWait;
      console.log(`[FLUSH] Persisted ${update.byteLength} bytes (${entityCount} entities) for ${docName} (waited ${elapsed}ms)`);
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ status: 'ok', bytes: update.byteLength, entities: entityCount, entityIds, waitedMs: elapsed }));
    } catch (err) {
      console.error(`[FLUSH] Failed for ${docName}:`, err.message);
      response.writeHead(500, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: err.message }));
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
      response.writeHead(404, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: 'Document not found or empty', docName, available: [...server.documents.keys()] }));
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
          const id = Date.now() + Math.floor(Math.random() * 1000);
          const entity = {
            id, title: mutation.title, type: 'nugget',
            description: 'E2E created entity',
            position: { x: 100 + Math.random() * 200, y: 100 + Math.random() * 200 },
          };
          doc.transact(() => {
            entitiesMap.set(String(id), entity);
            entityIds.push([id]);
          });
          console.log(`[MUTATE] Created entity "${mutation.title}" (id=${id}) in ${docName}`);
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ status: 'ok', action: 'create', id, entities: entitiesMap.size }));
        } else if (mutation.action === 'rename') {
          let found = false;
          entitiesMap.forEach((entity, id) => {
            if (found) return;
            const data = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
            if (data?.title === mutation.currentTitle) {
              entitiesMap.set(id, { ...data, title: mutation.newTitle });
              found = true;
            }
          });
          if (!found) {
            response.writeHead(404, { 'content-type': 'application/json' });
            response.end(JSON.stringify({ error: `Entity "${mutation.currentTitle}" not found` }));
            return;
          }
          console.log(`[MUTATE] Renamed "${mutation.currentTitle}" → "${mutation.newTitle}" in ${docName}`);
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ status: 'ok', action: 'rename', entities: entitiesMap.size }));
        } else {
          response.writeHead(400, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ error: `Unknown action: ${mutation.action}` }));
        }
      } catch (err) {
        response.writeHead(500, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  // POST /reload-from-backend/<documentName> — re-fetch the persisted Y.Doc
  // from the backend and apply it to the in-memory document. Used after
  // docker-compose restarts to ensure the LOCAL Hocuspocus has the correct
  // state (it may have been re-seeded with stale data during the restart).
  const reloadMatch = request.url?.match(/^\/reload-from-backend\/([^?]+)$/);
  if (reloadMatch && request.method === 'POST') {
    const docName = decodeURIComponent(reloadMatch[1]);
    const teamSlug = docName.replace(/^team-/, '') || 'default';
    const doc = server.documents.get(docName);
    if (!doc) {
      response.writeHead(404, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: 'Document not found', docName }));
      return;
    }
    try {
      const update = await fetchYdoc(teamSlug);
      if (update) {
        // Materialize backend snapshot into a temporary doc.
        // We then copy values into the live doc as *new* operations so stale
        // local operations cannot win via CRDT merge ordering.
        const persistedDoc = new Y.Doc();
        Y.applyUpdate(persistedDoc, update);

        const persistedEntities = persistedDoc.getMap('entities');
        const persistedEntityIds = persistedDoc.getArray('entityIds').toArray();
        const persistedEdges = persistedDoc.getMap('edges');

        doc.transact(() => {
          const entitiesMap = doc.getMap('entities');
          const entityIdsArray = doc.getArray('entityIds');
          const edgesMap = doc.getMap('edges');

          entitiesMap.forEach((_, key) => entitiesMap.delete(key));
          edgesMap.forEach((_, key) => edgesMap.delete(key));
          if (entityIdsArray.length > 0) {
            entityIdsArray.delete(0, entityIdsArray.length);
          }

          persistedEntities.forEach((value, key) => {
            const data = typeof value?.toJSON === 'function' ? value.toJSON() : value;
            entitiesMap.set(key, data);
          });
          if (persistedEntityIds.length > 0) {
            entityIdsArray.push(persistedEntityIds);
          }
          persistedEdges.forEach((value, key) => {
            const data = typeof value?.toJSON === 'function' ? value.toJSON() : value;
            edgesMap.set(key, data);
          });
        });

        persistedDoc.destroy();

        const entityCount = doc.getMap('entities').size;
        console.log(`[RELOAD] Applied ${update.byteLength} bytes from backend → ${entityCount} entities for ${docName}`);
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ status: 'ok', bytes: update.byteLength, entities: entityCount }));
      } else {
        response.writeHead(404, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: 'No data in backend for ' + teamSlug }));
      }
    } catch (err) {
      response.writeHead(500, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  response.writeHead(404, { 'content-type': 'text/plain' });
  response.end('Not Found');
});

const server = Server.configure({
  name: 'hocuspocus-collab-server',
  port: PORT,
  extensions: [createPersistenceExtension()],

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
   * Accept all connections without authentication (Phase 1).
   * Explicitly defined so that Hocuspocus does not reject tokens
   * sent by clients — avoids spurious "permission-denied" errors.
   * Phase 4 will add JWT verification here.
   */
  async onAuthenticate() {
    // Accept all connections — no token verification in Phase 1
  },

  /**
   * Called when a new connection is established.
   */
  async onConnect({ connection, documentName, requestHeaders }) {
    console.log(`[CONNECT] Client connected to document: ${documentName}`);

    // Log headers for debugging (useful for auth in Phase 4)
    if (process.env.DEBUG) {
      console.log('  Headers:', Object.fromEntries(
        Object.entries(requestHeaders).filter(([k]) => !k.startsWith('sec-'))
      ));
    }
  },

  /**
   * Called when a document is loaded.
   * Seeds the document with initial data if it's empty.
   * Phase 2 will load from TypeDB here.
   */
  async onLoadDocument({ documentName, document }) {
    console.log(`[LOAD] Document loaded: ${documentName}`);

    // Check if document is empty (no entities yet)
    const entityIdsArray = document.getArray('entityIds');
    const existingCount = entityIdsArray.length;

    if (existingCount === 0 && seedData) {
      console.log(`[LOAD] Document "${documentName}" is empty, seeding with initial data`);
      seedDocument(document);
    } else if (existingCount > 0) {
      console.log(`[LOAD] Document "${documentName}" already has ${existingCount} entities, skipping seed`);
    }

    return document;
  },

  /**
   * Called periodically when the document has changes.
   * In Phase 1, we don't persist (in-memory only).
   * Phase 2 will save to TypeDB here.
   *
   * The `requestQueue` option could be used to batch saves.
   */
  async onStoreDocument({ documentName, document }) {
    console.log(`[STORE] Document modified: ${documentName} (${document.getMap('entities').size} entities)`);

    // In Phase 2, this hook will:
    // 1. Encode document as Y.Doc binary
    // 2. Call PUT /teams/{team_slug}/ydoc on FastAPI
    // For now, changes are kept in memory only.
  },

  /**
   * Called when a client disconnects.
   */
  async onDisconnect({ documentName }) {
    console.log(`[DISCONNECT] Client disconnected from: ${documentName}`);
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

// Start the server
server.listen().then(() => {
  console.log('');
  console.log('='.repeat(60));
  console.log('  🚀 Hocuspocus Server - Phase 1 (with Seed Data)');
  console.log('='.repeat(60));
  console.log('');
  console.log(`  WebSocket URL: ws://localhost:${PORT}`);
  console.log(`  Health Check: http://localhost:${HEALTH_PORT}/health`);
  console.log('  Auth: None (Phase 4)');
  console.log(`  Persistence: Enabled via backend ${BACKEND_URL}`);
  console.log(`  Seed Data: ${seedData ? `${seedData.entities.length} entities` : 'Not loaded'}`);
  console.log('');
  console.log('  Expected client connection format:');
  console.log('    Room name: team-{teamSlug}');
  console.log('    Example: ws://localhost:1234/team-alpha');
  console.log('');
  console.log('='.repeat(60));
  console.log('');
});

healthServer.listen(HEALTH_PORT, () => {
  console.log(`[HEALTH] Listening on http://localhost:${HEALTH_PORT}/health`);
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
  await server.destroy();
  await closeHealthServer();
  console.log('[SHUTDOWN] Server stopped.');
  process.exit(0);
});

process.on('SIGTERM', async () => {
  console.log('\n[SHUTDOWN] Stopping server...');
  await server.destroy();
  await closeHealthServer();
  console.log('[SHUTDOWN] Server stopped.');
  process.exit(0);
});
