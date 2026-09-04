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
    logInfo: overrides.logInfo,
    logError: overrides.logError,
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

test('every startup probe reports its outcome and duration, and a rejected one reports why', async (t) => {
  const info = [];
  const errors = [];
  let backendFails = true;
  const control = await mountControl(t, {
    logInfo: (line) => info.push(line),
    logError: (line) => errors.push(line),
    backendClient: {
      async inspectStartup() {
        if (backendFails) {
          throw new Error('Backend request failed (GET /internal/knowledgebases/music/startup-status): HTTP 503');
        }
        return { has_graph_data: true };
      },
      async persistGraph() {},
    },
  });

  const rejected = await control.request('/startup-status/kb-music', {
    headers: { Authorization: 'Bearer kb-token' },
  });
  assert.equal(rejected.status, 503);
  const failureLine = errors.find((line) => line.includes('kb-music'));
  assert.ok(failureLine, 'a probe answered with 503 must say why in the log');
  assert.match(failureLine, /STRUCTURED_SYNC_UNAVAILABLE/);
  assert.match(failureLine, /HTTP 503/);
  assert.match(failureLine, /backend=\d+ms/);

  backendFails = false;
  const accepted = await control.request('/startup-status/kb-music', {
    headers: { Authorization: 'Bearer kb-token' },
  });
  assert.equal(accepted.status, 200);
  const successLine = info.find((line) => line.includes('kb-music'));
  assert.ok(successLine, 'a probe that succeeds must still be measurable in the log');
  assert.match(successLine, /loadState=loaded/);
  assert.match(successLine, /verify=\d+ms/);
  assert.match(successLine, /backend=\d+ms/);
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
