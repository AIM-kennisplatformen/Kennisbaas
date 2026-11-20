import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { Connection, Document } from '@hocuspocus/server';
import { writeAuthentication } from '@hocuspocus/common';
import {
  createEncoder,
  toUint8Array,
  writeVarString,
  writeVarUint,
} from 'lib0/encoding';
import { MessageType, OutgoingMessage } from '@hocuspocus/server';
import { createRuntime as createProductionRuntime, redactRequestHeaders } from '../src/runtime.js';
import { createJournalFake } from './journal-fake.js';
import { loadAllSeedData, transformSeedData } from '../src/seed-data.js';
import { createEntityRecord, readGraphRecord } from '../src/graph-records.js';
import { graphSchema } from './graph-fixtures.js';
import { captureDocumentChanges } from '../src/extensions/typedb-sync.js';
import { ACTIVITY_CAPTURE_FORMAT } from '../src/room-registry.js';

const schema = { ...graphSchema, schema_name: 'music' };
const verifiedAlice = {
  user_id: '1f50f919-6ef8-4673-b20e-21b92e311271', kb_id: 'kb-id', username: 'alice',
  kb_slug: 'music', schema_name: 'music', team_id: 'team-a', is_admin_context: false,
};

function createRuntime(options) {
  return createProductionRuntime({ ...options, journalCoordinator: options.journalCoordinator ?? createJournalFake(options.backendClient) });
}
function createFakes() {
  const captured = {};
  const hocuspocus = {
    documents: new Map(),
    connectionsCount: 0,
    getConnectionsCount() { return this.connectionsCount; },
    async openDirectConnection() { throw new Error('Unexpected direct connection'); },
    async unloadDocument(document) {
      this.documents.delete(document.name);
      document.destroy?.();
    },
    flushPendingStores() {},
  };
  const server = {
    hocuspocus,
    listened: false,
    destroyed: false,
    async listen() { this.listened = true; },
    async destroy() { this.destroyed = true; },
  };
  const healthServer = {
    listening: false,
    closed: false,
    close(callback) {
      this.listening = false;
      this.closed = true;
      callback();
    },
  };
  return {
    captured,
    server,
    healthServer,
    serverFactory(options) {
      captured.options = options;
      return server;
    },
    httpServerFactory(handler) {
      captured.handler = handler;
      return healthServer;
    },
  };
}

async function invokeHandler(handler, url, method = 'GET', headers = {}) {
  let status;
  let body = '';
  const response = {
    writeHead(nextStatus) { status = nextStatus; },
    end(chunk = '') { body += chunk; },
  };
  await handler({ url, method, headers }, response);
  return { status, body: body ? JSON.parse(body) : null };
}


function authenticationMessage(documentName, token) {
  const encoder = createEncoder();
  writeVarString(encoder, documentName);
  writeVarUint(encoder, MessageType.Auth);
  writeAuthentication(encoder, token);
  writeVarString(encoder, '4.6.0');
  return toUint8Array(encoder);
}

async function waitUntil(predicate, timeoutMs = 1_000) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error('Timed out waiting for condition');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

for (const { name, verifierError, expectedCode } of [
  {
    name: 'authentication service unavailability preserves its admission reason and denies writes',
    verifierError: Object.assign(new Error('private verifier details kb-token'), { code: 'AUTHENTICATION_SERVICE_UNAVAILABLE' }),
    expectedCode: 'AUTHENTICATION_SERVICE_UNAVAILABLE',
  },
  {
    name: 'invalid credentials remain authentication failures and deny writes',
    verifierError: new Error('invalid token kb-token'),
    expectedCode: 'AUTHENTICATION_FAILED',
  },
  {
    name: 'unclassified verifier failures remain authentication failures and deny writes',
    verifierError: Object.assign(new Error('AUTHENTICATION_SERVICE_UNAVAILABLE'), { code: 'ECONNREFUSED' }),
    expectedCode: 'AUTHENTICATION_FAILED',
  },
]) {
  test(name, async () => {
    const fakes = createFakes();
    const runtime = createRuntime({
      roomIdleMaxWarmDocuments: 2,
      backendClient: {},
      verifyToken: async () => { throw verifierError; },
      serverFactory: fakes.serverFactory,
      httpServerFactory: fakes.httpServerFactory,
      serviceToken: 'service-token',
    });
    const connectionConfig = { readOnly: true };
    try {
      await assert.rejects(fakes.captured.options.onAuthenticate({
        token: 'kb-token', documentName: 'kb-music', connectionConfig,
        requestParameters: new URLSearchParams({ roomGeneration: 'A'.repeat(32), graphRecordFormat: '3', activityCaptureFormat: String(ACTIVITY_CAPTURE_FORMAT) }),
        socketId: 'socket-1',
      }), (error) => {
        assert.equal(error.code, expectedCode);
        assert.equal(error.reason, expectedCode);
        assert.equal(error.message.includes('kb-token'), false);
        return true;
      });
      assert.equal(connectionConfig.readOnly, true);
      assert.equal(runtime.server.hocuspocus.documents.size, 0);
    } finally {
      await runtime.close();
    }
  });
}

test('authentication service unavailability denies queued binary updates until verified retry', async () => {
  const fakes = createFakes();
  let unavailable = false;
  const runtime = createRuntime({
    roomIdleMaxWarmDocuments: 2,
    backendClient: {
      async fetchConceptTemplates() { return schema; },
      async fetchGraph() { return { concepts: [], arrows: [] }; },
      async inspectStartup() { return { has_graph_data: false, supported_semantic_formats: [1, 2, 3], activity_capture_format: ACTIVITY_CAPTURE_FORMAT }; },
    },
    verifyToken: async () => {
      if (unavailable) throw Object.assign(new Error('verifier unavailable'), { code: 'AUTHENTICATION_SERVICE_UNAVAILABLE' });
      return { ...verifiedAlice };
    },
    httpServerFactory: fakes.httpServerFactory,
    serviceToken: 'service-token',
  });
  runtime.setReady();
  const clients = [];
  const clientDocument = new Y.Doc();
  try {
    const startup = await invokeHandler(fakes.captured.handler, '/startup-status/kb-music', 'GET', {
      authorization: 'Bearer kb-token',
    });
    assert.equal(startup.status, 200);
    const document = runtime.server.hocuspocus.documents.get('kb-music');
    clientDocument.getMap('entities').set('queued-outage', createEntityRecord({
      concept_uuid: 'queued-outage', type_name: 'person', label: 'Queued during outage', position_x: 0, position_y: 0,
    }, schema));
    const update = new OutgoingMessage('kb-music').createSyncMessage()
      .writeUpdate(Y.encodeStateAsUpdate(clientDocument)).toUint8Array();
    const connect = () => {
      const socket = {
        readyState: 1, sent: [],
        send(message) { this.sent.push(message); },
        close() { this.readyState = 3; },
      };
      const client = runtime.server.hocuspocus.handleConnection(socket,
        new Request(`http://localhost/?roomGeneration=${startup.body.room_generation}&graphRecordFormat=3&activityCaptureFormat=${ACTIVITY_CAPTURE_FORMAT}`));
      clients.push(client);
      client.handleMessage(update);
      client.handleMessage(authenticationMessage('kb-music', 'kb-token'));
      return socket;
    };
    unavailable = true;
    const deniedSocket = connect();
    const expectedDenial = new OutgoingMessage('kb-music')
      .writePermissionDenied('AUTHENTICATION_SERVICE_UNAVAILABLE').toUint8Array();
    const credentialDenial = new OutgoingMessage('kb-music')
      .writePermissionDenied('AUTHENTICATION_FAILED').toUint8Array();
    await waitUntil(() => deniedSocket.sent.some((message) =>
      Buffer.from(message).equals(Buffer.from(expectedDenial))
      || Buffer.from(message).equals(Buffer.from(credentialDenial)))
      || document.getMap('entities').has('queued-outage'));
    assert.equal(document.getMap('entities').has('queued-outage'), false);
    assert.ok(deniedSocket.sent.some((message) => Buffer.from(message).equals(Buffer.from(expectedDenial))));
    assert.equal(deniedSocket.sent.some((message) => Buffer.from(message).equals(Buffer.from(credentialDenial))), false);
    unavailable = false;
    connect();
    await waitUntil(() => document.getMap('entities').has('queued-outage'));
    assert.equal(document.getMap('entities').get('queued-outage').get('label'), 'Queued during outage');
  } finally {
    for (const client of clients) client.handleClose();
    clientDocument.destroy();
    await runtime.close();
  }
});

test('graph format gate rejects incompatible queued binary updates before document mutation', async () => {
  const fakes = createFakes();
  const runtime = createRuntime({
    roomIdleMaxWarmDocuments: 2,
    backendClient: {
      async fetchConceptTemplates() { return schema; },
      async fetchGraph() { return { concepts: [], arrows: [] }; },
      async inspectStartup() { return { has_graph_data: false, supported_semantic_formats: [1, 2, 3], activity_capture_format: ACTIVITY_CAPTURE_FORMAT }; },
    },
    verifyToken: async () => ({ ...verifiedAlice }),
    httpServerFactory: fakes.httpServerFactory,
    serviceToken: 'service-token',
  });
  runtime.setReady();
  const clients = [];
  try {
    const startup = await invokeHandler(fakes.captured.handler, '/startup-status/kb-music', 'GET', {
      authorization: 'Bearer kb-token',
    });
    const document = runtime.server.hocuspocus.documents.get('kb-music');
    for (const format of [undefined, '1', '2', '3']) {
      const parameters = new URLSearchParams({ roomGeneration: startup.body.room_generation, activityCaptureFormat: String(ACTIVITY_CAPTURE_FORMAT) });
      if (format !== undefined) parameters.set('graphRecordFormat', format);
      const clientDocument = new Y.Doc();
      const marker = `format-${format ?? 'missing'}`;
      clientDocument.getMap('entities').set(marker, createEntityRecord({
        concept_uuid: marker, type_name: 'person', label: marker, position_x: 0, position_y: 0,
      }, schema));
      const socket = {
        readyState: 1, sent: [],
        send(message) { this.sent.push(message); },
        close() { this.readyState = 3; },
      };
      const client = runtime.server.hocuspocus.handleConnection(socket, new Request(`http://localhost/?${parameters}`));
      clients.push({ client, clientDocument });
      client.handleMessage(new OutgoingMessage('kb-music').createSyncMessage()
        .writeUpdate(Y.encodeStateAsUpdate(clientDocument)).toUint8Array());
      client.handleMessage(authenticationMessage('kb-music', 'kb-token'));
      const denied = new OutgoingMessage('kb-music').writePermissionDenied('GRAPH_FORMAT_MISMATCH').toUint8Array();
      await waitUntil(() => document.getMap('entities').has(marker)
        || socket.sent.some((message) => Buffer.from(message).equals(Buffer.from(denied))));
      assert.equal(document.getMap('entities').has(marker), format === '3');
      if (format !== '3') assert.ok(socket.sent.some((message) => Buffer.from(message).equals(Buffer.from(denied))));
    }
    assert.equal(startup.body.graph_record_format, 3);
  } finally {
    for (const { client, clientDocument } of clients) {
      client.handleClose();
      clientDocument.destroy();
    }
    await runtime.close();
  }
});

test('startup pins one room generation and authentication rejects unsafe sync generations', async () => {
  const fakes = createFakes();
  const auth = { ...verifiedAlice };
  const runtime = createRuntime({
    backendClient: {
      async fetchConceptTemplates() { return schema; },
      async fetchGraph() { return { concepts: [], arrows: [] }; },
      async inspectStartup() { return { has_graph_data: false, supported_semantic_formats: [1, 2, 3], activity_capture_format: ACTIVITY_CAPTURE_FORMAT }; },
    },
    verifyToken: async (token, documentName) => {
      if (token !== 'kb-token' || documentName !== 'kb-music') throw new Error('invalid token');
      return auth;
    },
    httpServerFactory: fakes.httpServerFactory,
    serviceToken: 'service-token',
    roomIdleMaxWarmDocuments: 2,
  });
  runtime.setReady();

  const startup = await invokeHandler(
    fakes.captured.handler,
    '/startup-status/kb-music',
    'GET',
    { authorization: 'Bearer kb-token' },
  );
  assert.equal(startup.status, 200);
  assert.match(startup.body.room_generation, /^[A-Za-z0-9_-]{32}$/);
  const document = runtime.server.hocuspocus.documents.get('kb-music');
  assert.ok(document instanceof Document);

  const authenticate = (roomGeneration, socketId = 'socket-1') =>
    runtime.server.configuration.onAuthenticate({
      token: 'kb-token',
      documentName: 'kb-music',
      connectionConfig: { readOnly: true },
      requestParameters: new URLSearchParams(
        roomGeneration === undefined ? { graphRecordFormat: '3', activityCaptureFormat: String(ACTIVITY_CAPTURE_FORMAT) }
          : { roomGeneration, graphRecordFormat: '3', activityCaptureFormat: String(ACTIVITY_CAPTURE_FORMAT) },
      ),
      socketId,
    });

  await assert.rejects(authenticate(), (error) => error.reason === 'ROOM_GENERATION_MISSING');
  await assert.rejects(authenticate('not valid'), (error) => error.reason === 'ROOM_GENERATION_INVALID');
  await assert.rejects(
    authenticate('A'.repeat(32)),
    (error) => error.reason === 'ROOM_GENERATION_CHANGED',
  );

  const context = await authenticate(startup.body.room_generation);
  assert.equal(context.roomGeneration, startup.body.room_generation);
  assert.equal(context.graphRecordFormat, 3);
  assert.doesNotThrow(() => runtime.server.configuration.beforeSync({
    context,
    document,
    documentName: 'kb-music',
  }));

  const impostor = new Document('kb-music');
  assert.throws(
    () => runtime.server.configuration.beforeSync({
      context,
      document: impostor,
      documentName: 'kb-music',
    }),
    (error) => error.reason === 'ROOM_GENERATION_CHANGED',
  );
  impostor.destroy();
  await runtime.close();
});

test('concurrent startup requests reuse one loaded document and generation', async () => {
  const fakes = createFakes();
  let graphLoads = 0;
  let releaseGraphLoad;
  const graphReady = new Promise((resolve) => { releaseGraphLoad = resolve; });
  const runtime = createRuntime({
    roomIdleMaxWarmDocuments: 2,
    backendClient: {
      async fetchConceptTemplates() { return schema; },
      async fetchGraph() {
        graphLoads += 1;
        await graphReady;
        return { concepts: [], arrows: [] };
      },
      async inspectStartup() { return { has_graph_data: false, supported_semantic_formats: [1, 2, 3], activity_capture_format: ACTIVITY_CAPTURE_FORMAT }; },
    },
    verifyToken: async () => ({ ...verifiedAlice }),
    httpServerFactory: fakes.httpServerFactory,
    serviceToken: 'service-token',
  });
  runtime.setReady();

  const first = invokeHandler(
    fakes.captured.handler,
    '/startup-status/kb-music',
    'GET',
    { authorization: 'Bearer kb-token' },
  );
  const second = invokeHandler(
    fakes.captured.handler,
    '/startup-status/kb-music',
    'GET',
    { authorization: 'Bearer kb-token' },
  );
  await waitUntil(() => graphLoads === 1);
  releaseGraphLoad();
  const [firstResponse, secondResponse] = await Promise.all([first, second]);

  assert.equal(firstResponse.body.room_generation, secondResponse.body.room_generation);
  assert.equal(runtime.server.hocuspocus.documents.size, 1);
  assert.equal(
    runtime.server.hocuspocus.documents.get('kb-music').directConnectionsCount,
    1,
  );
  await runtime.close();
});


test('Hocuspocus 4.6 validates generation before draining a queued pre-auth sync update', async () => {
  const fakes = createFakes();
  const runtime = createRuntime({
    roomIdleMaxWarmDocuments: 2,
    backendClient: {
      async fetchConceptTemplates() { return schema; },
      async fetchGraph() { return { concepts: [], arrows: [] }; },
      async inspectStartup() { return { has_graph_data: false, supported_semantic_formats: [1, 2, 3], activity_capture_format: ACTIVITY_CAPTURE_FORMAT }; },
    },
    verifyToken: async () => ({ ...verifiedAlice }),
    httpServerFactory: fakes.httpServerFactory,
    serviceToken: 'service-token',
  });
  runtime.setReady();
  const startup = await invokeHandler(
    fakes.captured.handler,
    '/startup-status/kb-music',
    'GET',
    { authorization: 'Bearer kb-token' },
  );
  const roomGeneration = startup.body.room_generation;
  const serverDocument = runtime.server.hocuspocus.documents.get('kb-music');

  const validClientDocument = new Y.Doc();
  validClientDocument.getMap('entities').set('queued-valid', createEntityRecord({
    concept_uuid: 'queued-valid', type_name: 'person', label: 'Queued valid update', position_x: 0, position_y: 0,
  }, schema));
  const validSocket = {
    readyState: 1,
    sent: [],
    send(message) { this.sent.push(message); },
    close() { this.readyState = 3; },
  };
  const validClient = runtime.server.hocuspocus.handleConnection(
    validSocket,
    new Request(`http://localhost/?roomGeneration=${roomGeneration}&graphRecordFormat=3&activityCaptureFormat=${ACTIVITY_CAPTURE_FORMAT}`),
  );
  validClient.handleMessage(
    new OutgoingMessage('kb-music')
      .createSyncMessage()
      .writeUpdate(Y.encodeStateAsUpdate(validClientDocument))
      .toUint8Array(),
  );
  validClient.handleMessage(authenticationMessage('kb-music', 'kb-token'));
  await waitUntil(() => serverDocument.getMap('entities').has('queued-valid'));

  const staleClientDocument = new Y.Doc();
  staleClientDocument.getMap('entities').set('queued-stale', createEntityRecord({
    concept_uuid: 'queued-stale', type_name: 'person', label: 'Must not apply', position_x: 0, position_y: 0,
  }, schema));
  const staleSocket = {
    readyState: 1,
    sent: [],
    send(message) { this.sent.push(message); },
    close() { this.readyState = 3; },
  };
  const staleClient = runtime.server.hocuspocus.handleConnection(
    staleSocket,
    new Request(`http://localhost/?roomGeneration=${'A'.repeat(32)}&graphRecordFormat=3&activityCaptureFormat=${ACTIVITY_CAPTURE_FORMAT}`),
  );
  staleClient.handleMessage(
    new OutgoingMessage('kb-music')
      .createSyncMessage()
      .writeUpdate(Y.encodeStateAsUpdate(staleClientDocument))
      .toUint8Array(),
  );
  staleClient.handleMessage(authenticationMessage('kb-music', 'kb-token'));
  const deniedFrame = new OutgoingMessage('kb-music')
    .writePermissionDenied('ROOM_GENERATION_CHANGED')
    .toUint8Array();
  await waitUntil(() => staleSocket.sent.some((message) => Buffer.from(message).equals(Buffer.from(deniedFrame))));
  assert.equal(serverDocument.getMap('entities').has('queued-stale'), false);

  validClient.handleClose();
  staleClient.handleClose();
  validClientDocument.destroy();
  staleClientDocument.destroy();
  await runtime.close();
});
test('runtime load hook rejects invalid rooms and uses auth schema before fallback lookup', async () => {
  const fakes = createFakes();
  let templateLookups = 0;
  const seedDataBySchema = new Map([['music', {
    entities: [{ concept_uuid: 'seed-1', type_name: 'person', label: 'Seed' }],
    edges: [],
    wikis: [],
  }]]);
  const runtime = createRuntime({
    roomIdleMaxWarmDocuments: 2,
    backendClient: {
      async fetchConceptTemplates() {
        templateLookups += 1;
        return schema;
      },
      async fetchGraph() { return { concepts: [], arrows: [] }; },
      async inspectStartup() { return {}; },
    },
    verifyToken: async () => ({}),
    seedDataBySchema,
    serverFactory: fakes.serverFactory,
    httpServerFactory: fakes.httpServerFactory,
    serviceToken: 'service-token',
  });

  const authenticatedDocument = new Y.Doc();
  await fakes.captured.options.extensions[0].onLoadDocument({ document: authenticatedDocument, documentName: 'kb-music' });
  templateLookups = 0;
  await fakes.captured.options.onLoadDocument({
    documentName: 'kb-music',
    document: authenticatedDocument,
    context: { auth: { schema_name: 'music' } },
  });
  assert.equal(authenticatedDocument.getMap('entities').get('seed-1').get('label'), 'Seed');
  assert.equal(templateLookups, 0);

  const fallbackDocument = new Y.Doc();
  await fakes.captured.options.extensions[0].onLoadDocument({ document: fallbackDocument, documentName: 'kb-other' });
  templateLookups = 0;
  await fakes.captured.options.onLoadDocument({
    documentName: 'kb-other',
    document: fallbackDocument,
    context: {},
  });
  assert.equal(templateLookups, 1);
  assert.equal(fallbackDocument.getMap('entities').get('seed-1').get('label'), 'Seed');

  await assert.rejects(
    fakes.captured.options.onLoadDocument({
      documentName: 'team-legacy',
      document: new Y.Doc(),
      context: { auth: { schema_name: 'music' } },
    }),
    /Invalid knowledgebase document name/,
  );
  authenticatedDocument.destroy();
  fallbackDocument.destroy();
  await runtime.close();
});

test('runtime seed check leaves a room that already holds an entity untouched', async () => {
  const fakes = createFakes();
  const runtime = createRuntime({
    roomIdleMaxWarmDocuments: 2,
    backendClient: {
      async fetchConceptTemplates() { return schema; },
      async fetchGraph() { return { concepts: [], arrows: [] }; },
      async inspectStartup() { return {}; },
    },
    verifyToken: async () => ({}),
    seedDataBySchema: new Map([['music', {
      entities: [{ concept_uuid: 'seed-1', type_name: 'person', label: 'Seed' }],
      edges: [],
      wikis: [],
    }]]),
    serverFactory: fakes.serverFactory,
    httpServerFactory: fakes.httpServerFactory,
    serviceToken: 'service-token',
  });
  const document = new Y.Doc();
  await fakes.captured.options.extensions[0].onLoadDocument({ document, documentName: 'kb-music' });
  document.getMap('entities').set('existing', createEntityRecord({
    concept_uuid: 'existing', type_name: 'person', label: 'Existing', position_x: 0, position_y: 0,
  }, schema));
  await fakes.captured.options.onLoadDocument({
    documentName: 'kb-music',
    document,
    context: { auth: { schema_name: 'music' } },
  });
  assert.deepEqual([...document.getMap('entities').keys()], ['existing']);
  assert.equal(readGraphRecord(document.getMap('entities').get('existing')).label, 'Existing');
  document.destroy();
  await runtime.close();
});

test('runtime readiness transitions drive health and close destroys both servers', async () => {
  const fakes = createFakes();
  const runtime = createRuntime({
    roomIdleMaxWarmDocuments: 2,
    backendClient: {
      async fetchConceptTemplates() { return schema; },
      async fetchGraph() { return { concepts: [], arrows: [] }; },
      async inspectStartup() { return {}; },
    },
    verifyToken: async () => ({}),
    serverFactory: fakes.serverFactory,
    httpServerFactory: fakes.httpServerFactory,
    serviceToken: 'service-token',
  });

  assert.equal((await invokeHandler(fakes.captured.handler, '/health')).status, 503);
  runtime.setReady();
  assert.equal((await invokeHandler(fakes.captured.handler, '/health')).status, 200);

  fakes.healthServer.listening = true;
  await runtime.close();
  assert.equal(fakes.server.destroyed, true);
  assert.equal(fakes.healthServer.closed, true);
  assert.equal((await invokeHandler(fakes.captured.handler, '/health')).status, 503);
});

test('runtime diagnostics and control operations use the v4 collaboration core', async () => {
  const fakes = createFakes();
  const document = new Y.Doc();
  document.getConnectionsCount = () => 2;
  fakes.server.hocuspocus.documents.set('kb-music', document);
  fakes.server.hocuspocus.connectionsCount = 3;
  const logs = [];
  const previousLog = console.log;
  const previousInterval = process.env.MEMORY_LOG_INTERVAL_MS;
  console.log = (message) => logs.push(message);
  process.env.MEMORY_LOG_INTERVAL_MS = '0';

  try {
    const runtime = createRuntime({
      roomIdleMaxWarmDocuments: 2,
      backendClient: {
        async fetchConceptTemplates() { return schema; },
        async fetchGraph() { return { concepts: [], arrows: [] }; },
        async inspectStartup() { return {}; },
      },
      verifyToken: async () => ({}),
      serverFactory: fakes.serverFactory,
      httpServerFactory: fakes.httpServerFactory,
      serviceToken: 'service-token',
    });
    await fakes.captured.options.extensions[0].onLoadDocument({ document, documentName: 'kb-music' });

    runtime.setReady();
    const readySnapshot = logs
      .filter((message) => typeof message === 'string' && message.startsWith('[MEMORY] '))
      .map((message) => JSON.parse(message.slice('[MEMORY] '.length)))
      .find((payload) => payload.event === 'runtime:ready');
    assert.equal(readySnapshot.loaded_documents, 1);
    assert.equal(readySnapshot.connections, 3);

    const unload = await invokeHandler(
      fakes.captured.handler,
      '/unload/kb-music',
      'POST',
      { authorization: 'Bearer service-token' },
    );
    assert.equal(unload.status, 200);
    assert.equal(unload.body.unloaded, true);
    assert.equal(fakes.server.hocuspocus.documents.size, 0);
    await runtime.close();
  } finally {
    console.log = previousLog;
    if (previousInterval === undefined) delete process.env.MEMORY_LOG_INTERVAL_MS;
    else process.env.MEMORY_LOG_INTERVAL_MS = previousInterval;
    document.destroy();
  }
});

test('runtime uses v4 connection and document lifecycle hooks', async () => {
  const fakes = createFakes();
  const logs = [];
  const previousLog = console.log;
  console.log = (message) => logs.push(message);
  const document = new Y.Doc();
  document.getConnectionsCount = () => 2;
  fakes.server.hocuspocus.documents.set('kb-music', document);

  try {
    const runtime = createRuntime({
      roomIdleMaxWarmDocuments: 2,
      backendClient: {
        async fetchConceptTemplates() { return schema; },
        async fetchGraph() { return { concepts: [], arrows: [] }; },
        async inspectStartup() { return {}; },
      },
      verifyToken: async () => ({}),
      serverFactory: fakes.serverFactory,
      httpServerFactory: fakes.httpServerFactory,
      serviceToken: 'service-token',
    });

    await fakes.captured.options.onConnect({
      documentName: 'kb-music',
      requestHeaders: new Headers({ host: 'example.test' }),
    });
    assert.equal(logs.some((message) => String(message).includes('[CONNECT]')), false);

    await fakes.captured.options.connected({
      context: { user: { name: 'alice' } },
      documentName: 'kb-music',
      instance: fakes.server.hocuspocus,
    });
    assert.equal(logs.some((message) => String(message).includes('[CONNECT]') && String(message).includes('alice')), true);
    const openedSnapshot = logs
      .filter((message) => typeof message === 'string' && message.startsWith('[MEMORY] '))
      .map((message) => JSON.parse(message.slice('[MEMORY] '.length)))
      .find((payload) => payload.event === 'connection:opened');
    assert.equal(openedSnapshot.document.name, 'kb-music');
    assert.equal(openedSnapshot.document.clients, 2);

    await fakes.captured.options.afterUnloadDocument({ documentName: 'kb-music' });
    assert.equal(logs.some((message) => String(message).includes('[DESTROY] Document destroyed: kb-music')), true);
    assert.equal(typeof fakes.captured.options.onDestroy, 'undefined');
    assert.equal(typeof fakes.captured.options.onError, 'undefined');
    await runtime.close();
  } finally {
    console.log = previousLog;
    document.destroy();
  }
});

test('runtime presence follows connect, edit and disconnect for the admin overview', async () => {
  const fakes = createFakes();
  const previousLog = console.log;
  console.log = () => {};
  try {
    const runtime = createRuntime({
      roomIdleMaxWarmDocuments: 2,
      backendClient: { async inspectStartup() { return {}; } },
      verifyToken: async () => ({}),
      serverFactory: fakes.serverFactory,
      httpServerFactory: fakes.httpServerFactory,
      serviceToken: 'service-token',
    });
    const presence = () => invokeHandler(fakes.captured.handler, '/presence', 'GET', { authorization: 'Bearer service-token' });

    await fakes.captured.options.connected({
      context: { user: { name: 'alice' } }, documentName: 'kb-music', socketId: 'socket-1', instance: fakes.server.hocuspocus,
    });
    let snapshot = await presence();
    assert.equal(snapshot.status, 200);
    assert.deepEqual(snapshot.body.rooms.map((room) => [room.kbSlug, room.editors[0].name, room.editors[0].lastChangeAt]), [
      ['music', 'alice', null],
    ]);

    await fakes.captured.options.onChange({ documentName: 'kb-music', socketId: 'socket-1' });
    snapshot = await presence();
    assert.notEqual(snapshot.body.rooms[0].editors[0].lastChangeAt, null);

    await fakes.captured.options.onDisconnect({ context: { user: { name: 'alice' } }, documentName: 'kb-music', socketId: 'socket-1' });
    assert.deepEqual((await presence()).body.rooms, []);
    await runtime.close();
  } finally {
    console.log = previousLog;
  }
});

test('real v4 core dispatches connected with its registered Document and Connection', async () => {
  const fakes = createFakes();
  const logs = [];
  const previousLog = console.log;
  console.log = (message) => logs.push(message);
  const runtime = createRuntime({
    roomIdleMaxWarmDocuments: 2,
    backendClient: {
      async fetchConceptTemplates() { return schema; },
      async fetchGraph() { return { concepts: [], arrows: [] }; },
      async inspectStartup() { return {}; },
    },
    verifyToken: async () => ({}),
    httpServerFactory: fakes.httpServerFactory,
    serviceToken: 'service-token',
  });
  const instance = runtime.server.hocuspocus;
  const document = new Document('kb-music');
  instance.documents.set(document.name, document);
  const request = new Request('http://localhost/kb-music');
  const connection = new Connection(
    { readyState: 1, send() {}, close() {} },
    request,
    document,
    'socket-1',
    { user: { name: 'alice' } },
  );

  try {
    await instance.hooks('connected', {
      context: connection.context,
      documentName: document.name,
      instance,
      request,
      requestHeaders: request.headers,
      requestParameters: new URLSearchParams(),
      socketId: connection.socketId,
      connectionConfig: { readOnly: false, isAuthenticated: true },
      connection,
      providerVersion: '4.6.0',
    });

    assert.equal(logs.some((message) => String(message).includes('[CONNECT]') && String(message).includes('alice')), true);
    const openedSnapshot = logs
      .filter((message) => typeof message === 'string' && message.startsWith('[MEMORY] '))
      .map((message) => JSON.parse(message.slice('[MEMORY] '.length)))
      .find((payload) => payload.event === 'connection:opened');
    assert.equal(openedSnapshot.document.name, 'kb-music');
    assert.equal(openedSnapshot.document.clients, 1);
  } finally {
    console.log = previousLog;
    connection.close();
    instance.documents.delete(document.name);
    document.destroy();
  }
});

test('runtime accepts seed graph and wikis together and retains them after a journal failure', async () => {
  const fakes = createFakes();
  let attempts = 0;
  const backendClient = {
    async fetchConceptTemplates() { return schema; },
    async fetchGraph() { return { concepts: [], arrows: [] }; },
  };
  const journal = createJournalFake(backendClient, { accept: () => {
    attempts += 1;
    if (attempts === 1) throw new Error('temporary journal failure');
  } });
  const runtime = createRuntime({
    roomIdleMaxWarmDocuments: 2, backendClient, journalCoordinator: journal,
    verifyToken: async () => ({}),
    seedDataBySchema: new Map([['music', {
      entities: [{ concept_uuid: 'seed-1', type_name: 'person', label: 'Seed' }],
      edges: [], wikis: [{ concept_uuid: 'seed-1', wiki_content: '# Seed wiki' }],
    }]]),
    serverFactory: fakes.serverFactory, httpServerFactory: fakes.httpServerFactory, serviceToken: 'service-token',
  });
  const document = new Y.Doc();
  const extension = fakes.captured.options.extensions[0];
  await extension.onLoadDocument({ document, documentName: 'kb-music' });
  await assert.rejects(fakes.captured.options.onLoadDocument({
    document, documentName: 'kb-music', context: { auth: { schema_name: 'music' } },
  }), /temporary journal failure/);
  await extension.onStoreDocument({ document, documentName: 'kb-music' });
  assert.equal(attempts, 2);
  assert.equal(journal.batches[0].changes.concepts[0].concept_uuid, 'seed-1');
  assert.deepEqual(journal.batches[0].changes.wikis, [{ concept_uuid: 'seed-1', wiki_content: '# Seed wiki' }]);
  document.destroy();
  await runtime.close();
});

for (const appliedSequence of [0, 4]) {
  test(`an accepted empty stream is not reseeded when applied sequence is ${appliedSequence}`, async () => {
    const fakes = createFakes();
    const recovered = {
      concepts: [], arrows: [], accepted_sequence: 4,
      checkpoint: { kb_id: 'kb-id', data_epoch: 'epoch', applied_sequence: appliedSequence, applied_batch_id: null },
    };
    const backendClient = {
      async fetchGraph() { return recovered; },
      async fetchConceptTemplates() { return schema; },
    };
    const journal = createJournalFake(backendClient);
    journal.recover = async () => recovered;
    const runtime = createRuntime({
      roomIdleMaxWarmDocuments: 2, backendClient, journalCoordinator: journal,
      verifyToken: async () => ({}),
      seedDataBySchema: new Map([['music', {
        entities: [{ concept_uuid: 'resurrected-seed', type_name: 'person', label: 'Must stay deleted' }],
        edges: [], wikis: [],
      }]]),
      serverFactory: fakes.serverFactory, httpServerFactory: fakes.httpServerFactory,
      serviceToken: 'service-token',
    });
    const document = new Y.Doc();
    try {
      await fakes.captured.options.extensions[0].onLoadDocument({ document, documentName: 'kb-music' });
      await fakes.captured.options.onLoadDocument({
        document, documentName: 'kb-music', context: { auth: { schema_name: 'music' } },
      });
      assert.deepEqual(document.getMap('entities').toJSON(), {});
    } finally {
      document.destroy();
      await runtime.close();
    }
  });
}

test('request header redaction uses an allowlist for objects and web-standard Headers', () => {
  const expected = {
    host: 'example.test',
    origin: 'https://app.test',
    'user-agent': 'test-agent',
    'x-forwarded-for': '127.0.0.1',
  };
  const headers = {
    host: 'example.test',
    Origin: 'https://app.test',
    'user-agent': 'test-agent',
    'x-forwarded-for': '127.0.0.1',
    authorization: 'Bearer secret',
    cookie: 'session=secret',
    'x-custom': 'secret',
  };

  assert.deepEqual(redactRequestHeaders(headers), expected);
  assert.deepEqual(redactRequestHeaders(new Headers(headers)), expected);
});

test('seed extraction normalizes runtime fields and loadAllSeedData reads explicit files', (t) => {
  const source = {
    nuggets: [{
      id: 1,
      title: 'Alice',
      type: 'nugget',
      code: 'RDF P-U0',
      wiki_content: '# Biography',
      position: { x: 10, y: 20 },
    }],
    relationships: [{
      id: 2,
      type: 'demand_arrow',
      code: 'D-R2',
      source_id: 1,
      target_id: 1,
      label_forward: 'knows',
    }],
  };
  const transformed = transformSeedData(source);
  assert.equal(transformed.entities[0].label, 'Alice');
  assert.equal(transformed.entities[0].type_name, 'unidentified_flying_concept');
  assert.equal(transformed.entities[0].position_x, 10);
  assert.equal(transformed.entities[0].position_y, 20);
  assert.equal(transformed.entities[0].code, 'RDF P-U0');
  assert.equal(transformed.wikis.length, 1);
  assert.equal(transformed.edges[0].source_concept_uuid, transformed.entities[0].concept_uuid);
  assert.equal(transformed.edges[0].type_name, 'demand_arrow');
  assert.equal(transformed.edges[0].code, 'D-R2');

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hocuspocus-seed-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  fs.writeFileSync(path.join(directory, 'seed.json'), JSON.stringify(source));
  const loaded = loadAllSeedData(directory, { music: 'seed.json' });
  assert.equal(loaded.get('music').entities[0].label, 'Alice');
});

test('an unusable memory log interval falls back to the default instead of polling wildly', async () => {
  const fakes = createFakes();
  const backendClient = {
    async fetchConceptTemplates() { return schema; },
    async fetchGraph() { return { concepts: [], arrows: [] }; },
    async inspectStartup() { return {}; },
  };

  const previousInterval = process.env.MEMORY_LOG_INTERVAL_MS;
  const previousWarn = console.warn;
  const runWith = async (value) => {
    const warnings = [];
    console.warn = (message) => warnings.push(message);
    if (value === undefined) delete process.env.MEMORY_LOG_INTERVAL_MS;
    else process.env.MEMORY_LOG_INTERVAL_MS = value;
    try {
      const runtime = createRuntime({
        roomIdleMaxWarmDocuments: 2,
        backendClient,
        verifyToken: async () => ({}),
        serverFactory: fakes.serverFactory,
        httpServerFactory: fakes.httpServerFactory,
        serviceToken: 'service-token',
      });
      runtime.setReady();
      await runtime.close();
    } finally {
      console.warn = previousWarn;
    }
    return warnings;
  };

  try {
    // parseInt("30s") is 30, which would poll every 30 ms and bury the logs it
    // was set to produce; "off" would be NaN, which silently starts no timer.
    for (const unusable of ['30s', 'off', '-1', '2.5']) {
      const warnings = await runWith(unusable);
      assert.equal(warnings.length, 1, `"${unusable}" should be rejected out loud`);
      assert.match(warnings[0], new RegExp(`MEMORY_LOG_INTERVAL_MS="${unusable}"`));
      assert.match(warnings[0], /30000 ms/);
    }

    // A whole number of milliseconds is taken as given, 0 included: that is how
    // the periodic snapshots are turned off.
    for (const usable of [undefined, '', '5000', '0']) {
      assert.deepEqual(await runWith(usable), [], `"${usable}" should be accepted`);
    }
  } finally {
    if (previousInterval === undefined) delete process.env.MEMORY_LOG_INTERVAL_MS;
    else process.env.MEMORY_LOG_INTERVAL_MS = previousInterval;
  }
});


function activityProtocolRuntime(t, initialFormats, verifyToken) {
  const fakes = createFakes();
  const clients = [];
  let formats = initialFormats;
  let backendActivityFormat = ACTIVITY_CAPTURE_FORMAT;
  const backendClient = {
    async fetchConceptTemplates() { return schema; },
    async fetchGraph() { return { concepts: [], arrows: [], checkpoint: {
      kb_id: 'kb-id', data_epoch: 'epoch', applied_sequence: 0, applied_batch_id: null,
    } }; },
    async inspectStartup() {
      return { status: 'ok', has_graph_database: true, has_graph_data: false,
        ...(formats === undefined ? {} : { supported_semantic_formats: formats }),
        ...(backendActivityFormat === undefined ? {} : { activity_capture_format: backendActivityFormat }) };
    },
  };
  const runtime = createRuntime({
    backendClient, roomIdleMaxWarmDocuments: 2, serviceToken: 'service-token',
    verifyToken: verifyToken ?? (async (token, documentName) => {
      assert.equal(token, 'kb-token');
      assert.equal(documentName, 'kb-music');
      return { ...verifiedAlice };
    }),
    httpServerFactory: fakes.httpServerFactory,
  });
  runtime.setReady();
  t.after(async () => {
    for (const { connection, document } of clients) { connection.handleClose(); document.destroy(); }
    await runtime.close();
  });
  return {
    runtime, clients,
    startup: () => invokeHandler(fakes.captured.handler, '/startup-status/kb-music', 'GET', { authorization: 'Bearer kb-token' }),
    setBackendFormats(value) { formats = value; },
    setBackendActivityFormat(value) { backendActivityFormat = value; },
  };
}


async function queueActivityProtocolWrite(state, generation, { graph, activity, token = 'kb-token', marker }) {
  const serverDocument = state.runtime.server.hocuspocus.documents.get('kb-music');
  const clientDocument = new Y.Doc();
  clientDocument.getMap('entities').set(marker, createEntityRecord({
    concept_uuid: marker, type_name: 'person', label: 'Queued capture contribution', position_x: 12, position_y: 34,
  }, schema));
  const verdict = Promise.withResolvers();
  const failures = new Map();
  for (const code of ['GRAPH_FORMAT_MISMATCH', 'ACTIVITY_FORMAT_MISMATCH', 'AUTHENTICATION_FAILED']) {
    failures.set(Buffer.from(new OutgoingMessage('kb-music').writePermissionDenied(code).toUint8Array()).toString('base64'), code);
    failures.set(Buffer.from(new OutgoingMessage('kb-music').writeCloseMessage(code).toUint8Array()).toString('base64'), code);
  }
  const root = serverDocument.getMap('entities');
  const observe = () => { if (root.has(marker)) verdict.resolve('applied'); };
  root.observe(observe);
  const socket = {
    readyState: 1, sent: [],
    send(message) {
      this.sent.push(message);
      const failure = failures.get(Buffer.from(message).toString('base64'));
      if (failure) verdict.resolve(failure);
    },
    close() { this.readyState = 3; },
  };
  const parameters = new URLSearchParams({ roomGeneration: generation });
  if (graph !== undefined) parameters.set('graphRecordFormat', graph);
  if (activity !== undefined) parameters.set('activityCaptureFormat', activity);
  const connection = state.runtime.server.hocuspocus.handleConnection(socket, new Request(`http://localhost/?${parameters}`));
  state.clients.push({ connection, document: clientDocument });
  connection.handleMessage(new OutgoingMessage('kb-music').createSyncMessage()
    .writeUpdate(Y.encodeStateAsUpdate(clientDocument)).toUint8Array());
  connection.handleMessage(authenticationMessage('kb-music', token));
  try { return { verdict: await verdict.promise, socket, document: serverDocument }; }
  finally { root.unobserve(observe); }
}


for (const row of [
  { label: 'rejects missing capture format', graph: '3', activity: undefined, error: 'ACTIVITY_FORMAT_MISMATCH' },
  { label: 'rejects legacy action-only capture format', graph: '3', activity: '1', error: 'ACTIVITY_FORMAT_MISMATCH' },
  { label: 'rejects legacy label-only capture format', graph: '3', activity: '2', error: 'ACTIVITY_FORMAT_MISMATCH' },
  { label: 'rejects legacy lifecycle capture format', graph: '3', activity: '3', error: 'ACTIVITY_FORMAT_MISMATCH' },
  { label: 'rejects legacy property capture format', graph: '3', activity: '4', error: 'ACTIVITY_FORMAT_MISMATCH' },
  { label: 'rejects legacy layout capture format', graph: '3', activity: '5', error: 'ACTIVITY_FORMAT_MISMATCH' },
  { label: 'rejects mismatched capture format', graph: '3', activity: '7', error: 'ACTIVITY_FORMAT_MISMATCH' },
  { label: 'accepts matched capture format', graph: '3', activity: '6', error: null },
  { label: 'preserves graph mismatch priority', graph: '1', activity: '7', error: 'GRAPH_FORMAT_MISMATCH' },
]) {
  test(`activity capture protocol queued pre-auth sync ${row.label}`, { timeout: 5_000 }, async (t) => {
    const state = activityProtocolRuntime(t, [1, 2, 3]);
    const startup = await state.startup();
    assert.equal(startup.status, 200);
    const marker = `activity-${row.label.replaceAll(' ', '-')}`;
    const result = await queueActivityProtocolWrite(state, startup.body.room_generation, { ...row, marker });
    if (row.error) {
      assert.equal(result.verdict, row.error);
      assert.equal(result.document.getMap('entities').has(marker), false);
      const denied = new OutgoingMessage('kb-music').writePermissionDenied(row.error).toUint8Array();
      assert.ok(result.socket.sent.some((message) => Buffer.from(message).equals(Buffer.from(denied))));
      assert.deepEqual(captureDocumentChanges(result.document).changes.inputs, []);
    } else {
      assert.equal(result.verdict, 'applied');
      const value = readGraphRecord(result.document.getMap('entities').get(marker));
      assert.equal(value.concept_uuid, marker);
      assert.equal(value.label, 'Queued capture contribution');
      assert.deepEqual([value.position_x, value.position_y], [12, 34]);
      const [action] = captureDocumentChanges(result.document).changes.inputs;
      assert.equal(action.actor.user_id, verifiedAlice.user_id);
      assert.equal(action.actor.name, 'alice');
    }
  });
}


for (const row of [
  { label: 'legacy-only backend', formats: [1] },
  { label: 'missing backend capability', formats: undefined },
  { label: 'action-only backend', formats: [1, 2] },
  { label: 'matched semantic backend', formats: [1, 2, 3] },
]) {
  test(`activity capture protocol startup negotiates ${row.label}`, { timeout: 5_000 }, async (t) => {
    const state = activityProtocolRuntime(t, row.formats);
    const response = await state.startup();
    if (row.formats?.includes(3)) {
      assert.equal(response.status, 200);
      assert.equal(response.body.status, 'ok');
      assert.equal(response.body.graph_record_format, 3);
      assert.equal(response.body.activity_capture_format, 6);
      assert.match(response.body.room_generation, /^[A-Za-z0-9_-]{32}$/);
      assert.equal(state.runtime.server.hocuspocus.documents.has('kb-music'), true);
      // A warm room must not hide a later incompatible backend advertisement.
      state.setBackendFormats([1, 2]);
      const incompatible = await state.startup();
      assert.equal(incompatible.status, 409);
      assert.deepEqual(incompatible.body, { status: 'error', documentName: 'kb-music', errorCode: 'ACTIVITY_BACKEND_INCOMPATIBLE' });
    } else {
      assert.equal(response.status, 409);
      assert.deepEqual(response.body, { status: 'error', documentName: 'kb-music', errorCode: 'ACTIVITY_BACKEND_INCOMPATIBLE' });
      assert.equal(state.runtime.server.hocuspocus.documents.has('kb-music'), false);
    }
  });
}


for (const field of ['user_id', 'kb_id', 'foreign-kb']) {
  test(`activity capture protocol rejects queued mutations with invalid verified ${field}`, { timeout: 5_000 }, async (t) => {
    const invalid = { ...verifiedAlice };
    if (field === 'foreign-kb') invalid.kb_id = 'another-immutable-kb';
    else delete invalid[field];
    const state = activityProtocolRuntime(t, [1, 2, 3], async (token, documentName) => {
      assert.equal(documentName, 'kb-music');
      assert.ok(token === 'kb-token' || token === 'incomplete-token');
      return token === 'incomplete-token' ? invalid : { ...verifiedAlice };
    });
    const startup = await state.startup();
    assert.equal(startup.status, 200);
    const marker = `invalid-verified-${field}`;
    const result = await queueActivityProtocolWrite(state, startup.body.room_generation, {
      graph: '3', activity: String(ACTIVITY_CAPTURE_FORMAT), token: 'incomplete-token', marker,
    });
    assert.equal(result.verdict, 'AUTHENTICATION_FAILED');
    assert.equal(result.document.getMap('entities').has(marker), false);
    assert.deepEqual(captureDocumentChanges(result.document).changes.inputs, []);
  });
}

for (const row of [
  { label: 'missing lifecycle projection capability', activity: undefined },
  { label: 'legacy label-only projection capability', activity: 2 },
  { label: 'legacy lifecycle-only projection capability', activity: 3 },
]) {
  test(`lifecycle startup rejects ${row.label} despite semantic-three support`, { timeout: 5_000 }, async (t) => {
    const state = activityProtocolRuntime(t, [1, 2, 3]);
    state.setBackendActivityFormat(row.activity);
    const response = await state.startup();
    assert.equal(response.status, 409);
    assert.equal(response.body.errorCode, 'ACTIVITY_BACKEND_INCOMPATIBLE');
    assert.equal(state.runtime.server.hocuspocus.documents.has('kb-music'), false);
  });
}
