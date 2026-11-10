import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import * as Y from 'yjs';
import * as sync from 'y-protocols/sync';
import { readGraphRecord } from '../../src/yjs/graphRecords.js';

const appRoot = fileURLToPath(new URL('../../', import.meta.url));
const firstId = '2d6c7c1d-3fd4-4d65-87ec-c3cf11021270';
const secondId = '8e7b41f6-20e6-4053-8655-f9fe96b21270';
const generation = `${'A'.repeat(31)}1`;
const html = '<!doctype html><div id="root"></div><script type="module" src="/tests/native/graph-command-wire-client.js"></script>';
const commandFrames = (snapshot, socket = snapshot.socket) => snapshot.frames.filter((entry) => entry.socket === socket && entry.kind === 'command');

async function fixture(t) {
  const cacheDir = await mkdtemp(join(tmpdir(), 'graph-command-wire-'));
  const vite = await createServer({
    root: appRoot, configFile: false, cacheDir,
    optimizeDeps: { noDiscovery: true, include: [
      'react', 'react-dom/client', 'jotai', 'jotai-family', 'jotai/utils', '@hocuspocus/provider',
      '@hocuspocus/common', 'yjs', 'y-protocols/sync', 'lib0/encoding', 'lib0/decoding', '@lexical/yjs', 'lexical',
    ] },
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [{
      name: 'graph-command-wire-contract',
      configureServer(server) {
        server.middlewares.use('/__command-wire-test.html', (_request, response) => {
          response.setHeader('Content-Type', 'text/html');
          response.end(html);
        });
      },
    }],
  });
  const http = createHttpServer(vite.middlewares);
  let browser;
  let page;
  const pageErrors = [];
  t.after(async () => {
    try {
      if (page && !page.isClosed()) await page.evaluate(() => window.commandWire?.dispose());
    } finally {
      await browser?.close();
      await new Promise((resolve, reject) => http.close((error) => error ? reject(error) : resolve()));
      await vite.close();
      await rm(cacheDir, { recursive: true, force: true });
    }
  });
  await new Promise((resolve) => http.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch();
  page = await browser.newPage();
  const pageFailure = Promise.withResolvers();
  pageFailure.promise.catch(() => {});
  page.on('pageerror', (error) => { pageErrors.push(error.message); pageFailure.reject(error); });
  await page.route('**/startup-status/**', (route) => route.fulfill({
    contentType: 'application/json',
    headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'Authorization', 'access-control-allow-methods': 'GET, OPTIONS' },
    body: JSON.stringify({ room_generation: generation, loadState: 'loaded', graph_record_format: 2, activity_capture_format: 5 }),
  }));
  await page.goto(`http://127.0.0.1:${http.address().port}/__command-wire-test.html`);
  await Promise.race([
    page.waitForFunction(() => window.commandWire && (window.commandWire.ready() || window.commandWire.errors().length > 0)),
    pageFailure.promise,
  ]);
  assert.deepEqual(await page.evaluate(() => window.commandWire.errors()), []);
  const bootstrap = await page.evaluate(() => window.commandWire.snapshot());
  assert.equal(bootstrap.local.label, 'Miles Davis');
  assert.equal(bootstrap.local.position_x, 12);
  assert.equal(bootstrap.local.position_y, 34);
  assert.deepEqual(bootstrap.frames.filter((entry) => entry.kind === 'command'), []);
  await page.evaluate(() => window.commandWire.prepare());
  return { page, pageErrors };
}

function assertCommandShape(command) {
  assert.deepEqual(Object.keys(command).sort(), ['type', 'request_id', 'room_generation', 'command_id', 'command_kind', 'target_ids', 'update'].sort());
  assert.equal(command.type, 'changes-command');
  assert.equal(command.room_generation, generation);
  assert.match(command.command_id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  assert.equal(typeof command.request_id, 'string');
  assert.ok(command.request_id.length > 0);
}
function peerFromBaseline(baseline) {
  const peer = new Y.Doc();
  Y.applyUpdate(peer, Buffer.from(baseline, 'base64'));
  return peer;
}


test('guarded command wire preserves binding origin original targets and concrete peer values', { timeout: 30_000 }, async (t) => {
  const { page, pageErrors } = await fixture(t);
  assert.equal(await page.evaluate(() => window.commandWire.move(22)), true);
  const snapshot = await page.evaluate(() => window.commandWire.snapshot());
  assert.deepEqual(snapshot.errors, []);
  assert.deepEqual(snapshot.origins, [true]);
  assert.equal(snapshot.local.label, 'Miles Davis');
  assert.deepEqual([snapshot.local.position_x, snapshot.local.position_y], [22, 34]);
  assert.deepEqual([snapshot.first.position_x, snapshot.first.position_y], [22, 34]);
  assert.deepEqual([snapshot.second.position_x, snapshot.second.position_y], [100, 134]);
  const frames = commandFrames(snapshot);
  assert.equal(frames.length, 1, 'the existing guarded operation must emit one combined semantic command/update');
  const command = frames[0].payload;
  assertCommandShape(command);
  assert.equal(command.command_kind, 'move');
  assert.deepEqual([...command.target_ids].sort(), [firstId, secondId].sort());
  assert.deepEqual(snapshot.transitions, [{
    source: 'command', command_id: command.command_id,
    before: { x: 12, y: 34 }, after: { x: 22, y: 34 }, label: 'Miles Davis',
  }]);
  assert.equal(snapshot.frames.some((entry) => entry.kind === 'sync' && entry.subtype === 2), false);
  const peer = peerFromBaseline(snapshot.baseline);
  t.after(() => peer.destroy());
  Y.applyUpdate(peer, Buffer.from(command.update, 'base64'));
  const changed = readGraphRecord(peer.getMap('entities').get(firstId));
  const unchanged = readGraphRecord(peer.getMap('entities').get(secondId));
  assert.equal(changed.label, 'Miles Davis');
  assert.deepEqual([changed.position_x, changed.position_y], [22, 34]);
  assert.equal(unchanged.label, 'Nina Simone');
  assert.deepEqual([unchanged.position_x, unchanged.position_y], [100, 134]);
  assert.notEqual(snapshot.persistence, 'accepted');
  assert.deepEqual(pageErrors, []);
});

async function reconnect(page) {
  await page.evaluate(() => window.commandWire.reconnect());
  await page.waitForFunction(() => window.commandWire.reconnected());
  return await page.evaluate(() => window.commandWire.snapshot());
}
function assertReplayBeforeSync(snapshot, originals) {
  const relevant = snapshot.frames.filter((entry) => entry.socket === snapshot.socket && (entry.kind === 'command' || entry.kind === 'sync'));
  assert.deepEqual(relevant.slice(0, 2).map((entry) => entry.kind), ['command', 'command']);
  assert.ok(relevant.slice(2).some((entry) => entry.kind === 'sync'));
  const replay = commandFrames(snapshot).map((entry) => entry.payload);
  assert.equal(replay.length, 2);
  assert.deepEqual(replay.map((command) => command.command_id), originals.map((command) => command.command_id));
  assert.deepEqual(replay.map((command) => command.update), originals.map((command) => command.update));
  assert.deepEqual(replay.map((command) => command.target_ids), originals.map((command) => command.target_ids));
}

test('guarded command wire replays unreceived executions before sync and processed replies do not confirm save', { timeout: 30_000 }, async (t) => {
  const { page, pageErrors } = await fixture(t);
  await page.evaluate(() => window.commandWire.dropUpdates(true));
  assert.equal(await page.evaluate(() => window.commandWire.move(22)), true);
  assert.equal(await page.evaluate(() => window.commandWire.move(37)), true);
  const outgoing = await page.evaluate(() => window.commandWire.snapshot());
  const originals = commandFrames(outgoing).map((entry) => entry.payload);
  assert.deepEqual([outgoing.first.position_x, outgoing.first.position_y], [12, 34]);
  assert.deepEqual([outgoing.local.position_x, outgoing.local.position_y], [37, 34]);
  await page.evaluate(() => window.commandWire.dropUpdates(false));
  const firstReplay = await reconnect(page);
  assert.deepEqual(firstReplay.errors, []);
  assert.deepEqual(firstReplay.transitions.map(({ source, before, after }) => ({ source, before, after })), [
    { source: 'command', before: { x: 12, y: 34 }, after: { x: 22, y: 34 } },
    { source: 'command', before: { x: 22, y: 34 }, after: { x: 37, y: 34 } },
  ]);
  assert.equal(originals.length, 2);
  assert.notEqual(originals[0].command_id, originals[1].command_id);
  originals.forEach(assertCommandShape);
  assertReplayBeforeSync(firstReplay, originals);
  assert.equal(firstReplay.sameDocument, true);
  const peer = peerFromBaseline(outgoing.baseline);
  t.after(() => peer.destroy());
  const positions = [];
  for (const command of commandFrames(firstReplay).map((entry) => entry.payload)) {
    Y.applyUpdate(peer, Buffer.from(command.update, 'base64'));
    const value = readGraphRecord(peer.getMap('entities').get(firstId));
    positions.push([value.position_x, value.position_y]);
  }
  assert.deepEqual(positions, [[22, 34], [37, 34]]);

  // Standard sync has completed, but neither processed response was received.
  const stillUnreceived = await reconnect(page);
  assertReplayBeforeSync(stillUnreceived, originals);
  assert.deepEqual(stillUnreceived.transitions, firstReplay.transitions);
  assert.equal(stillUnreceived.sameDocument, true);
  await page.evaluate(() => window.commandWire.askToSave());
  const waiting = await page.evaluate(() => window.commandWire.snapshot());
  assert.equal(waiting.confirmSettled, false);
  assert.notEqual(waiting.persistence, 'accepted');
  await page.evaluate(() => window.commandWire.processed());
  await page.waitForFunction(() => {
    const snapshot = window.commandWire.snapshot();
    return snapshot.frames.some((entry) => entry.socket === snapshot.socket && entry.kind === 'accept');
  });
  const processed = await page.evaluate(() => window.commandWire.snapshot());
  assert.equal(processed.confirmSettled, false);
  assert.equal(processed.confirmations.includes(true), false);
  assert.notEqual(processed.persistence, 'accepted');
  const cleared = await reconnect(page);
  assert.deepEqual(commandFrames(cleared), []);
  assert.equal(cleared.sameDocument, true);
  assert.deepEqual(cleared.transitions, firstReplay.transitions);
  assert.deepEqual([cleared.first.position_x, cleared.first.position_y], [37, 34]);
  assert.deepEqual([cleared.second.position_x, cleared.second.position_y], [100, 134]);
  assert.equal(cleared.confirmations.includes(true), false);
  assert.deepEqual(cleared.errors, []);
  assert.deepEqual(pageErrors, []);
});

test('guarded command wire emits nothing for refused no-op and stale-scope operations', { timeout: 30_000 }, async (t) => {
  const { page, pageErrors } = await fixture(t);
  await page.evaluate(() => window.commandWire.replaceRemoteType());
  await page.waitForFunction(() => window.commandWire.remoteTypeReady());
  const results = await page.evaluate(() => window.commandWire.refusedOperations());
  assert.deepEqual(results, { stale: false, missing: false, noop: true });
  const beforeReconnect = await page.evaluate(() => window.commandWire.snapshot());
  assert.deepEqual(beforeReconnect.frames.filter((entry) => entry.kind === 'command'), []);
  assert.equal(beforeReconnect.local.type_name, 'musician');
  assert.equal(beforeReconnect.local.birth_year, 1926);
  assert.deepEqual([beforeReconnect.local.position_x, beforeReconnect.local.position_y], [12, 34]);
  const reconnected = await reconnect(page);
  assert.deepEqual(reconnected.frames.filter((entry) => entry.kind === 'command'), []);
  await page.evaluate(() => window.commandWire.blockEditing());
  await page.waitForFunction(() => window.commandWire.blocked());
  assert.equal(await page.evaluate(() => window.commandWire.refusedBlockedMove()), false);
  const blocked = await page.evaluate(() => window.commandWire.snapshot());
  assert.deepEqual(blocked.frames.filter((entry) => entry.kind === 'command'), []);
  assert.deepEqual([blocked.local.position_x, blocked.local.position_y], [12, 34]);
  assert.deepEqual([blocked.first.position_x, blocked.first.position_y], [12, 34]);
  assert.deepEqual(blocked.errors, []);
  assert.deepEqual(pageErrors, []);
});

test('guarded command credential ownership preserves same-account executions through renewed credentials and context', { timeout: 30_000 }, async (t) => {
  const { page, pageErrors } = await fixture(t);
  await page.evaluate(() => {
    window.commandWire.dropUpdates(true);
    window.commandWire.move(22);
    window.commandWire.move(37);
  });
  const outgoing = await page.evaluate(() => window.commandWire.snapshot());
  const originals = commandFrames(outgoing).map((entry) => entry.payload);
  assert.equal(originals.length, 2);
  assert.deepEqual([outgoing.first.position_x, outgoing.first.position_y], [12, 34]);
  assert.deepEqual([outgoing.local.position_x, outgoing.local.position_y], [37, 34]);
  await page.evaluate(() => {
    window.commandWire.dropUpdates(false);
    window.commandWire.replaceCredential('same-account');
  });
  await page.waitForFunction(() => window.commandWire.credentialReplaced());
  const renewed = await page.evaluate(() => window.commandWire.snapshot());
  assert.equal(renewed.sameDocument, true);
  assert.deepEqual(renewed.frames.filter((entry) => entry.socket === renewed.socket && entry.kind === 'auth'), [
    { socket: renewed.socket, kind: 'auth', user_id: '1f50f919-6ef8-4673-b20e-21b92e311271' },
  ]);
  assertReplayBeforeSync(renewed, originals);
  assert.deepEqual(renewed.transitions.map(({ source, before, after }) => ({ source, before, after })), [
    { source: 'command', before: { x: 12, y: 34 }, after: { x: 22, y: 34 } },
    { source: 'command', before: { x: 22, y: 34 }, after: { x: 37, y: 34 } },
  ]);
  assert.deepEqual([renewed.local.position_x, renewed.local.position_y], [37, 34]);
  assert.equal(renewed.confirmations.includes(true), false);
  assert.deepEqual(renewed.errors, []);
  assert.deepEqual(pageErrors, []);
});

test('guarded command credential ownership isolates a different account without uploading the outgoing account edits', { timeout: 30_000 }, async (t) => {
  const { page, pageErrors } = await fixture(t);
  await page.evaluate(() => {
    window.commandWire.dropUpdates(true);
    window.commandWire.move(22);
    window.commandWire.move(37);
  });
  const outgoing = await page.evaluate(() => window.commandWire.snapshot());
  const originals = commandFrames(outgoing).map((entry) => entry.payload);
  assert.equal(originals.length, 2);
  assert.deepEqual([outgoing.first.position_x, outgoing.first.position_y], [12, 34]);
  assert.deepEqual([outgoing.local.position_x, outgoing.local.position_y], [37, 34]);
  await page.evaluate(() => {
    window.commandWire.dropUpdates(false);
    window.commandWire.replaceCredential('different-account');
  });
  await page.waitForFunction(() => window.commandWire.credentialReplaced());
  const incoming = await page.evaluate(() => window.commandWire.snapshot());
  assert.equal(incoming.sameDocument, false);
  assert.deepEqual(incoming.frames.filter((entry) => entry.socket === incoming.socket && entry.kind === 'auth'), [
    { socket: incoming.socket, kind: 'auth', user_id: 'b737b10e-cb07-43ef-9a32-a644f1cb1272' },
  ]);
  assert.deepEqual(commandFrames(incoming), []);
  assert.deepEqual(incoming.transitions, []);
  assert.deepEqual([incoming.first.position_x, incoming.first.position_y], [12, 34]);
  assert.deepEqual([incoming.local.position_x, incoming.local.position_y], [12, 34]);
  assert.deepEqual(incoming.outgoing, outgoing.outgoing);
  assert.equal(await page.evaluate(() => window.commandWire.move(62)), true);
  const edited = await page.evaluate(() => window.commandWire.snapshot());
  const bobCommands = commandFrames(edited).map((entry) => entry.payload);
  assert.equal(bobCommands.length, 1);
  assertCommandShape(bobCommands[0]);
  assert.equal(originals.some((command) => command.command_id === bobCommands[0].command_id), false);
  assert.deepEqual(edited.transitions.map(({ source, before, after }) => ({ source, before, after })), [
    { source: 'command', before: { x: 12, y: 34 }, after: { x: 62, y: 34 } },
  ]);
  assert.deepEqual([edited.first.position_x, edited.first.position_y], [62, 34]);
  assert.deepEqual(edited.outgoing, outgoing.outgoing);
  assert.deepEqual(edited.errors, []);
  assert.deepEqual(pageErrors, []);
});


function replayCausalFrames(peer, snapshot, wikiText) {
  const commands = [];
  const effects = [];
  for (const entry of snapshot.frames.filter((candidate) => candidate.socket === snapshot.socket)) {
    const encoded = entry.kind === 'command' ? entry.payload.update
      : entry.kind === 'sync' && entry.subtype !== sync.messageYjsSyncStep1 ? entry.update : null;
    if (!encoded) continue;
    const prior = readGraphRecord(peer.getMap('entities').get(firstId));
    const before = Number.isFinite(prior.position_x) && Number.isFinite(prior.position_y)
      ? { x: prior.position_x, y: prior.position_y } : null;
    const wikiBefore = peer.getXmlElement(`wiki-root-${firstId}`).toString().includes(wikiText);
    Y.applyUpdate(peer, Buffer.from(encoded, 'base64'), `actual-sdk-${entry.kind}`);
    const current = readGraphRecord(peer.getMap('entities').get(firstId));
    const after = Number.isFinite(current.position_x) && Number.isFinite(current.position_y)
      ? { x: current.position_x, y: current.position_y } : null;
    if (entry.kind === 'command') commands.push({ command_id: entry.payload.command_id, before, after, wikiBefore });
    if (before?.x !== after?.x || before?.y !== after?.y) {
      effects.push({ source: entry.kind, command_id: entry.kind === 'command' ? entry.payload.command_id : null, before, after });
    }
  }
  return { commands, effects };
}


async function assertCausalReplay(t, renewCredential = false) {
  const { page, pageErrors } = await fixture(t);
  const wikiText = 'Causal wiki predecessor survives reconnect.';
  await page.evaluate(() => window.commandWire.goOffline());
  await page.waitForFunction(() => window.commandWire.offlineGrace());
  assert.equal(await page.evaluate((text) => window.commandWire.writeWiki(text), wikiText), true);
  const written = await page.evaluate(() => window.commandWire.snapshot());
  assert.equal(written.editing, 'grace');
  assert.equal(written.localWiki, wikiText);
  assert.deepEqual(written.wikiOrigins, [true]);
  assert.deepEqual([written.first.position_x, written.first.position_y], [12, 34]);
  assert.equal(await page.evaluate(() => window.commandWire.move(22)), true);
  assert.equal(await page.evaluate(() => window.commandWire.move(37)), true);
  const offline = await page.evaluate(() => window.commandWire.snapshot());
  assert.deepEqual([offline.local.position_x, offline.local.position_y], [37, 34]);
  assert.deepEqual([offline.first.position_x, offline.first.position_y], [12, 34]);

  if (renewCredential) {
    await page.evaluate(() => window.commandWire.replaceCredential('same-account'));
    // Keep network delivery paused until the old provider and its SDK queue are retired.
    await page.waitForFunction(() => window.commandWire.credentialTransportReplaced());
  }
  await page.evaluate(() => window.commandWire.restoreNetwork());
  await page.waitForFunction(() => window.commandWire.restored());
  const restored = await page.evaluate(() => window.commandWire.snapshot());
  if (renewCredential) assert.equal(await page.evaluate(() => window.commandWire.credentialReplaced()), true);
  const originals = commandFrames(restored).map((entry) => entry.payload);
  assert.equal(originals.length, 2);
  originals.forEach(assertCommandShape);
  assert.notEqual(originals[0].command_id, originals[1].command_id);
  assert.deepEqual(originals.map((command) => command.command_kind), ['move', 'move']);
  assert.deepEqual(originals.map((command) => command.target_ids), [[firstId, secondId].sort(), [firstId, secondId].sort()]);
  assert.equal(restored.sameDocument, true);
  assert.equal(restored.localWiki, wikiText);
  assert.ok(restored.peerWiki.includes(wikiText));
  assert.deepEqual([restored.first.position_x, restored.first.position_y], [37, 34]);

  // No processed echoes are supplied: the original frozen commands must remain replayable.
  const repeated = await reconnect(page);
  assert.deepEqual(commandFrames(repeated).map((entry) => entry.payload), originals);
  assert.deepEqual(repeated.transitions, restored.transitions);
  assert.equal(repeated.sameDocument, true);
  assert.equal(repeated.localWiki, wikiText);
  assert.ok(repeated.peerWiki.includes(wikiText));
  assert.equal(repeated.confirmations.includes(true), false);
  assert.deepEqual(repeated.errors, []);

  // Independently consume the actual SDK bytes in Node, not merely their frame order or ACKs.
  const nodePeer = peerFromBaseline(offline.baseline);
  t.after(() => nodePeer.destroy());
  const observed = replayCausalFrames(nodePeer, restored, wikiText);
  assert.deepEqual(observed.commands, [
    { command_id: originals[0].command_id, before: { x: 12, y: 34 }, after: { x: 22, y: 34 }, wikiBefore: true },
    { command_id: originals[1].command_id, before: { x: 22, y: 34 }, after: { x: 37, y: 34 }, wikiBefore: true },
  ]);
  assert.deepEqual(observed.effects, [
    { source: 'command', command_id: originals[0].command_id, before: { x: 12, y: 34 }, after: { x: 22, y: 34 } },
    { source: 'command', command_id: originals[1].command_id, before: { x: 22, y: 34 }, after: { x: 37, y: 34 } },
  ]);
  assert.equal(nodePeer.getMap('wikis').get(firstId), 'registered');
  assert.ok(nodePeer.getXmlElement(`wiki-root-${firstId}`).toString().includes(wikiText));
  assert.deepEqual([readGraphRecord(nodePeer.getMap('entities').get(secondId)).position_x,
    readGraphRecord(nodePeer.getMap('entities').get(secondId)).position_y], [100, 134]);
  assert.deepEqual(pageErrors, []);
}

test('guarded command causal replay preserves wiki predecessors and separate graph effects', { timeout: 30_000 }, async (t) => {
  await assertCausalReplay(t);
});

test('guarded command causal credential renewal preserves wiki predecessors before separate graph effects', { timeout: 30_000 }, async (t) => {
  await assertCausalReplay(t, true);
});

test('label input wire keeps metadata-only commit unconfirmed until processing and acceptance', { timeout: 30_000 }, async (t) => {
  const { page, pageErrors } = await fixture(t);
  await page.evaluate(() => window.commandWire.allowAcceptance(true));
  assert.equal(await page.evaluate(() => window.commandWire.startLabelInput()), true);
  assert.equal(await page.evaluate(() => window.commandWire.updateLabelInput('Live label draft')), true);
  let snapshot = await page.evaluate(() => window.commandWire.snapshot());
  const [start] = snapshot.frames.filter((entry) => entry.kind === 'label-input');
  assert.equal(start.payload.operation, 'start');
  assert.equal(start.payload.room_generation, generation);
  assert.equal(start.payload.object_kind, 'concept');
  assert.equal(start.payload.object_id, firstId);
  assert.equal(start.payload.property, 'label');
  assert.equal(Object.hasOwn(start.payload, 'actor'), false);
  assert.equal(Object.hasOwn(start.payload, 'before'), false);
  const commands = commandFrames(snapshot);
  assert.equal(commands.length, 1);
  assert.equal(commands[0].payload.command_kind, 'set-field');
  assert.equal(commands[0].payload.label_input_id, start.payload.label_input_id);
  assert.notEqual(commands[0].payload.command_id, start.payload.label_input_id);
  assert.deepEqual(commands[0].payload.target_ids, [firstId]);
  assert.equal(snapshot.local.label, 'Live label draft');
  assert.equal(snapshot.first.label, 'Live label draft');
  assert.deepEqual(snapshot.origins, [true]);
  await page.evaluate(() => { window.commandWire.askToSave(); });
  await page.evaluate(() => window.commandWire.processed());
  await page.waitForFunction(() => window.commandWire.snapshot().confirmSettled
    && window.commandWire.snapshot().persistence === 'accepted');
  snapshot = await page.evaluate(() => window.commandWire.snapshot());
  const acceptedRequests = snapshot.frames.filter((entry) => entry.kind === 'accept').length;
  const origins = snapshot.origins;
  await page.evaluate(() => window.commandWire.allowAcceptance(false));
  assert.equal(await page.evaluate(() => window.commandWire.commitLabelInput()), true);
  await page.waitForFunction(() => window.commandWire.snapshot().persistence === 'unconfirmed', null, { timeout: 5_000 });
  snapshot = await page.evaluate(() => window.commandWire.snapshot());
  const lifecycle = snapshot.frames.filter((entry) => entry.kind === 'label-input');
  assert.deepEqual(lifecycle.map((entry) => entry.payload.operation), ['start', 'commit']);
  assert.equal(lifecycle[1].payload.label_input_id, start.payload.label_input_id);
  assert.equal(Object.hasOwn(lifecycle[1].payload, 'update'), false);
  assert.equal(Object.hasOwn(lifecycle[1].payload, 'command_id'), false);
  assert.deepEqual(snapshot.origins, origins);
  assert.equal(snapshot.first.label, 'Live label draft');
  assert.equal(snapshot.local.label, 'Live label draft');
  await page.evaluate(() => { window.commandWire.askToSave(); });
  snapshot = await page.evaluate(() => window.commandWire.snapshot());
  assert.equal(snapshot.confirmSettled, false);
  assert.equal(snapshot.frames.filter((entry) => entry.kind === 'accept').length, acceptedRequests);
  await page.evaluate(() => window.commandWire.processed());
  await page.waitForFunction((count) => window.commandWire.snapshot().frames.filter((entry) => entry.kind === 'accept').length > count,
    acceptedRequests);
  snapshot = await page.evaluate(() => window.commandWire.snapshot());
  assert.equal(snapshot.confirmSettled, false);
  assert.notEqual(snapshot.persistence, 'accepted');
  assert.deepEqual(snapshot.origins, origins);
  assert.equal(snapshot.first.label, 'Live label draft');
  assert.deepEqual(pageErrors, []);
});

test('label input cancel wire carries one actual restoration without losing its original binding', { timeout: 30_000 }, async (t) => {
  const { page, pageErrors } = await fixture(t);
  assert.equal(await page.evaluate(() => window.commandWire.startLabelInput()), true);
  assert.equal(await page.evaluate(() => window.commandWire.updateLabelInput('Temporary label')), true);
  const before = await page.evaluate(() => window.commandWire.snapshot());
  assert.equal(before.first.label, 'Temporary label');
  assert.equal(await page.evaluate(() => window.commandWire.cancelLabelInput()), true);
  const snapshot = await page.evaluate(() => window.commandWire.snapshot());
  const lifecycle = snapshot.frames.filter((entry) => entry.kind === 'label-input');
  assert.deepEqual(lifecycle.map((entry) => entry.payload.operation), ['start', 'cancel']);
  const cancel = lifecycle[1].payload;
  assert.equal(cancel.label_input_id, lifecycle[0].payload.label_input_id);
  assert.equal(cancel.room_generation, generation);
  assert.equal(typeof cancel.update, 'string');
  assert.equal(typeof cancel.command_id, 'string');
  assert.notEqual(cancel.command_id, commandFrames(before)[0].payload.command_id);
  assert.equal(Object.hasOwn(cancel, 'restoration'), false);
  assert.equal(Object.hasOwn(cancel, 'before'), false);
  assert.equal(commandFrames(snapshot).length, 1);
  assert.deepEqual(snapshot.origins, [...before.origins, true]);
  const rawUpdates = (value) => value.frames.filter((entry) => entry.kind === 'sync' && entry.subtype === sync.messageYjsUpdate).length;
  assert.equal(rawUpdates(snapshot), rawUpdates(before));
  assert.deepEqual(snapshot.local, { ...before.local, label: 'Miles Davis' });
  assert.deepEqual(snapshot.first, { ...before.first, label: 'Miles Davis' });
  assert.deepEqual(snapshot.second, before.second);
  assert.equal(await page.evaluate(() => window.commandWire.updateLabelInput('Rejected after closing')), false);
  assert.deepEqual((await page.evaluate(() => window.commandWire.snapshot())).local, snapshot.local);
  assert.deepEqual(pageErrors, []);
});

test('label input cancel wire represents an accepted same-value setter without a fake content mutation', { timeout: 30_000 }, async (t) => {
  const { page, pageErrors } = await fixture(t);
  assert.equal(await page.evaluate(() => window.commandWire.startLabelInput()), true);
  assert.equal(await page.evaluate(() => window.commandWire.updateLabelInput('Temporary label')), true);
  assert.equal(await page.evaluate(() => window.commandWire.returnLabelWithoutInput()), true);
  const before = await page.evaluate(() => window.commandWire.snapshot());
  assert.equal(before.first.label, 'Miles Davis');
  assert.equal(await page.evaluate(() => window.commandWire.cancelLabelInput()), true);
  const snapshot = await page.evaluate(() => window.commandWire.snapshot());
  const cancel = snapshot.frames.filter((entry) => entry.kind === 'label-input').at(-1).payload;
  assert.equal(cancel.operation, 'cancel');
  assert.equal(typeof cancel.command_id, 'string');
  const decoded = Y.decodeUpdate(Buffer.from(cancel.update, 'base64'));
  assert.deepEqual(decoded.structs, []);
  assert.equal(decoded.ds.clients.size, 0);
  assert.deepEqual(snapshot.origins, before.origins);
  assert.deepEqual(snapshot.local, before.local);
  assert.deepEqual(snapshot.first, before.first);
  assert.equal(commandFrames(snapshot).length, commandFrames(before).length);
  assert.deepEqual(pageErrors, []);
});

test('label input cancel wire preserves a refused setter and does not recreate a deleted target', { timeout: 30_000 }, async (t) => {
  const { page, pageErrors } = await fixture(t);
  assert.equal(await page.evaluate(() => window.commandWire.startLabelInput()), true);
  assert.equal(await page.evaluate(() => window.commandWire.updateLabelInput('Temporary label')), true);
  await page.evaluate(() => window.commandWire.deleteRemoteLabelTarget());
  await page.waitForFunction(() => window.commandWire.snapshot().local === null);
  const before = await page.evaluate(() => window.commandWire.snapshot());
  assert.equal(before.first, null);
  assert.equal(await page.evaluate(() => window.commandWire.cancelLabelInput()), true);
  const snapshot = await page.evaluate(() => window.commandWire.snapshot());
  const cancel = snapshot.frames.filter((entry) => entry.kind === 'label-input').at(-1).payload;
  assert.equal(cancel.operation, 'cancel');
  assert.equal(Object.hasOwn(cancel, 'update'), false);
  assert.equal(Object.hasOwn(cancel, 'command_id'), false);
  assert.deepEqual(snapshot.origins, before.origins);
  assert.equal(snapshot.local, null);
  assert.equal(snapshot.first, null);
  assert.deepEqual(snapshot.second, before.second);
  assert.equal(commandFrames(snapshot).length, commandFrames(before).length);
  assert.deepEqual(pageErrors, []);
});

test('label input ownership preserves the same input and executions across same-account credential renewal', { timeout: 30_000 }, async (t) => {
  const { page, pageErrors } = await fixture(t);
  await page.evaluate(() => window.commandWire.dropUpdates(true));
  assert.equal(await page.evaluate(() => window.commandWire.startLabelInput()), true);
  assert.equal(await page.evaluate(() => window.commandWire.updateLabelInput('Renewed account draft')), true);
  const outgoing = await page.evaluate(() => window.commandWire.snapshot());
  const originalStart = outgoing.frames.find((entry) => entry.kind === 'label-input').payload;
  const originalCommand = commandFrames(outgoing)[0].payload;
  assert.equal(outgoing.first.label, 'Miles Davis');
  await page.evaluate(() => {
    window.commandWire.dropUpdates(false);
    window.commandWire.replaceCredential('same-account');
  });
  await page.waitForFunction(() => window.commandWire.credentialReplaced());
  let renewed = await page.evaluate(() => window.commandWire.snapshot());
  assert.equal(renewed.sameDocument, true);
  assert.equal(renewed.first.label, 'Renewed account draft');
  assert.equal(renewed.local.label, 'Renewed account draft');
  const replayedStart = renewed.frames.find((entry) => entry.socket === renewed.socket && entry.kind === 'label-input').payload;
  assert.deepEqual(replayedStart, originalStart);
  assert.deepEqual(commandFrames(renewed)[0].payload, originalCommand);
  assert.equal(await page.evaluate(() => window.commandWire.commitLabelInput()), true);
  renewed = await page.evaluate(() => window.commandWire.snapshot());
  const commits = renewed.frames.filter((entry) => entry.socket === renewed.socket && entry.kind === 'label-input'
    && entry.payload.operation === 'commit');
  assert.equal(commits.length, 1);
  assert.equal(commits[0].payload.label_input_id, originalStart.label_input_id);
  assert.equal(renewed.first.label, 'Renewed account draft');
  assert.equal(renewed.local.label, 'Renewed account draft');
  assert.deepEqual(pageErrors, []);
});

test('label input ownership refuses wrong fields and cannot mutate or upload its outgoing scope as another account', { timeout: 30_000 }, async (t) => {
  const { page, pageErrors } = await fixture(t);
  await page.evaluate(() => window.commandWire.dropUpdates(true));
  assert.equal(await page.evaluate(() => window.commandWire.startLabelInput()), true);
  assert.equal(await page.evaluate(() => window.commandWire.updateLabelInput('Outgoing input draft')), true);
  const outgoing = await page.evaluate(() => window.commandWire.snapshot());
  assert.deepEqual(await page.evaluate(() => window.commandWire.wrongLabelInputWrites()), { property: false, target: false });
  const guarded = await page.evaluate(() => window.commandWire.snapshot());
  assert.deepEqual(guarded.local, outgoing.local);
  assert.deepEqual(guarded.second, outgoing.second);
  assert.deepEqual(guarded.frames, outgoing.frames);
  await page.evaluate(() => {
    window.commandWire.dropUpdates(false);
    window.commandWire.replaceCredential('different-account');
  });
  await page.waitForFunction(() => window.commandWire.credentialReplaced());
  let current = await page.evaluate(() => window.commandWire.snapshot());
  assert.equal(current.sameDocument, false);
  assert.equal(current.outgoing.label, 'Outgoing input draft');
  assert.equal(current.first.label, 'Miles Davis');
  assert.equal(current.local.label, 'Miles Davis');
  assert.equal(await page.evaluate(() => window.commandWire.updateLabelInput('Wrong account write')), false);
  assert.equal(await page.evaluate(() => window.commandWire.commitLabelInput()), false);
  current = await page.evaluate(() => window.commandWire.snapshot());
  assert.equal(current.local.label, 'Miles Davis');
  assert.equal(current.first.label, 'Miles Davis');
  assert.deepEqual(commandFrames(current), []);
  assert.deepEqual(current.frames.filter((entry) => entry.socket === current.socket && entry.kind === 'label-input'), []);
  assert.deepEqual(pageErrors, []);
});

test('guarded bulk commands publish atomic selected pairs and retain movement versus layout execution identity', { timeout: 30_000 }, async (t) => {
  const { page, pageErrors } = await fixture(t);
  const initial = await page.evaluate(() => window.commandWire.snapshot());
  const refused = await page.evaluate(({ firstId, secondId }) => ({
    missing: window.commandWire.bulk([
      { id: firstId, position: { x: 22, y: 24 } }, { id: 'missing-concept', position: { x: 110, y: 124 } },
    ]),
    nonfinite: window.commandWire.bulk([
      { id: firstId, position: { x: 22, y: 24 } }, { id: secondId, position: { x: NaN, y: 124 } },
    ], 'layout'),
  }), { firstId, secondId });
  assert.deepEqual(refused, { missing: false, nonfinite: false });
  const rejected = await page.evaluate(() => window.commandWire.snapshot());
  assert.deepEqual(commandFrames(rejected), []);
  assert.deepEqual(rejected.local, initial.local);
  assert.deepEqual(rejected.first, initial.first);
  assert.deepEqual(rejected.second, initial.second);
  assert.equal(await page.evaluate(({ firstId, secondId }) => window.commandWire.bulk([
    { id: secondId, position: { x: 110, y: 124 } }, { id: firstId, position: { x: 22, y: 24 } },
  ]), { firstId, secondId }), true);
  assert.equal(await page.evaluate(({ firstId, secondId }) => window.commandWire.bulk([
    { id: firstId, position: { x: 47, y: 19 } }, { id: secondId, position: { x: 135, y: 119 } },
  ], 'layout'), { firstId, secondId }), true);
  await page.waitForFunction(() => window.commandWire.snapshot().frames.filter((entry) => entry.kind === 'command').length === 2);
  const completed = await page.evaluate(() => window.commandWire.snapshot());
  const commands = commandFrames(completed).map((entry) => entry.payload);
  assert.equal(commands.length, 2);
  commands.forEach(assertCommandShape);
  assert.deepEqual(commands.map((command) => command.command_kind), ['move', 'layout']);
  assert.deepEqual(commands.map((command) => command.target_ids), [[firstId, secondId].sort(), [firstId, secondId].sort()]);
  assert.notEqual(commands[0].command_id, commands[1].command_id);
  const peer = peerFromBaseline(initial.baseline);
  t.after(() => peer.destroy());
  const positionStates = [];
  peer.getMap('entities').observeDeep(() => {
    positionStates.push([firstId, secondId].map((id) => {
      const record = readGraphRecord(peer.getMap('entities').get(id));
      return { x: record.position_x, y: record.position_y };
    }));
  });
  for (const command of commands) Y.applyUpdate(peer, Buffer.from(command.update, 'base64'));
  assert.deepEqual(positionStates, [
    [{ x: 22, y: 24 }, { x: 110, y: 124 }],
    [{ x: 47, y: 19 }, { x: 135, y: 119 }],
  ]);
  assert.deepEqual(completed.first, { ...initial.first, position_x: 47, position_y: 19 });
  assert.deepEqual(completed.second, { ...initial.second, position_x: 135, position_y: 119 });
  assert.equal(await page.evaluate(({ firstId, secondId }) => window.commandWire.bulk([
    { id: firstId, position: { x: 47, y: 19 } }, { id: secondId, position: { x: 135, y: 119 } },
  ], 'layout'), { firstId, secondId }), true);
  assert.equal(commandFrames(await page.evaluate(() => window.commandWire.snapshot())).length, 2);
  assert.deepEqual(completed.errors, []);
  assert.deepEqual(pageErrors, []);
});
