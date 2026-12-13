import { getKnowledgebaseSlug } from './extensions/typedb-sync.js';
import { createAcceptanceOperation, acceptanceError } from './acceptance-operation.js';
import { GRAPH_RECORD_FORMAT, ACTIVITY_CAPTURE_FORMAT, RoomFailureReason, ROOM_STORE_SETTLE_TIMEOUT_MS } from './room-registry.js';
import { convertWikis } from './kb-transfer-wiki.js';

// Whole-file ceiling (16 MiB of wiki text) plus JSON escaping and title facts.
const WIKI_CONVERSION_BODY_LIMIT = 64 * 1024 * 1024;
const TRANSFER_ERROR_STATUS = Object.freeze({
  INVALID_REQUEST: 400, PAYLOAD_TOO_LARGE: 413, CHECKPOINT_MISMATCH: 409, RECEIPT_NOT_REACHED: 409,
  MAINTENANCE_IN_PROGRESS: 409, TIMEOUT: 504,
});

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
  if (Number(request.headers['content-length']) > limitBytes) throw acceptanceError('PAYLOAD_TOO_LARGE');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > limitBytes) throw acceptanceError('PAYLOAD_TOO_LARGE');
    chunks.push(chunk);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

function findConceptByLabel(document, label) {
  for (const value of document.getMap('entities').values()) {
    if (value.get('label') === label) return true;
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

/** Internal transfer failures expose only a closed code, never storage or parser detail. */
function transferFailure(response, error, fallback) {
  const code = typeof error?.code === 'string' && Object.hasOwn(TRANSFER_ERROR_STATUS, error.code) ? error.code : fallback;
  writeJson(response, TRANSFER_ERROR_STATUS[code] ?? 503, { status: 'error', errorCode: code });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validSnapshotRequest(payload) {
  const text = (value) => typeof value === 'string' && value.trim() !== '' && value.length <= 256;
  if (!isRecord(payload) || Object.keys(payload).some((key) => !['kb_id', 'data_epoch', 'receipt'].includes(key))
    || !text(payload.kb_id) || !text(payload.data_epoch)) return false;
  const { receipt } = payload;
  if (receipt === undefined) return true;
  return isRecord(receipt) && Object.keys(receipt).every((key) => ['kb_id', 'data_epoch', 'accepted_sequence'].includes(key))
    && text(receipt.kb_id) && text(receipt.data_epoch)
    && Number.isSafeInteger(receipt.accepted_sequence) && receipt.accepted_sequence >= 0;
}

export function createControlRequestHandler({
  documents, isReady, serviceToken, backendClient, verifyToken,
  acceptDocumentChanges, journalCoordinator,
  flushDeadlineMs = ROOM_STORE_SETTLE_TIMEOUT_MS, openRoom = null, evictRoom = null, roomRecords = null,
  acquireMaintenance, releaseMaintenance, maintenanceOwnership, isRoomLoading, presence = null,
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
      } catch (error) {
        const unavailable = error?.code === 'AUTHENTICATION_SERVICE_UNAVAILABLE';
        writeJson(response, unavailable ? 503 : 401, { status: 'error', documentName,
          errorCode: unavailable ? 'AUTHENTICATION_SERVICE_UNAVAILABLE' : 'AUTHENTICATION_FAILED' });
        return;
      }
      try {
        const status = typeof backendClient.inspectStartup === 'function' ? await backendClient.inspectStartup(kbSlug) : null;
        if (status?.activity_capture_format !== ACTIVITY_CAPTURE_FORMAT
          || !Array.isArray(status?.supported_semantic_formats) || !status.supported_semantic_formats.includes(3)) {
          writeJson(response, 409, { status: 'error', documentName, errorCode: RoomFailureReason.ACTIVITY_BACKEND_INCOMPATIBLE });
          return;
        }
        if (typeof openRoom === 'function') {
          const room = await openRoom(documentName, auth);
          writeJson(response, 200, { status: 'ok', documentName, loadState: room.loadState, room_generation: room.generation,
            graph_record_format: GRAPH_RECORD_FORMAT, activity_capture_format: ACTIVITY_CAPTURE_FORMAT });
        } else {
          writeJson(response, 200, { status: 'ok', documentName, loadState: status.has_graph_data ? 'loaded' : 'missing',
            graph_record_format: GRAPH_RECORD_FORMAT, activity_capture_format: ACTIVITY_CAPTURE_FORMAT });
        }
      } catch (error) {
        if (error?.code === RoomFailureReason.ACTIVITY_BACKEND_INCOMPATIBLE) {
          writeJson(response, 409, { status: 'error', documentName, errorCode: RoomFailureReason.ACTIVITY_BACKEND_INCOMPATIBLE });
          return;
        }
        writeJson(response, 503, { status: 'error', documentName,
          errorCode: error?.code === 'GRAPH_LOAD_FAILED' ? 'GRAPH_LOAD_FAILED' : 'STARTUP_STATUS_UNAVAILABLE' });
      }
      return;
    }

    const retentionMatch = url.pathname.match(/^\/retention-barrier\/([^/]+)$/);
    if (retentionMatch && request.method === 'POST') {
      if (!protectedControl(request, response, serviceToken)) return;
      let documentName;
      let slug;
      let checkpoint;
      try {
        documentName = decodeURIComponent(retentionMatch[1]);
        slug = getKnowledgebaseSlug(documentName);
        checkpoint = await readJsonBody(request);
        if (!checkpoint || typeof checkpoint !== 'object' || Array.isArray(checkpoint)
          || Object.keys(checkpoint).some((key) => !['kb_id', 'data_epoch', 'applied_sequence'].includes(key))
          || typeof checkpoint.kb_id !== 'string' || !checkpoint.kb_id.trim()
          || typeof checkpoint.data_epoch !== 'string' || !checkpoint.data_epoch.trim()
          || !Number.isSafeInteger(checkpoint.applied_sequence) || checkpoint.applied_sequence < 0) {
          throw acceptanceError('INVALID_REQUEST');
        }
      } catch { writeJson(response, 400, { errorCode: 'INVALID_REQUEST' }); return; }
      const document = documents.get(documentName);
      const record = roomRecords?.get(documentName);
      const generation = record?.generation;
      const cutoff = new Date().toISOString();
      const assertCurrent = () => {
        if (!isReady() || typeof isRoomLoading !== 'function' || !roomRecords || isRoomLoading(documentName)
          || documents.get(documentName) !== document || roomRecords.get(documentName) !== record
          || record?.generation !== generation || record?.state === 'evicting') {
          throw acceptanceError('STARTUP_STATUS_UNAVAILABLE');
        }
        if (maintenanceOwnership?.has(checkpoint.kb_id)
          || [...(maintenanceOwnership?.values() ?? [])].some((owner) => owner.documentName === documentName)) {
          throw acceptanceError('MAINTENANCE_IN_PROGRESS');
        }
        if (Boolean(document) !== Boolean(record) || (document && (record.document !== document
          || document.__graphLoadFailed || document.__graphLoadInvalid
          || document.__journalCheckpoint?.kb_id !== checkpoint.kb_id
          || document.__journalCheckpoint?.data_epoch !== checkpoint.data_epoch))) {
          throw acceptanceError('CHECKPOINT_MISMATCH');
        }
      };
      let protectedRecord = false;
      try {
        assertCurrent();
        if (record) { record.protectedOperations += 1; protectedRecord = true; }
        // Freeze a loaded room's prefix synchronously, before yielding. Cold
        // rooms read only SQLite metadata; retention never hydrates a graph.
        const acceptance = document ? acceptRevision({ documentName, document, assertCurrent }) : null;
        const options = { allowMissing: true, slug };
        const prefix = acceptance ? await acceptance
          : await journalCoordinator.status(checkpoint.kb_id, checkpoint.data_epoch, options);
        assertCurrent();
        const sequence = prefix?.accepted_sequence ?? checkpoint.applied_sequence;
        if (prefix && (prefix.kb_id !== checkpoint.kb_id || prefix.data_epoch !== checkpoint.data_epoch
          || !Number.isSafeInteger(sequence) || sequence < checkpoint.applied_sequence)) {
          throw acceptanceError('CHECKPOINT_MISMATCH');
        }
        if (prefix) {
          await journalCoordinator.waitForApplied(checkpoint.kb_id, checkpoint.data_epoch, sequence, { timeoutMs: flushDeadlineMs });
          const applied = await journalCoordinator.status(checkpoint.kb_id, checkpoint.data_epoch, options);
          if (!applied || applied.kb_id !== checkpoint.kb_id || applied.data_epoch !== checkpoint.data_epoch
            || applied.applied_sequence < sequence) throw acceptanceError('CHECKPOINT_MISMATCH');
        }
        assertCurrent();
        writeJson(response, 200, { status: 'ok', kb_id: checkpoint.kb_id, data_epoch: checkpoint.data_epoch,
          accepted_sequence: sequence, cutoff });
      } catch (error) { operationFailure(response, error); }
      finally { if (protectedRecord) record.protectedOperations -= 1; }
      return;
    }

    // Accepted graph checkpoint for `.kb.yaml` export: the TypeDB snapshot plus the
    // durable journal tail, for one fixed KB identity and epoch. Read-only; it
    // neither needs nor touches a live room, so admin exports work with none open.
    const snapshotMatch = url.pathname.match(/^\/accepted-snapshot\/([^/]+)$/);
    if (snapshotMatch && request.method === 'POST') {
      if (!protectedControl(request, response, serviceToken)) return;
      let documentName;
      let slug;
      let payload;
      try {
        documentName = decodeURIComponent(snapshotMatch[1]);
        slug = getKnowledgebaseSlug(documentName);
        payload = await readJsonBody(request);
        if (!validSnapshotRequest(payload)) throw acceptanceError('INVALID_REQUEST');
      } catch { writeJson(response, 400, { status: 'error', errorCode: 'INVALID_REQUEST' }); return; }
      const underMaintenance = () => maintenanceOwnership?.has(payload.kb_id)
        || [...(maintenanceOwnership?.values() ?? [])].some((owner) => owner.documentName === documentName);
      const { receipt } = payload;
      let timer;
      try {
        if (underMaintenance()) throw acceptanceError('MAINTENANCE_IN_PROGRESS');
        if (receipt && (receipt.kb_id !== payload.kb_id || receipt.data_epoch !== payload.data_epoch)) {
          throw acceptanceError('CHECKPOINT_MISMATCH');
        }
        const graph = await Promise.race([
          journalCoordinator.recover(slug),
          new Promise((_, reject) => { timer = setTimeout(() => reject(acceptanceError('TIMEOUT')), flushDeadlineMs); }),
        ]);
        const checkpoint = graph?.checkpoint;
        if (!Array.isArray(graph?.concepts) || !Array.isArray(graph?.arrows) || !isRecord(checkpoint)
          || !Number.isSafeInteger(graph.accepted_sequence) || graph.accepted_sequence < 0) {
          throw new Error('Recovered graph is invalid');
        }
        if (checkpoint.kb_id !== payload.kb_id || checkpoint.data_epoch !== payload.data_epoch) {
          throw acceptanceError('CHECKPOINT_MISMATCH');
        }
        if (receipt && graph.accepted_sequence < receipt.accepted_sequence) throw acceptanceError('RECEIPT_NOT_REACHED');
        if (underMaintenance()) throw acceptanceError('MAINTENANCE_IN_PROGRESS');
        writeJson(response, 200, {
          status: 'ok', kb_id: checkpoint.kb_id, data_epoch: checkpoint.data_epoch,
          accepted_sequence: graph.accepted_sequence, checkpoint, concepts: graph.concepts, arrows: graph.arrows,
        });
      } catch (error) { transferFailure(response, error, 'SNAPSHOT_UNAVAILABLE'); }
      finally { clearTimeout(timer); }
      return;
    }

    // Headless wiki conversion between stored (room) and portable (file) Markdown.
    if (url.pathname === '/wiki-conversion' && request.method === 'POST') {
      if (!protectedControl(request, response, serviceToken)) return;
      let payload;
      try { payload = await readJsonBody(request, WIKI_CONVERSION_BODY_LIMIT); }
      catch (error) { transferFailure(response, error, 'INVALID_REQUEST'); return; }
      try { writeJson(response, 200, await convertWikis(payload)); }
      catch (error) { transferFailure(response, error, 'WIKI_CONVERSION_FAILED'); }
      return;
    }

    // Who has a room open, for the backend's admin "Online" overview.
    if (url.pathname === '/presence' && request.method === 'GET') {
      if (!protectedControl(request, response, serviceToken)) return;
      const snapshot = presence?.snapshot() ?? { generatedAt: new Date().toISOString(), rooms: [] };
      const rooms = [];
      for (const room of snapshot.rooms) {
        try { rooms.push({ ...room, kbSlug: getKnowledgebaseSlug(room.documentName) }); }
        catch { /* not a knowledgebase room */ }
      }
      writeJson(response, 200, { generatedAt: snapshot.generatedAt, rooms });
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
