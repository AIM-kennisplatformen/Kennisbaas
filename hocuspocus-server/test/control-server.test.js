import http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { createControlRequestHandler } from '../src/control-server.js';
import { entityRecord } from './graph-fixtures.js';
import { ACTIVITY_CAPTURE_FORMAT } from '../src/room-registry.js';

const receipt = { kb_id: 'kb-id', data_epoch: 'epoch', accepted_sequence: 4, applied_sequence: 1, batch_id: 'batch', accepted_at: '2026-10-08T12:00:00.000Z' };
async function mountControl(t, overrides = {}) {
  const state = { ready: overrides.ready ?? true };
  const handler = createControlRequestHandler({
    documents: overrides.documents ?? new Map(), isReady: () => state.ready, serviceToken: 'service-token',
    backendClient: { async inspectStartup() { return { has_graph_data: true, supported_semantic_formats: [1, 2, 3], activity_capture_format: ACTIVITY_CAPTURE_FORMAT }; } },
    verifyToken: async (token) => {
      if (token !== 'kb-token') throw new Error('invalid');
      return { user_id: '1f50f919-6ef8-4673-b20e-21b92e311271', kb_id: 'kb-id', username: 'alice',
        kb_slug: 'music', schema_name: 'music', team_id: 'team-a', is_admin_context: false };
    },
    acceptDocumentChanges: async () => receipt,
    journalCoordinator: { async status() { return { ...receipt, applied_sequence: 4 }; }, async waitForApplied() {} },
    ...overrides,
  });
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { state, request: (url, options) => fetch(`http://127.0.0.1:${server.address().port}${url}`, options) };
}
function servicePost(body) {
  return { method: 'POST', headers: { Authorization: 'Bearer service-token', 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) };
}

test('control health retains readiness and CORS behavior', async (t) => {
  const control = await mountControl(t, { ready: false });
  assert.equal((await control.request('/health')).status, 503);
  const options = await control.request('/anything', { method: 'OPTIONS' });
  assert.equal(options.status, 204);
  assert.equal(options.headers.get('access-control-allow-origin'), '*');
  assert.equal(options.headers.get('access-control-allow-methods'), 'GET,POST,OPTIONS');
  assert.equal(options.headers.get('access-control-allow-headers'), 'Authorization, Content-Type');
  control.state.ready = true;
  assert.deepEqual(await (await control.request('/health')).json(), { status: 'ok' });
});

test('startup requires KB-entry authentication and preserves room generation readiness', async (t) => {
  const control = await mountControl(t, { openRoom: async () => ({ loadState: 'loaded', generation: 'A'.repeat(32) }) });
  assert.equal((await control.request('/startup-status/kb-music')).status, 401);
  assert.equal((await control.request('/startup-status/kb-music', { headers: { Authorization: 'Bearer service-token' } })).status, 401);
  const response = await control.request('/startup-status/kb-music', { headers: { Authorization: 'Bearer kb-token' } });
  assert.equal(response.status, 200);
  const startup = await response.json();
  assert.equal(startup.room_generation, 'A'.repeat(32));
  assert.equal(startup.graph_record_format, 3);
});

test('startup returns HTTP503 for authentication service unavailability without opening the room', async (t) => {
  let opened = false;
  const control = await mountControl(t, {
    verifyToken: async () => {
      throw Object.assign(new Error('private verifier details kb-token'), { code: 'AUTHENTICATION_SERVICE_UNAVAILABLE' });
    },
    openRoom: async () => { opened = true; },
  });
  const response = await control.request('/startup-status/kb-music', { headers: { Authorization: 'Bearer kb-token' } });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    status: 'error', documentName: 'kb-music', errorCode: 'AUTHENTICATION_SERVICE_UNAVAILABLE',
  });
  assert.equal(opened, false);
});

test('startup keeps unclassified verifier failures as HTTP401', async (t) => {
  const control = await mountControl(t, {
    verifyToken: async () => {
      throw Object.assign(new Error('AUTHENTICATION_SERVICE_UNAVAILABLE'), { code: 'ECONNREFUSED' });
    },
  });
  const response = await control.request('/startup-status/kb-music', { headers: { Authorization: 'Bearer kb-token' } });
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), {
    status: 'error', documentName: 'kb-music', errorCode: 'AUTHENTICATION_FAILED',
  });
});

test('protected flush and maintenance reject KB-entry credentials', async (t) => {
  const control = await mountControl(t);
  assert.equal((await control.request('/flush/kb-music', { method: 'POST', headers: { Authorization: 'Bearer kb-token' } })).status, 401);
  assert.equal((await control.request('/maintenance/kb-music/acquire', { method: 'POST' })).status, 401);
});

test('service flush accepts the captured revision without requiring room quiescence or TypeDB application', async (t) => {
  const document = new Y.Doc();
  document.getMap('entities').set('one', entityRecord({ concept_uuid: 'one', label: 'One' }));
  let appliedWaits = 0;
  const control = await mountControl(t, { documents: new Map([['kb-music', document]]),
    acceptDocumentChanges: async () => {
      document.getMap('entities').set('two', entityRecord({ concept_uuid: 'two', label: 'Later edit' }));
      return receipt;
    },
    journalCoordinator: { async waitForApplied() { appliedWaits += 1; } },
  });
  const response = await control.request('/flush/kb-music', servicePost());
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.accepted_sequence, 4);
  assert.equal(result.applied_sequence, 1);
  assert.equal(appliedWaits, 0);
  assert.equal('state_vector' in result, false);
  document.destroy();
});

test('service readback flush waits for exactly the requested applied checkpoint, not later edits', async (t) => {
  const document = new Y.Doc();
  document.__journalCheckpoint = { kb_id: 'kb-id', data_epoch: 'epoch' };
  let accepted = false;
  let requested;
  const control = await mountControl(t, { documents: new Map([['kb-music', document]]),
    acceptDocumentChanges: async () => { accepted = true; return receipt; },
    journalCoordinator: {
      async waitForApplied(kbId, epoch, sequence) { requested = { kbId, epoch, sequence }; },
      async status() { return { ...receipt, accepted_sequence: 9, applied_sequence: 4 }; },
    },
  });
  const response = await control.request('/flush/kb-music', servicePost({ checkpoint: { kb_id: 'kb-id', data_epoch: 'epoch', accepted_sequence: 4 } }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).accepted_sequence, 4);
  assert.deepEqual(requested, { kbId: 'kb-id', epoch: 'epoch', sequence: 4 });
  assert.equal(accepted, false);
  document.destroy();
});

test('a failed durable append remains an error and the obsolete HTTP client confirmation is gone', async (t) => {
  const document = new Y.Doc();
  const control = await mountControl(t, { documents: new Map([['kb-music', document]]),
    acceptDocumentChanges: async () => { throw new Error('secret storage details'); } });
  const failed = await control.request('/flush/kb-music', servicePost());
  assert.equal(failed.status, 503);
  assert.deepEqual(await failed.json(), { status: 'error', errorCode: 'PERSISTENCE_FAILED' });
  assert.equal((await control.request('/confirm-persistence/kb-music', servicePost())).status, 404);
  document.destroy();
});

test('maintenance transfers explicit immutable stream ownership and rejects malformed bodies', async (t) => {
  let acquired;
  let released;
  const control = await mountControl(t, {
    async acquireMaintenance(documentName, kbId, ownershipId) { acquired = { documentName, kbId, ownershipId }; return { ownership_id: ownershipId }; },
    async releaseMaintenance(documentName, kbId, ownershipId) { released = { documentName, kbId, ownershipId }; },
  });
  assert.equal((await control.request('/maintenance/kb-music/acquire', servicePost({}))).status, 400);
  assert.equal((await control.request('/maintenance/kb-music/acquire', servicePost({ kb_id: 'kb-id' }))).status, 400);
  const response = await control.request('/maintenance/kb-music/acquire', servicePost({ kb_id: 'kb-id', ownership_id: 'owner' }));
  assert.deepEqual(await response.json(), { ownership_id: 'owner' });
  assert.deepEqual(acquired, { documentName: 'kb-music', kbId: 'kb-id', ownershipId: 'owner' });
  assert.equal((await control.request('/maintenance/kb-music/release', servicePost({ kb_id: 'kb-id', ownership_id: 'owner' }))).status, 200);
  assert.deepEqual(released, { documentName: 'kb-music', kbId: 'kb-id', ownershipId: 'owner' });
});

test('service unload accepts dirty values before destroying an unregistered document', async (t) => {
  const document = new Y.Doc();
  const documents = new Map([['kb-music', document]]);
  let accepted = false;
  const control = await mountControl(t, { documents, acceptDocumentChanges: async () => { accepted = true; return receipt; } });
  const response = await control.request('/unload/kb-music', servicePost());
  assert.equal(response.status, 200);
  assert.equal(accepted, true);
  assert.equal(document.isDestroyed, true);
  assert.equal(documents.size, 0);
});

test('maintenance recovery inventory is restricted to service authentication', async (t) => {
  const lease = { ownership_id: 'owner', kb_id: 'kb-id', slug: 'music' };
  const control = await mountControl(t, { journalCoordinator: { async leases() { return [lease]; } } });
  assert.equal((await control.request('/maintenance')).status, 401);
  assert.equal((await control.request('/maintenance', { headers: { Authorization: 'Bearer kb-token' } })).status, 401);
  const response = await control.request('/maintenance', { headers: { Authorization: 'Bearer service-token' } });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { leases: [lease] });
});

for (const row of [
  { code: 'ACTIVITY_BACKEND_INCOMPATIBLE', status: 409, expected: 'ACTIVITY_BACKEND_INCOMPATIBLE' },
  { code: undefined, status: 503, expected: 'STARTUP_STATUS_UNAVAILABLE' },
]) {
  test(`backend startup ${row.code ?? 'unavailability'} keeps its correct retry boundary`, async (t) => {
    const control = await mountControl(t, { backendClient: {
      async inspectStartup() { throw Object.assign(new Error('Backend startup refused'), { code: row.code }); },
    } });
    const response = await control.request('/startup-status/kb-music', { headers: { Authorization: 'Bearer kb-token' } });
    assert.equal(response.status, row.status);
    assert.equal((await response.json()).errorCode, row.expected);
  });
}
