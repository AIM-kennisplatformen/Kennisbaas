import 'dotenv/config';
import path from 'path';
import { fileURLToPath } from 'url';
import { createBackendClient } from './backend-client.js';
import { verifyTokenWithBackend } from './extensions/auth.js';
import { createRuntime } from './runtime.js';
import { DEFAULT_SEED_FILES, loadAllSeedData } from './seed-data.js';

const directory = path.dirname(fileURLToPath(import.meta.url));
const backendUrl = process.env.BACKEND_URL || 'http://localhost:8000';
const serviceToken = process.env.HOCUSPOCUS_SERVICE_TOKEN || '';
const healthPort = Number.parseInt(
  process.env.HEALTH_PORT || String(Number.parseInt(process.env.PORT || '1234', 10) + 1),
  10,
);
const seedDirectory = path.join(directory, '../../knowledge-graph');
const seedDataBySchema = loadAllSeedData(seedDirectory, DEFAULT_SEED_FILES);
const backendClient = createBackendClient({ backendUrl, serviceToken });
const verifyToken = (token, documentName) => verifyTokenWithBackend(
  token,
  documentName,
  { backendUrl },
);
const runtime = createRuntime({
  backendClient,
  verifyToken,
  seedDataBySchema,
  serviceToken,
});

function listenForHealthChecks() {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      runtime.healthServer.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      runtime.healthServer.off('error', onError);
      resolve();
    };
    runtime.healthServer.once('error', onError);
    runtime.healthServer.once('listening', onListening);
    runtime.healthServer.listen(healthPort);
  });
}

async function start() {
  await runtime.server.listen();
  runtime.setReady(true);
  await listenForHealthChecks();
  console.log(`[STARTUP] Hocuspocus ready; control server listening on port ${healthPort}`);
  console.log(`[STARTUP] Loaded seed data for: ${[...seedDataBySchema.keys()].join(', ')}`);
}

let closing = false;
async function shutdown(signal) {
  if (closing) {
    return;
  }
  closing = true;
  console.log(`[SHUTDOWN] Received ${signal}`);
  try {
    await runtime.close();
  } catch (error) {
    console.error('[SHUTDOWN] Failed to close cleanly:', error);
    process.exitCode = 1;
  }
}


process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));

start().catch(async (error) => {
  console.error('[STARTUP] Failed to start Hocuspocus server:', error);
  process.exitCode = 1;
  try {
    await runtime.close();
  } catch (closeError) {
    console.error('[STARTUP] Failed to close after startup error:', closeError);
  }
});
