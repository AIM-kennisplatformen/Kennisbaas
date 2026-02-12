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
import { Server } from '@hocuspocus/server';

// Get __dirname equivalent for ES modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = parseInt(process.env.PORT || '1234', 10);
const HEALTH_PORT = parseInt(process.env.HEALTH_PORT || String(PORT + 1), 10);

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

const healthServer = http.createServer((request, response) => {
  if (request.url === '/health') {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ status: 'ok' }));
    return;
  }

  response.writeHead(404, { 'content-type': 'text/plain' });
  response.end('Not Found');
});

const server = Server.configure({
  name: 'hocuspocus-collab-server',
  port: PORT,

  /**
   * Timeout for inactive connections (5 minutes).
   * Clients that don't respond to pings are disconnected.
   */
  timeout: 30000,

  /**
   * Enable debug logging in development.
   */
  quiet: process.env.NODE_ENV === 'production',

  /**
   * Called when a new connection is established.
   * In Phase 1, we accept all connections without authentication.
   * Phase 4 will add JWT verification here.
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
  console.log('  Persistence: In-memory only (Phase 2)');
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
