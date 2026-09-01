import {
  extractGraphFromYDoc,
  getKnowledgebaseSlug,
  graphFingerprint,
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

export function createControlRequestHandler({
  documents,
  isReady,
  serviceToken,
  backendClient,
  verifyToken,
  fetchTemplates: _fetchTemplates,
  waitForStoreQuiescence = async () => {},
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

      try {
        await verifyToken(bearerToken(request), documentName);
      } catch {
        writeJson(response, 401, {
          status: 'error',
          documentName,
          errorCode: 'AUTHENTICATION_FAILED',
        });
        return;
      }

      try {
        const backendStatus = await backendClient.inspectStartup(kbSlug);
        writeJson(response, 200, {
          status: 'ok',
          documentName,
          loadState: backendStatus?.has_graph_data ? 'loaded' : 'missing',
        });
      } catch {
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
      if (!protectedControl(request, response, serviceToken)) {
        return;
      }

      const documentName = decodeURIComponent(flushMatch[1]);
      let kbSlug;
      try {
        kbSlug = getKnowledgebaseSlug(documentName);
      } catch {
        writeJson(response, 404, { error: 'Not Found' });
        return;
      }

      const document = documents.get(documentName);
      if (!document) {
        writeJson(response, 404, { error: 'Document not found', documentName });
        return;
      }

      const waitForLabelValue = flushUrl.searchParams.get('waitFor');
      if (!await waitForLabel(document, waitForLabelValue)) {
        writeJson(response, 404, { error: 'Expected label not found', documentName });
        return;
      }

      try {
        const previousStore = document.__storePromise ?? Promise.resolve();
        const flushPromise = previousStore.catch(() => undefined).then(async () => {
          const graph = extractGraphFromYDoc(document);
          await backendClient.persistGraph(kbSlug, graph);
          document.__lastPersistedGraphFingerprint = graphFingerprint(graph);
          return {
            entities: graph.concepts.length,
            arrows: graph.arrows.length,
            entityIds: document.getArray('entityIds').length,
          };
        });
        document.__storePromise = flushPromise;
        const counts = await flushPromise;
        writeJson(response, 200, { status: 'ok', ...counts });
      } catch (error) {
        writeJson(response, 500, { error: error?.message ?? String(error) });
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
