import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as Y from 'yjs';
import { Connection, MessageType } from '@hocuspocus/server';
import { createEncoder, toUint8Array, writeVarString, writeVarUint, writeVarUint8Array } from 'lib0/encoding';
import { createRuntime } from '../src/runtime.js';
import { captureDocumentChanges } from '../src/extensions/typedb-sync.js';
import { readGraphRecord, setGraphField, setGraphPosition } from '../src/graph-records.js';
import { createBindingV2__EXPERIMENTAL } from '@lexical/yjs';
import { createHeadlessWikiEditor } from '../src/lexical/editor-config.js';
import { markdownToYDoc, yDocToMarkdown } from '../src/lexical/wiki-serializer.js';
import { createJournalFake } from './journal-fake.js';
import { graphSchema as schema, entityRecord } from './graph-fixtures.js';

function frame(type, payload) {
  const encoder = createEncoder();
  writeVarString(encoder, 'kb-music');
  writeVarUint(encoder, type);
  if (type === MessageType.Stateless) writeVarString(encoder, JSON.stringify(payload));
  else { writeVarUint(encoder, 2); writeVarUint8Array(encoder, payload); }
  return toUint8Array(encoder);
}

async function setup(options = {}) {
  const backendClient = {
    async fetchConceptTemplates() { return schema; },
    async fetchGraph() { return options.graph ?? { concepts: [], arrows: [] }; },
    async inspectStartup() {
      return { status: 'ok', has_graph_database: true, has_graph_data: Boolean(options.graph?.concepts?.length), supported_semantic_formats: [1, 2] };
    },
  };
  const journal = createJournalFake(backendClient, options);
  let control;
  const runtime = createRuntime({
    backendClient, journalCoordinator: journal, roomIdleMaxWarmDocuments: 2,
    serviceToken: 'service-token', verifyToken: options.verifyToken ?? (async () => ({
      user_id: '1f50f919-6ef8-4673-b20e-21b92e311271', kb_id: 'kb-id',
      username: 'alice', kb_slug: 'music', schema_name: 'music', team_id: 'team-a', is_admin_context: false,
    })),
    httpServerFactory: (handler) => { control = handler; return { listening: false }; },
  });
  runtime.setReady();
  async function request(url, body) {
    let status;
    let result;
    const payload = Buffer.from(JSON.stringify(body ?? {}));
    await control({ url, method: body ? 'POST' : 'GET', headers: { authorization: url.startsWith('/maintenance') ? 'Bearer service-token' : 'Bearer kb-token' },
      async *[Symbol.asyncIterator]() { if (body) yield payload; },
    }, { writeHead(value) { status = value; }, end(value) { result = JSON.parse(value); } });
    return { status, result };
  }
  const startup = await request('/startup-status/kb-music');
  const generation = startup.result.room_generation;
  const instance = runtime.server.hocuspocus;
  const document = instance.documents.get('kb-music');
  const context = await runtime.server.configuration.onAuthenticate({ token: 'kb-token', documentName: 'kb-music',
    connectionConfig: {}, requestParameters: new URLSearchParams({ roomGeneration: generation, graphRecordFormat: '2', activityCaptureFormat: '1',
      ...(options.activityCaptureFormat ? { activityCaptureFormat: options.activityCaptureFormat } : {}) }), socketId: 'socket' });
  const connection = new Connection({ readyState: 1, send() {}, close() {} }, new Request('http://localhost/kb-music'), document, 'socket', context);
  const replies = [];
  connection.sendStateless = (payload) => replies.push(JSON.parse(payload));
  await runtime.server.configuration.connected({ context, documentName: 'kb-music', instance, socketId: 'socket', connection });
  return { runtime, journal, document, connection, replies, generation, request };
}

async function nextTurn() { await new Promise((resolve) => setImmediate(resolve)); }

test('ordered WebSocket barrier captures prior updates including deletion without waiting for later edits', async () => {
  let release;
  const blocked = new Promise((resolve) => { release = resolve; });
  const state = await setup({ accept: () => blocked });
  const client = new Y.Doc();
  client.getMap('entities').set('one', entityRecord({ concept_uuid: 'one', label: 'Captured' }));
  state.connection.handleMessage(frame(MessageType.Sync, Y.encodeStateAsUpdate(client)));
  state.connection.handleMessage(frame(MessageType.Stateless, { type: 'accept', request_id: 'first', room_generation: state.generation }));
  client.getMap('entities').delete('one');
  state.connection.handleMessage(frame(MessageType.Sync, Y.encodeStateAsUpdate(client)));
  await state.connection.waitForPendingMessages();
  assert.equal(state.document.getMap('entities').has('one'), false);
  assert.deepEqual(state.replies, []);
  release();
  await state.document.__acceptPromise;
  await nextTurn();
  assert.equal(state.journal.batches[0].changes.concepts[0].label, 'Captured');
  assert.equal(state.replies[0].status, 'ok');
  assert.equal(state.replies[0].request_id, 'first');
  assert.equal(state.replies[0].room_generation, state.generation);
  state.connection.handleMessage(frame(MessageType.Stateless, { type: 'accept', request_id: 'delete', room_generation: state.generation }));
  await state.connection.waitForPendingMessages();
  await state.document.__acceptPromise;
  await nextTurn();
  assert.deepEqual(state.journal.batches[1].changes.deleted_concepts, ['one']);
  state.connection.close();
  client.destroy();
  await state.runtime.close();
});

test('stateless acceptance rejects unauthenticated and stale-generation callers without journal work', async () => {
  const state = await setup();
  const hook = state.runtime.server.configuration.onStateless;
  await hook({ document: state.document, documentName: 'kb-music', connection: state.connection, context: {},
    payload: JSON.stringify({ type: 'accept', request_id: 'unauthorized', room_generation: state.generation }) });
  await hook({ document: state.document, documentName: 'kb-music', connection: state.connection,
    payload: JSON.stringify({ type: 'accept', request_id: 'stale', room_generation: 'B'.repeat(32) }) });
  assert.equal(state.replies[0].errorCode, 'AUTHENTICATION_FAILED');
  assert.equal(state.replies[1].errorCode, 'ROOM_GENERATION_CHANGED');
  assert.deepEqual(state.journal.batches, []);
  state.connection.close();
  await state.runtime.close();
});

test('projection status remains distinct from durable journal acceptance', async () => {
  const state = await setup();
  state.document.getMap('entities').set('one', entityRecord({ concept_uuid: 'one', label: 'Accepted' }));
  await state.runtime.server.configuration.onStateless({ document: state.document, documentName: 'kb-music', connection: state.connection,
    payload: JSON.stringify({ type: 'accept', request_id: 'accept', room_generation: state.generation }) });
  await state.runtime.server.configuration.onStateless({ document: state.document, documentName: 'kb-music', connection: state.connection,
    payload: JSON.stringify({ type: 'projection-status', request_id: 'status', room_generation: state.generation }) });
  assert.equal(state.replies[0].accepted_sequence, 1);
  assert.equal(state.replies[0].applied_sequence, 0);
  assert.equal(state.replies[1].type, 'projection-status');
  assert.equal(state.replies[1].applied_sequence, 0);
  state.connection.close();
  await state.runtime.close();
});

test('maintenance accepts loaded changes before granting exclusive ownership and invalidates generation', async () => {
  const state = await setup();
  state.document.getMap('entities').set('one', entityRecord({ concept_uuid: 'one', label: 'Before reset' }));
  const acquired = await state.request('/maintenance/kb-music/acquire', { kb_id: 'kb-id', ownership_id: 'owner' });
  assert.equal(acquired.status, 200);
  assert.equal(acquired.result.ownership_id, 'owner');
  assert.equal(state.journal.batches[0].changes.concepts[0].label, 'Before reset');
  assert.equal(state.runtime.server.hocuspocus.documents.has('kb-music'), false);
  const blocked = await state.request('/startup-status/kb-music');
  assert.equal(blocked.status, 503);
  assert.equal((await state.request('/maintenance/kb-music/release', { kb_id: 'kb-id', ownership_id: 'owner' })).status, 200);
  const reopened = await state.request('/startup-status/kb-music');
  assert.notEqual(reopened.result.room_generation, state.generation);
  state.connection.close();
  await state.runtime.close();
});

test('maintenance cancellation waits for an in-flight capture and never reopens the outgoing generation', async () => {
  const captured = Promise.withResolvers();
  const unblock = Promise.withResolvers();
  const state = await setup({ accept: async () => { captured.resolve(); await unblock.promise; } });
  state.document.getMap('entities').set('one', entityRecord({ concept_uuid: 'one', label: 'Pending' }));
  const acquisition = state.request('/maintenance/kb-music/acquire', { kb_id: 'kb-id', ownership_id: 'cancel-owner' });
  await captured.promise;
  const inventoryWhileCapturing = await state.request('/maintenance');
  const cancellation = state.request('/maintenance/kb-music/release', { kb_id: 'kb-id', ownership_id: 'cancel-owner' });
  await nextTurn();
  assert.equal((await state.request('/startup-status/kb-music')).status, 503);
  unblock.resolve();
  assert.equal((await acquisition).status, 200);
  assert.equal((await cancellation).status, 200);
  const reopened = await state.request('/startup-status/kb-music');
  assert.equal(reopened.status, 200);
  assert.notEqual(reopened.result.room_generation, state.generation);
  assert.deepEqual(await state.journal.leases(), []);
  state.connection.close();
  await state.runtime.close();
  assert.deepEqual(inventoryWhileCapturing.result.leases, [{ ownership_id: 'cancel-owner', kb_id: 'kb-id', slug: 'music' }]);
});


test('authenticated interleaved actions retain exact before values before one coalesced acceptance', { timeout: 5_000 }, async (t) => {
  const conceptId = '2d6c7c1d-3fd4-4d65-87ec-c3cf11021270';
  const kbId = '08c99e60-4aa7-411a-b362-7e3fdfb71270';
  const aliceId = '1f50f919-6ef8-4673-b20e-21b92e311271';
  const bobId = 'b737b10e-cb07-43ef-9a32-a644f1bc1272';
  const auth = {
    'kb-token': { user_id: aliceId, kb_id: kbId, username: 'Alex Morgan', schema_name: 'music', kb_slug: 'music',
      team_id: 'ce11d96d-ff85-4f74-b849-e94667021270', is_admin_context: false },
    'bob-token': { user_id: bobId, kb_id: kbId, username: 'Alex Morgan', schema_name: 'music', kb_slug: 'music',
      team_id: 'ce11d96d-ff85-4f74-b849-e94667021270', is_admin_context: false },
  };
  const state = await setup({
    activityCaptureFormat: '1',
    graph: {
      concepts: [{ concept_uuid: conceptId, type_name: 'person', label: 'Miles Davis', description: 'Trumpeter.', position_x: 12, position_y: 34 }],
      arrows: [], checkpoint: { kb_id: kbId, data_epoch: 'a6de67fd-5692-4459-8941-76a76a021270', applied_sequence: 0, applied_batch_id: null },
    },
    verifyToken: async (token, documentName) => {
      assert.equal(documentName, 'kb-music');
      assert.ok(Object.hasOwn(auth, token));
      return { ...auth[token] };
    },
  });
  const clients = [];
  const connections = [state.connection];
  t.after(async () => {
    for (const connection of connections) connection.close();
    for (const client of clients) client.destroy();
    await state.runtime.close();
  });
  const instance = state.runtime.server.hocuspocus;
  const bobContext = await state.runtime.server.configuration.onAuthenticate({
    token: 'bob-token', documentName: 'kb-music', connectionConfig: {}, socketId: 'bob-socket',
    requestParameters: new URLSearchParams({ roomGeneration: state.generation, graphRecordFormat: '2', activityCaptureFormat: '1' }),
  });
  const bob = new Connection({ readyState: 1, send() {}, close() {} }, new Request('http://localhost/kb-music'), state.document, 'bob-socket', bobContext);
  connections.push(bob);
  await state.runtime.server.configuration.connected({ context: bobContext, documentName: 'kb-music', instance, socketId: 'bob-socket', connection: bob });
  const aliceClient = new Y.Doc();
  const bobClient = new Y.Doc();
  clients.push(aliceClient, bobClient);
  Y.applyUpdate(aliceClient, Y.encodeStateAsUpdate(state.document));
  const initial = readGraphRecord(aliceClient.getMap('entities').get(conceptId));
  assert.equal(initial.label, 'Miles Davis');
  assert.deepEqual([initial.position_x, initial.position_y], [12, 34]);

  let vector = Y.encodeStateVector(aliceClient);
  assert.equal(setGraphPosition(aliceClient.getMap('entities').get(conceptId), { x: 22, y: 34 }), true);
  state.connection.handleMessage(frame(MessageType.Sync, Y.encodeStateAsUpdate(aliceClient, vector)));
  await state.connection.waitForPendingMessages();

  Y.applyUpdate(bobClient, Y.encodeStateAsUpdate(state.document));
  vector = Y.encodeStateVector(bobClient);
  assert.equal(setGraphField(bobClient.getMap('entities').get(conceptId), 'label', 'Miles renamed', schema), true);
  bob.handleMessage(frame(MessageType.Sync, Y.encodeStateAsUpdate(bobClient, vector)));
  await bob.waitForPendingMessages();

  Y.applyUpdate(aliceClient, Y.encodeStateAsUpdate(state.document));
  vector = Y.encodeStateVector(aliceClient);
  assert.equal(setGraphPosition(aliceClient.getMap('entities').get(conceptId), { x: 37, y: 34 }), true);
  state.connection.handleMessage(frame(MessageType.Sync, Y.encodeStateAsUpdate(aliceClient, vector)));
  await state.connection.waitForPendingMessages();
  const final = readGraphRecord(state.document.getMap('entities').get(conceptId));
  assert.equal(final.concept_uuid, conceptId);
  assert.equal(final.label, 'Miles renamed');
  assert.deepEqual([final.position_x, final.position_y], [37, 34]);

  const frozen = captureDocumentChanges(state.document);
  const acceptance = Promise.withResolvers();
  state.connection.sendStateless = (payload) => {
    const reply = JSON.parse(payload);
    state.replies.push(reply);
    if (reply.request_id === 'capture-three-actions') acceptance.resolve(reply);
  };
  state.connection.handleMessage(frame(MessageType.Stateless, {
    type: 'accept', request_id: 'capture-three-actions', room_generation: state.generation,
  }));
  await state.connection.waitForPendingMessages();
  const receipt = await acceptance.promise;
  assert.equal(receipt.status, 'ok');
  assert.equal(receipt.accepted_sequence, 1);
  assert.equal(state.journal.batches.length, 1);
  const captured = state.journal.batches[0].changes;
  assert.deepEqual(captured.concepts, [{ concept_uuid: conceptId, label: 'Miles renamed', position_x: 37, position_y: 34 }]);
  assert.ok(Array.isArray(captured.actions), 'accepted semantic input must contain captured actions');
  assert.deepEqual(captured.actions, frozen.changes.actions);
  assert.ok(Object.isFrozen(frozen.changes.actions));
  const actions = captured.actions;
  assert.equal(actions.length, 3);
  assert.deepEqual(actions.map((action) => ({
    actor_id: action.actor.user_id, actor_name: action.actor.name,
    command_kind: action.command_kind, target_ids: action.target_ids, changes: action.changes,
  })), [
    { actor_id: aliceId, actor_name: 'Alex Morgan', command_kind: 'move', target_ids: [conceptId],
      changes: [{ object_id: conceptId, object_kind: 'concept', label: 'Miles Davis', property: 'position', before: { x: 12, y: 34 }, after: { x: 22, y: 34 } }] },
    { actor_id: bobId, actor_name: 'Alex Morgan', command_kind: 'set-field', target_ids: [conceptId],
      changes: [{ object_id: conceptId, object_kind: 'concept', label: 'Miles Davis', property: 'label', before: 'Miles Davis', after: 'Miles renamed' }] },
    { actor_id: aliceId, actor_name: 'Alex Morgan', command_kind: 'move', target_ids: [conceptId],
      changes: [{ object_id: conceptId, object_kind: 'concept', label: 'Miles renamed', property: 'position', before: { x: 22, y: 34 }, after: { x: 37, y: 34 } }] },
  ]);
  assert.deepEqual(actions.map((action) => action.action_ordinal), [1, 2, 3]);
  assert.equal(new Set(actions.map((action) => action.capture_id)).size, 1);
  assert.equal(new Set(actions.map((action) => action.action_id)).size, 3);
  const commandIds = new Set(actions.map((action) => action.command_id));
  assert.equal(commandIds.size, 3);
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  for (const action of actions) {
    assert.match(action.action_id, uuid);
    assert.match(action.command_id, uuid);
    assert.match(action.capture_id, uuid);
    assert.equal(commandIds.has(action.action_id), false);
    assert.notEqual(action.action_id, captured.batch_id);
    assert.ok(Number.isFinite(Date.parse(action.occurred_at)));
    assert.deepEqual(Object.keys(action.actor).sort(), ['avatar', 'name', 'user_id']);
  }
  assert.equal(JSON.stringify(actions).includes('kb-token'), false);
  assert.equal(JSON.stringify(actions).includes('bob-token'), false);
});


async function remoteWikiCaptureFixture(t, wikiContent = '') {
  const conceptId = '2d6c7c1d-3fd4-4d65-87ec-c3cf11021270';
  const kbId = '08c99e60-4aa7-411a-b362-7e3fdfb71270';
  const aliceId = '1f50f919-6ef8-4673-b20e-21b92e311271';
  const bobId = 'b737b10e-cb07-43ef-9a32-a644f1bc1272';
  const appendGate = Promise.withResolvers();
  const state = await setup({
    activityCaptureFormat: '1', accept: () => appendGate.promise,
    graph: {
      concepts: [{ concept_uuid: conceptId, type_name: 'person', label: 'Miles Davis', description: 'Trumpeter.',
        position_x: 12, position_y: 34, wiki_content: wikiContent }], arrows: [],
      checkpoint: { kb_id: kbId, data_epoch: 'a6de67fd-5692-4459-8941-76a76a021270', applied_sequence: 0, applied_batch_id: null },
    },
    verifyToken: async (token) => {
      assert.ok(token === 'kb-token' || token === 'bob-token');
      return { user_id: token === 'kb-token' ? aliceId : bobId, kb_id: kbId, username: 'Alex Morgan',
        kb_slug: 'music', schema_name: 'music', team_id: 'ce11d96d-ff85-4f74-b849-e94667021270', is_admin_context: false };
    },
  });
  const clients = [];
  let bob;
  t.after(async () => {
    appendGate.resolve();
    bob?.close();
    state.connection.close();
    for (const client of clients) client.destroy();
    await state.runtime.close();
  });
  const instance = state.runtime.server.hocuspocus;
  const context = await state.runtime.server.configuration.onAuthenticate({
    token: 'bob-token', documentName: 'kb-music', connectionConfig: {}, socketId: 'wiki-bob',
    requestParameters: new URLSearchParams({ roomGeneration: state.generation, graphRecordFormat: '2', activityCaptureFormat: '1' }),
  });
  bob = new Connection({ readyState: 1, send() {}, close() {} }, new Request('http://localhost/kb-music'), state.document, 'wiki-bob', context);
  await state.runtime.server.configuration.connected({ context, documentName: 'kb-music', instance, socketId: 'wiki-bob', connection: bob });
  const aliceClient = new Y.Doc();
  const bobClient = new Y.Doc();
  clients.push(aliceClient, bobClient);
  Y.applyUpdate(aliceClient, Y.encodeStateAsUpdate(state.document));
  Y.applyUpdate(bobClient, Y.encodeStateAsUpdate(state.document));
  const rootName = `wiki-root-${conceptId}`;
  const binding = createBindingV2__EXPERIMENTAL(
    createHeadlessWikiEditor(), rootName, bobClient, new Map([[rootName, bobClient]]), { rootName },
  );
  const send = async (connection, update) => {
    connection.handleMessage(frame(MessageType.Sync, update));
    await connection.waitForPendingMessages();
  };
  const move = async (x) => {
    Y.applyUpdate(aliceClient, Y.encodeStateAsUpdate(state.document));
    const vector = Y.encodeStateVector(aliceClient);
    assert.equal(setGraphPosition(aliceClient.getMap('entities').get(conceptId), { x, y: 34 }), true);
    await send(state.connection, Y.encodeStateAsUpdate(aliceClient, vector));
  };
  const write = async (markdown, origin = binding) => {
    Y.applyUpdate(bobClient, Y.encodeStateAsUpdate(state.document));
    const vector = Y.encodeStateVector(bobClient);
    const origins = [];
    const observeOrigin = (transaction) => origins.push(transaction.origin);
    bobClient.on('afterTransaction', observeOrigin);
    try { bobClient.transact(() => markdownToYDoc(markdown, bobClient, rootName), origin); }
    finally { bobClient.off('afterTransaction', observeOrigin); }
    assert.equal(origins.length, 1);
    assert.equal(origins[0], origin);
    assert.equal(yDocToMarkdown(bobClient, rootName), markdown);
    const update = Y.encodeStateAsUpdate(bobClient, vector);
    await send(bob, update);
    assert.equal(yDocToMarkdown(state.document, rootName), markdown);
    return update;
  };
  const accept = async (requestId) => {
    const completed = Promise.withResolvers();
    state.connection.sendStateless = (payload) => {
      const reply = JSON.parse(payload);
      if (reply.request_id === requestId) completed.resolve(reply);
    };
    state.connection.handleMessage(frame(MessageType.Stateless, { type: 'accept', request_id: requestId, room_generation: state.generation }));
    await state.connection.waitForPendingMessages();
    appendGate.resolve();
    assert.equal((await completed.promise).status, 'ok');
    return state.journal.batches.at(-1).changes;
  };
  return { ...state, conceptId, aliceId, bobId, rootName, bob, bobClient, binding, move, write, send, accept };
}

const wikiFingerprint = (text) => ({ sha256: createHash('sha256').update(text).digest('hex') });

test('remote wiki boundary capture preserves authenticated writing and clearing between coalesced movements', { timeout: 5_000 }, async (t) => {
  const state = await remoteWikiCaptureFixture(t, 'A stored biography.');
  await state.move(22);
  await state.write('A shared biography.');
  assert.deepEqual(captureDocumentChanges(state.document).changes.wikis, [{ concept_uuid: state.conceptId, wiki_content: 'A shared biography.' }]);
  await state.move(37);
  await state.write('');
  const captured = await state.accept('accept-wiki-boundaries');
  assert.deepEqual(captured.concepts, [{ concept_uuid: state.conceptId, position_x: 37, position_y: 34 }]);
  assert.deepEqual(captured.wikis, [{ concept_uuid: state.conceptId, wiki_content: '' }]);
  assert.deepEqual(captured.actions.map((action) => action.command_kind), ['move', 'wiki-edit', 'move', 'wiki-edit']);
  assert.deepEqual(captured.actions.map((action) => action.actor.user_id), [state.aliceId, state.bobId, state.aliceId, state.bobId]);
  assert.deepEqual(captured.actions.map((action) => action.action_ordinal), [1, 2, 3, 4]);
  assert.equal(new Set(captured.actions.map((action) => action.capture_id)).size, 1);
  assert.equal(new Set(captured.actions.map((action) => action.action_id)).size, 4);
  assert.equal(new Set(captured.actions.map((action) => action.command_id)).size, 4);
  const written = captured.actions[1];
  const cleared = captured.actions[3];
  assert.deepEqual(written.target_ids, [state.conceptId]);
  assert.deepEqual(cleared.target_ids, [state.conceptId]);
  assert.deepEqual(written.changes, [{ object_id: state.conceptId, object_kind: 'wiki', label: 'Miles Davis', property: 'content',
    before: wikiFingerprint('A stored biography.'), after: wikiFingerprint('A shared biography.') }]);
  assert.deepEqual(cleared.changes, [{ object_id: state.conceptId, object_kind: 'wiki', label: 'Miles Davis', property: 'content',
    before: wikiFingerprint('A shared biography.'), after: wikiFingerprint('') }]);
  assert.deepEqual(captured.actions[0].changes[0].before, { x: 12, y: 34 });
  assert.deepEqual(captured.actions[0].changes[0].after, { x: 22, y: 34 });
  assert.deepEqual(captured.actions[2].changes[0].before, { x: 22, y: 34 });
  assert.deepEqual(captured.actions[2].changes[0].after, { x: 37, y: 34 });
  const actionText = JSON.stringify(captured.actions);
  assert.equal(actionText.includes('A stored biography.'), false);
  assert.equal(actionText.includes('A shared biography.'), false);
});

test('remote wiki boundary capture excludes prefill registration viewing echoes and derived flags while advancing its root baseline', { timeout: 5_000 }, async (t) => {
  const state = await remoteWikiCaptureFixture(t);
  await state.move(22);
  const original = captureDocumentChanges(state.document).changes.actions[0];
  const bootstrap = await state.write('# Biography template', 'typedb:hydrate');
  const vector = Y.encodeStateVector(state.bobClient);
  state.bobClient.getMap('wikis').set(state.conceptId, 'registered');
  await state.send(state.bob, Y.encodeStateAsUpdate(state.bobClient, vector));
  const viewingVector = Y.encodeStateVector(state.bobClient);
  assert.equal(yDocToMarkdown(state.bobClient, state.rootName), '# Biography template');
  await state.send(state.bob, Y.encodeStateAsUpdate(state.bobClient, viewingVector));
  await state.send(state.bob, bootstrap);
  await state.move(37);
  const beforeWriting = captureDocumentChanges(state.document).changes.actions;
  assert.deepEqual(beforeWriting.map((action) => action.command_kind), ['move', 'move']);
  assert.deepEqual(beforeWriting.map((action) => action.actor.user_id), [state.aliceId, state.aliceId]);
  assert.deepEqual(beforeWriting.map((action) => action.action_ordinal), [1, 2]);
  assert.deepEqual(beforeWriting[0], original);
  const entity = state.document.getMap('entities').get(state.conceptId);
  assert.equal(entity.get('has_wiki'), false);
  const derived = Promise.withResolvers();
  const observer = (event) => {
    if (event.keysChanged.has('has_wiki') && entity.get('has_wiki') === true) derived.resolve();
  };
  entity.observe(observer);
  t.after(() => entity.unobserve(observer));
  await state.write('A real biography.');
  await derived.promise;
  assert.equal(entity.get('has_wiki'), true);
  const captured = await state.accept('accept-prefill-and-writing');
  assert.deepEqual(captured.concepts, [{ concept_uuid: state.conceptId, position_x: 37, position_y: 34 }]);
  assert.deepEqual(captured.wikis, [{ concept_uuid: state.conceptId, wiki_content: 'A real biography.' }]);
  assert.deepEqual(captured.actions.map((action) => action.command_kind), ['move', 'move', 'wiki-edit']);
  assert.deepEqual(captured.actions.map((action) => action.action_ordinal), [1, 2, 3]);
  assert.deepEqual(captured.actions.slice(0, 2), beforeWriting);
  const contribution = captured.actions[2];
  assert.equal(contribution.actor.user_id, state.bobId);
  assert.equal(contribution.actor.name, 'Alex Morgan');
  assert.deepEqual(contribution.changes, [{ object_id: state.conceptId, object_kind: 'wiki', label: 'Miles Davis', property: 'content',
    before: wikiFingerprint('# Biography template'), after: wikiFingerprint('A real biography.') }]);
  assert.equal(JSON.stringify(captured.actions).includes('A real biography.'), false);
});


async function wrappedGraphCommandFixture(t, verifyToken) {
  const appendGate = Promise.withResolvers();
  const appendStarted = Promise.withResolvers();
  const conceptId = '2d6c7c1d-3fd4-4d65-87ec-c3cf11021270';
  const unchangedId = '8e7b41f6-20e6-4053-8655-f9fe96b21270';
  const state = await setup({
    activityCaptureFormat: '1', verifyToken,
    accept: () => { appendStarted.resolve(); return appendGate.promise; },
    graph: {
      concepts: [
        { concept_uuid: conceptId, type_name: 'person', label: 'Miles Davis', description: 'Trumpeter.', position_x: 12, position_y: 34 },
        { concept_uuid: unchangedId, type_name: 'person', label: 'Nina Simone', description: 'Vocalist.', position_x: 100, position_y: 134 },
      ], arrows: [],
      checkpoint: { kb_id: 'kb-id', data_epoch: 'a6de67fd-5692-4459-8941-76a76a021270', applied_sequence: 0, applied_batch_id: null },
    },
  });
  const client = new Y.Doc();
  Y.applyUpdate(client, Y.encodeStateAsUpdate(state.document));
  const connections = [state.connection];
  const clients = [client];
  t.after(async () => {
    appendGate.resolve();
    for (const connection of connections) connection.close();
    for (const document of clients) document.destroy();
    await state.runtime.close();
  });
  const send = async (command, connection = state.connection) => {
    const response = Promise.withResolvers();
    connection.sendStateless = (payload) => response.resolve(JSON.parse(payload));
    connection.handleMessage(frame(MessageType.Stateless, command));
    await connection.waitForPendingMessages();
    return await response.promise;
  };
  return { ...state, client, conceptId, unchangedId, send, appendGate, appendStarted, connections, clients };
}


test('wrapped graph command preserves original selection and command identity without claiming durable acceptance', { timeout: 5_000 }, async (t) => {
  const state = await wrappedGraphCommandFixture(t);
  const unchanged = readGraphRecord(state.document.getMap('entities').get(state.unchangedId));
  const vector = Y.encodeStateVector(state.client);
  assert.equal(setGraphPosition(state.client.getMap('entities').get(state.conceptId), { x: 22, y: 34 }), true);
  const command = {
    type: 'changes-command', request_id: 'move-original-selection', room_generation: state.generation,
    command_id: '270450c1-53c3-4845-9ef3-918a0c021270', command_kind: 'move',
    target_ids: [state.unchangedId, state.conceptId],
    update: Buffer.from(Y.encodeStateAsUpdate(state.client, vector)).toString('base64'),
  };
  const expectedResponse = {
    type: 'changes-command-result', request_id: 'move-original-selection', room_generation: state.generation,
    command_id: '270450c1-53c3-4845-9ef3-918a0c021270', status: 'ok',
  };
  assert.deepEqual(await state.send(command), expectedResponse);
  const current = readGraphRecord(state.document.getMap('entities').get(state.conceptId));
  assert.equal(current.label, 'Miles Davis');
  assert.deepEqual([current.position_x, current.position_y], [22, 34]);
  assert.deepEqual(readGraphRecord(state.document.getMap('entities').get(state.unchangedId)), unchanged);
  const first = captureDocumentChanges(state.document);
  assert.equal(first.revision, 1);
  assert.deepEqual(first.changes.concepts, [{ concept_uuid: state.conceptId, position_x: 22, position_y: 34 }]);
  const [action] = first.changes.actions;
  assert.equal(first.changes.actions.length, 1);
  assert.equal(action.command_id, command.command_id);
  assert.notEqual(action.action_id, command.command_id);
  assert.equal(action.command_kind, 'move');
  assert.deepEqual(action.target_ids, [state.conceptId, state.unchangedId].sort());
  assert.equal(action.actor.user_id, '1f50f919-6ef8-4673-b20e-21b92e311271');
  assert.equal(action.actor.name, 'alice');
  assert.deepEqual(action.changes, [{ object_id: state.conceptId, object_kind: 'concept', label: 'Miles Davis', property: 'position',
    before: { x: 12, y: 34 }, after: { x: 22, y: 34 } }]);
  assert.deepEqual(state.journal.batches, []);

  assert.deepEqual(await state.send(command), expectedResponse);
  const replayed = captureDocumentChanges(state.document);
  assert.equal(replayed.revision, first.revision);
  assert.deepEqual(replayed.changes.actions, first.changes.actions);
  assert.deepEqual(replayed.changes.concepts, first.changes.concepts);
  assert.deepEqual(state.journal.batches, []);
});


test('wrapped graph causal dependency rejects incomplete commands before mutation and permits exact retry', { timeout: 5_000 }, async (t) => {
  const state = await wrappedGraphCommandFixture(t);
  const before = readGraphRecord(state.document.getMap('entities').get(state.conceptId));
  const initial = Y.encodeStateVector(state.client);
  const root = `wiki-root-${state.conceptId}`;
  state.client.getMap('wikis').set(state.conceptId, 'registered');
  markdownToYDoc('A causal wiki predecessor.', state.client, root);
  const predecessor = Y.encodeStateAsUpdate(state.client, initial);
  const afterWiki = Y.encodeStateVector(state.client);
  assert.equal(setGraphPosition(state.client.getMap('entities').get(state.conceptId), { x: 22, y: 34 }), true);
  const command = {
    type: 'changes-command', request_id: 'missing-causal-prefix', room_generation: state.generation,
    command_id: '245f5d9c-c481-4fd0-a327-79246a481270', command_kind: 'move',
    target_ids: [state.conceptId],
    update: Buffer.from(Y.encodeStateAsUpdate(state.client, afterWiki)).toString('base64'),
  };
  const rejected = await state.send(command);
  assert.equal(rejected.status, 'error', 'A dependent command is not processed until its causal predecessor exists');
  assert.deepEqual(readGraphRecord(state.document.getMap('entities').get(state.conceptId)), before);
  assert.deepEqual(captureDocumentChanges(state.document).changes.actions, []);
  assert.deepEqual(state.journal.batches, []);

  state.connection.handleMessage(frame(MessageType.Sync, predecessor));
  await state.connection.waitForPendingMessages();
  const retried = await state.send(command);
  assert.equal(retried.status, 'ok');
  const current = readGraphRecord(state.document.getMap('entities').get(state.conceptId));
  assert.deepEqual([current.position_x, current.position_y], [22, 34]);
  assert.equal(yDocToMarkdown(state.document, root), 'A causal wiki predecessor.');
  const captured = captureDocumentChanges(state.document).changes;
  const movement = captured.actions.at(-1);
  assert.equal(movement.command_id, command.command_id);
  assert.equal(movement.command_kind, 'move');
  assert.deepEqual(movement.changes, [{
    object_id: state.conceptId, object_kind: 'concept', label: 'Miles Davis', property: 'position',
    before: { x: 12, y: 34 }, after: { x: 22, y: 34 },
  }]);
});


test('wrapped graph command rejects client-claimed actors without applying their update', { timeout: 5_000 }, async (t) => {
  const state = await wrappedGraphCommandFixture(t);
  const before = readGraphRecord(state.document.getMap('entities').get(state.conceptId));
  const vector = Y.encodeStateVector(state.client);
  assert.equal(setGraphPosition(state.client.getMap('entities').get(state.conceptId), { x: 99, y: 88 }), true);
  const command = {
    type: 'changes-command', request_id: 'forged-actor', room_generation: state.generation,
    command_id: '970fcb37-b5db-4949-9471-6a29d4021270', command_kind: 'move', target_ids: [state.conceptId],
    update: Buffer.from(Y.encodeStateAsUpdate(state.client, vector)).toString('base64'),
    actor: { user_id: 'b737b10e-cb07-43ef-9a32-a644f1bc1272', name: 'Claimed actor', avatar: { initials: 'Cl', color: '#FF6B6B' } },
  };
  assert.deepEqual(await state.send(command), {
    type: 'changes-command-result', request_id: 'forged-actor', room_generation: state.generation,
    command_id: command.command_id, status: 'error', errorCode: 'INVALID_REQUEST',
  });
  assert.deepEqual(readGraphRecord(state.document.getMap('entities').get(state.conceptId)), before);
  const captured = captureDocumentChanges(state.document);
  assert.equal(captured.revision, 0);
  assert.deepEqual(captured.changes.actions, []);
  assert.deepEqual(captured.changes.concepts, []);
});


test('wrapped graph command accepts a supported text edit above the old control-frame size limit', { timeout: 5_000 }, async (t) => {
  const state = await wrappedGraphCommandFixture(t);
  const description = `Saved performance notes: ${'saxophone phrase '.repeat(2_000)}`;
  const vector = Y.encodeStateVector(state.client);
  assert.equal(setGraphField(state.client.getMap('entities').get(state.conceptId), 'description', description, schema), true);
  const command = {
    type: 'changes-command', request_id: 'large-description', room_generation: state.generation,
    command_id: '66dc4a7a-a4b7-424f-8075-886f8a021270', command_kind: 'set-field', target_ids: [state.conceptId],
    update: Buffer.from(Y.encodeStateAsUpdate(state.client, vector)).toString('base64'),
  };
  assert.ok(Buffer.byteLength(JSON.stringify(command), 'utf8') > 16_384);
  assert.deepEqual(await state.send(command), {
    type: 'changes-command-result', request_id: 'large-description', room_generation: state.generation,
    command_id: command.command_id, status: 'ok',
  });
  const current = readGraphRecord(state.document.getMap('entities').get(state.conceptId));
  assert.equal(current.description, description);
  assert.equal(current.label, 'Miles Davis');
  assert.deepEqual([current.position_x, current.position_y], [12, 34]);
  const captured = captureDocumentChanges(state.document).changes;
  assert.deepEqual(captured.concepts, [{ concept_uuid: state.conceptId, description }]);
  const [action] = captured.actions;
  assert.equal(captured.actions.length, 1);
  assert.equal(action.command_id, command.command_id);
  assert.equal(action.command_kind, 'set-field');
  assert.equal(action.actor.user_id, '1f50f919-6ef8-4673-b20e-21b92e311271');
  assert.deepEqual(action.target_ids, [state.conceptId]);
  assert.deepEqual(action.changes, [{ object_id: state.conceptId, object_kind: 'concept', label: 'Miles Davis', property: 'description',
    before: 'Trumpeter.', after: description }]);
  assert.deepEqual(state.journal.batches, []);
});


async function capturedDescriptorFollowup(t, mutateAlice, targetIds) {
  const aliceId = '1f50f919-6ef8-4673-b20e-21b92e311271';
  const bobId = 'b737b10e-cb07-43ef-9a32-a644f1cb1272';
  const state = await wrappedGraphCommandFixture(t, async (token) => {
    assert.ok(token === 'kb-token' || token === 'bob-token');
    return {
      user_id: token === 'bob-token' ? bobId : aliceId, kb_id: 'kb-id',
      username: token === 'bob-token' ? 'Bob Jansen' : 'Alice Vermeer',
      kb_slug: 'music', schema_name: 'music', team_id: 'team-a', is_admin_context: false,
    };
  });
  const unchanged = readGraphRecord(state.document.getMap('entities').get(state.unchangedId));
  const vector = Y.encodeStateVector(state.client);
  assert.equal(mutateAlice(state), true);
  const aliceCommand = {
    type: 'changes-command', request_id: 'descriptor-alice', room_generation: state.generation,
    command_id: 'af64e9f1-50a8-4ee0-8c7f-34789b411270', command_kind: 'move', target_ids: targetIds,
    update: Buffer.from(Y.encodeStateAsUpdate(state.client, vector)).toString('base64'),
  };
  assert.deepEqual(await state.send(aliceCommand), {
    type: 'changes-command-result', request_id: aliceCommand.request_id, room_generation: state.generation,
    command_id: aliceCommand.command_id, status: 'ok',
  });
  const firstAcceptance = state.send({ type: 'accept', request_id: 'descriptor-accept-alice', room_generation: state.generation });
  await state.appendStarted.promise;

  const context = await state.runtime.server.configuration.onAuthenticate({
    token: 'bob-token', documentName: 'kb-music', connectionConfig: {}, socketId: 'descriptor-bob',
    requestParameters: new URLSearchParams({ roomGeneration: state.generation, graphRecordFormat: '2', activityCaptureFormat: '1' }),
  });
  const bob = new Connection({ readyState: 1, send() {}, close() {} }, new Request('http://localhost/kb-music'), state.document, 'descriptor-bob', context);
  state.connections.push(bob);
  await state.runtime.server.configuration.connected({ context, documentName: 'kb-music', instance: state.runtime.server.hocuspocus, socketId: 'descriptor-bob', connection: bob });
  const bobClient = new Y.Doc();
  state.clients.push(bobClient);
  Y.applyUpdate(bobClient, Y.encodeStateAsUpdate(state.document));
  const bobVector = Y.encodeStateVector(bobClient);
  assert.equal(setGraphPosition(bobClient.getMap('entities').get(state.conceptId), { x: 37, y: 25 }), true);
  const bobCommand = {
    type: 'changes-command', request_id: 'descriptor-bob', room_generation: state.generation,
    command_id: '19c923b7-a993-4612-8a54-9507ad501270', command_kind: 'move',
    target_ids: [state.conceptId, state.unchangedId],
    update: Buffer.from(Y.encodeStateAsUpdate(bobClient, bobVector)).toString('base64'),
  };
  assert.deepEqual(await state.send(bobCommand, bob), {
    type: 'changes-command-result', request_id: bobCommand.request_id, room_generation: state.generation,
    command_id: bobCommand.command_id, status: 'ok',
  });
  state.appendGate.resolve();
  const firstReceipt = await firstAcceptance;
  const secondReceipt = await state.send({ type: 'accept', request_id: 'descriptor-accept-bob', room_generation: state.generation }, bob);
  assert.equal(firstReceipt.status, 'ok');
  assert.equal(secondReceipt.status, 'ok');
  assert.ok(secondReceipt.accepted_sequence > firstReceipt.accepted_sequence);
  for (const batch of state.journal.batches) assert.equal(batch.changes.format_version, 2);
  const actions = [...new Map(state.journal.batches.flatMap(({ changes }) => changes.actions).map((action) => [action.action_id, action])).values()];
  assert.ok(actions.length >= 2);
  assert.deepEqual(actions.map((action) => action.action_ordinal), actions.map((_action, index) => index + 1));
  const bobAction = actions[actions.length - 1];
  for (const action of actions.slice(0, -1)) {
    assert.equal(action.command_id, aliceCommand.command_id);
    assert.equal(action.actor.user_id, aliceId);
    assert.equal(action.capture_id, bobAction.capture_id);
  }
  assert.equal(new Set(actions.map((action) => action.action_id)).size, actions.length);
  assert.equal(bobAction.command_id, bobCommand.command_id);
  assert.equal(bobAction.actor.user_id, bobId);
  assert.deepEqual(readGraphRecord(state.document.getMap('entities').get(state.unchangedId)), unchanged);
  assert.deepEqual(captureDocumentChanges(state.document).changes.actions, []);
  const final = readGraphRecord(state.document.getMap('entities').get(state.conceptId));
  assert.deepEqual([final.position_x, final.position_y], [37, 25]);
  return { state, actions, final };
}


test('wrapped graph descriptor coherence canonicalizes label intent before later Bob capture', { timeout: 5_000 }, async (t) => {
  const { state, actions, final } = await capturedDescriptorFollowup(t,
    (fixture) => setGraphField(fixture.client.getMap('entities').get(fixture.conceptId), 'label', 'Miles Davis after Alice', schema),
    ['2d6c7c1d-3fd4-4d65-87ec-c3cf11021270', '8e7b41f6-20e6-4053-8655-f9fe96b21270']);
  assert.deepEqual(actions, [{
    ...actions[0], command_kind: 'set-field', target_ids: [state.conceptId, state.unchangedId].sort(),
    actor: { user_id: '1f50f919-6ef8-4673-b20e-21b92e311271', name: 'Alice Vermeer', avatar: { initials: 'Al', color: '#14B8A6' } },
    changes: [{ object_id: state.conceptId, object_kind: 'concept', label: 'Miles Davis', property: 'label', before: 'Miles Davis', after: 'Miles Davis after Alice' }],
  }, {
    ...actions[1], command_kind: 'move', target_ids: [state.conceptId, state.unchangedId].sort(),
    actor: { user_id: 'b737b10e-cb07-43ef-9a32-a644f1cb1272', name: 'Bob Jansen', avatar: { initials: 'Bo', color: '#14B8A6' } },
    changes: [{ object_id: state.conceptId, object_kind: 'concept', label: 'Miles Davis after Alice', property: 'position', before: { x: 12, y: 34 }, after: { x: 37, y: 25 } }],
  }]);
  assert.equal(final.label, 'Miles Davis after Alice');
});


test('wrapped graph descriptor coherence repairs omitted actual targets before later Bob capture', { timeout: 5_000 }, async (t) => {
  const { state, actions, final } = await capturedDescriptorFollowup(t,
    (fixture) => setGraphPosition(fixture.client.getMap('entities').get(fixture.conceptId), { x: 22, y: 34 }),
    ['8e7b41f6-20e6-4053-8655-f9fe96b21270']);
  assert.deepEqual(actions, [{
    ...actions[0], command_kind: 'move', target_ids: [state.conceptId],
    actor: { user_id: '1f50f919-6ef8-4673-b20e-21b92e311271', name: 'Alice Vermeer', avatar: { initials: 'Al', color: '#14B8A6' } },
    changes: [{ object_id: state.conceptId, object_kind: 'concept', label: 'Miles Davis', property: 'position', before: { x: 12, y: 34 }, after: { x: 22, y: 34 } }],
  }, {
    ...actions[1], command_kind: 'move', target_ids: [state.conceptId, state.unchangedId].sort(),
    actor: { user_id: 'b737b10e-cb07-43ef-9a32-a644f1cb1272', name: 'Bob Jansen', avatar: { initials: 'Bo', color: '#14B8A6' } },
    changes: [{ object_id: state.conceptId, object_kind: 'concept', label: 'Miles Davis', property: 'position', before: { x: 22, y: 34 }, after: { x: 37, y: 25 } }],
  }]);
  assert.equal(final.label, 'Miles Davis');
});


test('wrapped graph descriptor compound preserves atomic position and label effects as projectable actions', { timeout: 5_000 }, async (t) => {
  const { state, actions, final } = await capturedDescriptorFollowup(t, (fixture) => {
    let accepted = false;
    fixture.client.transact(() => {
      const record = fixture.client.getMap('entities').get(fixture.conceptId);
      accepted = setGraphPosition(record, { x: 22, y: 34 })
        && setGraphField(record, 'label', 'Miles Davis after Alice', schema);
    });
    return accepted;
  }, ['2d6c7c1d-3fd4-4d65-87ec-c3cf11021270', '8e7b41f6-20e6-4053-8655-f9fe96b21270']);
  assert.deepEqual(actions, [{
    ...actions[0], action_ordinal: 1, command_kind: 'move', target_ids: [state.conceptId, state.unchangedId].sort(),
    actor: { user_id: '1f50f919-6ef8-4673-b20e-21b92e311271', name: 'Alice Vermeer', avatar: { initials: 'Al', color: '#14B8A6' } },
    changes: [{ object_id: state.conceptId, object_kind: 'concept', label: 'Miles Davis', property: 'position', before: { x: 12, y: 34 }, after: { x: 22, y: 34 } }],
  }, {
    ...actions[1], action_ordinal: 2, command_id: actions[0].command_id, command_kind: 'set-field',
    occurred_at: actions[0].occurred_at, target_ids: [state.conceptId, state.unchangedId].sort(),
    actor: { user_id: '1f50f919-6ef8-4673-b20e-21b92e311271', name: 'Alice Vermeer', avatar: { initials: 'Al', color: '#14B8A6' } },
    changes: [{ object_id: state.conceptId, object_kind: 'concept', label: 'Miles Davis', property: 'label', before: 'Miles Davis', after: 'Miles Davis after Alice' }],
  }, {
    ...actions[actions.length - 1], action_ordinal: 3, command_kind: 'move', target_ids: [state.conceptId, state.unchangedId].sort(),
    actor: { user_id: 'b737b10e-cb07-43ef-9a32-a644f1cb1272', name: 'Bob Jansen', avatar: { initials: 'Bo', color: '#14B8A6' } },
    changes: [{ object_id: state.conceptId, object_kind: 'concept', label: 'Miles Davis after Alice', property: 'position', before: { x: 22, y: 34 }, after: { x: 37, y: 25 } }],
  }]);
  assert.equal(final.label, 'Miles Davis after Alice');
});
