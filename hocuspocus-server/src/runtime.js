import http from 'http';
import { Server } from '@hocuspocus/server';
import * as Y from 'yjs';
import { createControlRequestHandler } from './control-server.js';
import { createMemoryDiagnostics } from './memory-diagnostics.js';
import {
  createTypeDBSyncExtension,
  fetchKnowledgebaseConceptTemplates,
  hydrateWikiRoots,
  getKnowledgebaseSlug,
  populateYDocFromGraph,
} from './extensions/typedb-sync.js';
import { createRoomRegistry, GRAPH_RECORD_FORMAT, ACTIVITY_CAPTURE_FORMAT, ROOM_STORE_SETTLE_TIMEOUT_MS } from './room-registry.js';
import { createAcceptanceOperation, acceptanceError } from './acceptance-operation.js';
import { createJournalCoordinator } from './journal-coordinator.js';
import { createGraphCapacityGuard, MAX_GRAPH_RECORDS } from './graph-capacity.js';
import { createPresenceTracker } from './presence.js';

const CONTROL_FRAME_BYTES = 16_384;
const GRAPH_COMMAND_FRAME_BYTES = 64 * 1024 * 1024;
const COMMAND_FIELDS = new Set(['type', 'request_id', 'room_generation', 'command_id', 'command_kind', 'target_ids', 'update', 'label_input_id']);
const GRAPH_COMMAND_KINDS = new Set(['move', 'layout', 'set-field', 'create', 'delete']);
const COMMAND_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PUBLISH_CAPTURE_FIELDS = new Set(['type', 'request_id', 'room_generation', 'attempt_id']);
const DEFAULT_PUBLICATION_HOLD_TIMEOUT_MS = 30_000;
const PUBLISH_ERROR_CODES = new Set(['INVALID_REQUEST', 'AUTHENTICATION_FAILED', 'ROOM_GENERATION_CHANGED',
  'PUBLISH_BLOCKED', 'TIMEOUT', 'CAPTURE_FAILED', 'READ_ONLY', 'CAPACITY_EXCEEDED', 'GRAPH_LOAD_FAILED']);
const LABEL_INPUT_FIELDS = new Set(['type', 'operation', 'request_id', 'room_generation', 'label_input_id', 'object_kind', 'object_id', 'property', 'command_id', 'update']);

function graphCommandDescriptor(request) {
  if (Object.keys(request).some((field) => !COMMAND_FIELDS.has(field))
    || typeof request.request_id !== 'string' || request.request_id.length === 0 || request.request_id.length > 128
    || typeof request.room_generation !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(request.room_generation)
    || typeof request.command_id !== 'string' || !COMMAND_UUID.test(request.command_id)
    || !GRAPH_COMMAND_KINDS.has(request.command_kind)
    || !Array.isArray(request.target_ids) || request.target_ids.length === 0 || request.target_ids.length > MAX_GRAPH_RECORDS
    || request.target_ids.some((id) => typeof id !== 'string' || !id.trim())
    || typeof request.update !== 'string' || request.update.length === 0
    || (Object.hasOwn(request, 'label_input_id') && (typeof request.label_input_id !== 'string' || !COMMAND_UUID.test(request.label_input_id)))) {
    throw acceptanceError('INVALID_REQUEST');
  }
  const targets = new Set(request.target_ids);
  if (targets.size !== request.target_ids.length) throw acceptanceError('INVALID_REQUEST');
  return Object.freeze({ command_id: request.command_id, command_kind: request.command_kind,
    target_ids: Object.freeze([...targets].sort()),
    ...(request.label_input_id === undefined ? {} : { label_input_id: request.label_input_id.toLowerCase() }) });
}

function labelInputDescriptor(request) {
  if (Object.keys(request).some((field) => !LABEL_INPUT_FIELDS.has(field))
    || !['start', 'commit', 'cancel'].includes(request.operation)
    || typeof request.request_id !== 'string' || request.request_id.length === 0 || request.request_id.length > 128
    || typeof request.room_generation !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(request.room_generation)
    || typeof request.label_input_id !== 'string' || !COMMAND_UUID.test(request.label_input_id)
    || typeof request.object_id !== 'string' || !request.object_id.trim()
    || !((request.object_kind === 'concept' && request.property === 'label')
      || (request.object_kind === 'arrow' && ['label_forward', 'label_backward'].includes(request.property)))) {
    throw acceptanceError('INVALID_REQUEST');
  }
  const hasUpdate = Object.hasOwn(request, 'update');
  const hasCommand = Object.hasOwn(request, 'command_id');
  if (request.operation === 'cancel') {
    if (hasUpdate !== hasCommand || (hasUpdate && (typeof request.update !== 'string' || request.update.length === 0
      || typeof request.command_id !== 'string' || !COMMAND_UUID.test(request.command_id)))) throw acceptanceError('INVALID_REQUEST');
  } else if (hasUpdate || hasCommand) throw acceptanceError('INVALID_REQUEST');
  return Object.freeze({
    operation: request.operation, label_input_id: request.label_input_id.toLowerCase(),
    room_generation: request.room_generation, object_kind: request.object_kind,
    object_id: request.object_id, property: request.property,
    ...(hasCommand ? { command_id: request.command_id } : {}),
  });
}

function publishCaptureDescriptor(request) {
  if (Object.keys(request).some((field) => !PUBLISH_CAPTURE_FIELDS.has(field))
    || typeof request.attempt_id !== 'string' || !COMMAND_UUID.test(request.attempt_id)) {
    throw acceptanceError('INVALID_REQUEST');
  }
  return Object.freeze({ attempt_id: request.attempt_id.toLowerCase() });
}

// Only contract codes leave the process. Backup and maintenance both mean the
// journal is not available for a publication barrier.
function publishErrorCode(error) {
  const code = error?.code;
  if (code === 'MAINTENANCE_IN_PROGRESS' || code === 'MAINTENANCE_OWNERSHIP_RELEASED') return 'PUBLISH_BLOCKED';
  if (typeof code === 'string' && (PUBLISH_ERROR_CODES.has(code) || /^[A-Z][A-Z0-9_]{0,63}$/.test(code) && error.fromBackend === true)) return code;
  return 'PERSISTENCE_FAILED';
}

function decodeCommandUpdate(encoded) {
  const update = Buffer.from(encoded, 'base64');
  if (update.length === 0 || update.length > GRAPH_COMMAND_FRAME_BYTES || update.toString('base64') !== encoded) {
    throw acceptanceError('INVALID_REQUEST');
  }
  return update;
}

const ALLOWED_DEBUG_HEADERS = new Set([
  'host',
  'origin',
  'user-agent',
  'x-forwarded-for',
]);

const DEFAULT_MEMORY_LOG_INTERVAL_MS = 30_000;

const DEFAULT_MEMORY_EVENTS = new Set([
  'load:start',
  'load:complete',
  'store:wiki:start',
  'store:wiki-root:start',
  'store:wiki-root:complete',
  'store:wiki:complete',
  'seed-check:graph-unavailable',
]);

export function redactRequestHeaders(headers = {}) {
  const entries = typeof headers?.entries === 'function'
    ? headers.entries()
    : Object.entries(headers);
  return Object.fromEntries(
    [...entries]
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
  journalCoordinator = null,
  journalPath = process.env.JOURNAL_PATH || './data/journal.sqlite',
  verifyToken,
  seedDataBySchema = new Map(),
  serverFactory = (options) => new Server(options),
  httpServerFactory = (handler) => http.createServer(handler),
  serviceToken = process.env.HOCUSPOCUS_SERVICE_TOKEN || '',
  roomIdleTtlMs = process.env.ROOM_IDLE_TTL_MS || 600_000,
  roomIdleMaxWarmDocuments = process.env.ROOM_IDLE_MAX_WARM_DOCUMENTS,
  pendingAuthenticationTtlMs,
  storeSettleTimeoutMs = ROOM_STORE_SETTLE_TIMEOUT_MS,
  evictionDrainTimeoutMs,
  publicationHoldTimeoutMs = DEFAULT_PUBLICATION_HOLD_TIMEOUT_MS,
} = {}) {
  if (!backendClient) {
    throw new Error('backendClient is required');
  }
  if (typeof verifyToken !== 'function') {
    throw new Error('verifyToken must be a function');
  }

  let ready = false;
  const journal = journalCoordinator ?? createJournalCoordinator({
    backendClient, path: journalPath,
    onTiming: (event, details) => console.log(`[PERSISTENCE] ${JSON.stringify({ event, ...details })}`),
  });
  const maintenanceDocuments = new Set();
  const maintenanceOwnership = new Map();
  const assertBackupWritable = (_documentName, generation) => journal.assertBackupWritable?.(generation);
  const assertWritable = (documentName, generation) => {
    const currentGeneration = assertBackupWritable(documentName, generation);
    if (maintenanceDocuments.has(documentName)) throw acceptanceError('MAINTENANCE_IN_PROGRESS');
    return currentGeneration;
  };
  let memoryDiagnostics = null;
  let roomRegistry = null;
  const detailedMemoryLogging = process.env.MEMORY_LOG_DETAIL === 'true';
  const logMemorySnapshot = (event, details) => {
    const pendingStores = details?.pending_stores ?? 0;
    if (
      detailedMemoryLogging
      || DEFAULT_MEMORY_EVENTS.has(event)
      || (event === 'store:queued' && pendingStores > 1)
      || (event === 'store:settled' && pendingStores > 0)
    ) {
      memoryDiagnostics?.snapshot(event, details);
    }
  };

  function assertGraphWriter(payload) {
    assertWritable(payload.documentName);
    roomRegistry.beforeSync(payload);
    if (payload.type === 1 || payload.type === 2) {
      payload.document.__actionCapture?.assertWritable(payload.context);
    }
  }

  function graphWriterContext(document, documentName, connection, context, generation) {
    const current = connection?.context;
    if (!context?.auth || context.auth.user_id !== current?.auth?.user_id
      || context.auth.kb_id !== current?.auth?.kb_id
      || current?.auth?.kb_slug !== getKnowledgebaseSlug(documentName)) throw acceptanceError('AUTHENTICATION_FAILED');
    if (connection.readOnly) throw acceptanceError('READ_ONLY');
    if (generation !== current.roomGeneration) throw acceptanceError('ROOM_GENERATION_CHANGED');
    if (!document.__actionCapture) throw acceptanceError('GRAPH_LOAD_FAILED');
    const sync = { document, documentName, connection, context: current, type: 2 };
    assertGraphWriter(sync);
    return sync;
  }

  // Must be called in the same synchronous turn as frame validation: the hold
  // and the acceptance capture are what order later frames after this barrier.
  function capturePublication({ documentName, document, assertCurrent, descriptor, context }) {
    const checkpoint = document.__journalCheckpoint;
    if (document.__graphLoadFailed || !checkpoint) throw acceptanceError('GRAPH_LOAD_FAILED');
    const { kb_id: kbId, data_epoch: epoch } = checkpoint;
    const hold = journal.holdProjection(kbId, epoch);
    let acceptance;
    try {
      acceptance = acceptRevision({ documentName, document, assertCurrent });
    } catch (error) {
      hold.release();
      throw error;
    }
    const deadline = Date.now() + publicationHoldTimeoutMs;
    const expired = Promise.withResolvers();
    let finished = false;
    const timer = setTimeout(() => expired.reject(acceptanceError('TIMEOUT')), publicationHoldTimeoutMs);
    const barrier = (async () => {
      const receipt = await acceptance;
      if (receipt.kb_id !== kbId || receipt.data_epoch !== epoch) throw acceptanceError('ROOM_GENERATION_CHANGED');
      const sequence = receipt.accepted_sequence;
      hold.limit(sequence);
      await Promise.race([
        journal.waitForApplied(kbId, epoch, sequence, { timeoutMs: Math.max(1, deadline - Date.now()) }),
        hold.cancelled.then(() => { throw acceptanceError('PUBLISH_BLOCKED'); }),
      ]);
      if (finished) throw acceptanceError('TIMEOUT');
      assertCurrent();
      try {
        await backendClient.capturePublication(getKnowledgebaseSlug(documentName), descriptor.attempt_id, {
          user_id: context.auth.user_id,
          checkpoint: { kb_id: kbId, data_epoch: epoch, applied_sequence: sequence },
        });
      } catch (error) {
        throw Object.assign(new Error('Publication capture failed'), {
          code: error?.backendErrorCode ?? 'CAPTURE_FAILED', fromBackend: Boolean(error?.backendErrorCode),
        });
      }
      return { attempt_id: descriptor.attempt_id };
    })();
    // The timeout may settle first; the late barrier outcome is intentionally ignored.
    barrier.catch(() => {});
    return Promise.race([barrier, expired.promise]).finally(() => {
      finished = true;
      clearTimeout(timer);
      hold.release();
    });
  }

  function onStateless({ document, documentName, connection, context = connection?.context, payload }) {
    let request;
    let record;
    let reserved = false;
    const respond = (message) => connection.sendStateless(JSON.stringify(message));
    try {
      if (typeof payload !== 'string' || payload.length > GRAPH_COMMAND_FRAME_BYTES
        || Buffer.byteLength(payload, 'utf8') > GRAPH_COMMAND_FRAME_BYTES) throw acceptanceError('INVALID_REQUEST');
      request = JSON.parse(payload);
      if (request?.type === 'changes-label-input') {
        if ((request.operation !== 'cancel' || !Object.hasOwn(request, 'update'))
          && Buffer.byteLength(payload, 'utf8') > CONTROL_FRAME_BYTES) throw acceptanceError('INVALID_REQUEST');
        const descriptor = labelInputDescriptor(request);
        const sync = graphWriterContext(document, documentName, connection, context, request.room_generation);
        if (descriptor.operation === 'start') document.__actionCapture.startLabelInput(connection, descriptor);
        else if (descriptor.operation === 'commit') document.__actionCapture.commitLabelInput(connection, descriptor);
        else if (Object.hasOwn(request, 'update')) {
          const update = decodeCommandUpdate(request.update);
          const decoded = graphCapacity.beforeSync({ ...sync, payload: update, requireCausalDependencies: true });
          document.__actionCapture.cancelLabelInput(connection, descriptor, (origin) => Y.applyUpdate(document, update, origin), decoded);
        } else document.__actionCapture.cancelLabelInput(connection, descriptor);
        respond({ type: 'changes-label-input-result', request_id: request.request_id,
          room_generation: request.room_generation, label_input_id: descriptor.label_input_id, status: 'ok' });
        return Promise.resolve();
      }
      if (request?.type === 'changes-command') {
        const descriptor = graphCommandDescriptor(request);
        const sync = graphWriterContext(document, documentName, connection, context, request.room_generation);
        const update = decodeCommandUpdate(request.update);
        const decoded = graphCapacity.beforeSync({ ...sync, payload: update, requireCausalDependencies: true });
        // This branch stays synchronous inside the existing Connection frame
        // critical section. Processed means applied to Yjs, never durable save.
        document.__actionCapture.applyCommand(connection, descriptor, (origin) => Y.applyUpdate(document, update, origin), decoded);
        respond({ type: 'changes-command-result', request_id: request.request_id,
          room_generation: request.room_generation, command_id: request.command_id, status: 'ok' });
        return Promise.resolve();
      }
      if (Buffer.byteLength(payload, 'utf8') > CONTROL_FRAME_BYTES) throw acceptanceError('INVALID_REQUEST');
      if (!['accept', 'projection-status', 'publish-capture'].includes(request.type)
        || typeof request.request_id !== 'string' || request.request_id.length === 0
        || request.request_id.length > 128) throw acceptanceError('INVALID_REQUEST');
      const publishDescriptor = request.type === 'publish-capture' ? publishCaptureDescriptor(request) : null;
      if (context?.auth?.kb_slug !== getKnowledgebaseSlug(documentName)) throw acceptanceError('AUTHENTICATION_FAILED');
      assertWritable(documentName);
      roomRegistry.beforeSync({ document, documentName, context });
      if (request.room_generation !== context.roomGeneration) throw acceptanceError('ROOM_GENERATION_CHANGED');
      if (publishDescriptor && connection.readOnly) throw acceptanceError('READ_ONLY');
      record = roomRegistry.rooms.get(documentName);
      if ((record.statelessPending ?? 0) >= 32) throw acceptanceError('CAPACITY_EXCEEDED');
      record.statelessPending = (record.statelessPending ?? 0) + 1;
      record.protectedOperations += 1;
      reserved = true;
      const assertCurrent = () => {
        assertWritable(documentName);
        roomRegistry.beforeSync({ document, documentName, context });
      };
      if (publishDescriptor) {
        const replyBase = { type: 'publish-capture-result', request_id: request.request_id,
          room_generation: request.room_generation, attempt_id: publishDescriptor.attempt_id };
        const reply = (message) => { try { respond({ ...replyBase, ...message }); } catch { /* The browser connection is gone. */ } };
        return capturePublication({ documentName, document, assertCurrent, descriptor: publishDescriptor, context })
          .then(() => reply({ status: 'ok' }), (error) => reply({ status: 'error', errorCode: publishErrorCode(error) }))
          .finally(() => {
            record.statelessPending -= 1;
            record.protectedOperations -= 1;
          });
      }
      const operation = request.type === 'accept'
        ? acceptRevision({ documentName, document, assertCurrent })
        : journal.status(document.__journalCheckpoint.kb_id, document.__journalCheckpoint.data_epoch);
      return operation.then((receipt) => {
        assertCurrent();
        respond({ ...receipt, type: request.type === 'accept' ? 'acceptance' : 'projection-status',
          request_id: request.request_id, room_generation: request.room_generation, status: 'ok' });
      }).catch((error) => {
        respond({ type: request.type === 'accept' ? 'acceptance' : 'projection-status',
          request_id: request.request_id, room_generation: request.room_generation,
          status: 'error', errorCode: error?.code ?? 'PERSISTENCE_FAILED' });
      }).finally(() => {
        record.statelessPending -= 1;
        record.protectedOperations -= 1;
      });
    } catch (error) {
      if (reserved) {
        record.statelessPending -= 1;
        record.protectedOperations -= 1;
      }
      if (request?.type === 'changes-label-input') {
        respond({ type: 'changes-label-input-result',
          request_id: typeof request.request_id === 'string' && request.request_id.length <= 128 ? request.request_id : undefined,
          room_generation: typeof request.room_generation === 'string' && request.room_generation.length <= 128 ? request.room_generation : undefined,
          label_input_id: typeof request.label_input_id === 'string' && COMMAND_UUID.test(request.label_input_id)
            ? request.label_input_id.toLowerCase() : undefined,
          status: 'error', errorCode: error?.reason ?? error?.code ?? 'INVALID_REQUEST' });
        return Promise.resolve();
      }
      if (request?.type === 'changes-command') {
        respond({ type: 'changes-command-result',
          request_id: typeof request.request_id === 'string' && request.request_id.length <= 128 ? request.request_id : undefined,
          room_generation: typeof request.room_generation === 'string' && request.room_generation.length <= 128 ? request.room_generation : undefined,
          command_id: typeof request.command_id === 'string' && COMMAND_UUID.test(request.command_id) ? request.command_id : undefined,
          status: 'error', errorCode: error?.reason ?? error?.code ?? 'INVALID_REQUEST' });
        return Promise.resolve();
      }
      if (request?.type === 'publish-capture') {
        respond({ type: 'publish-capture-result',
          request_id: typeof request.request_id === 'string' && request.request_id.length <= 128 ? request.request_id : undefined,
          room_generation: typeof request.room_generation === 'string' && request.room_generation.length <= 128 ? request.room_generation : undefined,
          attempt_id: typeof request.attempt_id === 'string' && COMMAND_UUID.test(request.attempt_id) ? request.attempt_id.toLowerCase() : undefined,
          status: 'error', errorCode: error?.code === undefined ? 'INVALID_REQUEST' : publishErrorCode(error) });
        return Promise.resolve();
      }
      respond({ type: request?.type === 'projection-status' ? 'projection-status' : 'acceptance',
        request_id: request?.request_id, room_generation: request?.room_generation,
        status: 'error', errorCode: error?.code ?? 'INVALID_REQUEST' });
      return Promise.resolve();
    }
  }
  const syncExtension = createTypeDBSyncExtension({
    backendClient,
    journalCoordinator: journal,
    assertWritable,
    assertAcceptWritable: assertBackupWritable,
    onTiming: (event, details) => console.log(`[PERSISTENCE] ${JSON.stringify({ event, ...details })}`),
    onMemorySnapshot: logMemorySnapshot,
  });
  const acceptRevision = createAcceptanceOperation({
    acceptDocumentChanges: syncExtension.acceptDocumentChanges,
    deadlineMs: storeSettleTimeoutMs,
  });
  const graphCapacity = createGraphCapacityGuard();
  const presence = createPresenceTracker();
  const server = serverFactory({
    name: 'hocuspocus-collab-server',
    port: Number.parseInt(process.env.PORT || '1234', 10),
    extensions: [syncExtension],
    debounce: 100,
    maxDebounce: 500,
    timeout: 30_000,
    stopOnSignals: false,
    flushDelay: false,
    unloadImmediately: true,
    quiet: process.env.NODE_ENV === 'production',
    beforeHandleMessage: graphCapacity.beforeHandleMessage,
    afterHandleMessage: graphCapacity.afterHandleMessage,

    async onAuthenticate({
      token,
      documentName,
      connectionConfig,
      requestParameters,
      socketId,
    }) {
      let auth;
      const generationAtAuthentication = assertWritable(documentName);
      try {
        auth = await verifyToken(token, documentName);
      } catch (verificationError) {
        const unavailable = verificationError?.code === 'AUTHENTICATION_SERVICE_UNAVAILABLE';
        const error = new Error(unavailable ? 'Authentication service unavailable' : 'Authentication failed');
        error.code = unavailable ? 'AUTHENTICATION_SERVICE_UNAVAILABLE' : 'AUTHENTICATION_FAILED';
        error.reason = error.code;
        throw error;
      }
      assertWritable(documentName, generationAtAuthentication);
      const generation = requestParameters?.get('roomGeneration');
      const graphRecordFormat = requestParameters?.get('graphRecordFormat');
      const activityCaptureFormat = requestParameters?.get('activityCaptureFormat');
      roomRegistry.authenticate(documentName, generation, socketId, graphRecordFormat, activityCaptureFormat);
      connectionConfig.readOnly = false;
      return {
        user: { name: auth.username, kbSlug: auth.kb_slug },
        auth,
        roomGeneration: generation,
        graphRecordFormat: GRAPH_RECORD_FORMAT,
        activityCaptureFormat: ACTIVITY_CAPTURE_FORMAT,
      };
    },

    beforeSync(payload) {
      assertGraphWriter(payload);
      graphCapacity.beforeSync(payload);
    },

    onStateless,

    async onConnect({ requestHeaders }) {
      if (process.env.DEBUG) {
        console.log('  Headers:', redactRequestHeaders(requestHeaders));
      }
    },

    async connected({ context, documentName, instance, socketId, connection }) {
      const generationAtConnection = assertWritable(documentName);
      const registeredDocument = instance.documents.get(documentName);
      if (context?.roomGeneration) {
        await roomRegistry.connected({
          context,
          documentName,
          document: registeredDocument,
          socketId,
          connection,
        });
      }
      assertWritable(documentName, generationAtConnection);
      // The library hook chain defers callbacks. Install the public callback
      // directly so the ordered stateless frame captures before later updates.
      connection?.onStatelessCallback?.(onStateless);
      presence.connected(socketId, { documentName, name: context?.user?.name });
      const document = instance.documents.get(documentName);
      const clientsCount = document?.getConnectionsCount?.() ?? 0;
      console.log(
        `[CONNECT] Client connected to document: ${documentName}`
        + ` as ${context?.user?.name || 'unknown-user'}`,
      );
      memoryDiagnostics?.snapshot('connection:opened', {
        documentName,
        document,
        clientsCount,
      });
    },

    async onLoadDocument({ documentName, document, context }) {
      const loadStartedAt = Date.now();
      memoryDiagnostics?.snapshot('seed-check:start', { documentName, document });
      const kbSlug = getKnowledgebaseSlug(documentName);
      const generationAtLoad = assertWritable(documentName);
      // An unreadable graph is not an empty one. Seeding here would hand the
      // room demo content and the next successful store would write it over
      // whatever is actually stored for this knowledgebase.
      if (document.__graphLoadFailed === true) {
        memoryDiagnostics?.snapshot('seed-check:graph-unavailable', {
          documentName,
          document,
          duration_ms: Date.now() - loadStartedAt,
        });
        return document;
      }
      if (document.__loadState === 'loaded' || document.getMap('entities').size > 0 || seedDataBySchema.size === 0) {
        memoryDiagnostics?.snapshot('seed-check:skipped', {
          documentName,
          document,
          duration_ms: Date.now() - loadStartedAt,
        });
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
      assertWritable(documentName, generationAtLoad);

      const seed = schemaName ? seedDataBySchema.get(schemaName) : null;
      if (!seed) {
        memoryDiagnostics?.snapshot('seed-check:no-seed', {
          documentName,
          document,
          duration_ms: Date.now() - loadStartedAt,
        });
        return document;
      }

      assertWritable(documentName, generationAtLoad);
      populateYDocFromGraph(document, seed.entities, seed.edges, null, 'typedb:seed');
      await hydrateWikiRoots(document, kbSlug, seed.wikis, 'typedb:seed');
      assertWritable(documentName, generationAtLoad);
      await acceptRevision({ documentName, document });
      assertWritable(documentName, generationAtLoad);
      memoryDiagnostics?.snapshot('seed-check:complete', {
        documentName,
        document,
        duration_ms: Date.now() - loadStartedAt,
      });
      return document;
    },

    async onChange({ documentName, socketId }) {
      presence.changed(socketId, documentName);
    },

    async onDisconnect({ context, documentName, document, clientsCount, socketId }) {
      presence.disconnected(socketId, documentName);
      await roomRegistry.disconnected({ documentName, socketId });
      console.log(
        `[DISCONNECT] Client disconnected from: ${documentName}`
        + ` as ${context?.user?.name || 'unknown-user'}`,
      );
      memoryDiagnostics?.snapshot('connection:closed', {
        documentName,
        document,
        clientsCount,
      });
    },

    async afterUnloadDocument({ documentName }) {
      roomRegistry.afterUnload(documentName);
      console.log(`[DESTROY] Document destroyed: ${documentName}`);
      memoryDiagnostics?.snapshot('document:destroyed', { documentName });
    },
  });
  const hocuspocus = server?.hocuspocus;
  if (
    !hocuspocus?.documents
    || typeof hocuspocus.documents.get !== 'function'
    || typeof hocuspocus.getConnectionsCount !== 'function'
  ) {
    throw new Error(
      'serverFactory must return a v4 Server wrapper exposing '
      + 'hocuspocus.documents and hocuspocus.getConnectionsCount()',
    );
  }
  const unsubscribeChanges = journal.onProjected?.(({ slug, kb_id: kbId, data_epoch: epoch, revision }) => {
    const documentName = `kb-${slug}`;
    const record = roomRegistry?.rooms.get(documentName);
    if (!record || record.state === 'evicting' || record.document !== hocuspocus.documents.get(documentName)
      || record.document.__journalCheckpoint?.kb_id !== kbId
      || record.document.__journalCheckpoint?.data_epoch !== epoch) return;
    const message = JSON.stringify({ type: 'changes-invalidated', kb_id: kbId, revision, room_generation: record.generation });
    for (const connection of record.browserConnections.values()) {
      if (connection.context?.auth?.kb_id !== kbId || connection.context.roomGeneration !== record.generation) continue;
      try { connection.sendStateless(message); }
      catch { /* This advisory header cannot change the committed projection. */ }
    }
  });
  // Number() rather than parseInt() on purpose: parseInt("30s") is 30, so a
  // plausible typo would poll every 30 milliseconds instead of every 30 seconds
  // and bury the very logs it was set to produce. Anything that is not a whole
  // non-negative number of milliseconds is a mistake worth saying out loud —
  // and 0 stays a valid way to turn the periodic snapshots off.
  const rawMemoryInterval = process.env.MEMORY_LOG_INTERVAL_MS;
  const parsedMemoryInterval = rawMemoryInterval === undefined || rawMemoryInterval.trim() === ''
    ? DEFAULT_MEMORY_LOG_INTERVAL_MS
    : Number(rawMemoryInterval);
  const memoryIntervalIsUsable = Number.isInteger(parsedMemoryInterval) && parsedMemoryInterval >= 0;
  const configuredMemoryInterval = memoryIntervalIsUsable
    ? parsedMemoryInterval
    : DEFAULT_MEMORY_LOG_INTERVAL_MS;
  if (!memoryIntervalIsUsable) {
    console.warn(
      `[MEMORY] Ignoring MEMORY_LOG_INTERVAL_MS="${rawMemoryInterval}": expected a whole `
      + `number of milliseconds. Falling back to ${DEFAULT_MEMORY_LOG_INTERVAL_MS} ms.`,
    );
  }
  memoryDiagnostics = createMemoryDiagnostics({
    documents: hocuspocus.documents,
    getConnectionsCount: () => hocuspocus.getConnectionsCount(),
    intervalMs: configuredMemoryInterval,
  });

  async function acquireMaintenance(documentName, kbId, ownershipId) {
    assertBackupWritable(documentName);
    for (const [otherKbId, ownership] of maintenanceOwnership) {
      if (ownership.ownership_id === ownershipId && otherKbId !== kbId) {
        throw acceptanceError('MAINTENANCE_OWNERSHIP_MISMATCH');
      }
    }
    const existing = maintenanceOwnership.get(kbId);
    if (existing) {
      if (existing.documentName !== documentName || existing.ownership_id !== ownershipId) {
        throw acceptanceError('MAINTENANCE_IN_PROGRESS');
      }
      return await existing.promise;
    }
    if (maintenanceDocuments.has(documentName)) throw acceptanceError('MAINTENANCE_IN_PROGRESS');
    const ownership = { documentName, ownership_id: ownershipId, promise: null };
    maintenanceDocuments.add(documentName);
    maintenanceOwnership.set(kbId, ownership);
    ownership.promise = (async () => {
      const leases = await journal.leases();
      if (leases.some((lease) => (lease.slug === getKnowledgebaseSlug(documentName) || lease.kb_id === kbId || lease.ownership_id === ownershipId)
        && (lease.ownership_id !== ownershipId || lease.kb_id !== kbId || lease.slug !== getKnowledgebaseSlug(documentName)))) {
        maintenanceOwnership.delete(kbId);
        maintenanceDocuments.delete(documentName);
        throw acceptanceError('MAINTENANCE_IN_PROGRESS');
      }
      await roomRegistry.finishLoading(documentName);
      const document = hocuspocus.documents.get(documentName);
      if (document && !document.__graphLoadFailed) {
        if (document.__journalCheckpoint.kb_id !== kbId) throw acceptanceError('KB_ID_MISMATCH');
        await acceptRevision({ documentName, document });
      }
      const lease = await journal.acquire(getKnowledgebaseSlug(documentName), kbId, ownershipId);
      if (roomRegistry.rooms.has(documentName)) {
        const evicted = await roomRegistry.evict(documentName, { force: true, skipPersistence: true, reason: 'maintenance' });
        if (!evicted) throw acceptanceError('MAINTENANCE_FAILED');
      }
      return lease;
    })();
    return await ownership.promise;
  }

  async function releaseMaintenance(documentName, kbId, ownershipId) {
    const ownership = maintenanceOwnership.get(kbId);
    if (ownership && (ownership.documentName !== documentName || ownership.ownership_id !== ownershipId)) {
      throw acceptanceError('MAINTENANCE_OWNERSHIP_MISMATCH');
    }
    // Cancellation must wait for this request's capture/drain/eviction to stop.
    if (ownership) await ownership.promise.catch(() => {});
    await journal.release(kbId, ownershipId, getKnowledgebaseSlug(documentName));
    maintenanceOwnership.delete(kbId);
    maintenanceDocuments.delete(documentName);
  }
  roomRegistry = createRoomRegistry({
    hocuspocus,
    acceptDocumentChanges: (documentName, document) => acceptRevision({ documentName, document }),
    idleTtlMs: roomIdleTtlMs,
    maxWarmDocuments: roomIdleMaxWarmDocuments,
    pendingAuthenticationTtlMs,
    storeSettleTimeoutMs,
    evictionDrainTimeoutMs,
  });
  const fetchTemplates = (kbSlug) => fetchKnowledgebaseConceptTemplates(backendClient, kbSlug);
  const controlHandler = createControlRequestHandler({
    documents: hocuspocus.documents,
    isReady: () => ready,
    serviceToken,
    backendClient,
    acceptDocumentChanges: syncExtension.acceptDocumentChanges,
    journalCoordinator: journal,
    acquireMaintenance,
    releaseMaintenance,
    maintenanceOwnership,
    acquireBackupMaintenance: (ownershipId) => {
      if (maintenanceOwnership.size || maintenanceDocuments.size) throw acceptanceError('MAINTENANCE_IN_PROGRESS');
      return journal.acquireBackup(ownershipId, { timeoutMs: storeSettleTimeoutMs });
    },
    checkBackupMaintenance: (ownershipId) => journal.checkBackup(ownershipId, { timeoutMs: storeSettleTimeoutMs }),
    releaseBackupMaintenance: (ownershipId) => journal.releaseBackup(ownershipId),
    flushDeadlineMs: storeSettleTimeoutMs,
    verifyToken,
    openRoom: async (documentName, auth) => {
      const generation = assertWritable(documentName);
      const room = await roomRegistry.openForStartup(documentName, {
        user: { name: auth.username, kbSlug: auth.kb_slug }, auth,
      });
      assertWritable(documentName, generation);
      return room;
    },
    evictRoom: (documentName, options = {}) => roomRegistry.evict(documentName, {
      reason: options.reason ?? 'explicit',
      force: options.force === true,
      skipPersistence: options.skipPersistence === true,
      drain: options.drain === true,
    }),
    roomRecords: roomRegistry.rooms,
    isRoomLoading: roomRegistry.isLoading,
    presence,
  });
  const healthServer = httpServerFactory(controlHandler);

  return {
    server,
    healthServer,
    setReady(nextReady = true) {
      ready = Boolean(nextReady);
      if (ready) {
        memoryDiagnostics.snapshot('runtime:ready');
        memoryDiagnostics.start();
      } else {
        memoryDiagnostics.stop();
      }
    },
    async close() {
      ready = false;
      unsubscribeChanges?.();
      memoryDiagnostics.stop();
      memoryDiagnostics.snapshot('runtime:shutdown:start');
      await roomRegistry.shutdown();
      await server.destroy();
      memoryDiagnostics.snapshot('runtime:shutdown:complete');
      await journal.close();
      await closeHttpServer(healthServer);
    },
  };
}
