import * as Y from 'yjs';


import {
  createDocumentSnapshotPersister,
  getKnowledgebaseSlug,
} from './extensions/typedb-sync.js';
import { createStableSnapshotOperation } from './stable-snapshot.js';

const CONTROL_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
  'access-control-allow-headers': 'Authorization, Content-Type',
};

function writeJson(response, statusCode, payload) {
  response.writeHead(statusCode, { ...CONTROL_HEADERS, 'content-type': 'application/json' });
  response.end(JSON.stringify(payload));
}

function serviceRequestIsAuthorized(request, serviceToken) {
  return Boolean(serviceToken)
    && request.headers.authorization === `Bearer ${serviceToken}`;
}

function bearerToken(request) {
  const authorization = request.headers.authorization ?? '';
  return authorization.startsWith('Bearer ') ? authorization.slice('Bearer '.length) : '';
}

function findConceptByLabel(document, label) {
  for (const value of document.getMap('entities').values()) {
    const concept = typeof value?.toJSON === 'function' ? value.toJSON() : value;
    if (concept?.label === label) {
      return true;
    }
  }
  return false;
}

async function waitForLabel(document, label) {
  if (!label) {
    return true;
  }

  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (findConceptByLabel(document, label)) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return false;
}

function protectedControl(request, response, serviceToken) {
  if (serviceRequestIsAuthorized(request, serviceToken)) {
    return true;
  }
  writeJson(response, 401, { error: 'Service authentication is required' });
  return false;
}

async function evictDocument(documents, documentName, document) {
  documents.delete(documentName);
  let destroyError;
  try {
    await document.destroy?.();
  } catch (error) {
    destroyError = error;
  }

  let finalStore = document.__storePromise;
  while (finalStore) {
    await finalStore.catch(() => undefined);
    if (document.__storePromise === finalStore) {
      break;
    }
    finalStore = document.__storePromise;
  }

  if (destroyError) {
    throw destroyError;
  }
}


async function readJsonBody(request, limitBytes = 16_384) {
  const declaredLength = Number(request.headers['content-length'] ?? request.headers.get?.('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > limitBytes) {
    const error = new Error('Request body is too large');
    error.code = 'INVALID_REQUEST';
    throw error;
  }
  const chunks = [];
  let receivedBytes = 0;
  for await (const chunk of request) {
    receivedBytes += chunk.length;
    if (receivedBytes > limitBytes) {
      const error = new Error('Request body is too large');
      error.code = 'INVALID_REQUEST';
      throw error;
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function decodeExpectedStateVector(value, limitBytes) {
  if (typeof value !== 'string' || value.length === 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) {
    throw new Error('Invalid state vector');
  }
  const decoded = Buffer.from(value, 'base64');
  const normalizedInput = value.replace(/=+$/, '');
  const normalizedDecoded = decoded.toString('base64').replace(/=+$/, '');
  if (decoded.length > limitBytes || normalizedDecoded !== normalizedInput) {
    throw new Error('Invalid state vector');
  }
  Y.decodeStateVector(decoded);
  return value;
}

function confirmationError(response, error) {
  switch (error?.code) {
    case 'ROOM_GENERATION_CHANGED':
      writeJson(response, 409, { errorCode: 'ROOM_GENERATION_CHANGED' });
      break;
    case 'STATE_VECTOR_UNCOVERED':
      writeJson(response, 409, { errorCode: 'STATE_VECTOR_UNCOVERED' });
      break;
    case 'TIMEOUT':
      writeJson(response, 504, { errorCode: 'TIMEOUT' });
      break;
    default:
      writeJson(response, 500, { errorCode: 'PERSISTENCE_FAILED' });
  }
}


export function createControlRequestHandler({
  documents,
  isReady,
  serviceToken,
  backendClient,
  verifyToken,
  fetchTemplates: _fetchTemplates,
  persistDocumentSnapshot,
  flushDeadlineMs = 30_000,
  waitForStoreQuiescence = async () => {},
  openRoom = null,
  evictRoom = null,
  roomRecords = null,
  confirmationDeadlineMs = 30_000,
  allowTestReset = false,
  confirmationMinIntervalMs = 1_000,
  confirmationBodyLimitBytes = 16_384,
  confirmationStateVectorLimitBytes = 8_192,
}) {
  if (!documents || typeof documents.get !== 'function') {
    throw new Error('documents map is required');
  }
  if (typeof isReady !== 'function') {
    throw new Error('isReady must be a function');
  }
  if (!backendClient) {
    throw new Error('backendClient is required');
  }
  if (typeof verifyToken !== 'function') {
    throw new Error('verifyToken must be a function');
  }
  const persistSnapshot = persistDocumentSnapshot
    ?? createDocumentSnapshotPersister({ backendClient });
  const persistFlushSnapshot = createStableSnapshotOperation({
    persistDocumentSnapshot: persistSnapshot,
    waitForStoreQuiescence,
    deadlineMs: flushDeadlineMs,
  });
  const persistConfirmationSnapshot = createStableSnapshotOperation({
    persistDocumentSnapshot: persistSnapshot,
    waitForStoreQuiescence,
    deadlineMs: confirmationDeadlineMs,
  });

  return async function controlRequestHandler(request, response) {
    if (request.method === 'OPTIONS') {
      response.writeHead(204, CONTROL_HEADERS);
      response.end();
      return;
    }

    if (request.url === '/health' && request.method === 'GET') {
      if (!isReady()) {
        writeJson(response, 503, {
          status: 'starting',
          errorCode: 'WS_LISTENER_NOT_READY',
        });
        return;
      }
      writeJson(response, 200, { status: 'ok' });
      return;
    }

    const startupMatch = request.url?.match(/^\/startup-status\/([^?]+)$/);
    if (startupMatch && request.method === 'GET') {
      const documentName = decodeURIComponent(startupMatch[1]);
      if (!isReady()) {
        writeJson(response, 503, {
          status: 'starting',
          documentName,
          errorCode: 'WS_LISTENER_NOT_READY',
        });
        return;
      }

      let kbSlug;
      try {
        kbSlug = getKnowledgebaseSlug(documentName);
      } catch {
        writeJson(response, 404, { error: 'Not Found' });
        return;
      }

      let auth;
      try {
        auth = await verifyToken(bearerToken(request), documentName);
      } catch {
        writeJson(response, 401, {
          status: 'error',
          documentName,
          errorCode: 'AUTHENTICATION_FAILED',
        });
        return;
      }

      try {
        if (typeof openRoom === 'function') {
          const room = await openRoom(documentName, auth);
          writeJson(response, 200, {
            status: 'ok',
            documentName,
            loadState: room.loadState,
            room_generation: room.generation,
          });
        } else {
          const backendStatus = await backendClient.inspectStartup(kbSlug);
          writeJson(response, 200, {
            status: 'ok',
            documentName,
            loadState: backendStatus?.has_graph_data ? 'loaded' : 'missing',
          });
        }
      } catch (error) {
        const errorCode = error?.code === 'GRAPH_LOAD_FAILED'
          ? 'GRAPH_LOAD_FAILED'
          : 'STARTUP_STATUS_UNAVAILABLE';
        writeJson(response, 503, {
          status: 'error',
          documentName,
          errorCode,
        });
      }
      return;
    }

    const flushUrl = new URL(request.url ?? '/', 'http://control.local');
    const flushMatch = flushUrl.pathname.match(/^\/flush\/([^/]+)$/);
    if (flushMatch && request.method === 'POST') {
      if (!protectedControl(request, response, serviceToken)) return;

      const documentName = decodeURIComponent(flushMatch[1]);
      try {
        getKnowledgebaseSlug(documentName);
      } catch {
        writeJson(response, 404, { error: 'Not Found' });
        return;
      }

      const document = documents.get(documentName);
      if (!document) {
        writeJson(response, 404, { error: 'Document not found', documentName });
        return;
      }

      let payload;
      try {
        payload = await readJsonBody(request);
      } catch {
        writeJson(response, 400, { error: 'Invalid JSON body' });
        return;
      }
      const expectedStateVector = typeof payload.expected_state_vector === 'string'
        ? payload.expected_state_vector
        : null;
      const waitForLabelValue = flushUrl.searchParams.get('waitFor');
      if (!await waitForLabel(document, waitForLabelValue)) {
        writeJson(response, 404, { error: 'Expected label not found', documentName });
        return;
      }

      try {
        const persisted = await persistFlushSnapshot({
          documentName,
          document,
          expectedStateVector,
          uncoveredCode: 'DOCUMENT_NOT_SYNCED',
        });
        writeJson(response, 200, {
          status: 'ok',
          entities: persisted.entities,
          arrows: persisted.arrows,
          wikis: persisted.wikis,
          state_vector: persisted.state_vector,
        });
      } catch (error) {
        if (error?.code === 'DOCUMENT_NOT_SYNCED' || error?.code === 'TIMEOUT') {
          writeJson(response, 409, {
            errorCode: 'DOCUMENT_NOT_SYNCED',
            error: `Document ${documentName} did not reach a stable durable snapshot`,
          });
        } else {
          writeJson(response, 500, { error: error?.message ?? String(error) });
        }
      }
      return;
    }

    const confirmationMatch = flushUrl.pathname.match(/^\/confirm-persistence\/([^/]+)$/);
    if (confirmationMatch && request.method === 'POST') {
      const documentName = decodeURIComponent(confirmationMatch[1]);
      let kbSlug;
      try {
        kbSlug = getKnowledgebaseSlug(documentName);
      } catch {
        writeJson(response, 404, { errorCode: 'MISSING_DOCUMENT' });
        return;
      }

      let auth;
      try {
        auth = await verifyToken(bearerToken(request), documentName);
        if (auth?.kb_slug !== kbSlug) throw new Error('Knowledgebase mismatch');
      } catch {
        writeJson(response, 401, { errorCode: 'AUTHENTICATION_FAILED' });
        return;
      }

      let payload;
      try {
        payload = await readJsonBody(request, confirmationBodyLimitBytes);
        if (!/^[A-Za-z0-9_-]{32}$/.test(payload.expected_room_generation ?? '')) {
          throw new Error('Invalid room generation');
        }
        decodeExpectedStateVector(
          payload.expected_state_vector,
          confirmationStateVectorLimitBytes,
        );
      } catch {
        writeJson(response, 400, { errorCode: 'INVALID_REQUEST' });
        return;
      }

      const record = roomRecords?.get(documentName);
      const loadedDocument = documents.get(documentName);
      if (!record || !loadedDocument) {
        writeJson(response, 404, { errorCode: 'MISSING_DOCUMENT' });
        return;
      }
      if (
        record.generation !== payload.expected_room_generation
        || record.document !== loadedDocument
        || record.state === 'evicting'
      ) {
        writeJson(response, 409, { errorCode: 'ROOM_GENERATION_CHANGED' });
        return;
      }

      const startedAt = Date.now();
      if (
        record.confirmationInFlight
        || (record.lastConfirmationStartedAt !== null
          && startedAt - record.lastConfirmationStartedAt < confirmationMinIntervalMs)
      ) {
        writeJson(response, 200, { status: 'error', errorCode: 'RATE_LIMITED' });
        return;
      }

      record.confirmationInFlight = true;
      record.lastConfirmationStartedAt = startedAt;
      record.protectedOperations = (record.protectedOperations ?? 0) + 1;
      const assertCurrent = () => {
        if (
          record.generation !== payload.expected_room_generation
          || record.document !== loadedDocument
          || documents.get(documentName) !== loadedDocument
          || record.state === 'evicting'
        ) {
          const error = new Error('Room generation changed');
          error.code = 'ROOM_GENERATION_CHANGED';
          throw error;
        }
      };

      try {
        const persisted = await persistConfirmationSnapshot({
          documentName,
          document: loadedDocument,
          expectedStateVector: payload.expected_state_vector,
          assertCurrent,
        });
        writeJson(response, 200, {
          status: 'ok',
          confirmed_state_vector: persisted.state_vector,
          persisted_at: persisted.persisted_at,
        });
      } catch (error) {
        confirmationError(response, error);
      } finally {
        record.confirmationInFlight = false;
        record.protectedOperations = Math.max(0, record.protectedOperations - 1);
      }
      return;
    }

    const unloadMatch = request.url?.match(/^\/unload\/([^?]+)$/);
    if (unloadMatch && request.method === 'POST') {
      if (!protectedControl(request, response, serviceToken)) {
        return;
      }

      const documentName = decodeURIComponent(unloadMatch[1]);
      const document = documents.get(documentName);
      if (!document) {
        await waitForStoreQuiescence(documentName);
        writeJson(response, 200, { status: 'ok', unloaded: false, documentName });
        return;
      }

      try {
        if (typeof evictRoom === 'function' && roomRecords?.has(documentName)) {
          // runEviction settles stores itself: the final snapshot waits for
          // quiet stores before and after persisting, and the lease release
          // flushes the last debounced store before the document is destroyed.
          const unloaded = await evictRoom(documentName, { drain: true });
          if (!unloaded) {
            writeJson(response, 409, { errorCode: 'ROOM_ACTIVE', documentName });
            return;
          }
        } else {
          await waitForStoreQuiescence(documentName);
          await evictDocument(documents, documentName, document);
          await waitForStoreQuiescence(documentName);
        }
        writeJson(response, 200, { status: 'ok', unloaded: true, documentName });
      } catch (error) {
        writeJson(response, 500, { error: error?.message ?? String(error) });
      }
      return;
    }

    // Test-only: return one knowledgebase to its never-opened state without
    // touching any other room, so parallel E2E workers can each reuse one KB.
    const testResetMatch = request.url?.match(/^\/test-reset\/([^?]+)$/);
    if (testResetMatch && request.method === 'POST' && allowTestReset) {
      if (!protectedControl(request, response, serviceToken)) {
        return;
      }

      const documentName = decodeURIComponent(testResetMatch[1]);
      try {
        const kbSlug = getKnowledgebaseSlug(documentName);
        const document = documents.get(documentName);
        if (document) {
          // The room's state is discarded, so no final snapshot: saving it
          // would only race the wipe below.
          if (typeof evictRoom === 'function' && roomRecords?.has(documentName)) {
            const unloaded = await evictRoom(documentName, {
              force: true,
              reason: 'test-reset',
              skipPersistence: true,
            });
            if (!unloaded) throw new Error(`Room ${documentName} is active`);
          } else {
            await evictDocument(documents, documentName, document);
          }
        }
        await waitForStoreQuiescence(documentName);
        // An empty graph is what a new knowledgebase has, so the next load
        // reseeds it and runs the first-open layout again.
        await backendClient.persistGraph(kbSlug, { concepts: [], arrows: [] });
        writeJson(response, 200, { status: 'ok', reset: true, documentName });
      } catch (error) {
        writeJson(response, 500, { error: error?.message ?? String(error) });
      }
      return;
    }

    if (request.url === '/test-unload-all' && request.method === 'POST') {
      if (!protectedControl(request, response, serviceToken)) {
        return;
      }

      const loadedDocuments = [...documents.entries()];
      const failures = [];
      for (const [documentName, document] of loadedDocuments) {
        try {
          if (typeof evictRoom === 'function' && roomRecords?.has(documentName)) {
            const unloaded = await evictRoom(documentName, {
              force: true,
              reason: 'test-reset',
              skipPersistence: true,
            });
            if (!unloaded) throw new Error(`Room ${documentName} is active`);
          } else {
            await evictDocument(documents, documentName, document);
          }
        } catch (error) {
          failures.push(error);
        }
      }

      try {
        await waitForStoreQuiescence();
      } catch (error) {
        failures.push(error);
      }

      if (failures.length > 0) {
        writeJson(response, 500, {
          error: `Failed to unload ${failures.length} document${failures.length === 1 ? '' : 's'}`,
          unloaded: loadedDocuments.length,
        });
      } else {
        writeJson(response, 200, { status: 'ok', unloaded: loadedDocuments.length });
      }
      return;
    }

    writeJson(response, 404, { error: 'Not Found' });
  };
}
