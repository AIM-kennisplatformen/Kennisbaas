import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import * as Y from 'yjs';
import { Connection, MessageType } from '@hocuspocus/server';
import { createEncoder, toUint8Array, writeVarString, writeVarUint, writeVarUint8Array } from 'lib0/encoding';
import { createRuntime } from '../src/runtime.js';
import { captureDocumentChanges } from '../src/extensions/typedb-sync.js';
import { readGraphRecord, replaceGraphType, setGraphField, setGraphPosition } from '../src/graph-records.js';
import { createBindingV2__EXPERIMENTAL } from '@lexical/yjs';
import { createHeadlessWikiEditor } from '../src/lexical/editor-config.js';
import { markdownToYDoc, yDocToMarkdown } from '../src/lexical/wiki-serializer.js';
import { createJournalFake } from './journal-fake.js';
import { graphSchema as schema, entityRecord, edgeRecord } from './graph-fixtures.js';
import { ACTIVITY_CAPTURE_FORMAT } from '../src/room-registry.js';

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
      return { status: 'ok', has_graph_database: true, has_graph_data: Boolean(options.graph?.concepts?.length), supported_semantic_formats: [1, 2, 3], activity_capture_format: ACTIVITY_CAPTURE_FORMAT };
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
    connectionConfig: {}, requestParameters: new URLSearchParams({ roomGeneration: generation, graphRecordFormat: '3', activityCaptureFormat: String(ACTIVITY_CAPTURE_FORMAT),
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
    activityCaptureFormat: String(ACTIVITY_CAPTURE_FORMAT),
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
    requestParameters: new URLSearchParams({ roomGeneration: state.generation, graphRecordFormat: '3', activityCaptureFormat: String(ACTIVITY_CAPTURE_FORMAT) }),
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
  assert.ok(Array.isArray(captured.inputs), 'accepted semantic input must contain captured actions');
  assert.deepEqual(captured.inputs, frozen.changes.inputs);
  assert.ok(Object.isFrozen(frozen.changes.inputs));
  const actions = captured.inputs;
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
  assert.deepEqual(actions.map((action) => action.capture_ordinal), [1, 2, 3]);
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
    activityCaptureFormat: String(ACTIVITY_CAPTURE_FORMAT), accept: () => appendGate.promise,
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
    requestParameters: new URLSearchParams({ roomGeneration: state.generation, graphRecordFormat: '3', activityCaptureFormat: String(ACTIVITY_CAPTURE_FORMAT) }),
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
  assert.deepEqual(captured.inputs.map((action) => action.command_kind), ['move', 'wiki-edit', 'move', 'wiki-edit']);
  assert.deepEqual(captured.inputs.map((action) => action.actor.user_id), [state.aliceId, state.bobId, state.aliceId, state.bobId]);
  assert.deepEqual(captured.inputs.map((action) => action.capture_ordinal), [1, 2, 3, 4]);
  assert.equal(new Set(captured.inputs.map((action) => action.capture_id)).size, 1);
  assert.equal(new Set(captured.inputs.map((action) => action.action_id)).size, 4);
  assert.equal(new Set(captured.inputs.map((action) => action.command_id)).size, 4);
  const written = captured.inputs[1];
  const cleared = captured.inputs[3];
  assert.deepEqual(written.target_ids, [state.conceptId]);
  assert.deepEqual(cleared.target_ids, [state.conceptId]);
  assert.deepEqual(written.changes, [{ object_id: state.conceptId, object_kind: 'wiki', label: 'Miles Davis', property: 'content',
    before: wikiFingerprint('A stored biography.'), after: wikiFingerprint('A shared biography.') }]);
  assert.deepEqual(cleared.changes, [{ object_id: state.conceptId, object_kind: 'wiki', label: 'Miles Davis', property: 'content',
    before: wikiFingerprint('A shared biography.'), after: wikiFingerprint('') }]);
  assert.deepEqual(captured.inputs[0].changes[0].before, { x: 12, y: 34 });
  assert.deepEqual(captured.inputs[0].changes[0].after, { x: 22, y: 34 });
  assert.deepEqual(captured.inputs[2].changes[0].before, { x: 22, y: 34 });
  assert.deepEqual(captured.inputs[2].changes[0].after, { x: 37, y: 34 });
  const actionText = JSON.stringify(captured.inputs);
  assert.equal(actionText.includes('A stored biography.'), false);
  assert.equal(actionText.includes('A shared biography.'), false);
});

test('remote wiki boundary capture excludes prefill registration viewing echoes and derived flags while advancing its root baseline', { timeout: 5_000 }, async (t) => {
  const state = await remoteWikiCaptureFixture(t);
  await state.move(22);
  const original = captureDocumentChanges(state.document).changes.inputs[0];
  const bootstrap = await state.write('# Biography template', 'typedb:hydrate');
  const vector = Y.encodeStateVector(state.bobClient);
  state.bobClient.getMap('wikis').set(state.conceptId, 'registered');
  await state.send(state.bob, Y.encodeStateAsUpdate(state.bobClient, vector));
  const viewingVector = Y.encodeStateVector(state.bobClient);
  assert.equal(yDocToMarkdown(state.bobClient, state.rootName), '# Biography template');
  await state.send(state.bob, Y.encodeStateAsUpdate(state.bobClient, viewingVector));
  await state.send(state.bob, bootstrap);
  await state.move(37);
  const beforeWriting = captureDocumentChanges(state.document).changes.inputs;
  assert.deepEqual(beforeWriting.map((action) => action.command_kind), ['move', 'move']);
  assert.deepEqual(beforeWriting.map((action) => action.actor.user_id), [state.aliceId, state.aliceId]);
  assert.deepEqual(beforeWriting.map((action) => action.capture_ordinal), [1, 2]);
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
  assert.deepEqual(captured.inputs.map((action) => action.command_kind), ['move', 'move', 'wiki-edit']);
  assert.deepEqual(captured.inputs.map((action) => action.capture_ordinal), [1, 2, 3]);
  assert.deepEqual(captured.inputs.slice(0, 2), beforeWriting);
  const contribution = captured.inputs[2];
  assert.equal(contribution.actor.user_id, state.bobId);
  assert.equal(contribution.actor.name, 'Alex Morgan');
  assert.deepEqual(contribution.changes, [{ object_id: state.conceptId, object_kind: 'wiki', label: 'Miles Davis', property: 'content',
    before: wikiFingerprint('# Biography template'), after: wikiFingerprint('A real biography.') }]);
  assert.equal(JSON.stringify(captured.inputs).includes('A real biography.'), false);
});


async function wrappedGraphCommandFixture(t, verifyToken, acceptAppend) {
  const appendGate = Promise.withResolvers();
  const appendStarted = Promise.withResolvers();
  const conceptId = '2d6c7c1d-3fd4-4d65-87ec-c3cf11021270';
  const unchangedId = '8e7b41f6-20e6-4053-8655-f9fe96b21270';
  const state = await setup({
    activityCaptureFormat: String(ACTIVITY_CAPTURE_FORMAT), verifyToken,
    accept: (slug, checkpoint, changes) => {
      appendStarted.resolve();
      return acceptAppend ? acceptAppend(slug, checkpoint, changes) : appendGate.promise;
    },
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
  const [action] = first.changes.inputs;
  assert.equal(first.changes.inputs.length, 1);
  assert.equal(action.command_id, command.command_id);
  assert.notEqual(action.action_id, command.command_id);
  assert.equal(action.command_kind, 'move');
  assert.deepEqual(action.target_ids, [state.conceptId, state.unchangedId].sort());
  assert.equal(action.actor.user_id, '1f50f919-6ef8-4673-b20e-21b92e311271');
  assert.equal(action.actor.name, 'alice');
  assert.deepEqual(action.changes, [
    { object_id: state.conceptId, object_kind: 'concept', label: 'Miles Davis', property: 'position',
      before: { x: 12, y: 34 }, after: { x: 22, y: 34 } },
    { object_id: state.unchangedId, object_kind: 'concept', label: 'Nina Simone', property: 'position',
      before: { x: 100, y: 134 }, after: { x: 100, y: 134 } },
  ]);
  assert.deepEqual(state.journal.batches, []);

  assert.deepEqual(await state.send(command), expectedResponse);
  const replayed = captureDocumentChanges(state.document);
  assert.equal(replayed.revision, first.revision);
  assert.deepEqual(replayed.changes.inputs, first.changes.inputs);
  assert.deepEqual(replayed.changes.concepts, first.changes.concepts);
  assert.deepEqual(state.journal.batches, []);
});

test('wrapped final layout preserves atomic selected positions and independent captured executions', { timeout: 5_000 }, async (t) => {
  const state = await wrappedGraphCommandFixture(t);
  const originalOther = readGraphRecord(state.document.getMap('entities').get(state.unchangedId));
  let vector = Y.encodeStateVector(state.client);
  state.client.transact(() => {
    setGraphPosition(state.client.getMap('entities').get(state.conceptId), { x: 42, y: 24 });
  });
  const layout = {
    type: 'changes-command', request_id: 'final-layout', room_generation: state.generation,
    command_id: '329fd5b4-deb8-471f-b68f-308b05a13101', command_kind: 'layout',
    target_ids: [state.unchangedId, state.conceptId],
    update: Buffer.from(Y.encodeStateAsUpdate(state.client, vector)).toString('base64'),
  };
  assert.equal((await state.send(layout)).status, 'ok');
  const first = captureDocumentChanges(state.document);
  assert.equal(first.changes.inputs.length, 1);
  const [laidOut] = first.changes.inputs;
  assert.equal(laidOut.command_kind, 'layout');
  assert.equal(laidOut.command_id, layout.command_id);
  assert.deepEqual(laidOut.target_ids, [state.conceptId, state.unchangedId].sort());
  assert.deepEqual(laidOut.changes, [
    { object_id: state.conceptId, object_kind: 'concept', label: 'Miles Davis', property: 'position',
      before: { x: 12, y: 34 }, after: { x: 42, y: 24 } },
    { object_id: state.unchangedId, object_kind: 'concept', label: 'Nina Simone', property: 'position',
      before: { x: 100, y: 134 }, after: { x: 100, y: 134 } },
  ]);
  assert.deepEqual(first.changes.concepts, [{ concept_uuid: state.conceptId, position_x: 42, position_y: 24 }]);
  assert.deepEqual(readGraphRecord(state.document.getMap('entities').get(state.unchangedId)), originalOther);
  vector = Y.encodeStateVector(state.client);
  state.client.transact(() => {
    setGraphPosition(state.client.getMap('entities').get(state.conceptId), { x: 47, y: 19 });
    setGraphPosition(state.client.getMap('entities').get(state.unchangedId), { x: 105, y: 129 });
  });
  const moved = { ...layout, request_id: 'selected-drag-after-layout',
    command_id: '329fd5b4-deb8-471f-b68f-308b05a13102', command_kind: 'move',
    update: Buffer.from(Y.encodeStateAsUpdate(state.client, vector)).toString('base64') };
  assert.equal((await state.send(moved)).status, 'ok');
  const accepted = captureDocumentChanges(state.document).changes.inputs;
  assert.equal(accepted.length, 2);
  assert.deepEqual(accepted[0], laidOut);
  assert.deepEqual(accepted.map((action) => action.command_kind), ['layout', 'move']);
  assert.deepEqual(accepted.map((action) => action.command_id), [layout.command_id, moved.command_id]);
  assert.notEqual(accepted[0].action_id, accepted[1].action_id);
  assert.deepEqual(accepted[1].changes.map(({ object_id, before, after }) => ({ object_id, before, after })), [
    { object_id: state.conceptId, before: { x: 42, y: 24 }, after: { x: 47, y: 19 } },
    { object_id: state.unchangedId, before: { x: 100, y: 134 }, after: { x: 105, y: 129 } },
  ]);
  assert.deepEqual(state.journal.batches, []);
});

test('a layout hint cannot relabel mixed or non-position effects as saved layout', { timeout: 5_000 }, async (t) => {
  const state = await wrappedGraphCommandFixture(t);
  const before = readGraphRecord(state.document.getMap('entities').get(state.conceptId));
  const vector = Y.encodeStateVector(state.client);
  state.client.transact(() => {
    setGraphPosition(state.client.getMap('entities').get(state.conceptId), { x: 22, y: 24 });
    setGraphField(state.client.getMap('entities').get(state.conceptId), 'label', 'Actual renamed concept', schema);
  });
  const command = {
    type: 'changes-command', request_id: 'mixed-layout-hint', room_generation: state.generation,
    command_id: '329fd5b4-deb8-471f-b68f-308b05a13103', command_kind: 'layout',
    target_ids: [state.conceptId, state.unchangedId],
    update: Buffer.from(Y.encodeStateAsUpdate(state.client, vector)).toString('base64'),
  };
  assert.equal((await state.send(command)).status, 'ok');
  const captured = captureDocumentChanges(state.document).changes.inputs;
  assert.deepEqual(captured.map((action) => action.command_kind), ['move', 'set-field']);
  assert.deepEqual(captured.map((action) => action.command_id), [command.command_id, command.command_id]);
  assert.notEqual(captured[0].action_id, captured[1].action_id);
  const rename = captured[1].changes;
  assert.deepEqual(rename, [{ object_id: state.conceptId, object_kind: 'concept', label: 'Miles Davis', property: 'label',
    before: 'Miles Davis', after: 'Actual renamed concept' }]);
  assert.deepEqual(readGraphRecord(state.document.getMap('entities').get(state.conceptId)), {
    ...before, label: 'Actual renamed concept', position_x: 22, position_y: 24,
  });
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
  assert.deepEqual(captureDocumentChanges(state.document).changes.inputs, []);
  assert.deepEqual(state.journal.batches, []);

  state.connection.handleMessage(frame(MessageType.Sync, predecessor));
  await state.connection.waitForPendingMessages();
  const retried = await state.send(command);
  assert.equal(retried.status, 'ok');
  const current = readGraphRecord(state.document.getMap('entities').get(state.conceptId));
  assert.deepEqual([current.position_x, current.position_y], [22, 34]);
  assert.equal(yDocToMarkdown(state.document, root), 'A causal wiki predecessor.');
  const captured = captureDocumentChanges(state.document).changes;
  const movement = captured.inputs.at(-1);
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
  assert.deepEqual(captured.changes.inputs, []);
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
  const [action] = captured.inputs;
  assert.equal(captured.inputs.length, 1);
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
    requestParameters: new URLSearchParams({ roomGeneration: state.generation, graphRecordFormat: '3', activityCaptureFormat: String(ACTIVITY_CAPTURE_FORMAT) }),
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
  for (const batch of state.journal.batches) assert.equal(batch.changes.format_version, 3);
  const actions = [...new Map(state.journal.batches.flatMap(({ changes }) => changes.inputs).map((action) => [action.action_id, action])).values()];
  assert.ok(actions.length >= 2);
  assert.deepEqual(actions.map((action) => action.capture_ordinal), actions.map((_action, index) => index + 1));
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
  assert.deepEqual(captureDocumentChanges(state.document).changes.inputs, []);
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
    changes: [
      { object_id: state.conceptId, object_kind: 'concept', label: 'Miles Davis after Alice', property: 'position', before: { x: 12, y: 34 }, after: { x: 37, y: 25 } },
      { object_id: state.unchangedId, object_kind: 'concept', label: 'Nina Simone', property: 'position', before: { x: 100, y: 134 }, after: { x: 100, y: 134 } },
    ],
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
    changes: [
      { object_id: state.conceptId, object_kind: 'concept', label: 'Miles Davis', property: 'position', before: { x: 22, y: 34 }, after: { x: 37, y: 25 } },
      { object_id: state.unchangedId, object_kind: 'concept', label: 'Nina Simone', property: 'position', before: { x: 100, y: 134 }, after: { x: 100, y: 134 } },
    ],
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
    ...actions[0], capture_ordinal: 1, command_kind: 'move', target_ids: [state.conceptId, state.unchangedId].sort(),
    actor: { user_id: '1f50f919-6ef8-4673-b20e-21b92e311271', name: 'Alice Vermeer', avatar: { initials: 'Al', color: '#14B8A6' } },
    changes: [{ object_id: state.conceptId, object_kind: 'concept', label: 'Miles Davis', property: 'position', before: { x: 12, y: 34 }, after: { x: 22, y: 34 } }],
  }, {
    ...actions[1], capture_ordinal: 2, command_id: actions[0].command_id, command_kind: 'set-field',
    occurred_at: actions[0].occurred_at, target_ids: [state.conceptId, state.unchangedId].sort(),
    actor: { user_id: '1f50f919-6ef8-4673-b20e-21b92e311271', name: 'Alice Vermeer', avatar: { initials: 'Al', color: '#14B8A6' } },
    changes: [{ object_id: state.conceptId, object_kind: 'concept', label: 'Miles Davis', property: 'label', before: 'Miles Davis', after: 'Miles Davis after Alice' }],
  }, {
    ...actions[actions.length - 1], capture_ordinal: 3, command_kind: 'move', target_ids: [state.conceptId, state.unchangedId].sort(),
    actor: { user_id: 'b737b10e-cb07-43ef-9a32-a644f1cb1272', name: 'Bob Jansen', avatar: { initials: 'Bo', color: '#14B8A6' } },
    changes: [
      { object_id: state.conceptId, object_kind: 'concept', label: 'Miles Davis after Alice', property: 'position', before: { x: 22, y: 34 }, after: { x: 37, y: 25 } },
      { object_id: state.unchangedId, object_kind: 'concept', label: 'Nina Simone', property: 'position', before: { x: 100, y: 134 }, after: { x: 100, y: 134 } },
    ],
  }]);
  assert.equal(final.label, 'Miles Davis after Alice');
});


test('authenticated label input start update and metadata-only commit', { timeout: 5_000 }, async (t) => {
  const userId = '1f50f919-6ef8-4673-b20e-21b92e311271';
  const actor = { user_id: userId, name: 'Alice Vermeer', avatar: { initials: 'Al', color: '#14B8A6' } };
  const state = await wrappedGraphCommandFixture(t, async () => ({
    user_id: userId, kb_id: 'kb-id', username: 'Alice Vermeer', kb_slug: 'music',
    schema_name: 'music', team_id: 'team-a', is_admin_context: false,
  }));
  const record = state.document.getMap('entities').get(state.conceptId);
  const before = readGraphRecord(record);
  const unchanged = readGraphRecord(state.document.getMap('entities').get(state.unchangedId));
  const initial = captureDocumentChanges(state.document);
  const inputId = '4c530167-3825-4c8a-bc36-f44c25781280';
  const lifecycle = {
    type: 'changes-label-input', room_generation: state.generation, label_input_id: inputId,
    object_kind: 'concept', object_id: state.conceptId, property: 'label',
  };
  assert.deepEqual(await state.send({ ...lifecycle, operation: 'start', request_id: 'label-start' }), {
    type: 'changes-label-input-result', request_id: 'label-start', room_generation: state.generation,
    label_input_id: inputId, status: 'ok',
  });
  const untouched = captureDocumentChanges(state.document);
  assert.equal(untouched.revision, initial.revision);
  assert.equal(untouched.changes.format_version, 3);
  assert.deepEqual(untouched.changes.inputs, []);
  for (const field of ['concepts', 'arrows', 'wikis', 'deleted_concepts', 'deleted_arrows']) {
    assert.deepEqual(untouched.changes[field], []);
  }
  assert.deepEqual(state.journal.batches, []);

  const vector = Y.encodeStateVector(state.client);
  assert.equal(setGraphField(state.client.getMap('entities').get(state.conceptId), 'label', 'Miles Dewey Davis', schema), true);
  const commandId = '3586eb7b-c258-4bcb-bf26-41f9dcd51280';
  assert.deepEqual(await state.send({
    type: 'changes-command', request_id: 'label-update', room_generation: state.generation,
    command_id: commandId, command_kind: 'set-field', target_ids: [state.conceptId], label_input_id: inputId,
    update: Buffer.from(Y.encodeStateAsUpdate(state.client, vector)).toString('base64'),
  }), {
    type: 'changes-command-result', request_id: 'label-update', room_generation: state.generation,
    command_id: commandId, status: 'ok',
  });
  assert.equal(state.document.getMap('entities').get(state.conceptId), record);
  assert.deepEqual(readGraphRecord(record), { ...before, label: 'Miles Dewey Davis' });
  assert.deepEqual(readGraphRecord(state.document.getMap('entities').get(state.unchangedId)), unchanged);
  const edited = captureDocumentChanges(state.document);
  assert.equal(edited.changes.format_version, 3);
  assert.equal(Object.hasOwn(edited.changes, 'actions'), false);
  assert.deepEqual(edited.changes.concepts, [{ concept_uuid: state.conceptId, label: 'Miles Dewey Davis' }]);
  for (const field of ['arrows', 'wikis', 'deleted_concepts', 'deleted_arrows']) {
    assert.deepEqual(edited.changes[field], []);
  }
  assert.deepEqual(edited.changes.inputs.map((input) => [input.kind, input.capture_ordinal]), [
    ['label-input-start', 1], ['action', 2],
  ]);
  const [start, action] = edited.changes.inputs;
  assert.equal(start.label_input_id, inputId);
  assert.equal(start.room_generation, state.generation);
  assert.deepEqual([start.object_kind, start.object_id, start.property], ['concept', state.conceptId, 'label']);
  assert.equal(start.before, 'Miles Davis');
  assert.equal(start.intervened_before_first_edit, false);
  assert.deepEqual(start.actor, actor);
  assert.deepEqual(action.actor, actor);
  assert.equal(action.capture_id, start.capture_id);
  assert.match(action.capture_id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.equal(action.label_input_id, inputId);
  assert.equal(action.command_id, commandId);
  assert.notEqual(action.action_id, commandId);
  assert.match(action.action_id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.equal(Object.hasOwn(action, 'action_ordinal'), false);
  assert.equal(action.command_kind, 'set-field');
  assert.deepEqual(action.target_ids, [state.conceptId]);
  assert.deepEqual(action.changes, [{
    object_id: state.conceptId, object_kind: 'concept', label: 'Miles Davis', property: 'label',
    before: 'Miles Davis', after: 'Miles Dewey Davis',
  }]);
  assert.ok(Number.isFinite(Date.parse(start.occurred_at)));
  assert.ok(Number.isFinite(Date.parse(action.occurred_at)));
  const originalInputs = structuredClone(edited.changes.inputs);
  state.appendGate.resolve();
  const firstReceipt = await state.send({ type: 'accept', request_id: 'label-first-accept', room_generation: state.generation });
  assert.equal(firstReceipt.status, 'ok');
  assert.ok(firstReceipt.accepted_sequence > 0);
  const acceptedEdit = state.journal.batches.find(({ changes }) => changes.inputs.some((input) => input.action_id === action.action_id));
  assert.ok(acceptedEdit);
  assert.deepEqual(acceptedEdit.changes.inputs, originalInputs);
  const afterFirstAck = captureDocumentChanges(state.document);
  assert.equal(afterFirstAck.revision, edited.revision);
  assert.deepEqual(afterFirstAck.changes.inputs, []);

  assert.deepEqual(await state.send({ ...lifecycle, operation: 'commit', request_id: 'label-commit' }), {
    type: 'changes-label-input-result', request_id: 'label-commit', room_generation: state.generation,
    label_input_id: inputId, status: 'ok',
  });
  const metadata = captureDocumentChanges(state.document);
  assert.equal(metadata.revision, edited.revision);
  assert.equal(metadata.changes.format_version, 3);
  assert.equal(Object.hasOwn(metadata.changes, 'actions'), false);
  for (const field of ['concepts', 'arrows', 'wikis', 'deleted_concepts', 'deleted_arrows']) {
    assert.deepEqual(metadata.changes[field], []);
  }
  const [commit] = metadata.changes.inputs;
  assert.equal(metadata.changes.inputs.length, 1);
  assert.equal(commit.kind, 'label-input-commit');
  assert.equal(commit.capture_id, start.capture_id);
  assert.equal(commit.capture_ordinal, 3);
  assert.equal(commit.label_input_id, inputId);
  assert.equal(commit.room_generation, state.generation);
  assert.deepEqual([commit.object_kind, commit.object_id, commit.property], ['concept', state.conceptId, 'label']);
  assert.deepEqual(commit.actor, actor);
  assert.ok(Number.isFinite(Date.parse(commit.occurred_at)));
  assert.equal(Object.hasOwn(commit, 'action_id'), false);
  assert.equal(Object.hasOwn(commit, 'command_id'), false);
  assert.equal(Object.hasOwn(commit, 'changes'), false);
  assert.deepEqual(readGraphRecord(record), { ...before, label: 'Miles Dewey Davis' });
  assert.deepEqual(readGraphRecord(state.document.getMap('entities').get(state.unchangedId)), unchanged);
  const commitReceipt = await state.send({ type: 'accept', request_id: 'label-commit-accept', room_generation: state.generation });
  assert.equal(commitReceipt.status, 'ok');
  assert.ok(commitReceipt.accepted_sequence > firstReceipt.accepted_sequence);
  const acceptedCommit = state.journal.batches.find(({ changes }) => changes.inputs.some((input) => input.kind === 'label-input-commit'));
  assert.ok(acceptedCommit);
  assert.deepEqual(acceptedCommit.changes.inputs, metadata.changes.inputs);
  assert.deepEqual(acceptedEdit.changes.inputs, originalInputs);
  const afterCommitAck = captureDocumentChanges(state.document);
  assert.equal(afterCommitAck.revision, edited.revision);
  assert.deepEqual(afterCommitAck.changes.inputs, []);
  assert.deepEqual(await state.send({ ...lifecycle, operation: 'commit', request_id: 'label-commit' }), {
    type: 'changes-label-input-result', request_id: 'label-commit', room_generation: state.generation,
    label_input_id: inputId, status: 'ok',
  });
  const replayedCommit = captureDocumentChanges(state.document);
  assert.equal(replayedCommit.revision, afterCommitAck.revision);
  assert.deepEqual(replayedCommit.changes.inputs, []);
  assert.deepEqual(replayedCommit.changes.concepts, []);
  const replayReceipt = await state.send({ type: 'accept', request_id: 'label-replayed-commit-accept', room_generation: state.generation });
  assert.equal(replayReceipt.status, 'ok');
  assert.equal(replayReceipt.accepted_sequence, commitReceipt.accepted_sequence);
  assert.deepEqual(readGraphRecord(record), { ...before, label: 'Miles Dewey Davis' });
});


test('authenticated label input cancellation freezes restoration and closure atomically', { timeout: 5_000 }, async (t) => {
  const userId = '1f50f919-6ef8-4673-b20e-21b92e311271';
  const actor = { user_id: userId, name: 'Alice Vermeer', avatar: { initials: 'Al', color: '#14B8A6' } };
  const inputId = '4f0bdfab-311c-4455-8259-c8d871ad1280';
  const firstStarted = Promise.withResolvers();
  const firstGate = Promise.withResolvers();
  const pairGate = Promise.withResolvers();
  const state = await wrappedGraphCommandFixture(t, async () => ({
    user_id: userId, kb_id: 'kb-id', username: 'Alice Vermeer', kb_slug: 'music',
    schema_name: 'music', team_id: 'team-a', is_admin_context: false,
  }), (_slug, _checkpoint, changes) => {
    if (changes.inputs?.some((input) => input.kind === 'label-input-cancel' && input.label_input_id === inputId)) return pairGate.promise;
    if (changes.inputs?.some((input) => input.kind === 'action' && input.label_input_id === inputId)) {
      firstStarted.resolve();
      return firstGate.promise;
    }
  });
  const record = state.document.getMap('entities').get(state.conceptId);
  const before = readGraphRecord(record);
  const unchanged = readGraphRecord(state.document.getMap('entities').get(state.unchangedId));
  const lifecycle = {
    type: 'changes-label-input', room_generation: state.generation, label_input_id: inputId,
    object_kind: 'concept', object_id: state.conceptId, property: 'label',
  };
  let firstAcceptance;
  let observer;
  try {
    assert.equal((await state.send({ ...lifecycle, operation: 'start', request_id: 'atomic-cancel-start' })).status, 'ok');
    const editVector = Y.encodeStateVector(state.client);
    assert.equal(setGraphField(state.client.getMap('entities').get(state.conceptId), 'label', 'Miles Dewey Davis', schema), true);
    const editCommand = '47a036d7-7463-442c-953c-bd4948611280';
    assert.equal((await state.send({
      type: 'changes-command', request_id: 'atomic-cancel-edit', room_generation: state.generation,
      command_id: editCommand, command_kind: 'set-field', target_ids: [state.conceptId], label_input_id: inputId,
      update: Buffer.from(Y.encodeStateAsUpdate(state.client, editVector)).toString('base64'),
    })).status, 'ok');
    const first = captureDocumentChanges(state.document);
    assert.deepEqual(first.changes.inputs.map((input) => [input.kind, input.capture_ordinal]), [
      ['label-input-start', 1], ['action', 2],
    ]);
    const originalInputs = structuredClone(first.changes.inputs);
    const originalAction = first.changes.inputs[1];
    assert.equal(originalAction.command_id, editCommand);
    assert.equal(originalAction.label_input_id, inputId);
    assert.deepEqual(originalAction.actor, actor);

    const context = await state.runtime.server.configuration.onAuthenticate({
      token: 'kb-token', documentName: 'kb-music', connectionConfig: {}, socketId: 'label-cancel-renewal',
      requestParameters: new URLSearchParams({ roomGeneration: state.generation, graphRecordFormat: '3', activityCaptureFormat: String(ACTIVITY_CAPTURE_FORMAT) }),
    });
    const replacement = new Connection({ readyState: 1, send() {}, close() {} }, new Request('http://localhost/kb-music'), state.document, 'label-cancel-renewal', context);
    state.connections.push(replacement);
    await state.runtime.server.configuration.connected({
      context, documentName: 'kb-music', instance: state.runtime.server.hocuspocus,
      socketId: 'label-cancel-renewal', connection: replacement,
    });
    const client = new Y.Doc();
    state.clients.push(client);
    Y.applyUpdate(client, Y.encodeStateAsUpdate(state.document));
    firstAcceptance = state.send({ type: 'accept', request_id: 'atomic-cancel-first-prefix', room_generation: state.generation });
    await firstStarted.promise;

    const observations = [];
    observer = () => {
      if (record.get('label') === before.label) observations.push(captureDocumentChanges(state.document));
    };
    state.document.on('afterTransaction', observer);
    const restoreVector = Y.encodeStateVector(client);
    assert.equal(setGraphField(client.getMap('entities').get(state.conceptId), 'label', before.label, schema), true);
    const restoreCommand = '79f49896-4f35-4b2e-bb7b-634123b01280';
    const cancelFrame = {
      ...lifecycle, operation: 'cancel', request_id: 'atomic-cancel', command_id: restoreCommand,
      update: Buffer.from(Y.encodeStateAsUpdate(client, restoreVector)).toString('base64'),
    };
    const expectedReply = {
      type: 'changes-label-input-result', request_id: 'atomic-cancel', room_generation: state.generation,
      label_input_id: inputId, status: 'ok',
    };
    assert.deepEqual(await state.send(cancelFrame, replacement), expectedReply);
    assert.equal(state.document.getMap('entities').get(state.conceptId), record);
    assert.deepEqual(readGraphRecord(record), before);
    assert.deepEqual(readGraphRecord(state.document.getMap('entities').get(state.unchangedId)), unchanged);
    assert.ok(observations.length > 0, 'The restoration must pass through a real Yjs afterTransaction listener');
    for (const observation of observations) {
      assert.ok(Object.isFrozen(observation.changes.inputs));
      const tail = observation.changes.inputs.filter((input) => input.capture_ordinal >= 3);
      assert.deepEqual(tail.map((input) => [input.kind, input.capture_ordinal]), [
        ['action', 3], ['label-input-cancel', 4],
      ]);
      assert.ok(tail.every((input) => Object.isFrozen(input)));
    }
    firstGate.resolve();
    const firstReceipt = await firstAcceptance;
    assert.equal(firstReceipt.status, 'ok');
    assert.ok(firstReceipt.accepted_sequence > 0);
    const pending = captureDocumentChanges(state.document);
    assert.equal(pending.revision, first.revision + 1);
    assert.equal(pending.changes.format_version, 3);
    assert.equal(Object.hasOwn(pending.changes, 'actions'), false);
    assert.deepEqual(pending.changes.concepts, [{ concept_uuid: state.conceptId, label: before.label }]);
    assert.deepEqual(pending.changes.inputs.map((input) => [input.kind, input.capture_ordinal]), [
      ['action', 3], ['label-input-cancel', 4],
    ]);
    const [restoration, cancel] = pending.changes.inputs;
    assert.equal(restoration.capture_id, originalAction.capture_id);
    assert.equal(restoration.label_input_id, inputId);
    assert.equal(restoration.command_id, restoreCommand);
    assert.notEqual(restoration.command_id, originalAction.command_id);
    assert.notEqual(restoration.action_id, originalAction.action_id);
    assert.notEqual(restoration.action_id, restoreCommand);
    assert.match(restoration.action_id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    assert.deepEqual(restoration.actor, actor);
    assert.equal(restoration.command_kind, 'set-field');
    assert.deepEqual(restoration.target_ids, [state.conceptId]);
    assert.deepEqual(restoration.changes, [{
      object_id: state.conceptId, object_kind: 'concept', label: 'Miles Dewey Davis', property: 'label',
      before: 'Miles Dewey Davis', after: 'Miles Davis',
    }]);
    assert.equal(cancel.capture_id, originalAction.capture_id);
    assert.equal(cancel.label_input_id, inputId);
    assert.equal(cancel.room_generation, state.generation);
    assert.deepEqual([cancel.object_kind, cancel.object_id, cancel.property], ['concept', state.conceptId, 'label']);
    assert.deepEqual(cancel.actor, actor);
    assert.deepEqual(cancel.restoration, { result: 'applied', action_id: restoration.action_id, value: 'Miles Davis' });
    assert.ok(Number.isFinite(Date.parse(restoration.occurred_at)));
    assert.ok(Number.isFinite(Date.parse(cancel.occurred_at)));
    assert.equal(Object.hasOwn(restoration, 'action_ordinal'), false);
    assert.equal(Object.hasOwn(cancel, 'action_id'), false);
    const acceptedFirst = state.journal.batches.find(({ changes }) => changes.inputs.some((input) => input.action_id === originalAction.action_id));
    assert.ok(acceptedFirst);
    assert.deepEqual(acceptedFirst.changes.inputs, originalInputs);

    pairGate.resolve();
    const pairReceipt = await state.send({ type: 'accept', request_id: 'atomic-cancel-pair-accept', room_generation: state.generation }, replacement);
    assert.equal(pairReceipt.status, 'ok');
    assert.ok(pairReceipt.accepted_sequence > firstReceipt.accepted_sequence);
    const acceptedPair = state.journal.batches.find(({ changes }) => changes.inputs.some((input) => input.action_id === restoration.action_id));
    assert.ok(acceptedPair);
    assert.deepEqual(acceptedPair.changes.inputs.filter((input) => input.capture_ordinal >= 3), pending.changes.inputs);
    assert.deepEqual(acceptedPair.changes.concepts, [{ concept_uuid: state.conceptId, label: 'Miles Davis' }]);
    const acknowledged = captureDocumentChanges(state.document);
    assert.equal(acknowledged.revision, pending.revision);
    assert.deepEqual(acknowledged.changes.inputs, []);
    assert.deepEqual(acknowledged.changes.concepts, []);

    assert.deepEqual(await state.send(cancelFrame, replacement), expectedReply);
    const replayed = captureDocumentChanges(state.document);
    assert.equal(replayed.revision, acknowledged.revision);
    assert.deepEqual(replayed.changes.inputs, []);
    for (const field of ['concepts', 'arrows', 'wikis', 'deleted_concepts', 'deleted_arrows']) assert.deepEqual(replayed.changes[field], []);
    const replayReceipt = await state.send({ type: 'accept', request_id: 'atomic-cancel-replay-accept', room_generation: state.generation }, replacement);
    assert.equal(replayReceipt.status, 'ok');
    assert.equal(replayReceipt.accepted_sequence, pairReceipt.accepted_sequence);
    assert.deepEqual(readGraphRecord(record), before);
    assert.deepEqual(readGraphRecord(state.document.getMap('entities').get(state.unchangedId)), unchanged);
  } finally {
    if (observer) state.document.off('afterTransaction', observer);
    firstGate.resolve();
    pairGate.resolve();
    if (firstAcceptance) await firstAcceptance;
  }
});

async function startScopedLabelFixture(t, inputId, verifyToken) {
  const state = await wrappedGraphCommandFixture(t, verifyToken);
  const record = state.document.getMap('entities').get(state.conceptId);
  const lifecycle = {
    type: 'changes-label-input', room_generation: state.generation, label_input_id: inputId,
    object_kind: 'concept', object_id: state.conceptId, property: 'label',
  };
  assert.deepEqual(await state.send({ ...lifecycle, operation: 'start', request_id: 'scoped-start' }), {
    type: 'changes-label-input-result', request_id: 'scoped-start', room_generation: state.generation,
    label_input_id: inputId, status: 'ok',
  });
  return { ...state, lifecycle, record, before: readGraphRecord(record),
    unchanged: readGraphRecord(state.document.getMap('entities').get(state.unchangedId)) };
}

test('scoped label preflight accepts a string result after same-field intermediate tombstones', { timeout: 5_000 }, async (t) => {
  const inputId = 'cf103629-67ac-4f5a-a6bc-a6f7ae171280';
  const state = await startScopedLabelFixture(t, inputId);
  const vector = Y.encodeStateVector(state.client);
  state.client.transact(() => {
    const record = state.client.getMap('entities').get(state.conceptId);
    setGraphField(record, 'label', 'Intermediate label', schema);
    setGraphField(record, 'label', 'Final valid label', schema);
  });
  const commandId = 'e7b7768f-22ee-487b-a091-7a3e6a7c1280';
  const result = await state.send({
    type: 'changes-command', request_id: 'net-label-string', room_generation: state.generation,
    command_id: commandId, command_kind: 'set-field', target_ids: [state.conceptId], label_input_id: inputId,
    update: Buffer.from(Y.encodeStateAsUpdate(state.client, vector)).toString('base64'),
  });
  assert.equal(result.status, 'ok');
  assert.equal(state.document.getMap('entities').get(state.conceptId), state.record);
  assert.deepEqual(readGraphRecord(state.record), { ...state.before, label: 'Final valid label' });
  assert.deepEqual(readGraphRecord(state.document.getMap('entities').get(state.unchangedId)), state.unchanged);
  const captured = captureDocumentChanges(state.document);
  assert.equal(captured.revision, 1);
  assert.deepEqual(captured.changes.inputs.map((input) => input.kind), ['label-input-start', 'action']);
  const action = captured.changes.inputs[1];
  assert.equal(action.command_id, commandId);
  assert.equal(action.label_input_id, inputId);
  assert.deepEqual(action.changes, [{ object_id: state.conceptId, object_kind: 'concept', label: 'Miles Davis',
    property: 'label', before: 'Miles Davis', after: 'Final valid label' }]);
});

test('scoped label preflight rejects removal of the string field before mutation', { timeout: 5_000 }, async (t) => {
  const inputId = 'a5dfc124-96da-43d0-afc2-d0c2a2b91280';
  const state = await startScopedLabelFixture(t, inputId);
  const before = captureDocumentChanges(state.document);
  const vector = Y.encodeStateVector(state.client);
  state.client.getMap('entities').get(state.conceptId).delete('label');
  const result = await state.send({
    type: 'changes-command', request_id: 'remove-required-label', room_generation: state.generation,
    command_id: 'b2b144c7-cdce-4588-84ae-0633978e1280', command_kind: 'set-field',
    target_ids: [state.conceptId], label_input_id: inputId,
    update: Buffer.from(Y.encodeStateAsUpdate(state.client, vector)).toString('base64'),
  });
  assert.equal(result.status, 'error');
  assert.equal(result.errorCode, 'INVALID_REQUEST');
  assert.equal(state.document.getMap('entities').get(state.conceptId), state.record);
  assert.deepEqual(readGraphRecord(state.record), state.before);
  assert.deepEqual(readGraphRecord(state.document.getMap('entities').get(state.unchangedId)), state.unchanged);
  const rejected = captureDocumentChanges(state.document);
  assert.equal(rejected.revision, before.revision);
  assert.deepEqual(rejected.changes.inputs, []);
  assert.deepEqual(rejected.changes.concepts, []);
});

for (const variant of [
  { name: 'accepted same-value attempt', prepare: 'return', attempted: true, result: 'unchanged', value: 'Miles Davis', ordinal: 4 },
  { name: 'refused attempt with draft value', prepare: null, attempted: false, result: 'rejected', value: 'Draft label', ordinal: 3 },
  { name: 'refused attempt at original value', prepare: 'return', attempted: false, result: 'rejected', value: 'Miles Davis', ordinal: 4 },
  { name: 'refused attempt after target deletion', prepare: 'delete', attempted: false, result: 'rejected', value: null, ordinal: 4 },
]) {
  test(`label input metadata cancellation ${variant.name} closes without inventing a content action`, { timeout: 5_000 }, async (t) => {
    const inputId = 'ad032b92-8a48-4357-b176-83e82e271280';
    const state = await startScopedLabelFixture(t, inputId);
    let vector = Y.encodeStateVector(state.client);
    setGraphField(state.client.getMap('entities').get(state.conceptId), 'label', 'Draft label', schema);
    assert.equal((await state.send({
      type: 'changes-command', request_id: 'metadata-draft', room_generation: state.generation,
      command_id: '53c4c4d6-d2f5-45a5-9be8-b862ee671280', command_kind: 'set-field',
      target_ids: [state.conceptId], label_input_id: inputId,
      update: Buffer.from(Y.encodeStateAsUpdate(state.client, vector)).toString('base64'),
    })).status, 'ok');
    state.appendGate.resolve();
    const firstReceipt = await state.send({ type: 'accept', request_id: 'metadata-first-accept', room_generation: state.generation });
    assert.equal(firstReceipt.status, 'ok');
    if (variant.prepare) {
      vector = Y.encodeStateVector(state.client);
      if (variant.prepare === 'delete') state.client.getMap('entities').delete(state.conceptId);
      else setGraphField(state.client.getMap('entities').get(state.conceptId), 'label', 'Miles Davis', schema);
      assert.equal((await state.send({
        type: 'changes-command', request_id: 'metadata-intervening-edit', room_generation: state.generation,
        command_id: '4ad8677b-7908-41e3-8602-e395d2821280',
        command_kind: variant.prepare === 'delete' ? 'delete' : 'set-field', target_ids: [state.conceptId],
        update: Buffer.from(Y.encodeStateAsUpdate(state.client, vector)).toString('base64'),
      })).status, 'ok');
    }
    const before = captureDocumentChanges(state.document);
    const recordBefore = readGraphRecord(state.document.getMap('entities').get(state.conceptId));
    const request = { ...state.lifecycle, operation: 'cancel', request_id: 'metadata-cancel' };
    if (variant.attempted) {
      const empty = new Y.Doc();
      request.update = Buffer.from(Y.encodeStateAsUpdate(empty)).toString('base64');
      empty.destroy();
      request.command_id = 'f58c2f37-85ec-48a0-a227-a2e714a41280';
    }
    assert.deepEqual(await state.send(request), {
      type: 'changes-label-input-result', request_id: request.request_id, room_generation: state.generation,
      label_input_id: inputId, status: 'ok',
    });
    const closed = captureDocumentChanges(state.document);
    assert.equal(closed.revision, before.revision);
    assert.deepEqual(readGraphRecord(state.document.getMap('entities').get(state.conceptId)), recordBefore);
    assert.deepEqual(readGraphRecord(state.document.getMap('entities').get(state.unchangedId)), state.unchanged);
    for (const field of ['concepts', 'arrows', 'wikis', 'deleted_concepts', 'deleted_arrows']) {
      assert.deepEqual(closed.changes[field], before.changes[field]);
    }
    assert.deepEqual(closed.changes.inputs.slice(0, -1), before.changes.inputs);
    const fact = closed.changes.inputs.at(-1);
    assert.equal(fact.kind, 'label-input-cancel');
    assert.equal(fact.label_input_id, inputId);
    assert.equal(fact.capture_ordinal, variant.ordinal);
    assert.equal(fact.actor.user_id, '1f50f919-6ef8-4673-b20e-21b92e311271');
    assert.deepEqual(fact.restoration, { result: variant.result, action_id: null, value: variant.value });
    assert.equal(Object.hasOwn(fact, 'command_id'), false);
    const receipt = await state.send({ type: 'accept', request_id: 'metadata-close-accept', room_generation: state.generation });
    assert.equal(receipt.status, 'ok');
    assert.ok(receipt.accepted_sequence > firstReceipt.accepted_sequence);
    assert.deepEqual(captureDocumentChanges(state.document).changes.inputs, []);
    assert.equal((await state.send(request)).status, 'ok');
    const replayed = captureDocumentChanges(state.document);
    assert.equal(replayed.revision, before.revision);
    assert.deepEqual(replayed.changes.inputs, []);
    assert.deepEqual(replayed.changes.concepts, []);
  });
}

test('deferred label input start retains another input equal-value cycle before its first edit', { timeout: 5_000 }, async (t) => {
  const firstId = '31b12728-9bca-498c-9cbf-5b7b88481280';
  const secondId = '3adf8025-1430-4dbb-8b9f-203ed0521280';
  const state = await startScopedLabelFixture(t, firstId);
  const second = { ...state.lifecycle, label_input_id: secondId };
  assert.equal((await state.send({ ...second, operation: 'start', request_id: 'second-start' })).status, 'ok');
  const setLabel = async (inputId, label, requestId, commandId) => {
    const vector = Y.encodeStateVector(state.client);
    setGraphField(state.client.getMap('entities').get(state.conceptId), 'label', label, schema);
    const response = await state.send({
      type: 'changes-command', request_id: requestId, room_generation: state.generation,
      command_id: commandId, command_kind: 'set-field', target_ids: [state.conceptId], label_input_id: inputId,
      update: Buffer.from(Y.encodeStateAsUpdate(state.client, vector)).toString('base64'),
    });
    assert.equal(response.status, 'ok');
  };
  await setLabel(secondId, 'Another input draft', 'second-label-away', '34a3c311-e760-4678-8fb3-9f1521b31280');
  await setLabel(secondId, 'Miles Davis', 'second-label-back', 'c2011edf-d5a5-4fe0-9874-0e4bf1441280');
  assert.equal((await state.send({ ...second, operation: 'commit', request_id: 'second-commit' })).status, 'ok');
  await setLabel(firstId, 'First input draft', 'first-label-edit', '583f43c3-cbd1-4cf6-9622-dc37dbf41280');
  const captured = captureDocumentChanges(state.document);
  assert.deepEqual(captured.changes.inputs.map((input) => [input.kind, input.capture_ordinal]), [
    ['label-input-start', 1], ['action', 2], ['action', 3], ['label-input-commit', 4],
    ['label-input-start', 5], ['action', 6],
  ]);
  const earlier = captured.changes.inputs[0];
  const deferred = captured.changes.inputs[4];
  assert.equal(earlier.label_input_id, secondId);
  assert.equal(earlier.intervened_before_first_edit, false);
  assert.equal(deferred.label_input_id, firstId);
  assert.equal(deferred.before, 'Miles Davis');
  assert.equal(deferred.intervened_before_first_edit, true);
  assert.equal(deferred.capture_id, earlier.capture_id);
  assert.equal(deferred.actor.user_id, earlier.actor.user_id);
  assert.deepEqual(captured.changes.inputs[5].changes, [{
    object_id: state.conceptId, object_kind: 'concept', label: 'Miles Davis', property: 'label',
    before: 'Miles Davis', after: 'First input draft',
  }]);
  assert.deepEqual(readGraphRecord(state.record), { ...state.before, label: 'First input draft' });
  assert.deepEqual(readGraphRecord(state.document.getMap('entities').get(state.unchangedId)), state.unchanged);
});

test('label input expiry uses its own latest edit and later restoration is fresh authorized content', { timeout: 5_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-08T12:00:00Z') });
  const aliceId = '1f50f919-6ef8-4673-b20e-21b92e311271';
  const bobId = 'b737b10e-cb07-43ef-9a32-a644f1cb1272';
  const inputId = 'cad1bb82-c0bf-4f05-b3dd-5867d1221280';
  const state = await startScopedLabelFixture(t, inputId, async (token) => ({
    user_id: token === 'bob-token' ? bobId : aliceId, kb_id: 'kb-id',
    username: token === 'bob-token' ? 'Bob Jansen' : 'Alice Vermeer',
    kb_slug: 'music', schema_name: 'music', team_id: 'team-a', is_admin_context: false,
  }));
  const edit = async (label, requestId, commandId) => {
    const vector = Y.encodeStateVector(state.client);
    setGraphField(state.client.getMap('entities').get(state.conceptId), 'label', label, schema);
    assert.equal((await state.send({
      type: 'changes-command', request_id: requestId, room_generation: state.generation,
      command_id: commandId, command_kind: 'set-field', target_ids: [state.conceptId], label_input_id: inputId,
      update: Buffer.from(Y.encodeStateAsUpdate(state.client, vector)).toString('base64'),
    })).status, 'ok');
  };
  await edit('First input draft', 'expiry-first-edit', 'a0546cb6-a558-42b3-8e03-e0a783621280');
  t.mock.timers.setTime(Date.parse('2026-11-09T12:00:00Z'));
  await edit('Latest own draft', 'expiry-own-edit', '1be8ccb4-c0e2-4edb-bd2b-194bb9321280');
  state.appendGate.resolve();
  assert.equal((await state.send({ type: 'accept', request_id: 'expiry-accept', room_generation: state.generation })).status, 'ok');
  t.mock.timers.setTime(Date.parse('2027-02-07T11:59:59.999Z'));
  const context = await state.runtime.server.configuration.onAuthenticate({
    token: 'bob-token', documentName: 'kb-music', connectionConfig: {}, socketId: 'expiry-bob',
    requestParameters: new URLSearchParams({ roomGeneration: state.generation, graphRecordFormat: '3',
      activityCaptureFormat: String(ACTIVITY_CAPTURE_FORMAT) }),
  });
  const bob = new Connection({ readyState: 1, send() {}, close() {} }, new Request('http://localhost/kb-music'),
    state.document, 'expiry-bob', context);
  state.connections.push(bob);
  await state.runtime.server.configuration.connected({ context, documentName: 'kb-music',
    instance: state.runtime.server.hocuspocus, socketId: 'expiry-bob', connection: bob });
  const bobClient = new Y.Doc();
  state.clients.push(bobClient);
  Y.applyUpdate(bobClient, Y.encodeStateAsUpdate(state.document));
  let vector = Y.encodeStateVector(bobClient);
  setGraphPosition(bobClient.getMap('entities').get(state.conceptId), { x: 22, y: 34 });
  assert.equal((await state.send({
    type: 'changes-command', request_id: 'expiry-other-move', room_generation: state.generation,
    command_id: '1239c28a-fb69-427a-b776-2b872a6d1280', command_kind: 'move', target_ids: [state.conceptId],
    update: Buffer.from(Y.encodeStateAsUpdate(bobClient, vector)).toString('base64'),
  }, bob)).status, 'ok');
  vector = Y.encodeStateVector(bobClient);
  setGraphField(bobClient.getMap('entities').get(state.conceptId), 'label', 'Fresh authorized label', schema);
  const request = { ...state.lifecycle, operation: 'cancel', request_id: 'expiry-restoration',
    command_id: 'fd620cc9-1e27-4900-bea2-017291f41280',
    update: Buffer.from(Y.encodeStateAsUpdate(bobClient, vector)).toString('base64') };
  const before = captureDocumentChanges(state.document);
  const denied = await state.send(request, bob);
  assert.equal(denied.status, 'error');
  assert.equal(denied.errorCode, 'AUTHENTICATION_FAILED');
  assert.equal(state.record.get('label'), 'Latest own draft');
  assert.deepEqual(captureDocumentChanges(state.document).changes.inputs, before.changes.inputs);
  t.mock.timers.setTime(Date.parse('2027-02-07T12:00:00Z'));
  assert.equal((await state.send(request, bob)).status, 'ok');
  const after = captureDocumentChanges(state.document);
  assert.equal(after.revision, before.revision + 1);
  assert.deepEqual(after.changes.inputs.slice(0, -1), before.changes.inputs);
  const fresh = after.changes.inputs.at(-1);
  assert.equal(fresh.kind, 'action');
  assert.equal(fresh.capture_ordinal, 5);
  assert.equal(fresh.actor.user_id, bobId);
  assert.equal(fresh.command_id, request.command_id);
  assert.equal(Object.hasOwn(fresh, 'label_input_id'), false);
  assert.deepEqual(fresh.changes, [{ object_id: state.conceptId, object_kind: 'concept', label: 'Latest own draft',
    property: 'label', before: 'Latest own draft', after: 'Fresh authorized label' }]);
  assert.deepEqual(readGraphRecord(state.record), { ...state.before, label: 'Fresh authorized label', position_x: 22 });
  assert.deepEqual(readGraphRecord(state.document.getMap('entities').get(state.unchangedId)), state.unchanged);
});

test('encoded label cancellation after concurrent deletion closes as rejected and preserves causal progress', { timeout: 5_000 }, async (t) => {
  const inputId = 'd9164c79-65a4-452c-b41b-6c85c01a1280';
  const state = await startScopedLabelFixture(t, inputId);
  let vector = Y.encodeStateVector(state.client);
  setGraphField(state.client.getMap('entities').get(state.conceptId), 'label', 'Accepted draft', schema);
  assert.equal((await state.send({
    type: 'changes-command', request_id: 'deleted-race-draft', room_generation: state.generation,
    command_id: 'bd17b104-c6ba-46bd-99b5-01a014b41280', command_kind: 'set-field',
    target_ids: [state.conceptId], label_input_id: inputId,
    update: Buffer.from(Y.encodeStateAsUpdate(state.client, vector)).toString('base64'),
  })).status, 'ok');
  state.appendGate.resolve();
  assert.equal((await state.send({ type: 'accept', request_id: 'deleted-race-accept', room_generation: state.generation })).status, 'ok');
  vector = Y.encodeStateVector(state.client);
  setGraphField(state.client.getMap('entities').get(state.conceptId), 'label', 'Miles Davis', schema);
  const cancel = { ...state.lifecycle, operation: 'cancel', request_id: 'deleted-race-cancel',
    command_id: 'fc88da73-2f9b-48d7-8a39-866f1e211280',
    update: Buffer.from(Y.encodeStateAsUpdate(state.client, vector)).toString('base64') };
  const otherClient = new Y.Doc();
  state.clients.push(otherClient);
  Y.applyUpdate(otherClient, Y.encodeStateAsUpdate(state.document));
  vector = Y.encodeStateVector(otherClient);
  otherClient.getMap('entities').delete(state.conceptId);
  assert.equal((await state.send({
    type: 'changes-command', request_id: 'deleted-race-other-delete', room_generation: state.generation,
    command_id: 'c6ec4347-e8c8-4b8c-a060-031156321280', command_kind: 'delete', target_ids: [state.conceptId],
    update: Buffer.from(Y.encodeStateAsUpdate(otherClient, vector)).toString('base64'),
  })).status, 'ok');
  const before = captureDocumentChanges(state.document);
  assert.equal(state.document.getMap('entities').has(state.conceptId), false);
  assert.equal((await state.send(cancel)).status, 'ok');
  const closed = captureDocumentChanges(state.document);
  assert.equal(closed.revision, before.revision);
  assert.deepEqual(closed.changes.inputs.slice(0, -1), before.changes.inputs);
  const fact = closed.changes.inputs.at(-1);
  assert.equal(fact.kind, 'label-input-cancel');
  assert.deepEqual(fact.restoration, { result: 'rejected', action_id: null, value: null });
  assert.deepEqual(closed.changes.deleted_concepts, [state.conceptId]);
  assert.deepEqual(closed.changes.concepts, []);
  vector = Y.encodeStateVector(state.client);
  setGraphPosition(state.client.getMap('entities').get(state.unchangedId), { x: 110, y: 134 });
  assert.equal((await state.send({
    type: 'changes-command', request_id: 'deleted-race-next-command', room_generation: state.generation,
    command_id: '1fe31289-9ae4-4792-a3db-c00667331280', command_kind: 'move', target_ids: [state.unchangedId],
    update: Buffer.from(Y.encodeStateAsUpdate(state.client, vector)).toString('base64'),
  })).status, 'ok');
  assert.equal(state.document.getMap('entities').has(state.conceptId), false);
  assert.deepEqual(readGraphRecord(state.document.getMap('entities').get(state.unchangedId)),
    { ...state.unchanged, position_x: 110 });
  assert.deepEqual(captureDocumentChanges(state.document).changes.inputs.map((input) => [input.kind, input.capture_ordinal]),
    [['action', 3], ['label-input-cancel', 4], ['action', 5]]);
});

// An undo or redo is an ordinary command: the client's UndoManager transaction leaves as
// a `changes-command` of the inverse kind (create <-> delete) from the invoking connection.
const ALICE_ID = '1f50f919-6ef8-4673-b20e-21b92e311271';
const BOB_ID = 'b737b10e-cb07-43ef-9a32-a644f1cb1272';
const aliceActor = { user_id: ALICE_ID, name: 'Alice Vermeer', avatar: { initials: 'Al', color: '#14B8A6' } };

async function undoFixture(t) {
  const state = await wrappedGraphCommandFixture(t, async (token) => ({
    user_id: token === 'bob-token' ? BOB_ID : ALICE_ID, kb_id: 'kb-id',
    username: token === 'bob-token' ? 'Bob Jansen' : 'Alice Vermeer',
    kb_slug: 'music', schema_name: 'music', team_id: 'team-a', is_admin_context: false,
  }));
  const history = (client = state.client) => new Y.UndoManager(
    [client.getMap('entities'), client.getMap('edges')], { captureTimeout: Infinity });
  let counter = 0;
  /** Run `edit` on `client` as one command and send it from `connection` with the given kind and targets. */
  const command = async (client, kind, targets, edit, connection = state.connection) => {
    const vector = Y.encodeStateVector(client);
    client.transact(edit);
    return await send(client, kind, targets, Y.encodeStateAsUpdate(client, vector), connection);
  };
  const send = async (_client, kind, targets, update, connection = state.connection) => {
    const frame = {
      type: 'changes-command', request_id: `undo-fixture-${++counter}`, room_generation: state.generation,
      command_id: randomUUID(), command_kind: kind, target_ids: targets,
      update: Buffer.from(update).toString('base64'),
    };
    assert.equal((await state.send(frame, connection)).status, 'ok');
    return frame;
  };
  /** Perform `um.undo()` or `um.redo()` un-nested and send exactly the update it produced. */
  const step = async (client, um, direction, kind, targets, connection = state.connection) => {
    const updates = [];
    const collect = (update) => updates.push(update);
    client.on('update', collect);
    try { assert.notEqual(um[direction](), null); } finally { client.off('update', collect); }
    um.stopCapturing();
    assert.equal(updates.length, 1);
    return await send(client, kind, targets, updates[0], connection);
  };
  let captured = 0;
  /** The actions captured since the previous call. */
  const newActions = () => {
    const inputs = captureDocumentChanges(state.document).changes.inputs;
    const added = inputs.slice(captured);
    captured = inputs.length;
    return added;
  };
  return { ...state, history, command, step, newActions };
}

const newNode = (id, x = 5, y = 6) => entityRecord({ concept_uuid: id, label: id, description: `${id}.`, position_x: x, position_y: y });
const newArrow = (id, source, target) => edgeRecord({ arrow_uuid: id, source_concept_uuid: source, target_concept_uuid: target,
  label_forward: 'knows', label_backward: 'known by', description: '' });

test('undo of a created concept with its arrow is accepted as one deletion of both and redo as one creation', { timeout: 5_000 }, async (t) => {
  const f = await undoFixture(t);
  const um = f.history();
  const entities = f.client.getMap('entities');
  const edges = f.client.getMap('edges');
  const created = await f.command(f.client, 'create', ['arrow-1', 'node-1'], () => {
    entities.set('node-1', newNode('node-1'));
    edges.set('arrow-1', newArrow('arrow-1', f.conceptId, 'node-1'));
  });
  um.stopCapturing();
  const [creation] = f.newActions();
  assert.equal(creation.command_kind, 'create');

  const undo = await f.step(f.client, um, 'undo', 'delete', ['arrow-1', 'node-1']);
  assert.equal(f.document.getMap('entities').has('node-1'), false);
  assert.equal(f.document.getMap('edges').has('arrow-1'), false);
  const [deletion] = f.newActions();
  assert.equal(deletion.command_id, undo.command_id);
  assert.notEqual(deletion.command_id, created.command_id);
  assert.equal(deletion.command_kind, 'delete');
  assert.deepEqual(deletion.target_ids, ['arrow-1', 'node-1']);
  assert.deepEqual(deletion.actor, aliceActor);
  assert.deepEqual(deletion.changes.map(({ object_id, object_kind, property, after }) => [object_id, object_kind, property, after]).sort(),
    [['arrow-1', 'arrow', 'record', null], ['node-1', 'concept', 'record', null]]);
  assert.ok(deletion.changes.every((change) => change.before !== null));

  const redo = await f.step(f.client, um, 'redo', 'create', ['arrow-1', 'node-1']);
  assert.equal(readGraphRecord(f.document.getMap('entities').get('node-1')).label, 'node-1');
  assert.equal(readGraphRecord(f.document.getMap('edges').get('arrow-1')).source_concept_uuid, f.conceptId);
  const [recreation] = f.newActions();
  assert.equal(recreation.command_id, redo.command_id);
  assert.equal(recreation.command_kind, 'create');
  assert.deepEqual(recreation.target_ids, ['arrow-1', 'node-1']);
  assert.deepEqual(recreation.actor, aliceActor);
  assert.ok(recreation.changes.every((change) => change.before === null && change.after !== null));
  assert.deepEqual(f.journal.batches, []);
});

for (const [choice, targets] of [
  ['the records the undo changed', ['arrow-in', 'arrow-out', 'node-2']],
  ['the original deletion target only', ['node-2']],
]) {
  test(`undo of a cascaded concept deletion is accepted as a creation of the concept and its arrows, naming ${choice}`, { timeout: 5_000 }, async (t) => {
    const f = await undoFixture(t);
    const um = f.history();
    const entities = f.client.getMap('entities');
    const edges = f.client.getMap('edges');
    await f.command(f.client, 'create', ['arrow-in', 'arrow-out', 'node-2'], () => {
      entities.set('node-2', newNode('node-2', 7, 8));
      edges.set('arrow-in', newArrow('arrow-in', f.conceptId, 'node-2'));
      edges.set('arrow-out', newArrow('arrow-out', 'node-2', f.unchangedId));
    });
    um.stopCapturing();
    const original = {
      node: readGraphRecord(f.document.getMap('entities').get('node-2')),
      incoming: readGraphRecord(f.document.getMap('edges').get('arrow-in')),
      outgoing: readGraphRecord(f.document.getMap('edges').get('arrow-out')),
    };
    f.newActions();

    await f.command(f.client, 'delete', ['node-2'], () => {
      edges.delete('arrow-in');
      edges.delete('arrow-out');
      entities.delete('node-2');
    });
    um.stopCapturing();
    const [cascade] = f.newActions();
    assert.equal(cascade.command_kind, 'delete');
    assert.deepEqual(cascade.target_ids, ['node-2']);
    assert.equal(cascade.changes.length, 3);

    const undo = await f.step(f.client, um, 'undo', 'create', targets);
    assert.deepEqual(readGraphRecord(f.document.getMap('entities').get('node-2')), original.node);
    assert.deepEqual(readGraphRecord(f.document.getMap('edges').get('arrow-in')), original.incoming);
    assert.deepEqual(readGraphRecord(f.document.getMap('edges').get('arrow-out')), original.outgoing);
    const [restoration] = f.newActions();
    assert.equal(restoration.command_id, undo.command_id);
    assert.equal(restoration.command_kind, 'create');
    // Targets the client left out are repaired from the actual effects, so either choice is stored whole.
    assert.deepEqual(restoration.target_ids, ['arrow-in', 'arrow-out', 'node-2']);
    assert.deepEqual(restoration.actor, aliceActor);
    assert.deepEqual(restoration.changes.map(({ object_id, property, before }) => [object_id, property, before]).sort(),
      [['arrow-in', 'record', null], ['arrow-out', 'record', null], ['node-2', 'record', null]]);
    assert.ok(restoration.changes.every((change) => change.after !== null));
    assert.equal(f.document.getMap('entities').has(f.conceptId), true);
  });
}

/** The `before` or `after` value of every change of an action, by object and property. */
const valuesOf = (action, side) => action.changes
  .map((change) => [change.object_id, change.property, change[side]])
  .sort(([first, firstProperty], [second, secondProperty]) => `${first}:${firstProperty}`.localeCompare(`${second}:${secondProperty}`));

test('undo and redo of move, layout, rename, type change and direction flip are accepted with the original kind', { timeout: 5_000 }, async (t) => {
  const f = await undoFixture(t);
  const um = f.history();
  const entities = f.client.getMap('entities');
  const edges = f.client.getMap('edges');
  await f.command(f.client, 'create', ['flip-arrow'], () => edges.set('flip-arrow', newArrow('flip-arrow', f.conceptId, f.unchangedId)));
  um.stopCapturing();
  f.newActions();
  const cases = [
    ['move', [f.conceptId], () => setGraphPosition(entities.get(f.conceptId), { x: 50, y: 60 })],
    ['layout', [f.conceptId, f.unchangedId].sort(), () => {
      setGraphPosition(entities.get(f.conceptId), { x: 70, y: 80 });
      setGraphPosition(entities.get(f.unchangedId), { x: 90, y: 95 });
    }],
    ['set-field', [f.conceptId], () => setGraphField(entities.get(f.conceptId), 'label', 'Miles Davis Quintet', schema)],
    ['set-field', [f.conceptId], () => replaceGraphType(entities.get(f.conceptId), 'band', schema)],
    ['set-field', ['flip-arrow'], () => setGraphField(edges.get('flip-arrow'), 'flipped_direction', true, schema)],
  ];
  for (const [kind, targets, edit] of cases) {
    await f.command(f.client, kind, targets, edit);
    um.stopCapturing();
    const [original] = f.newActions();
    assert.equal(original.command_kind, kind);

    const undo = await f.step(f.client, um, 'undo', kind, targets);
    const [undone] = f.newActions();
    assert.equal(undone.command_id, undo.command_id);
    assert.equal(undone.command_kind, kind);
    assert.deepEqual(undone.target_ids, targets);
    assert.deepEqual(undone.actor, aliceActor);
    assert.deepEqual(valuesOf(undone, 'after'), valuesOf(original, 'before'));

    const redo = await f.step(f.client, um, 'redo', kind, targets);
    const [redone] = f.newActions();
    assert.equal(redone.command_id, redo.command_id);
    assert.equal(redone.command_kind, kind);
    assert.deepEqual(valuesOf(redone, 'after'), valuesOf(original, 'after'));
    assert.equal(new Set([original.command_id, undone.command_id, redone.command_id]).size, 3);
    um.stopCapturing();
  }
  assert.equal(readGraphRecord(f.document.getMap('entities').get(f.conceptId)).label, 'Miles Davis Quintet');
});

test('an undo is attributed to the account whose connection sent it, even for work another account authored', { timeout: 5_000 }, async (t) => {
  const f = await undoFixture(t);
  const aliceHistory = f.history();
  await f.command(f.client, 'create', ['node-alice'], () => f.client.getMap('entities').set('node-alice', newNode('node-alice')));
  aliceHistory.stopCapturing();

  const context = await f.runtime.server.configuration.onAuthenticate({
    token: 'bob-token', documentName: 'kb-music', connectionConfig: {}, socketId: 'undo-bob',
    requestParameters: new URLSearchParams({ roomGeneration: f.generation, graphRecordFormat: '3', activityCaptureFormat: String(ACTIVITY_CAPTURE_FORMAT) }),
  });
  const bob = new Connection({ readyState: 1, send() {}, close() {} }, new Request('http://localhost/kb-music'), f.document, 'undo-bob', context);
  f.connections.push(bob);
  await f.runtime.server.configuration.connected({ context, documentName: 'kb-music', instance: f.runtime.server.hocuspocus, socketId: 'undo-bob', connection: bob });
  const bobClient = new Y.Doc();
  f.clients.push(bobClient);
  Y.applyUpdate(bobClient, Y.encodeStateAsUpdate(f.document));
  const bobHistory = f.history(bobClient);
  await f.command(bobClient, 'create', ['node-bob'], () => bobClient.getMap('entities').set('node-bob', newNode('node-bob')), bob);
  bobHistory.stopCapturing();
  await f.step(bobClient, bobHistory, 'undo', 'delete', ['node-bob'], bob);
  await f.step(bobClient, bobHistory, 'redo', 'create', ['node-bob'], bob);
  // The same undo of Alice's own work, sent over Bob's connection, belongs to Bob.
  await f.step(f.client, aliceHistory, 'undo', 'delete', ['node-alice'], bob);

  const actions = f.newActions();
  assert.deepEqual(actions.map((action) => [action.actor.user_id, action.command_kind, action.target_ids]), [
    [ALICE_ID, 'create', ['node-alice']],
    [BOB_ID, 'create', ['node-bob']],
    [BOB_ID, 'delete', ['node-bob']],
    [BOB_ID, 'create', ['node-bob']],
    [BOB_ID, 'delete', ['node-alice']],
  ]);
  const bobUser = { user_id: BOB_ID, name: 'Bob Jansen', avatar: { initials: 'Bo', color: '#14B8A6' } };
  assert.deepEqual(actions[2].actor, bobUser);
  assert.deepEqual(actions[4].actor, bobUser);
  assert.equal(f.document.getMap('entities').has('node-alice'), false);
});

// Real client -> real server: the frames below are emitted by the frontend's own command
// transport (`runGraphCommand` + `attachGraphUndoManager` over a real `Y.UndoManager`) and
// fed to the real Connection path (descriptor, capacity guard, action capture). Nothing is
// hand-built. It needs the frontend's dependencies (`npm ci` in my-react-flow-app).
const frontendRoot = new URL('../../my-react-flow-app/', import.meta.url);
const frontend = await (async () => {
  try {
    const [ClientY, commands, records] = await Promise.all([
      import(new URL('node_modules/yjs/dist/yjs.mjs', frontendRoot)),
      import(new URL('src/collaboration/graphCommands.js', frontendRoot)),
      import(new URL('src/yjs/graphRecords.js', frontendRoot)),
    ]);
    const clientSchema = JSON.parse(await readFile(new URL('tests/fixtures/musicSchema.json', frontendRoot), 'utf8'));
    return { Y: ClientY, ...commands, ...records, schema: clientSchema };
  } catch (error) {
    if (error?.code === 'ERR_MODULE_NOT_FOUND') return null;
    throw error;
  }
})();
const contract = { skip: frontend ? false : 'my-react-flow-app dependencies are not installed', timeout: 5_000 };

async function clientContractFixture(t) {
  const f = await undoFixture(t);
  const { Y: ClientY } = frontend;
  const client = new ClientY.Doc();
  t.after(() => client.destroy());
  ClientY.applyUpdate(client, Y.encodeStateAsUpdate(f.document));
  const outgoing = [];
  const provider = {
    boundDocumentUpdateHandler() {},
    startSync() {},
    sendStateless: (json) => outgoing.push(JSON.parse(json)),
    configuration: { websocketProvider: { webSocket: { readyState: 1 } } },
  };
  frontend.attachGraphCommandTransport({
    document: client, provider, generation: f.generation, ownerIsCurrent: () => true,
    owner: { knowledgebase: 'music', token: 'kb-token', accountId: ALICE_ID, localOnly: false },
  });
  const undoManager = new ClientY.UndoManager(
    [client.getMap('entities'), client.getMap('edges')], { captureTransaction: frontend.isUndoableTransaction });
  frontend.attachGraphUndoManager(client, undoManager);
  const entities = client.getMap('entities');
  const edges = client.getMap('edges');
  /** Everything the client has emitted so far goes to the server, in order, and must be accepted. */
  const flush = async () => {
    const frames = outgoing.splice(0);
    for (const emitted of frames) {
      const reply = await f.send(emitted);
      assert.equal(reply.status, 'ok', `${emitted.type} ${emitted.command_kind ?? emitted.operation}`);
    }
    return frames;
  };
  const read = (map, id) => (map.get(id) ? frontend.readGraphRecord(map.get(id)) : undefined);
  /** The client's graph must equal the server's, record by record. */
  const assertConverged = () => {
    for (const [name, serverMap, clientMap] of [
      ['entities', f.document.getMap('entities'), entities], ['edges', f.document.getMap('edges'), edges],
    ]) {
      assert.deepEqual([...clientMap.keys()].sort(), [...serverMap.keys()].sort(), name);
      for (const id of clientMap.keys()) assert.deepEqual(read(clientMap, id), readGraphRecord(serverMap.get(id)), `${name} ${id}`);
    }
  };
  const node = (id, x = 5, y = 6) => frontend.createEntityRecord(
    { concept_uuid: id, type_name: 'musician', label: id, position_x: x, position_y: y }, frontend.schema);
  const arrow = (id, source, target) => frontend.createEdgeRecord(
    { arrow_uuid: id, type_name: 'generic_arrow', source_concept_uuid: source, target_concept_uuid: target,
      label_forward: 'knows', label_backward: 'known by' }, frontend.schema);
  const run = (descriptor, mutation) => assert.equal(frontend.runGraphCommand(client, descriptor, mutation), true);
  return { ...f, client, outgoing, undoManager, entities, edges, flush, read, assertConverged, node, arrow, run };
}

test('real client frames: undo and redo of a created concept with its arrow', contract, async (t) => {
  const c = await clientContractFixture(t);
  c.run({ kind: 'create', targets: ['node-1', 'arrow-1'] }, () => {
    c.client.transact(() => {
      c.entities.set('node-1', c.node('node-1'));
      c.edges.set('arrow-1', c.arrow('arrow-1', c.conceptId, 'node-1'));
    });
    return true;
  });
  await c.flush();
  c.assertConverged();

  assert.notEqual(c.undoManager.undo(), null);
  const [undo] = await c.flush();
  assert.equal(undo.command_kind, 'delete');
  assert.deepEqual(undo.target_ids, ['arrow-1', 'node-1']);
  assert.equal(c.document.getMap('entities').has('node-1'), false);
  assert.equal(c.document.getMap('edges').has('arrow-1'), false);
  c.assertConverged();

  assert.notEqual(c.undoManager.redo(), null);
  const [redo] = await c.flush();
  assert.equal(redo.command_kind, 'create');
  assert.equal(c.document.getMap('entities').has('node-1'), true);
  c.assertConverged();

  const actions = c.newActions();
  assert.deepEqual(actions.map((action) => [action.command_kind, action.target_ids, action.actor.user_id]), [
    ['create', ['arrow-1', 'node-1'], ALICE_ID],
    ['delete', ['arrow-1', 'node-1'], ALICE_ID],
    ['create', ['arrow-1', 'node-1'], ALICE_ID],
  ]);
  assert.equal(actions[1].command_id, undo.command_id);
  assert.deepEqual(actions[1].changes.map(({ object_id, after }) => [object_id, after]).sort(), [['arrow-1', null], ['node-1', null]]);
});

test('real client frames: undo and redo of a cascaded concept deletion', contract, async (t) => {
  const c = await clientContractFixture(t);
  c.run({ kind: 'create', targets: ['node-2', 'arrow-in', 'arrow-out'] }, () => {
    c.client.transact(() => {
      c.entities.set('node-2', c.node('node-2', 7, 8));
      c.edges.set('arrow-in', c.arrow('arrow-in', c.conceptId, 'node-2'));
      c.edges.set('arrow-out', c.arrow('arrow-out', 'node-2', c.unchangedId));
    });
    return true;
  });
  await c.flush();
  c.newActions();
  const before = { node: c.read(c.entities, 'node-2'), incoming: c.read(c.edges, 'arrow-in'), outgoing: c.read(c.edges, 'arrow-out') };

  // The same cascade the graph binding performs for a deleted concept.
  c.run({ kind: 'delete', targets: ['node-2'] }, () => {
    c.client.transact(() => {
      for (const [id, record] of c.edges) {
        if (['source_concept_uuid', 'target_concept_uuid'].some((field) => record.get(field) === 'node-2')) c.edges.delete(id);
      }
      c.entities.delete('node-2');
    });
    return true;
  });
  await c.flush();
  c.assertConverged();

  assert.notEqual(c.undoManager.undo(), null);
  const [undo] = await c.flush();
  assert.equal(undo.command_kind, 'create');
  assert.deepEqual(undo.target_ids, ['arrow-in', 'arrow-out', 'node-2']);
  assert.deepEqual(c.read(c.entities, 'node-2'), before.node);
  assert.deepEqual(c.read(c.edges, 'arrow-in'), before.incoming);
  assert.deepEqual(c.read(c.edges, 'arrow-out'), before.outgoing);
  c.assertConverged();

  assert.notEqual(c.undoManager.redo(), null);
  const [redo] = await c.flush();
  assert.equal(redo.command_kind, 'delete');
  assert.equal(c.document.getMap('entities').has('node-2'), false);
  c.assertConverged();

  const actions = c.newActions();
  assert.deepEqual(actions.map((action) => [action.command_kind, action.actor.user_id]),
    [['delete', ALICE_ID], ['create', ALICE_ID], ['delete', ALICE_ID]]);
  assert.deepEqual(actions[1].target_ids, ['arrow-in', 'arrow-out', 'node-2']);
  assert.deepEqual(actions[1].changes.map(({ object_id, before: previous }) => [object_id, previous]).sort(),
    [['arrow-in', null], ['arrow-out', null], ['node-2', null]]);
});

test('real client frames: undo and redo of move, layout and set-field', contract, async (t) => {
  const c = await clientContractFixture(t);
  c.run({ kind: 'create', targets: ['node-3', 'node-4'] }, () => {
    c.client.transact(() => { c.entities.set('node-3', c.node('node-3', 1, 2)); c.entities.set('node-4', c.node('node-4', 3, 4)); });
    return true;
  });
  await c.flush();
  c.newActions();
  const cases = [
    ['move', ['node-3'], () => frontend.setGraphPosition(c.entities.get('node-3'), { x: 50, y: 60 }),
      { 'node-3': { position_x: 1, position_y: 2 } }, { 'node-3': { position_x: 50, position_y: 60 } }],
    ['layout', ['node-3', 'node-4'], () => {
      c.client.transact(() => {
        frontend.setGraphPosition(c.entities.get('node-3'), { x: 70, y: 80 });
        frontend.setGraphPosition(c.entities.get('node-4'), { x: 90, y: 95 });
      });
      return true;
    }, { 'node-3': { position_x: 50, position_y: 60 }, 'node-4': { position_x: 3, position_y: 4 } },
    { 'node-3': { position_x: 70, position_y: 80 }, 'node-4': { position_x: 90, position_y: 95 } }],
    ['set-field', ['node-3'], () => frontend.setGraphField(c.entities.get('node-3'), 'label', 'Renamed', frontend.schema),
      { 'node-3': { label: 'node-3' } }, { 'node-3': { label: 'Renamed' } }],
  ];
  for (const [kind, targets, mutation, before, after] of cases) {
    c.run({ kind, targets }, mutation);
    await c.flush();
    c.newActions();
    const serverRecord = (id) => readGraphRecord(c.document.getMap('entities').get(id));

    assert.notEqual(c.undoManager.undo(), null);
    const [undo] = await c.flush();
    assert.equal(undo.command_kind, kind);
    assert.deepEqual(undo.target_ids, targets);
    for (const [id, values] of Object.entries(before)) assert.deepEqual({ ...serverRecord(id), ...values }, serverRecord(id));
    c.assertConverged();

    assert.notEqual(c.undoManager.redo(), null);
    const [redo] = await c.flush();
    assert.equal(redo.command_kind, kind);
    for (const [id, values] of Object.entries(after)) assert.deepEqual({ ...serverRecord(id), ...values }, serverRecord(id));
    c.assertConverged();

    const [undone, redone] = c.newActions();
    assert.equal(undone.command_kind, kind);
    assert.equal(redone.command_kind, kind);
    assert.deepEqual(undone.actor, aliceActor);
    assert.deepEqual(redone.actor, aliceActor);
    assert.equal(undone.command_id, undo.command_id);
    assert.equal(redone.command_id, redo.command_id);
    c.undoManager.stopCapturing();
  }
});

test('real client frames: Escape on a label input is accepted as its cancellation and keeps the earlier rename undoable', contract, async (t) => {
  const c = await clientContractFixture(t);
  c.run({ kind: 'create', targets: ['node-5'] }, () => { c.entities.set('node-5', c.node('node-5')); return true; });
  await c.flush();
  c.newActions();

  const session = (value) => {
    const handle = frontend.startGraphLabelInput(c.client, { objectKind: 'concept', objectId: 'node-5', property: 'label' });
    const write = (text) => c.run({
      kind: 'set-field', targets: ['node-5'], objectKind: 'concept', property: 'label', labelInput: handle,
    }, () => frontend.setGraphField(c.entities.get('node-5'), 'label', text, frontend.schema, { labelInput: handle }));
    write(value);
    return { handle, write };
  };
  const renamed = session('B');
  assert.equal(frontend.commitGraphLabelInput(c.client, renamed.handle), true);
  await c.flush();
  c.newActions();

  const typing = session('BX');
  typing.write('BXY');
  assert.equal(frontend.cancelGraphLabelInput(c.client, typing.handle, () => typing.write('B')), true);
  const frames = await c.flush();
  assert.deepEqual(frames.map((emitted) => emitted.operation ?? emitted.command_kind), ['start', 'set-field', 'set-field', 'cancel']);
  assert.ok(frames.at(-1).update, 'the cancellation carries the restoring update');
  assert.equal(readGraphRecord(c.document.getMap('entities').get('node-5')).label, 'B');
  c.assertConverged();
  assert.equal(c.undoManager.undoStack.length, 2);
  assert.equal(c.undoManager.redoStack.length, 0);
  // Two keystrokes and the restoration, which is the undo of the session's step, then the closure.
  const captured = captureDocumentChanges(c.document).changes.inputs.slice(-5).map((input) => input.kind);
  assert.deepEqual(captured, ['label-input-start', 'action', 'action', 'action', 'label-input-cancel']);
  const cancel = captureDocumentChanges(c.document).changes.inputs.at(-1);
  assert.equal(cancel.restoration.result, 'applied');
  assert.equal(cancel.actor.user_id, ALICE_ID);

  // One undo now undoes the committed rename.
  assert.notEqual(c.undoManager.undo(), null);
  await c.flush();
  assert.equal(readGraphRecord(c.document.getMap('entities').get('node-5')).label, 'node-5');
  c.assertConverged();
});

test('real client frames: a command run during an open label input is its own step and Escape passes the scope check', contract, async (t) => {
  const c = await clientContractFixture(t);
  c.run({ kind: 'create', targets: ['node-6'] }, () => { c.entities.set('node-6', c.node('node-6', 1, 2)); return true; });
  await c.flush();
  c.newActions();

  const handle = frontend.startGraphLabelInput(c.client, { objectKind: 'concept', objectId: 'node-6', property: 'label' });
  const write = (text) => c.run({
    kind: 'set-field', targets: ['node-6'], objectKind: 'concept', property: 'label', labelInput: handle,
  }, () => frontend.setGraphField(c.entities.get('node-6'), 'label', text, frontend.schema, { labelInput: handle }));
  write('typed');
  // A touch drag moves the concept while its label input is still open.
  c.run({ kind: 'move', targets: ['node-6'] }, () => frontend.setGraphPosition(c.entities.get('node-6'), { x: 50, y: 60 }));
  assert.equal(c.undoManager.undoStack.length, 3, 'create, label step and move are separate steps');
  assert.equal(frontend.cancelGraphLabelInput(c.client, handle, () => write('node-6')), true);

  const frames = await c.flush();
  assert.deepEqual(frames.map((emitted) => emitted.operation ?? emitted.command_kind), ['start', 'set-field', 'move', 'cancel']);
  const record = readGraphRecord(c.document.getMap('entities').get('node-6'));
  assert.equal(record.label, 'node-6');
  assert.deepEqual([record.position_x, record.position_y], [50, 60]);
  c.assertConverged();
  assert.equal(c.undoManager.undoStack.length, 2);
  assert.equal(c.undoManager.redoStack.length, 0);
  const cancel = captureDocumentChanges(c.document).changes.inputs.at(-1);
  assert.equal(cancel.kind, 'label-input-cancel');
  assert.equal(cancel.restoration.result, 'applied');

  // The move survived the Escape and is still the newest step.
  assert.notEqual(c.undoManager.undo(), null);
  await c.flush();
  const undone = readGraphRecord(c.document.getMap('entities').get('node-6'));
  assert.deepEqual([undone.position_x, undone.position_y], [1, 2]);
  c.assertConverged();
});
