import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { Connection, MessageType } from '@hocuspocus/server';
import { createEncoder, toUint8Array, writeVarString, writeVarUint, writeVarUint8Array } from 'lib0/encoding';
import { createRuntime } from '../src/runtime.js';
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
  const backendClient = { async fetchConceptTemplates() { return schema; }, async fetchGraph() { return { concepts: [], arrows: [] }; } };
  const journal = createJournalFake(backendClient, options);
  let control;
  const runtime = createRuntime({
    backendClient, journalCoordinator: journal, roomIdleMaxWarmDocuments: 2,
    serviceToken: 'service-token', verifyToken: async () => ({ username: 'alice', kb_slug: 'music' }),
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
    connectionConfig: {}, requestParameters: new URLSearchParams({ roomGeneration: generation, graphRecordFormat: '2' }), socketId: 'socket' });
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
