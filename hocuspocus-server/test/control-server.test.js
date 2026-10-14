import http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { createControlRequestHandler } from '../src/control-server.js';

async function mountControl(t, overrides = {}) {
  const documents = overrides.documents ?? new Map();
  const state = { ready: overrides.ready ?? true };
  const backendClient = overrides.backendClient ?? {
    async inspectStartup() { return { has_graph_data: true }; },
    async persistGraph() {},
    async persistWiki() {},
  };
  const verifyToken = overrides.verifyToken ?? (async (token) => {
    if (token !== 'kb-token') {
      throw new Error('invalid room credential');
    }
    return { kb_slug: 'music' };
  });
  const handler = createControlRequestHandler({
    documents,
    isReady: () => state.ready,
    serviceToken: 'service-token',
    backendClient,
    persistDocumentSnapshot: overrides.persistDocumentSnapshot,
    flushDeadlineMs: overrides.flushDeadlineMs,
    verifyToken,
    fetchTemplates: async () => new Map(),
    waitForStoreQuiescence: overrides.waitForStoreQuiescence,
    roomRecords: overrides.roomRecords,
    confirmationDeadlineMs: overrides.confirmationDeadlineMs,
    confirmationMinIntervalMs: overrides.confirmationMinIntervalMs,
    confirmationBodyLimitBytes: overrides.confirmationBodyLimitBytes,
    confirmationStateVectorLimitBytes: overrides.confirmationStateVectorLimitBytes,
  });
  const server = http.createServer(handler);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  }));
  const address = server.address();
  return {
    documents,
    state,
    handler,
    request(path, options) {
      return fetch(`http://127.0.0.1:${address.port}${path}`, options);
    },
  };
}

function servicePost(headers = {}, body) {
  return {
    method: 'POST',
    headers: {
      Authorization: 'Bearer service-token',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
}

function roomPost(body, token = 'kb-token') {
  return {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  };
}

test('control server implements CORS and readiness health statuses', async (t) => {
  const control = await mountControl(t, { ready: false });
  const options = await control.request('/anything', { method: 'OPTIONS' });
  assert.equal(options.status, 204);
  assert.equal(options.headers.get('access-control-allow-headers'), 'Authorization, Content-Type');

  const starting = await control.request('/health');
  assert.equal(starting.status, 503);
  assert.equal((await starting.json()).errorCode, 'WS_LISTENER_NOT_READY');

  control.state.ready = true;
  const ready = await control.request('/health');
  assert.equal(ready.status, 200);
  assert.deepEqual(await ready.json(), { status: 'ok' });
});

test('startup status accepts only a verified KB-entry credential and maps backend failure to 503', async (t) => {
  let backendFails = true;
  const control = await mountControl(t, {
    backendClient: {
      async inspectStartup(kbSlug) {
        assert.equal(kbSlug, 'music');
        if (backendFails) throw new Error('backend unavailable');
        return { has_graph_data: true };
      },
      async persistGraph() {},
    },
  });

  const missing = await control.request('/startup-status/kb-music');
  assert.equal(missing.status, 401);
  const serviceCredential = await control.request('/startup-status/kb-music', {
    headers: { Authorization: 'Bearer service-token' },
  });
  assert.equal(serviceCredential.status, 401);
  const unavailable = await control.request('/startup-status/kb-music', {
    headers: { Authorization: 'Bearer kb-token' },
  });
  assert.equal(unavailable.status, 503);

  backendFails = false;
  const loaded = await control.request('/startup-status/kb-music', {
    headers: { Authorization: 'Bearer kb-token' },
  });
  assert.equal(loaded.status, 200);
  assert.equal((await loaded.json()).loadState, 'loaded');
});

test('protected controls reject missing, wrong, and KB-entry bearers before document lookup', async (t) => {
  const control = await mountControl(t);
  for (const authorization of [undefined, 'Bearer wrong', 'Bearer kb-token']) {
    const response = await control.request('/flush/kb-missing', {
      method: 'POST',
      headers: authorization ? { Authorization: authorization } : {},
    });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: 'Service authentication is required' });
  }

  const authenticated = await control.request('/flush/kb-missing', servicePost());
  assert.equal(authenticated.status, 404);
  assert.equal((await authenticated.json()).error, 'Document not found');
});

test('flush persists the loaded document and returns deterministic counts', async (t) => {
  const document = new Y.Doc();
  document.getMap('entities').set('concept-1', { concept_uuid: 'concept-1', label: 'Alice' });
  document.getArray('entityIds').push(['concept-1']);
  document.getMap('edges').set('arrow-1', {
    arrow_uuid: 'arrow-1',
    source_concept_uuid: 'concept-1',
    target_concept_uuid: 'concept-2',
  });
  let persisted;
  const control = await mountControl(t, {
    documents: new Map([['kb-music', document]]),
    backendClient: {
      async inspectStartup() { return { has_graph_data: true }; },
      async persistGraph(kbSlug, graph) { persisted = { kbSlug, graph }; },
    },
  });
  const expectedStateVector = Buffer.from(Y.encodeStateVector(document)).toString('base64');

  const response = await control.request('/flush/kb-music?waitFor=Alice', servicePost());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: 'ok',
    entities: 1,
    arrows: 1,
    wikis: 0,
    state_vector: expectedStateVector,
  });
  assert.equal(persisted.kbSlug, 'music');
  assert.equal(persisted.graph.concepts[0].concept_uuid, 'concept-1');
  document.destroy();
});

test('flush maps persistence failures to 500', async (t) => {
  const document = new Y.Doc();
  const control = await mountControl(t, {
    documents: new Map([['kb-music', document]]),
    backendClient: {
      async inspectStartup() { return {}; },
      async persistGraph() { throw new Error('store failed'); },
    },
  });

  const response = await control.request('/flush/kb-music', servicePost());
  assert.equal(response.status, 500);
  assert.match((await response.json()).error, /store failed/);
  document.destroy();
});

test('flush returns DOCUMENT_NOT_SYNCED when the expected vector never arrives', async (t) => {
  const document = new Y.Doc();
  const callerDocument = new Y.Doc();
  callerDocument.getMap('entities').set('missing', { concept_uuid: 'missing' });
  const expectedStateVector = Buffer.from(Y.encodeStateVector(callerDocument)).toString('base64');
  const control = await mountControl(t, {
    documents: new Map([['kb-music', document]]),
    flushDeadlineMs: 30,
  });

  const response = await control.request(
    '/flush/kb-music',
    servicePost({}, { expected_state_vector: expectedStateVector }),
  );

  assert.equal(response.status, 409);
  assert.equal((await response.json()).errorCode, 'DOCUMENT_NOT_SYNCED');
  callerDocument.destroy();
  document.destroy();
});

test('flush repeats persistence when the document changes during a snapshot', async (t) => {
  const document = new Y.Doc();
  document.getMap('entities').set('one', { concept_uuid: 'one', label: 'One' });
  document.getArray('entityIds').push(['one']);
  let calls = 0;
  const control = await mountControl(t, {
    documents: new Map([['kb-music', document]]),
    persistDocumentSnapshot: async (_documentName, currentDocument) => {
      calls += 1;
      if (calls === 1) {
        currentDocument.getMap('entities').set('two', { concept_uuid: 'two', label: 'Two' });
        currentDocument.getArray('entityIds').push(['two']);
      }
      return {
        entities: currentDocument.getMap('entities').size,
        arrows: currentDocument.getMap('edges').size,
        wikis: currentDocument.getMap('wikis').size,
      };
    },
  });

  const response = await control.request('/flush/kb-music', servicePost());
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.equal(calls, 2);
  assert.equal(payload.entities, 2);
  assert.equal(payload.state_vector, Buffer.from(Y.encodeStateVector(document)).toString('base64'));
  document.destroy();
});

test('unload waits for a final store scheduled during document destruction', async () => {
  let releaseFinalStore;
  let signalDestroyed;
  let responseFinished = false;
  const destroyed = new Promise((resolve) => { signalDestroyed = resolve; });
  const document = {
    __storePromise: Promise.resolve(),
    destroy() {
      this.__storePromise = new Promise((resolve) => { releaseFinalStore = resolve; });
      signalDestroyed();
    },
  };
  const documents = new Map([['kb-music', document]]);
  const handler = createControlRequestHandler({
    documents,
    isReady: () => true,
    serviceToken: 'service-token',
    backendClient: { async inspectStartup() {}, async persistGraph() {} },
    verifyToken: async () => ({}),
    fetchTemplates: async () => new Map(),
  });
  let status;
  let body;
  const unload = handler(
    { url: '/unload/kb-music', method: 'POST', headers: { authorization: 'Bearer service-token' } },
    {
      writeHead(nextStatus) { status = nextStatus; },
      end(payload) {
        body = JSON.parse(payload);
        responseFinished = true;
      },
    },
  );

  await destroyed;
  await new Promise((resolve) => setImmediate(resolve));
  const returnedBeforeFinalStore = responseFinished;
  releaseFinalStore();
  await unload;

  assert.equal(returnedBeforeFinalStore, false);
  assert.equal(documents.has('kb-music'), false);
  assert.equal(status, 200);
  assert.equal(body.unloaded, true);
});

test('test-unload-all waits for extension stores after the documents map is empty', async () => {
  let releaseBarrier;
  let signalBarrierEntered;
  let responseFinished = false;
  const barrierEntered = new Promise((resolve) => { signalBarrierEntered = resolve; });
  const handler = createControlRequestHandler({
    documents: new Map(),
    isReady: () => true,
    serviceToken: 'service-token',
    backendClient: { async inspectStartup() {}, async persistGraph() {} },
    verifyToken: async () => ({}),
    fetchTemplates: async () => new Map(),
    async waitForStoreQuiescence(documentName) {
      assert.equal(documentName, undefined);
      signalBarrierEntered();
      await new Promise((resolve) => { releaseBarrier = resolve; });
    },
  });
  let status;
  let body;
  const unload = handler(
    { url: '/test-unload-all', method: 'POST', headers: { authorization: 'Bearer service-token' } },
    {
      writeHead(nextStatus) { status = nextStatus; },
      end(payload) {
        body = JSON.parse(payload);
        responseFinished = true;
      },
    },
  );

  await barrierEntered;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(responseFinished, false);
  releaseBarrier();
  await unload;
  assert.equal(status, 200);
  assert.equal(body.unloaded, 0);
});

test('absent-room unload still waits for the named store barrier', async () => {
  let releaseBarrier;
  let signalBarrierEntered;
  const barrierEntered = new Promise((resolve) => { signalBarrierEntered = resolve; });
  const handler = createControlRequestHandler({
    documents: new Map(),
    isReady: () => true,
    serviceToken: 'service-token',
    backendClient: { async inspectStartup() {}, async persistGraph() {} },
    verifyToken: async () => ({}),
    fetchTemplates: async () => new Map(),
    async waitForStoreQuiescence(documentName) {
      assert.equal(documentName, 'kb-music');
      signalBarrierEntered();
      await new Promise((resolve) => { releaseBarrier = resolve; });
    },
  });
  let responseFinished = false;
  const unload = handler(
    { url: '/unload/kb-music', method: 'POST', headers: { authorization: 'Bearer service-token' } },
    {
      writeHead() {},
      end() { responseFinished = true; },
    },
  );

  await barrierEntered;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(responseFinished, false);
  releaseBarrier();
  await unload;
  assert.equal(responseFinished, true);
});

function mountUnloadForRoom({ evictRoom } = {}) {
  const documents = new Map([['kb-music', { destroy() {} }]]);
  const handler = createControlRequestHandler({
    documents,
    isReady: () => true,
    serviceToken: 'service-token',
    backendClient: { async inspectStartup() {}, async persistGraph() {} },
    verifyToken: async () => ({}),
    fetchTemplates: async () => new Map(),
    evictRoom,
    roomRecords: new Map([['kb-music', {}]]),
  });
  return async () => {
    let status;
    let body;
    await handler(
      { url: '/unload/kb-music', method: 'POST', headers: { authorization: 'Bearer service-token' } },
      {
        writeHead(nextStatus) { status = nextStatus; },
        end(payload) { body = JSON.parse(payload); },
      },
    );
    return { status, body };
  };
}

test('unload of a room that stays busy answers 409 ROOM_ACTIVE, not a server error', async () => {
  const unload = mountUnloadForRoom({ evictRoom: async () => false });

  const { status, body } = await unload();

  assert.equal(status, 409);
  assert.equal(body.errorCode, 'ROOM_ACTIVE');
});

function mountTestReset({ allowTestReset = true } = {}) {
  const documents = new Map([
    ['kb-worker-0', { destroy() {} }],
    ['kb-worker-1', { destroy() {} }],
  ]);
  const persisted = [];
  const evicted = [];
  const handler = createControlRequestHandler({
    documents,
    isReady: () => true,
    serviceToken: 'service-token',
    backendClient: {
      async inspectStartup() {},
      async persistGraph(kbSlug, graph) { persisted.push({ kbSlug, graph }); },
    },
    verifyToken: async () => ({}),
    fetchTemplates: async () => new Map(),
    evictRoom: async (documentName, options) => {
      evicted.push({ documentName, persisted: !options.skipPersistence });
      documents.delete(documentName);
      return true;
    },
    roomRecords: new Map([['kb-worker-0', {}], ['kb-worker-1', {}]]),
    allowTestReset,
  });
  const request = async (url) => {
    let status;
    await handler(
      { url, method: 'POST', headers: { authorization: 'Bearer service-token' } },
      { writeHead(nextStatus) { status = nextStatus; }, end() {} },
    );
    return status;
  };
  return { documents, persisted, evicted, request };
}

test('test-reset discards one room without saving it and empties only that knowledgebase', async () => {
  const control = mountTestReset();

  assert.equal(await control.request('/test-reset/kb-worker-0'), 200);

  assert.deepEqual(control.evicted, [{ documentName: 'kb-worker-0', persisted: false }]);
  assert.deepEqual(control.persisted, [
    { kbSlug: 'worker-0', graph: { concepts: [], arrows: [] } },
  ]);
  assert.equal(control.documents.has('kb-worker-1'), true);
});

test('test-reset is not routable unless the test reset flag is enabled', async () => {
  const control = mountTestReset({ allowTestReset: false });

  assert.equal(await control.request('/test-reset/kb-worker-0'), 404);
  assert.deepEqual(control.persisted, []);
  assert.equal(control.documents.has('kb-worker-0'), true);
});

test('test-unload-all unloads every room and removed or unknown routes stay 404', async (t) => {
  const documents = new Map([
    ['kb-one', { destroy() {} }],
    ['kb-two', { destroy() {} }],
  ]);
  const control = await mountControl(t, { documents });

  const unloadAll = await control.request('/test-unload-all', servicePost());
  assert.equal(unloadAll.status, 200);
  assert.equal((await unloadAll.json()).unloaded, 2);
  assert.equal(documents.size, 0);

  let laterDestroyed = false;
  documents.set('kb-broken', { destroy() { throw new Error('destroy failed'); } });
  documents.set('kb-later', { destroy() { laterDestroyed = true; } });
  const broken = await control.request('/test-unload-all', servicePost());
  assert.equal(broken.status, 500);
  assert.equal(laterDestroyed, true);
  assert.equal(documents.size, 0);

  for (const path of ['/mutate/kb-music', '/reload-from-backend/kb-music', '/unknown']) {
    const response = await control.request(path, servicePost());
    assert.equal(response.status, 404);
  }
});

test('confirmation authenticates the room and confirms one exact stable document projection', async (t) => {
  const document = new Y.Doc();
  document.getMap('entities').set('concept-1', { concept_uuid: 'concept-1', label: 'Alice' });
  const generation = 'A'.repeat(32);
  const roomRecords = new Map([['kb-music', {
    generation,
    document,
    state: 'warm',
    protectedOperations: 0,
    confirmationInFlight: false,
    lastConfirmationStartedAt: null,
  }]]);
  const expectedStateVector = Buffer.from(Y.encodeStateVector(document)).toString('base64');
  const control = await mountControl(t, {
    documents: new Map([['kb-music', document]]),
    roomRecords,
    confirmationMinIntervalMs: 0,
    persistDocumentSnapshot: async () => ({
      entities: 1,
      arrows: 0,
      wikis: 0,
      persisted_at: '2026-09-06T12:00:00.000Z',
    }),
  });

  const unauthenticated = await control.request(
    '/confirm-persistence/kb-music',
    roomPost({ expected_room_generation: generation, expected_state_vector: expectedStateVector }, 'wrong'),
  );
  assert.equal(unauthenticated.status, 401);
  assert.equal((await unauthenticated.json()).errorCode, 'AUTHENTICATION_FAILED');

  const response = await control.request(
    '/confirm-persistence/kb-music',
    roomPost({ expected_room_generation: generation, expected_state_vector: expectedStateVector }),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: 'ok',
    confirmed_state_vector: expectedStateVector,
    persisted_at: '2026-09-06T12:00:00.000Z',
  });
  assert.equal(roomRecords.get('kb-music').protectedOperations, 0);
  document.destroy();
});

test('confirmation rejects invalid vectors, exact-document changes, and concurrent requests safely', async (t) => {
  const document = new Y.Doc();
  const generation = 'A'.repeat(32);
  const record = {
    generation,
    document,
    state: 'warm',
    protectedOperations: 0,
    confirmationInFlight: false,
    lastConfirmationStartedAt: null,
  };
  let releasePersistence;
  const persistenceBlocked = new Promise((resolve) => { releasePersistence = resolve; });
  let signalPersistenceEntered;
  const persistenceEntered = new Promise((resolve) => { signalPersistenceEntered = resolve; });
  const control = await mountControl(t, {
    documents: new Map([['kb-music', document]]),
    roomRecords: new Map([['kb-music', record]]),
    confirmationMinIntervalMs: 0,
    persistDocumentSnapshot: async () => {
      signalPersistenceEntered();
      await persistenceBlocked;
      return { persisted_at: '2026-09-06T12:00:00.000Z' };
    },
  });

  const invalid = await control.request(
    '/confirm-persistence/kb-music',
    roomPost({ expected_room_generation: generation, expected_state_vector: 'not base64!' }),
  );
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).errorCode, 'INVALID_REQUEST');

  const expectedStateVector = Buffer.from(Y.encodeStateVector(document)).toString('base64');
  const first = control.request(
    '/confirm-persistence/kb-music',
    roomPost({ expected_room_generation: generation, expected_state_vector: expectedStateVector }),
  );
  await persistenceEntered;
  const concurrent = await control.request(
    '/confirm-persistence/kb-music',
    roomPost({ expected_room_generation: generation, expected_state_vector: expectedStateVector }),
  );
  assert.equal(concurrent.status, 200);
  assert.deepEqual(await concurrent.json(), { status: 'error', errorCode: 'RATE_LIMITED' });
  releasePersistence();
  assert.equal((await first).status, 200);

  record.document = new Y.Doc();
  const changed = await control.request(
    '/confirm-persistence/kb-music',
    roomPost({ expected_room_generation: generation, expected_state_vector: expectedStateVector }),
  );
  assert.equal(changed.status, 409);
  assert.equal((await changed.json()).errorCode, 'ROOM_GENERATION_CHANGED');
  record.document.destroy();
  document.destroy();
});

test('confirmation reports uncovered state and persistence failure without claiming durability', async (t) => {
  const document = new Y.Doc();
  const callerDocument = new Y.Doc();
  callerDocument.getMap('entities').set('missing', { label: 'Missing' });
  const generation = 'A'.repeat(32);
  const record = {
    generation,
    document,
    state: 'warm',
    protectedOperations: 0,
    confirmationInFlight: false,
    lastConfirmationStartedAt: null,
  };
  const expectedStateVector = Buffer.from(Y.encodeStateVector(callerDocument)).toString('base64');
  const control = await mountControl(t, {
    documents: new Map([['kb-music', document]]),
    roomRecords: new Map([['kb-music', record]]),
    confirmationDeadlineMs: 30,
    confirmationMinIntervalMs: 0,
  });

  const uncovered = await control.request(
    '/confirm-persistence/kb-music',
    roomPost({ expected_room_generation: generation, expected_state_vector: expectedStateVector }),
  );
  assert.equal(uncovered.status, 409);
  assert.equal((await uncovered.json()).errorCode, 'STATE_VECTOR_UNCOVERED');

  record.lastConfirmationStartedAt = null;
  const currentVector = Buffer.from(Y.encodeStateVector(document)).toString('base64');
  const failingControl = await mountControl(t, {
    documents: new Map([['kb-music', document]]),
    roomRecords: new Map([['kb-music', record]]),
    confirmationMinIntervalMs: 0,
    persistDocumentSnapshot: async () => { throw new Error('secret store details'); },
  });
  const failed = await failingControl.request(
    '/confirm-persistence/kb-music',
    roomPost({ expected_room_generation: generation, expected_state_vector: currentVector }),
  );
  assert.equal(failed.status, 500);
  assert.deepEqual(await failed.json(), { errorCode: 'PERSISTENCE_FAILED' });
  callerDocument.destroy();
  document.destroy();
});
