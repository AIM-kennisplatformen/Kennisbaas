import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as Y from 'yjs';
import { Connection, MessageType } from '@hocuspocus/server';
import { createEncoder, toUint8Array, writeVarString, writeVarUint, writeVarUint8Array } from 'lib0/encoding';
import { createRuntime } from '../src/runtime.js';
import { createJournalCoordinator } from '../src/journal-coordinator.js';
import { createBackendClient } from '../src/backend-client.js';
import { graphSchema as schema, entityRecord } from './graph-fixtures.js';
import { ACTIVITY_CAPTURE_FORMAT } from '../src/room-registry.js';

const USER_ID = '1f50f919-6ef8-4673-b20e-21b92e311271';
const ATTEMPT_ID = '2b7c2f2e-3f0b-4c25-9b52-5d1c0f6f2a11';
const BACKUP_OWNER = '33333333-3333-4333-8333-333333333333';
const checkpoint = { kb_id: 'kb-id', data_epoch: 'epoch', applied_sequence: 0, applied_batch_id: null };

function frame(type, payload) {
  const encoder = createEncoder();
  writeVarString(encoder, 'kb-music');
  writeVarUint(encoder, type);
  if (type === MessageType.Stateless) writeVarString(encoder, JSON.stringify(payload));
  else { writeVarUint(encoder, 2); writeVarUint8Array(encoder, payload); }
  return toUint8Array(encoder);
}

async function until(predicate, message = 'condition') {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`Timed out waiting for ${message}`);
}

async function setup(t, { capture, holdTimeoutMs, applyGate } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'kb-publication-barrier-'));
  const applied = [];
  const captures = [];
  const backendClient = {
    async fetchConceptTemplates() { return schema; },
    async fetchGraph() { return { concepts: [], arrows: [], checkpoint }; },
    async inspectStartup() {
      return { status: 'ok', has_graph_database: true, has_graph_data: false, supported_semantic_formats: [1, 2, 3], activity_capture_format: ACTIVITY_CAPTURE_FORMAT };
    },
    async applyDelta(_slug, batch) {
      await applyGate?.(batch);
      applied.push(batch.sequence);
      return { checkpoint: { ...checkpoint, applied_sequence: batch.sequence, applied_batch_id: batch.batch_id } };
    },
    async capturePublication(slug, attemptId, body) {
      captures.push({ slug, attemptId, body: structuredClone(body), appliedAtCall: [...applied] });
      return await (capture?.(slug, attemptId, body) ?? { status: 'captured' });
    },
  };
  const journal = createJournalCoordinator({ backendClient, path: join(directory, 'journal.sqlite'), retryMs: 25 });
  let control;
  const runtime = createRuntime({
    backendClient, journalCoordinator: journal, roomIdleMaxWarmDocuments: 2, serviceToken: 'service-token',
    ...(holdTimeoutMs === undefined ? {} : { publicationHoldTimeoutMs: holdTimeoutMs }),
    verifyToken: async () => ({ user_id: USER_ID, kb_id: 'kb-id', username: 'alice', kb_slug: 'music', schema_name: 'music', team_id: 'team-a', is_admin_context: false }),
    httpServerFactory: (handler) => { control = handler; return { listening: false }; },
  });
  t.after(async () => { await runtime.close(); await rm(directory, { recursive: true, force: true }); });
  runtime.setReady();
  let status;
  let result;
  await control({ url: '/startup-status/kb-music', method: 'GET', headers: { authorization: 'Bearer kb-token' },
    async *[Symbol.asyncIterator]() {} }, { writeHead(value) { status = value; }, end(value) { result = JSON.parse(value); } });
  assert.equal(status, 200);
  const generation = result.room_generation;
  const instance = runtime.server.hocuspocus;
  const document = instance.documents.get('kb-music');
  const context = await runtime.server.configuration.onAuthenticate({ token: 'kb-token', documentName: 'kb-music',
    connectionConfig: {}, requestParameters: new URLSearchParams({ roomGeneration: generation, graphRecordFormat: '3', activityCaptureFormat: String(ACTIVITY_CAPTURE_FORMAT) }), socketId: 'socket' });
  const connection = new Connection({ readyState: 1, send() {}, close() {} }, new Request('http://localhost/kb-music'), document, 'socket', context);
  const replies = [];
  connection.sendStateless = (payload) => replies.push(JSON.parse(payload));
  await runtime.server.configuration.connected({ context, documentName: 'kb-music', instance, socketId: 'socket', connection });
  const publish = (requestId = 'p1', overrides = {}) => connection.handleMessage(frame(MessageType.Stateless, {
    type: 'publish-capture', request_id: requestId, room_generation: generation, attempt_id: ATTEMPT_ID, ...overrides }));
  const results = (requestId) => replies.filter((reply) => reply.type === 'publish-capture-result' && reply.request_id === requestId);
  return { runtime, journal, document, connection, replies, generation, publish, results, applied, captures };
}

const editFrame = (id, label) => {
  const client = new Y.Doc();
  client.getMap('entities').set(id, entityRecord({ concept_uuid: id, label }));
  const update = Y.encodeStateAsUpdate(client);
  client.destroy();
  return frame(MessageType.Sync, update);
};

test('barrier with no new writes captures the applied prefix and releases the hold', async (t) => {
  const state = await setup(t);
  state.publish();
  await until(() => state.results('p1').length === 1, 'barrier reply');
  const [reply] = state.results('p1');
  assert.deepEqual(reply, { type: 'publish-capture-result', request_id: 'p1', room_generation: state.generation,
    attempt_id: ATTEMPT_ID, status: 'ok' });
  assert.deepEqual(state.captures, [{ slug: 'music', attemptId: ATTEMPT_ID, appliedAtCall: [],
    body: { user_id: USER_ID, checkpoint: { kb_id: 'kb-id', data_epoch: 'epoch', applied_sequence: 0 } } }]);
  state.journal.holdProjection('kb-id', 'epoch').release();
});

test('barrier captures pending edits and an already-applied prefix; later edits wait for release', async (t) => {
  const captureGate = Promise.withResolvers();
  const state = await setup(t, { capture: () => captureGate.promise.then(() => ({ status: 'captured' })) });
  state.connection.handleMessage(editFrame('one', 'Before barrier'));
  state.publish();
  state.connection.handleMessage(editFrame('two', 'After barrier'));
  state.connection.handleMessage(frame(MessageType.Stateless, { type: 'accept', request_id: 'later', room_generation: state.generation }));
  await until(() => state.captures.length === 1, 'backend capture call');
  assert.equal(state.captures[0].body.checkpoint.applied_sequence, 1);
  assert.deepEqual(state.captures[0].appliedAtCall, [1]);
  await until(() => state.replies.some((reply) => reply.type === 'acceptance' && reply.request_id === 'later'), 'later acceptance');
  assert.equal((await state.journal.status('kb-id', 'epoch')).accepted_sequence, 2);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(state.applied, [1]);
  assert.equal(state.results('p1').length, 0);
  captureGate.resolve();
  await until(() => state.results('p1').length === 1, 'barrier reply');
  assert.equal(state.results('p1')[0].status, 'ok');
  await state.journal.waitForApplied('kb-id', 'epoch', 2);
  assert.deepEqual(state.applied, [1, 2]);
});

test('a prefix that is already applied still captures at exactly that sequence', async (t) => {
  const state = await setup(t);
  state.connection.handleMessage(editFrame('one', 'Applied first'));
  state.connection.handleMessage(frame(MessageType.Stateless, { type: 'accept', request_id: 'first', room_generation: state.generation }));
  await until(() => state.replies.some((reply) => reply.type === 'acceptance'), 'acceptance');
  await state.journal.waitForApplied('kb-id', 'epoch', 1);
  state.publish();
  await until(() => state.results('p1').length === 1, 'barrier reply');
  assert.equal(state.results('p1')[0].status, 'ok');
  assert.equal(state.captures[0].body.checkpoint.applied_sequence, 1);
});

test('backend failure reports CAPTURE_FAILED with the backend code and releases the hold', async (t) => {
  const state = await setup(t, { capture: async () => { throw Object.assign(new Error('HTTP 409'), { backendErrorCode: 'CHECKPOINT_MISMATCH' }); } });
  state.connection.handleMessage(editFrame('one', 'Captured'));
  state.publish();
  await until(() => state.results('p1').length === 1, 'barrier reply');
  assert.equal(state.results('p1')[0].status, 'error');
  assert.equal(state.results('p1')[0].errorCode, 'CHECKPOINT_MISMATCH');
  state.journal.holdProjection('kb-id', 'epoch').release();
  state.connection.handleMessage(editFrame('two', 'Later'));
  state.connection.handleMessage(frame(MessageType.Stateless, { type: 'accept', request_id: 'later', room_generation: state.generation }));
  await until(() => state.replies.some((reply) => reply.request_id === 'later'), 'later acceptance');
  await state.journal.waitForApplied('kb-id', 'epoch', 2);
});

test('backend failure without a classified code reports CAPTURE_FAILED', async (t) => {
  const state = await setup(t, { capture: async () => { throw new Error('connection refused'); } });
  state.publish();
  await until(() => state.results('p1').length === 1, 'barrier reply');
  assert.equal(state.results('p1')[0].errorCode, 'CAPTURE_FAILED');
});

test('a hung capture times out with TIMEOUT and releases the hold so later edits project', async (t) => {
  const state = await setup(t, { holdTimeoutMs: 60, capture: () => new Promise(() => {}) });
  state.connection.handleMessage(editFrame('one', 'Captured'));
  state.publish();
  await until(() => state.results('p1').length === 1, 'timeout reply');
  assert.equal(state.results('p1')[0].errorCode, 'TIMEOUT');
  state.connection.handleMessage(editFrame('two', 'Later'));
  state.connection.handleMessage(frame(MessageType.Stateless, { type: 'accept', request_id: 'later', room_generation: state.generation }));
  await until(() => state.replies.some((reply) => reply.request_id === 'later'), 'later acceptance');
  await state.journal.waitForApplied('kb-id', 'epoch', 2);
  assert.equal(state.results('p1').length, 1);
  state.journal.holdProjection('kb-id', 'epoch').release();
});

test('a projection that never reaches the barrier times out without calling the backend', async (t) => {
  const never = new Promise(() => {});
  const state = await setup(t, { holdTimeoutMs: 80, applyGate: () => never });
  state.connection.handleMessage(editFrame('one', 'Stuck'));
  state.publish();
  await until(() => state.results('p1').length === 1, 'timeout reply');
  assert.equal(state.results('p1')[0].errorCode, 'TIMEOUT');
  assert.deepEqual(state.captures, []);
  state.journal.holdProjection('kb-id', 'epoch').release();
});

test('publishing is refused while backup ownership is active and never installs a hold', async (t) => {
  const state = await setup(t);
  await state.journal.acquireBackup(BACKUP_OWNER);
  state.publish();
  await until(() => state.results('p1').length === 1, 'refusal');
  assert.equal(state.results('p1')[0].errorCode, 'PUBLISH_BLOCKED');
  assert.deepEqual(state.captures, []);
  await state.journal.releaseBackup(BACKUP_OWNER);
  state.journal.holdProjection('kb-id', 'epoch').release();
});

test('backup acquisition while the barrier waits for projection cancels the hold with PUBLISH_BLOCKED', async (t) => {
  const gate = Promise.withResolvers();
  const state = await setup(t, { applyGate: () => gate.promise });
  state.connection.handleMessage(editFrame('one', 'Waiting'));
  state.publish();
  await until(() => state.journal.status('kb-id', 'epoch').then(() => true), 'journal');
  await until(() => state.document.__acceptedRevision >= 1, 'barrier acceptance');
  const acquisition = state.journal.acquireBackup(BACKUP_OWNER, { timeoutMs: 5_000 });
  await until(() => state.results('p1').length === 1, 'cancelled reply');
  assert.equal(state.results('p1')[0].errorCode, 'PUBLISH_BLOCKED');
  assert.deepEqual(state.captures, []);
  gate.resolve();
  await acquisition;
  await state.journal.releaseBackup(BACKUP_OWNER);
});

test('a second capture on the same room while one is active is refused', async (t) => {
  const gate = Promise.withResolvers();
  const state = await setup(t, { capture: () => gate.promise.then(() => ({ status: 'captured' })) });
  state.publish('p1');
  await until(() => state.captures.length === 1, 'first capture');
  state.publish('p2');
  await until(() => state.results('p2').length === 1, 'second refusal');
  assert.equal(state.results('p2')[0].errorCode, 'PUBLISH_BLOCKED');
  gate.resolve();
  await until(() => state.results('p1').length === 1, 'first reply');
  assert.equal(state.results('p1')[0].status, 'ok');
});

test('invalid, stale-generation and unauthenticated capture frames never touch the journal hold or backend', async (t) => {
  const state = await setup(t);
  const hook = state.runtime.server.configuration.onStateless;
  const send = (payload, context) => hook({ document: state.document, documentName: 'kb-music', connection: state.connection,
    ...(context === undefined ? {} : { context }), payload: JSON.stringify(payload) });
  const base = { type: 'publish-capture', request_id: 'x', room_generation: state.generation, attempt_id: ATTEMPT_ID };
  await send({ ...base, request_id: 'bad-attempt', attempt_id: 'not-a-uuid' });
  await send({ ...base, request_id: 'extra', unexpected: true });
  await send({ ...base, request_id: 'stale', room_generation: 'B'.repeat(32) });
  await send({ ...base, request_id: 'anonymous' }, {});
  assert.equal(state.results('bad-attempt')[0].errorCode, 'INVALID_REQUEST');
  assert.equal(state.results('extra')[0].errorCode, 'INVALID_REQUEST');
  assert.equal(state.results('stale')[0].errorCode, 'ROOM_GENERATION_CHANGED');
  assert.equal(state.results('anonymous')[0].errorCode, 'AUTHENTICATION_FAILED');
  assert.deepEqual(state.captures, []);
  state.journal.holdProjection('kb-id', 'epoch').release();
});

test('backend client posts the capture body to the internal route and surfaces the backend error code', async () => {
  const requests = [];
  const client = createBackendClient({ backendUrl: 'http://backend.test/', serviceToken: 'secret', fetchImpl: async (url, options) => {
    requests.push({ url, options });
    return requests.length === 1
      ? new Response(JSON.stringify({ status: 'captured' }))
      : new Response(JSON.stringify({ detail: { errorCode: 'CHECKPOINT_MISMATCH', message: 'x' } }), { status: 409 });
  } });
  const body = { user_id: USER_ID, checkpoint: { kb_id: 'kb-id', data_epoch: 'epoch', applied_sequence: 3 } };
  assert.deepEqual(await client.capturePublication('music', ATTEMPT_ID, body), { status: 'captured' });
  assert.equal(requests[0].url, `http://backend.test/internal/knowledgebases/music/publication/attempts/${ATTEMPT_ID}/capture`);
  assert.equal(requests[0].options.method, 'POST');
  assert.equal(requests[0].options.headers.Authorization, 'Bearer secret');
  assert.deepEqual(JSON.parse(requests[0].options.body), body);
  await assert.rejects(client.capturePublication('music', ATTEMPT_ID, body), (error) => {
    assert.equal(error.backendErrorCode, 'CHECKPOINT_MISMATCH');
    assert.equal(error.status, 409);
    return true;
  });
});
