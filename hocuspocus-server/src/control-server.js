import { getKnowledgebaseSlug } from './extensions/typedb-sync.js';
import { createAcceptanceOperation, acceptanceError } from './acceptance-operation.js';
import { ROOM_STORE_SETTLE_TIMEOUT_MS } from './room-registry.js';

const CONTROL_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
  'access-control-allow-headers': 'Authorization, Content-Type',
};

function writeJson(response, statusCode, payload) {
  response.writeHead(statusCode, { ...CONTROL_HEADERS, 'content-type': 'application/json' });
  response.end(JSON.stringify(payload));
}

function protectedControl(request, response, serviceToken) {
  if (serviceToken && request.headers.authorization === `Bearer ${serviceToken}`) return true;
  writeJson(response, 401, { error: 'Service authentication is required' });
  return false;
}

function bearerToken(request) {
  const authorization = request.headers.authorization ?? '';
  return authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
}

async function readJsonBody(request, limitBytes = 16_384) {
  if (Number(request.headers['content-length']) > limitBytes) throw acceptanceError('INVALID_REQUEST');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > limitBytes) throw acceptanceError('INVALID_REQUEST');
    chunks.push(chunk);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

function findConceptByLabel(document, label) {
  for (const value of document.getMap('entities').values()) {
    const concept = typeof value?.toJSON === 'function' ? value.toJSON() : value;
    if (concept?.label === label) return true;
  }
  return false;
}

async function waitForLabel(document, label) {
  if (!label) return true;
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (findConceptByLabel(document, label)) return true;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return false;
}

function operationFailure(response, error) {
  const errorCode = typeof error?.code === 'string' ? error.code : 'PERSISTENCE_FAILED';
  writeJson(response, errorCode === 'TIMEOUT' ? 504 : 503, { status: 'error', errorCode });
}

export function createControlRequestHandler({
  documents, isReady, serviceToken, backendClient, verifyToken,
  acceptDocumentChanges, journalCoordinator,
  flushDeadlineMs = ROOM_STORE_SETTLE_TIMEOUT_MS, openRoom = null, evictRoom = null, roomRecords = null,
  acquireMaintenance, releaseMaintenance, maintenanceOwnership,
  acquireBackupMaintenance, checkBackupMaintenance, releaseBackupMaintenance,
}) {
  if (!documents || typeof documents.get !== 'function') throw new Error('documents map is required');
  if (typeof isReady !== 'function') throw new Error('isReady must be a function');
  if (!backendClient) throw new Error('backendClient is required');
  if (typeof verifyToken !== 'function') throw new Error('verifyToken must be a function');
  const acceptRevision = createAcceptanceOperation({ acceptDocumentChanges, deadlineMs: flushDeadlineMs });

  async function unload(documentName, document, options = {}) {
    if (typeof evictRoom === 'function' && roomRecords?.has(documentName)) {
      return await evictRoom(documentName, options);
    }
    await acceptRevision({ documentName, document });
    document.__forceRoomUnload = true;
    documents.delete(documentName);
    await document.destroy?.();
    return true;
  }

  return async function controlRequestHandler(request, response) {
    if (request.method === 'OPTIONS') {
      response.writeHead(204, CONTROL_HEADERS);
      response.end();
      return;
    }
    const url = new URL(request.url ?? '/', 'http://control.local');
    if (url.pathname === '/health' && request.method === 'GET') {
      writeJson(response, isReady() ? 200 : 503, isReady()
        ? { status: 'ok' } : { status: 'starting', errorCode: 'WS_LISTENER_NOT_READY' });
      return;
    }
    const startupMatch = url.pathname.match(/^\/startup-status\/([^/]+)$/);
    if (startupMatch && request.method === 'GET') {
      const documentName = decodeURIComponent(startupMatch[1]);
      if (!isReady()) {
        writeJson(response, 503, { status: 'starting', documentName, errorCode: 'WS_LISTENER_NOT_READY' });
        return;
      }
      let kbSlug;
      try { kbSlug = getKnowledgebaseSlug(documentName); }
      catch { writeJson(response, 404, { error: 'Not Found' }); return; }
      let auth;
      try {
        auth = await verifyToken(bearerToken(request), documentName);
        if (auth?.kb_slug !== kbSlug) throw new Error('Knowledgebase mismatch');
      } catch {
        writeJson(response, 401, { status: 'error', documentName, errorCode: 'AUTHENTICATION_FAILED' });
        return;
      }
      try {
        if (typeof openRoom === 'function') {
          const room = await openRoom(documentName, auth);
          writeJson(response, 200, { status: 'ok', documentName, loadState: room.loadState, room_generation: room.generation });
        } else {
          const status = await backendClient.inspectStartup(kbSlug);
          writeJson(response, 200, { status: 'ok', documentName, loadState: status?.has_graph_data ? 'loaded' : 'missing' });
        }
      } catch (error) {
        writeJson(response, 503, { status: 'error', documentName,
          errorCode: error?.code === 'GRAPH_LOAD_FAILED' ? 'GRAPH_LOAD_FAILED' : 'STARTUP_STATUS_UNAVAILABLE' });
      }
      return;
    }

    const backupMatch = url.pathname.match(/^\/backup-maintenance\/(acquire|check|release)$/);
    if (backupMatch && request.method === 'POST') {
      if (!protectedControl(request, response, serviceToken)) return;
      let payload;
      try {
        payload = await readJsonBody(request);
        if (typeof payload.ownership_id !== 'string'
          || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.ownership_id)) {
          throw acceptanceError('INVALID_REQUEST');
        }
      } catch { writeJson(response, 400, { errorCode: 'INVALID_REQUEST' }); return; }
      try {
        const operation = { acquire: acquireBackupMaintenance, check: checkBackupMaintenance, release: releaseBackupMaintenance }[backupMatch[1]];
        const result = await operation(payload.ownership_id);
        writeJson(response, 200, { status: 'ok', ownership_id: payload.ownership_id, ...result });
      } catch (error) { operationFailure(response, error); }
      return;
    }

    if (url.pathname === '/maintenance' && request.method === 'GET') {
      if (!protectedControl(request, response, serviceToken)) return;
      try {
        const leases = await journalCoordinator.leases();
        for (const [kbId, ownership] of maintenanceOwnership ?? []) {
          const slug = getKnowledgebaseSlug(ownership.documentName);
          if (!leases.some((lease) => lease.ownership_id === ownership.ownership_id && lease.kb_id === kbId && lease.slug === slug)) {
            leases.push({ ownership_id: ownership.ownership_id, kb_id: kbId, slug });
          }
        }
        writeJson(response, 200, { leases });
      } catch (error) { operationFailure(response, error); }
      return;
    }

    const maintenanceMatch = url.pathname.match(/^\/maintenance\/([^/]+)\/(acquire|release)$/);
    if (maintenanceMatch && request.method === 'POST') {
      if (!protectedControl(request, response, serviceToken)) return;
      const documentName = decodeURIComponent(maintenanceMatch[1]);
      let payload;
      try {
        getKnowledgebaseSlug(documentName);
        payload = await readJsonBody(request);
        if (typeof payload.kb_id !== 'string' || !payload.kb_id
          || typeof payload.ownership_id !== 'string' || !payload.ownership_id || payload.ownership_id.length > 128) {
          throw acceptanceError('INVALID_REQUEST');
        }
      } catch { writeJson(response, 400, { errorCode: 'INVALID_REQUEST' }); return; }
      try {
        if (maintenanceMatch[2] === 'acquire') {
          writeJson(response, 200, await acquireMaintenance(documentName, payload.kb_id, payload.ownership_id));
        } else {
          await releaseMaintenance(documentName, payload.kb_id, payload.ownership_id);
          writeJson(response, 200, { status: 'ok' });
        }
      } catch (error) { operationFailure(response, error); }
      return;
    }

    const flushMatch = url.pathname.match(/^\/flush\/([^/]+)$/);
    if (flushMatch && request.method === 'POST') {
      if (!protectedControl(request, response, serviceToken)) return;
      const documentName = decodeURIComponent(flushMatch[1]);
      try { getKnowledgebaseSlug(documentName); }
      catch { writeJson(response, 404, { error: 'Not Found' }); return; }
      const document = documents.get(documentName);
      let payload;
      try {
        payload = await readJsonBody(request);
        if ('expected_state_vector' in payload) throw acceptanceError('INVALID_REQUEST');
        if (payload.checkpoint && (typeof payload.checkpoint.kb_id !== 'string'
          || typeof payload.checkpoint.data_epoch !== 'string'
          || !Number.isSafeInteger(payload.checkpoint.accepted_sequence)
          || payload.checkpoint.accepted_sequence < 0)) throw acceptanceError('INVALID_REQUEST');
      } catch { writeJson(response, 400, { errorCode: 'INVALID_REQUEST' }); return; }
      if (!document && !payload.checkpoint) {
        writeJson(response, 404, { error: 'Document not found', documentName });
        return;
      }
      if (document && !await waitForLabel(document, url.searchParams.get('waitFor'))) {
        writeJson(response, 404, { error: 'Expected label not found', documentName });
        return;
      }
      try {
        let receipt;
        if (payload.checkpoint) {
          const base = document?.__journalCheckpoint ?? (await journalCoordinator.recover(getKnowledgebaseSlug(documentName))).checkpoint;
          if (base.kb_id !== payload.checkpoint.kb_id || base.data_epoch !== payload.checkpoint.data_epoch) {
            throw acceptanceError('CHECKPOINT_MISMATCH');
          }
          receipt = payload.checkpoint;
        } else receipt = await acceptRevision({ documentName, document });
        if (payload.wait_for_applied === true || payload.checkpoint) {
          await journalCoordinator.waitForApplied(receipt.kb_id, receipt.data_epoch, receipt.accepted_sequence, { timeoutMs: flushDeadlineMs });
          const status = await journalCoordinator.status(receipt.kb_id, receipt.data_epoch);
          receipt = { ...receipt, applied_sequence: status.applied_sequence };
        }
        writeJson(response, 200, { ...receipt, status: 'ok',
          entities: document?.getMap('entities').size ?? 0,
          arrows: document?.getMap('edges').size ?? 0,
          wikis: document?.getMap('wikis').size ?? 0 });
      } catch (error) { operationFailure(response, error); }
      return;
    }

    const unloadMatch = url.pathname.match(/^\/unload\/([^/]+)$/);
    if (unloadMatch && request.method === 'POST') {
      if (!protectedControl(request, response, serviceToken)) return;
      const documentName = decodeURIComponent(unloadMatch[1]);
      const document = documents.get(documentName);
      try {
        // A draining eviction waits briefly for closing tabs and in-flight
        // acceptances, so a room that is only winding down is not refused.
        const unloaded = document ? await unload(documentName, document, { drain: true }) : false;
        if (document && !unloaded) throw acceptanceError('ROOM_ACTIVE_OR_UNCONFIRMED');
        writeJson(response, 200, { status: 'ok', unloaded, documentName });
      } catch (error) { operationFailure(response, error); }
      return;
    }

    if (url.pathname === '/test-unload-all' && request.method === 'POST') {
      if (!protectedControl(request, response, serviceToken)) return;
      const loaded = [...documents.entries()];
      try {
        for (const [documentName, document] of loaded) {
          if (!await unload(documentName, document, { force: true, reason: 'test-reset' })) {
            throw acceptanceError('UNLOAD_FAILED');
          }
        }
        writeJson(response, 200, { status: 'ok', unloaded: loaded.length });
      } catch (error) { operationFailure(response, error); }
      return;
    }
    writeJson(response, 404, { error: 'Not Found' });
  };
}
