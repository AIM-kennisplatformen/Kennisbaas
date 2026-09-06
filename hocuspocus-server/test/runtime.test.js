import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { Connection, Document } from '@hocuspocus/server';
import { createRuntime, redactRequestHeaders } from '../src/runtime.js';
import { loadAllSeedData, transformSeedData } from '../src/seed-data.js';

function createFakes() {
  const captured = {};
  const hocuspocus = {
    documents: new Map(),
    connectionsCount: 0,
    getConnectionsCount() { return this.connectionsCount; },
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

test('runtime authentication exposes canonical KB context and marks connections writable', async () => {
  const fakes = createFakes();
  const verificationCalls = [];
  const auth = { username: 'alice', kb_slug: 'music', schema_name: 'music' };
  const runtime = createRuntime({
    backendClient: {
      async fetchConceptTemplates() { return { concept_types: [] }; },
      async fetchGraph() { return { concepts: [], arrows: [] }; },
      async persistGraph() {},
      async persistWiki() {},
      async inspectStartup() { return {}; },
    },
    verifyToken: async (token, documentName) => {
      verificationCalls.push({ token, documentName });
      return auth;
    },
    serverFactory: fakes.serverFactory,
    httpServerFactory: fakes.httpServerFactory,
    serviceToken: 'service-token',
  });
  const connectionConfig = { readOnly: true };

  const context = await fakes.captured.options.onAuthenticate({
    token: 'kb-token',
    documentName: 'kb-music',
    connectionConfig,
  });

  assert.equal(connectionConfig.readOnly, false);
  assert.deepEqual(context, {
    user: { name: 'alice', kbSlug: 'music' },
    auth,
  });
  assert.deepEqual(verificationCalls, [{ token: 'kb-token', documentName: 'kb-music' }]);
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
    backendClient: {
      async fetchConceptTemplates() {
        templateLookups += 1;
        return { schema_name: 'music', concept_types: [] };
      },
      async fetchGraph() { return { concepts: [], arrows: [] }; },
      async persistGraph() {},
      async persistWiki() {},
      async inspectStartup() { return {}; },
    },
    verifyToken: async () => ({}),
    seedDataBySchema,
    serverFactory: fakes.serverFactory,
    httpServerFactory: fakes.httpServerFactory,
    serviceToken: 'service-token',
  });

  const authenticatedDocument = new Y.Doc();
  await fakes.captured.options.onLoadDocument({
    documentName: 'kb-music',
    document: authenticatedDocument,
    context: { auth: { schema_name: 'music' } },
  });
  assert.equal(authenticatedDocument.getMap('entities').get('seed-1').label, 'Seed');
  assert.equal(templateLookups, 0);

  const fallbackDocument = new Y.Doc();
  await fakes.captured.options.onLoadDocument({
    documentName: 'kb-other',
    document: fallbackDocument,
    context: {},
  });
  assert.equal(templateLookups, 1);
  assert.equal(fallbackDocument.getMap('entities').get('seed-1').label, 'Seed');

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

test('runtime readiness transitions drive health and close destroys both servers', async () => {
  const fakes = createFakes();
  const runtime = createRuntime({
    backendClient: {
      async fetchConceptTemplates() { return { concept_types: [] }; },
      async fetchGraph() { return { concepts: [], arrows: [] }; },
      async persistGraph() {},
      async persistWiki() {},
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
      backendClient: {
        async fetchConceptTemplates() { return { concept_types: [] }; },
        async fetchGraph() { return { concepts: [], arrows: [] }; },
        async persistGraph() {},
        async persistWiki() {},
        async inspectStartup() { return {}; },
      },
      verifyToken: async () => ({}),
      serverFactory: fakes.serverFactory,
      httpServerFactory: fakes.httpServerFactory,
      serviceToken: 'service-token',
    });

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
      backendClient: {
        async fetchConceptTemplates() { return { concept_types: [] }; },
        async fetchGraph() { return { concepts: [], arrows: [] }; },
        async persistGraph() {},
        async persistWiki() {},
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

test('real v4 core dispatches connected with its registered Document and Connection', async () => {
  const fakes = createFakes();
  const logs = [];
  const previousLog = console.log;
  console.log = (message) => logs.push(message);
  const runtime = createRuntime({
    backendClient: {
      async fetchConceptTemplates() { return { concept_types: [] }; },
      async fetchGraph() { return { concepts: [], arrows: [] }; },
      async persistGraph() {},
      async persistWiki() {},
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

test('runtime retries queued seed wiki content after a failed first store', async () => {
  const fakes = createFakes();
  const persistedWikis = [];
  let wikiAttempts = 0;
  const backendClient = {
    async fetchConceptTemplates() { return { schema_name: 'music', concept_types: [] }; },
    async fetchGraph() { return { concepts: [], arrows: [] }; },
    async persistGraph() {},
    async persistWiki(kbSlug, wikis) {
      wikiAttempts += 1;
      if (wikiAttempts === 1) throw new Error('temporary wiki failure');
      persistedWikis.push({ kbSlug, wikis });
    },
    async inspectStartup() { return {}; },
  };
  const runtime = createRuntime({
    backendClient,
    verifyToken: async () => ({}),
    seedDataBySchema: new Map([['music', {
      entities: [{ concept_uuid: 'seed-1', type_name: 'person', label: 'Seed' }],
      edges: [],
      wikis: [{ concept_uuid: 'seed-1', wiki_content: '# Seed wiki' }],
    }]]),
    serverFactory: fakes.serverFactory,
    httpServerFactory: fakes.httpServerFactory,
    serviceToken: 'service-token',
  });
  const document = new Y.Doc();
  const syncExtension = fakes.captured.options.extensions[0];

  await syncExtension.onLoadDocument({ document, documentName: 'kb-music' });
  await fakes.captured.options.onLoadDocument({
    document,
    documentName: 'kb-music',
    context: { auth: { schema_name: 'music' } },
  });
  // A rejected store leaves the queued seed wiki available for the next v4
  // store attempt instead of reporting persistence success.
  await assert.rejects(
    syncExtension.onStoreDocument({ document, documentName: 'kb-music' }),
    /temporary wiki failure/,
  );
  await syncExtension.onStoreDocument({ document, documentName: 'kb-music' });

  assert.equal(wikiAttempts, 2);
  assert.deepEqual(persistedWikis, [{
    kbSlug: 'music',
    wikis: [{ concept_uuid: 'seed-1', wiki_content: '# Seed wiki' }],
  }]);
  document.destroy();
  await runtime.close();
});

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
      wiki_content: '# Biography',
      position: { x: 10, y: 20 },
    }],
    relationships: [{ id: 2, source_id: 1, target_id: 1, label_forward: 'knows' }],
  };
  const transformed = transformSeedData(source);
  assert.equal(transformed.entities[0].label, 'Alice');
  assert.equal(transformed.entities[0].type_name, 'unidentified_flying_concept');
  assert.equal(transformed.entities[0].position_x, 10);
  assert.equal(transformed.entities[0].position_y, 20);
  assert.equal(transformed.wikis.length, 1);
  assert.equal(transformed.edges[0].source_concept_uuid, transformed.entities[0].concept_uuid);

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hocuspocus-seed-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  fs.writeFileSync(path.join(directory, 'seed.json'), JSON.stringify(source));
  const loaded = loadAllSeedData(directory, { music: 'seed.json' });
  assert.equal(loaded.get('music').entities[0].label, 'Alice');
});

test('an unusable memory log interval falls back to the default instead of polling wildly', async () => {
  const fakes = createFakes();
  const backendClient = {
    async fetchConceptTemplates() { return { concept_types: [] }; },
    async fetchGraph() { return { concepts: [], arrows: [] }; },
    async persistGraph() {},
    async persistWiki() {},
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
