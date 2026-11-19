import http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createControlRequestHandler } from '../src/control-server.js';
import { createPresenceTracker } from '../src/presence.js';

function clock(start = Date.parse('2026-11-12T10:00:00.000Z')) {
  let current = start;
  return { now: () => current, advance: (ms) => { current += ms; } };
}

test('presence lists every open connection per room, oldest first, with its last edit', () => {
  const time = clock();
  const presence = createPresenceTracker({ now: time.now });
  presence.connected('socket-a', { documentName: 'kb-jazz', name: 'Ada' });
  time.advance(60_000);
  presence.connected('socket-b', { documentName: 'kb-jazz', name: 'Ben' });
  presence.connected('socket-c', { documentName: 'kb-food', name: 'Cas' });
  time.advance(5_000);
  presence.changed('socket-a', 'kb-jazz');
  presence.changed('', 'kb-food'); // server-side change: no connection, not an edit by anyone

  assert.deepEqual(presence.snapshot(), {
    generatedAt: '2026-11-12T10:01:05.000Z',
    rooms: [
      {
        documentName: 'kb-food',
        lastChangeAt: null,
        editors: [{ name: 'Cas', connectedAt: '2026-11-12T10:01:00.000Z', lastChangeAt: null }],
      },
      {
        documentName: 'kb-jazz',
        lastChangeAt: '2026-11-12T10:01:05.000Z',
        editors: [
          { name: 'Ada', connectedAt: '2026-11-12T10:00:00.000Z', lastChangeAt: '2026-11-12T10:01:05.000Z' },
          { name: 'Ben', connectedAt: '2026-11-12T10:01:00.000Z', lastChangeAt: null },
        ],
      },
    ],
  });
});

test('one socket can carry several rooms; a disconnect closes only that room', () => {
  const presence = createPresenceTracker({ now: clock().now });
  presence.connected('socket-a', { documentName: 'kb-jazz', name: 'Ada' });
  presence.connected('socket-a', { documentName: 'kb-food', name: 'Ada' });

  presence.disconnected('socket-a', 'kb-jazz');

  assert.deepEqual(presence.snapshot().rooms.map((room) => room.documentName), ['kb-food']);
  presence.disconnected('socket-a', 'kb-food');
  assert.deepEqual(presence.snapshot().rooms, []);
});

test('a connection without a known name is still counted', () => {
  const presence = createPresenceTracker({ now: clock().now });
  presence.connected('socket-a', { documentName: 'kb-jazz' });

  assert.equal(presence.snapshot().rooms[0].editors[0].name, 'Unknown user');
});

async function mountControl(t, presence) {
  const handler = createControlRequestHandler({
    documents: new Map(), isReady: () => true, serviceToken: 'service-token',
    backendClient: {}, verifyToken: async () => ({ kb_slug: 'jazz' }),
    acceptDocumentChanges: async () => ({}), journalCoordinator: {},
    presence,
  });
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return (url, options) => fetch(`http://127.0.0.1:${server.address().port}${url}`, options);
}

test('the presence route is for the backend only and adds each room\'s knowledgebase slug', async (t) => {
  const presence = createPresenceTracker({ now: clock().now });
  presence.connected('socket-a', { documentName: 'kb-jazz-archive', name: 'Ada' });
  const request = await mountControl(t, presence);

  assert.equal((await request('/presence')).status, 401);
  assert.equal((await request('/presence', { headers: { Authorization: 'Bearer kb-token' } })).status, 401);

  const response = await request('/presence', { headers: { Authorization: 'Bearer service-token' } });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.generatedAt, '2026-11-12T10:00:00.000Z');
  assert.deepEqual(body.rooms.map((room) => [room.kbSlug, room.editors.map((editor) => editor.name)]), [
    ['jazz-archive', ['Ada']],
  ]);
});
