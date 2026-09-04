import * as Y from 'yjs';

import {
  createDocumentSnapshotPersister,
  getKnowledgebaseSlug,
} from './extensions/typedb-sync.js';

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

function encodeStateVector(document) {
  return Buffer.from(Y.encodeStateVector(document)).toString('base64');
}

function stateVectorCovers(currentBase64, expectedBase64) {
  try {
    const current = Y.decodeStateVector(Buffer.from(currentBase64, 'base64'));
    const expected = Y.decodeStateVector(Buffer.from(expectedBase64, 'base64'));
    for (const [clientId, expectedClock] of expected) {
      if ((current.get(clientId) ?? 0) < expectedClock) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function dirtyWikiVersionSignature(document) {
  return JSON.stringify([...document.__dirtyWikiRootVersions ?? []].sort(([left], [right]) =>
    String(left).localeCompare(String(right))));
}

function notSyncedError(message) {
  const error = new Error(message);
  error.code = 'DOCUMENT_NOT_SYNCED';
  return error;
}

async function beforeDeadline(promise, deadline, timeoutError) {
  const remainingMs = deadline - Date.now();
  if (remainingMs <= 0) throw timeoutError;
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(timeoutError), remainingMs); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function readJsonBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function enqueueSnapshot(documentName, document, persistDocumentSnapshot) {
  const previousStore = document.__storePromise ?? Promise.resolve();
  const currentStore = previousStore.catch(() => undefined).then(
    () => persistDocumentSnapshot(documentName, document),
  );
  document.__storePromise = currentStore;
  return await currentStore;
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
  logInfo = console.log,
  logError = console.error,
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
      // Every client blocks on this probe before it may connect, and its
      // failures used to be answered with a bare status code and no log line at
      // all: the frontend showed "we couldn't load the saved graph" while the
      // server looked perfectly healthy. Each probe therefore reports its
      // outcome and how the time was spent, so a slow or refusing backend is
      // visible here instead of having to be inferred from the client.
      const probeStartedAt = Date.now();
      const since = (from) => `${Date.now() - from}ms`;

      if (!isReady()) {
        logError(`[STARTUP-STATUS] ${documentName} WS_LISTENER_NOT_READY total=${since(probeStartedAt)}`);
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
        logError(`[STARTUP-STATUS] ${documentName} NOT_A_KNOWLEDGEBASE_ROOM total=${since(probeStartedAt)}`);
        writeJson(response, 404, { error: 'Not Found' });
        return;
      }

      const verifyStartedAt = Date.now();
      let verifyMs;
      try {
        await verifyToken(bearerToken(request), documentName);
        verifyMs = since(verifyStartedAt);
      } catch (error) {
        logError(
          `[STARTUP-STATUS] ${documentName} AUTHENTICATION_FAILED `
          + `verify=${since(verifyStartedAt)} total=${since(probeStartedAt)}: ${error?.message ?? error}`,
        );
        writeJson(response, 401, {
          status: 'error',
          documentName,
          errorCode: 'AUTHENTICATION_FAILED',
        });
        return;
      }

      const backendStartedAt = Date.now();
      try {
        const backendStatus = await backendClient.inspectStartup(kbSlug);
        const loadState = backendStatus?.has_graph_data ? 'loaded' : 'missing';
        logInfo(
          `[STARTUP-STATUS] ${documentName} ok loadState=${loadState} `
          + `verify=${verifyMs} backend=${since(backendStartedAt)} total=${since(probeStartedAt)}`,
        );
        writeJson(response, 200, {
          status: 'ok',
          documentName,
          loadState,
        });
      } catch (error) {
        logError(
          `[STARTUP-STATUS] ${documentName} STRUCTURED_SYNC_UNAVAILABLE `
          + `verify=${verifyMs} backend=${since(backendStartedAt)} total=${since(probeStartedAt)}: `
          + `${error?.message ?? error}`,
        );
        writeJson(response, 503, {
          status: 'error',
          documentName,
          errorCode: 'STRUCTURED_SYNC_UNAVAILABLE',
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

      const deadline = Date.now() + flushDeadlineMs;
      const timeoutError = notSyncedError(`Document ${documentName} did not reach a stable durable snapshot`);
      try {
        while (true) {
          await beforeDeadline(waitForStoreQuiescence(documentName), deadline, timeoutError);
          const beforeVector = encodeStateVector(document);
          if (expectedStateVector && !stateVectorCovers(beforeVector, expectedStateVector)) {
            await beforeDeadline(
              new Promise((resolve) => setTimeout(resolve, 25)),
              deadline,
              timeoutError,
            );
            continue;
          }
          const beforeDirtyWikis = dirtyWikiVersionSignature(document);
          const persisted = await beforeDeadline(
            enqueueSnapshot(documentName, document, persistSnapshot),
            deadline,
            timeoutError,
          );
          await beforeDeadline(waitForStoreQuiescence(documentName), deadline, timeoutError);
          const finalStateVector = encodeStateVector(document);
          const finalDirtyWikis = dirtyWikiVersionSignature(document);
          if (beforeVector === finalStateVector && beforeDirtyWikis === finalDirtyWikis) {
            writeJson(response, 200, {
              status: 'ok',
              entities: persisted.entities,
              arrows: persisted.arrows,
              wikis: persisted.wikis,
              state_vector: finalStateVector,
            });
            return;
          }
        }
      } catch (error) {
        if (error?.code === 'DOCUMENT_NOT_SYNCED') {
          writeJson(response, 409, { errorCode: 'DOCUMENT_NOT_SYNCED', error: error.message });
        } else {
          writeJson(response, 500, { error: error?.message ?? String(error) });
        }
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
        await waitForStoreQuiescence(documentName);
        document.__discardOnDestroy = true;
        await evictDocument(documents, documentName, document);
        await waitForStoreQuiescence(documentName);
        writeJson(response, 200, { status: 'ok', unloaded: true, documentName });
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
      for (const [, document] of loadedDocuments) {
        document.__discardOnDestroy = true;
      }
      for (const [documentName, document] of loadedDocuments) {
        try {
          await evictDocument(documents, documentName, document);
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
