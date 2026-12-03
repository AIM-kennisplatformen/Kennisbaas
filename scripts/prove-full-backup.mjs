#!/usr/bin/env node

// One disposable scenario. Never loads the worktree's .env or default Compose override.
// Run: node scripts/prove-full-backup.mjs
// Requires Docker Compose v2, Node 22+, Python 3, and a local Docker engine.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import { createReadStream, createWriteStream } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const ROOT = fileURLToPath(new URL('../', import.meta.url));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const wikiText = 'This wiki existed before the paired backup proof.';
const originalLabel = 'Paired backup original';
const pendingLabel = 'Accepted before backup while projection was unavailable';
const restoredLabel = 'Collaboration still works after restore';

async function until(description, predicate, timeout = 120_000) {
  const deadline = Date.now() + timeout;
  let lastError;
  do {
    try { if (await predicate()) return; } catch (error) { lastError = error; }
    await sleep(200);
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${description}${lastError ? `: ${lastError.message}` : ''}`);
}

async function json(url, { token, body, method = body === undefined ? 'GET' : 'POST' } = {}) {
  const response = await fetch(url, {
    method, signal: AbortSignal.timeout(30_000),
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error(`${method} ${new URL(url).pathname}: HTTP ${response.status}`);
  return response.status === 204 ? null : await response.json();
}

async function ioServer() {
  const root = '/state/dav';
  await mkdir(root, { recursive: true });
  let fixture;
  let blockProjection = false;
  let fenceSeen = false;
  let blockedRequests = 0;
  let allowedRequests = 0;
  let poll;
  const davAuth = `Basic ${Buffer.from(`${process.env.RESEARCH_DRIVE_USER}:${process.env.RESEARCH_DRIVE_PASSWORD}`).toString('base64')}`;
  const controlAuth = `Bearer ${process.env.PROOF_IO_TOKEN}`;
  const send = (response, status, value) => {
    response.writeHead(status, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(value));
  };
  const body = async (request) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    return JSON.parse(Buffer.concat(chunks).toString() || '{}');
  };
  const davPath = (pathname) => {
    const relative = decodeURIComponent(pathname).slice('/dav/'.length);
    const result = path.resolve(root, relative);
    assert.ok(result === root || result.startsWith(`${root}/`), 'DAV path escapes disposable directory');
    return result;
  };
  const xml = (text) => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://proof-drive:8090');
      if (url.pathname === '/health') return send(response, 200, { status: 'ok' });
      if (url.pathname.startsWith('/proof/')) {
        if (request.headers.authorization !== controlAuth) return send(response, 401, {});
        if (url.pathname === '/proof/fixture') {
          if (request.method === 'POST') fixture = await body(request);
          return send(response, 200, fixture ?? {});
        }
        if (url.pathname === '/proof/block' && request.method === 'POST') {
          blockProjection = true;
          return send(response, 200, { blocked: true });
        }
        if (url.pathname === '/proof/arm' && request.method === 'POST') {
          await body(request);
          const baseline = await fetch('http://backend:8000/health/typedb', { signal: AbortSignal.timeout(5_000) });
          assert.equal(baseline.status, 200, 'TypeDB must be available before backup begins');
          poll = setInterval(async () => {
            try {
              const result = await fetch('http://backend:8000/health/typedb', { signal: AbortSignal.timeout(3_000) });
              const payload = await result.json();
              if (result.status === 503 && payload.detail === 'A full backup is in progress. Retry later.') {
                fenceSeen = true;
                blockProjection = false;
                clearInterval(poll);
              }
            } catch { /* A network failure must not release projection. */ }
          }, 100);
          return send(response, 200, { armed: true });
        }
        if (url.pathname === '/proof/status') return send(response, 200, { blockProjection, fenceSeen, blockedRequests, allowedRequests });
        return send(response, 404, {});
      }
      if (url.pathname.startsWith('/backend/')) {
        const upstreamPath = request.url.slice('/backend'.length);
        const delta = request.method === 'POST' && /^\/internal\/knowledgebases\/[^/]+\/delta$/.test(new URL(upstreamPath, 'http://backend').pathname);
        if (delta && blockProjection) {
          blockedRequests += 1;
          request.resume();
          return send(response, 503, { detail: 'Disposable proof projection fault' });
        }
        if (delta && fenceSeen) allowedRequests += 1;
        const upstream = httpRequest({ hostname: 'backend', port: 8000, method: request.method, path: upstreamPath, headers: { ...request.headers, host: 'backend:8000' } }, (result) => {
          response.writeHead(result.statusCode, result.headers);
          result.pipe(response);
        });
        upstream.on('error', () => { if (!response.headersSent) send(response, 502, {}); else response.destroy(); });
        request.pipe(upstream);
        return;
      }
      if (!url.pathname.startsWith('/dav/')) return send(response, 404, {});
      if (request.headers.authorization !== davAuth) return send(response, 401, {});
      const filename = davPath(url.pathname);
      if (request.method === 'MKCOL') {
        try { await mkdir(filename); return send(response, 201, {}); }
        catch (error) { if (error.code === 'EEXIST') return send(response, 405, {}); throw error; }
      }
      if (request.method === 'PUT') {
        if (filename.endsWith('.part')) return send(response, 400, {});
        await pipeline(request, createWriteStream(filename));
        return send(response, 201, {});
      }
      if (request.method === 'MOVE') {
        assert.equal(request.headers.overwrite, 'F', 'Publication must not overwrite an archive');
        const destination = new URL(request.headers.destination);
        assert.equal(destination.host, url.host, 'MOVE must remain on the local DAV server');
        assert.ok(destination.pathname.startsWith('/dav/'));
        const target = davPath(destination.pathname);
        try { await stat(target); return send(response, 412, {}); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
        await rename(filename, target);
        return send(response, 201, {});
      }
      if (request.method === 'DELETE') {
        await rm(filename);
        return send(response, 204, {});
      }
      const entry = await stat(filename);
      if (request.method === 'GET') {
        response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': entry.size });
        await pipeline(createReadStream(filename), response);
        return;
      }
      if (request.method === 'PROPFIND') {
        const names = entry.isDirectory() && request.headers.depth !== '0' ? await readdir(filename) : [];
        const items = [{ pathname: url.pathname, entry }];
        for (const name of names) items.push({ pathname: `${url.pathname.replace(/\/$/, '')}/${encodeURIComponent(name)}`, entry: await stat(path.join(filename, name)) });
        response.writeHead(207, { 'Content-Type': 'application/xml' });
        response.end(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${items.map((item) => `<d:response><d:href>${xml(item.pathname)}</d:href><d:propstat><d:prop><d:getcontentlength>${item.entry.size}</d:getcontentlength><d:resourcetype>${item.entry.isDirectory() ? '<d:collection/>' : ''}</d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`).join('')}</d:multistatus>`);
        return;
      }
      send(response, 405, {});
    } catch (error) {
      if (!response.headersSent) send(response, error.code === 'ENOENT' ? 404 : 500, { error: error.message });
      else response.destroy(error);
    }
  });
  server.listen(8090, '0.0.0.0');
}

async function protocolClient(phase) {
  // The proof runs in the real HP image and uses its installed protocol and wiki serializer.
  const Y = await import('yjs');
  const enc = await import('lib0/encoding');
  const dec = await import('lib0/decoding');
  const sync = await import('y-protocols/sync');
  const { MessageType } = await import('@hocuspocus/server');
  const { writeAuthentication, readAuthMessage } = await import('@hocuspocus/common');
  const { markdownToYDoc, yDocToMarkdown } = await import(pathToFileURL('/app/src/lexical/wiki-serializer.js'));
  const { createEntityRecord, readGraphRecord, setGraphField } = await import(pathToFileURL('/app/src/graph-records.js'));
  const api = (route, options) => json(`http://backend:8000${route}`, options);
  const proof = (route, options = {}) => json(`http://proof-drive:8090/proof/${route}`, { ...options, token: process.env.PROOF_IO_TOKEN });
  const login = (email, password) => api('/auth/login', { body: { email, password } });
  const account = () => login(process.env.PROOF_USER_EMAIL, process.env.PROOF_USER_PASSWORD);
  let context = await proof('fixture');
  async function connect(token) {
    const room = `kb-${context.slug}`;
    const startup = await json(`http://hocuspocus:1235/startup-status/${room}`, { token });
    assert.equal(startup.status, 'ok');
    assert.equal(typeof startup.room_generation, 'string');
    assert.equal(startup.graph_record_format, 3);
    assert.equal(startup.activity_capture_format, 6);
    const schema = await api(`/schema/knowledgebases/${context.slug}/concept-types`, { token: (await account()).token });
    const document = new Y.Doc();
    const parameters = new URLSearchParams({ roomGeneration: startup.room_generation, graphRecordFormat: '3', activityCaptureFormat: '6' });
    const socket = new WebSocket(`ws://hocuspocus:1234/?${parameters}`);
    socket.binaryType = 'arraybuffer';
    let authenticated = false;
    let synced = false;
    let failure;
    const replies = new Map();
    const commandOrigin = Symbol('proof-graph-command');
    const frame = (type, payload) => {
      const encoder = enc.createEncoder();
      enc.writeVarString(encoder, room);
      enc.writeVarUint(encoder, type);
      payload(encoder);
      socket.send(enc.toUint8Array(encoder));
    };
    socket.addEventListener('error', () => { failure = new Error('Collaboration WebSocket failed'); });
    socket.addEventListener('close', (event) => { failure ??= new Error(`Collaboration WebSocket closed: ${event.code} ${event.reason}`); });
    socket.addEventListener('message', (event) => {
      try {
        const decoder = dec.createDecoder(new Uint8Array(event.data));
        assert.equal(dec.readVarString(decoder), room);
        const type = dec.readVarUint(decoder);
        if (type === MessageType.Auth) {
          readAuthMessage(decoder, () => frame(MessageType.Auth, (encoder) => writeAuthentication(encoder, token)),
            (reason) => { failure = new Error(`WebSocket authentication denied: ${reason}`); }, () => { authenticated = true; });
        } else if (type === MessageType.Sync || type === MessageType.SyncReply) {
          const encoder = enc.createEncoder();
          enc.writeVarString(encoder, room);
          enc.writeVarUint(encoder, MessageType.Sync);
          const subtype = sync.readSyncMessage(decoder, encoder, document, 'remote');
          // Two header fields alone are not a sync reply.
          if (subtype === sync.messageYjsSyncStep1) socket.send(enc.toUint8Array(encoder));
          if (subtype === sync.messageYjsSyncStep2) synced = true;
        } else if (type === MessageType.Stateless) {
          const value = JSON.parse(dec.readVarString(decoder));
          replies.set(value.request_id, value);
        }
      } catch (error) { failure = error; }
    });
    await until('WebSocket open', () => { if (failure) throw failure; return socket.readyState === WebSocket.OPEN; }, 15_000);
    frame(MessageType.Auth, (encoder) => writeAuthentication(encoder, token));
    await until('real WebSocket authentication', () => { if (failure) throw failure; return authenticated; }, 15_000);
    frame(MessageType.Sync, (encoder) => sync.writeSyncStep1(encoder, document));
    await until('Yjs initial sync', () => { if (failure) throw failure; return synced; }, 15_000);
    const onUpdate = (update, origin) => {
      if (origin !== 'remote' && origin !== commandOrigin) frame(MessageType.Sync, (encoder) => sync.writeUpdate(encoder, update));
    };
    document.on('update', onUpdate);
    async function request(type, payload, responseType) {
      const id = randomUUID();
      frame(MessageType.Stateless, (encoder) => enc.writeVarString(encoder, JSON.stringify({ ...payload, type, request_id: id, room_generation: startup.room_generation })));
      await until(`${responseType} reply`, () => { if (failure) throw failure; return replies.has(id); }, 20_000);
      const reply = replies.get(id);
      replies.delete(id);
      assert.equal(reply.type, responseType);
      assert.equal(reply.room_generation, startup.room_generation);
      assert.equal(reply.status, 'ok', reply.errorCode);
      return reply;
    }
    async function command(kind, mutation, labelInputId) {
      const vector = Y.encodeStateVector(document);
      document.transact(mutation, commandOrigin);
      const commandId = randomUUID();
      const reply = await request('changes-command', {
        command_id: commandId, command_kind: kind, target_ids: [context.concept_uuid],
        update: Buffer.from(Y.encodeStateAsUpdate(document, vector)).toString('base64'),
        ...(labelInputId ? { label_input_id: labelInputId } : {}),
      }, 'changes-command-result');
      assert.equal(reply.command_id, commandId);
    }
    return {
      document,
      async createConcept() {
        await command('create', () => {
          document.getMap('entities').set(context.concept_uuid, createEntityRecord({
            concept_uuid: context.concept_uuid, type_name: 'musician', label: originalLabel, position_x: 10, position_y: 20,
          }, schema));
        });
      },
      async setLabel(label) {
        const scope = { label_input_id: randomUUID(), object_kind: 'concept', object_id: context.concept_uuid, property: 'label' };
        const start = await request('changes-label-input', { ...scope, operation: 'start' }, 'changes-label-input-result');
        assert.equal(start.label_input_id, scope.label_input_id);
        await command('set-field', () => {
          assert.equal(setGraphField(document.getMap('entities').get(context.concept_uuid), 'label', label, schema), true);
        }, scope.label_input_id);
        const commit = await request('changes-label-input', { ...scope, operation: 'commit' }, 'changes-label-input-result');
        assert.equal(commit.label_input_id, scope.label_input_id);
      },
      async accept() {
        // A processed command or label-input reply is not durable acceptance.
        const receipt = await request('accept', {}, 'acceptance');
        assert.equal(receipt.kb_id, context.kb_id);
        return receipt;
      },
      close() { document.off('update', onUpdate); socket.close(); document.destroy(); },
    };
  }
  async function enter(userToken) {
    return (await api('/auth/kb-login', { token: userToken, body: { kb_slug: context.slug, admin_context: true } })).token;
  }
  const savedGraph = (token) => api(`/knowledgebases/${context.slug}/graph`, { token });
  const savedWiki = (token) => api(`/knowledgebases/${context.slug}/concepts/${context.concept_uuid}/wiki`, { token });
  async function flush(receipt) {
    await json(`http://hocuspocus:1235/flush/kb-${context.slug}`, { token: process.env.HOCUSPOCUS_SERVICE_TOKEN, body: { checkpoint: { kb_id: receipt.kb_id, data_epoch: receipt.data_epoch, accepted_sequence: receipt.accepted_sequence } } });
  }
  if (phase === 'seed') {
    const bootstrap = await login(process.env.BOOTSTRAP_ADMIN_EMAIL, process.env.BOOTSTRAP_ADMIN_PASSWORD);
    await api('/admin/users', { token: bootstrap.token, body: { email: process.env.PROOF_USER_EMAIL, password: process.env.PROOF_USER_PASSWORD, name: 'Disposable backup owner', is_admin: true } });
    const user = await account();
    const kb = await api('/registry/knowledgebases', { token: user.token, body: { name: 'Paired backup proof', schema_name: 'music' } });
    context = { slug: kb.slug, kb_id: kb.kb_id, concept_uuid: randomUUID(), user_id: user.user_id };
    const client = await connect(await enter(user.token));
    try {
      await client.createConcept();
      // Keep the serializer's real Lexical binding origin and send wiki updates
      // through ordinary Yjs sync, separately from guarded graph commands.
      markdownToYDoc(wikiText, client.document, `wiki-root-${context.concept_uuid}`);
      client.document.getMap('wikis').set(context.concept_uuid, 'registered');
      await flush(await client.accept());
      assert.equal((await savedWiki(user.token)).wiki_content.trim(), wikiText);
      assert.ok((await savedGraph(user.token)).concepts.some((concept) => concept.concept_uuid === context.concept_uuid && concept.label === originalLabel));
      await proof('fixture', { body: context });
    } finally { client.close(); }
    console.log('PASS original account, graph and wiki persisted through real auth and WebSocket APIs');
  } else if (phase === 'pending') {
    const user = await account();
    const token = await enter(user.token);
    const client = await connect(token);
    try {
      await proof('block', { body: {} });
      assert.equal(readGraphRecord(client.document.getMap('entities').get(context.concept_uuid)).label, originalLabel);
      await client.setLabel(pendingLabel);
      const receipt = await client.accept();
      assert.ok(receipt.accepted_sequence > receipt.applied_sequence, 'Edit must be durably accepted but not projected before invoking backup');
      await until('injected delta failure', async () => (await proof('status')).blockedRequests > 0);
      assert.equal((await savedGraph(user.token)).concepts.find((concept) => concept.concept_uuid === context.concept_uuid).label, originalLabel);
      assert.equal((await savedWiki(user.token)).wiki_content.trim(), wikiText);
      await proof('fixture', { body: { ...context, receipt } });
      await proof('arm', { body: {} });
      console.log(`PASS accepted sequence ${receipt.accepted_sequence} > applied ${receipt.applied_sequence} before actual backup`);
    } finally { client.close(); }
  } else if (phase === 'fenced') {
    const status = await proof('status');
    assert.equal(status.fenceSeen, true, 'Projection fault must release only after the backend application gate is held');
    assert.ok(status.blockedRequests > 0);
    assert.ok(status.allowedRequests > 0, 'Accepted edit must project during the backup window');
    console.log('PASS backend backup fence observed before projection fault released');
  } else if (phase === 'verify') {
    const user = await account();
    assert.equal(user.user_id, context.user_id, 'Restore must preserve the non-bootstrap account');
    assert.equal((await api('/auth/me', { token: user.token })).email, process.env.PROOF_USER_EMAIL);
    assert.equal((await savedWiki(user.token)).wiki_content.trim(), wikiText);
    assert.equal((await savedGraph(user.token)).concepts.find((concept) => concept.concept_uuid === context.concept_uuid).label, pendingLabel);
    let client = await connect(await enter(user.token));
    try {
      assert.equal(readGraphRecord(client.document.getMap('entities').get(context.concept_uuid)).label, pendingLabel);
      assert.equal(yDocToMarkdown(client.document, `wiki-root-${context.concept_uuid}`).trim(), wikiText);
      await client.setLabel(restoredLabel);
      const receipt = await client.accept();
      assert.equal(receipt.data_epoch, context.receipt.data_epoch, 'Restore must preserve the accepted stream epoch');
      assert.ok(receipt.accepted_sequence > context.receipt.accepted_sequence, 'Restored journal must continue its sequence');
      await flush(receipt);
    } finally { client.close(); }
    // Reload with a fresh login, token, socket and Y.Doc, without reusing client state.
    const reloadedUser = await account();
    client = await connect(await enter(reloadedUser.token));
    try {
      assert.equal(readGraphRecord(client.document.getMap('entities').get(context.concept_uuid)).label, restoredLabel);
      assert.equal(yDocToMarkdown(client.document, `wiki-root-${context.concept_uuid}`).trim(), wikiText);
      assert.equal((await savedWiki(reloadedUser.token)).wiki_content.trim(), wikiText);
      assert.equal((await savedGraph(reloadedUser.token)).concepts.find((concept) => concept.concept_uuid === context.concept_uuid).label, restoredLabel);
    } finally { client.close(); }
    console.log('PASS fresh sign-in, existing wiki, pending edit recovery, new collaboration edit and fresh document reload after restore');
  } else throw new Error(`Unknown client phase: ${phase}`);
}

async function disposableProof() {
  assert.equal(process.argv.length, 2, 'Usage: node scripts/prove-full-backup.mjs');
  const suffix = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
  const source = `full-backup-proof-${suffix}-source`;
  const target = `full-backup-proof-${suffix}-restore`;
  const directory = await mkdtemp(path.join(tmpdir(), 'full-backup-proof-'));
  await chmod(directory, 0o700);
  const composeFiles = ['docker-compose.yml', 'docker-compose.server.yml', 'docker-compose.full-backup.yml'];
  const variables = new Set(['PROOF_USER_EMAIL', 'PROOF_USER_PASSWORD', 'PROOF_IO_TOKEN']);
  for (const filename of composeFiles) {
    for (const match of (await readFile(path.join(ROOT, filename), 'utf8')).matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)/g)) variables.add(match[1]);
  }
  const commandEnvironment = Object.fromEntries(Object.entries(process.env).filter(([key]) => !variables.has(key) && !key.startsWith('COMPOSE_') && !key.startsWith('FULL_BACKUP_')));
  async function run(command, args, { capture = false, check = true, environment = commandEnvironment } = {}) {
    return await new Promise((resolve, reject) => {
      const child = spawn(command, args, { cwd: ROOT, env: environment, stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit' });
      let stdout = '';
      let stderr = '';
      if (capture) {
        child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
        child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
      }
      child.once('error', reject);
      child.once('close', (code) => {
        if (code !== 0 && check) reject(new Error(`${path.basename(command)} failed with exit ${code}${capture ? `: ${stderr.trim()}` : ''}`));
        else resolve(stdout.trim());
      });
    });
  }
  const secret = () => randomBytes(24).toString('hex');
  const settings = {
    FULL_BACKUP_RELEASE: `disposable-proof-${suffix}`,
    JWT_SECRET: secret(), HOCUSPOCUS_SERVICE_TOKEN: secret(),
    BOOTSTRAP_ADMIN_EMAIL: 'backup-bootstrap@example.com', BOOTSTRAP_ADMIN_PASSWORD: secret(),
    PROOF_USER_EMAIL: 'backup-owner@example.com', PROOF_USER_PASSWORD: secret(), PROOF_IO_TOKEN: secret(),
    RESEARCH_DRIVE_URL: 'http://proof-drive:8090/dav/', RESEARCH_DRIVE_USER: 'proof', RESEARCH_DRIVE_PASSWORD: secret(), RESEARCH_DRIVE_FOLDER: 'paired',
    ALLOWED_ORIGINS: 'http://127.0.0.1:5173', FRONTEND_BASE_URL: 'http://127.0.0.1:5173',
    VITE_HOCUSPOCUS_URL: 'ws://127.0.0.1:1234', VITE_HOCUSPOCUS_STATUS_URL: 'http://127.0.0.1:1235', VITE_BACKEND_URL: 'http://127.0.0.1:8000',
    SMTP_USERNAME: 'unused-local-proof', SMTP_PASSWORD: secret(), EMAIL_FROM: 'proof@example.test', SEED_EXAMPLE_DATA: 'false', ROOM_IDLE_MAX_WARM_DOCUMENTS: '4',
  };
  const envFile = path.join(directory, 'private.env');
  commandEnvironment.ENV_FILE = envFile;
  await writeFile(envFile, Object.entries(settings).map(([key, value]) => `${key}=${value}\n`).join(''), { mode: 0o600 });
  const overlay = path.join(directory, 'proof.yml');
  // Reuse built images across projects, but never their data volumes.
  const quote = JSON.stringify;
  await writeFile(overlay, `services:
  typedb:
    ports: !reset []
  backend:
    ports: !reset []
  hocuspocus:
    ports: !reset []
    environment:
      BOOTSTRAP_ADMIN_EMAIL: \${BOOTSTRAP_ADMIN_EMAIL}
      BOOTSTRAP_ADMIN_PASSWORD: \${BOOTSTRAP_ADMIN_PASSWORD}
      PROOF_USER_EMAIL: \${PROOF_USER_EMAIL}
      PROOF_USER_PASSWORD: \${PROOF_USER_PASSWORD}
      PROOF_IO_TOKEN: \${PROOF_IO_TOKEN}
  frontend:
    ports: !reset []
  proof-io:
    image: node:22-alpine
    command: [node, /proof/proof.mjs, --io]
    volumes:
      - ${quote(`${SELF}:/proof/proof.mjs:ro`)}
      - proof-state:/state
    environment:
      PROOF_IO_TOKEN: \${PROOF_IO_TOKEN}
      RESEARCH_DRIVE_USER: \${RESEARCH_DRIVE_USER}
      RESEARCH_DRIVE_PASSWORD: \${RESEARCH_DRIVE_PASSWORD}
    networks:
      default:
        aliases: [proof-drive]
volumes:
  proof-state:
`);
  const sourceOverlay = path.join(directory, 'source.yml');
  await writeFile(sourceOverlay, 'services:\n  backend:\n    ports: !override\n      - "127.0.0.1::8001"\n  hocuspocus:\n    environment:\n      BACKEND_URL: http://proof-drive:8090/backend\n');
  const composeArgs = (project) => ['compose', '--project-name', project, '--env-file', envFile,
    '-f', 'docker-compose.yml', '-f', 'docker-compose.server.yml', '-f', 'docker-compose.full-backup.yml', '-f', overlay,
    ...(project === source ? ['-f', sourceOverlay] : [])];
  const compose = (project, args, options) => run('docker', [...composeArgs(project), ...args], options);
  const client = (project, phase) => compose(project, ['run', '--rm', '--no-deps', '-T', '-v', `${SELF}:/app/full-backup-proof.mjs:ro`, '--entrypoint', 'node', 'hocuspocus', '/app/full-backup-proof.mjs', '--client', phase]);
  let sourceCreated = false;
  let targetCreated = false;
  try {
    console.log(`Disposable projects: ${source} and ${target}`);
    const dockerEndpoint = process.env.DOCKER_HOST || JSON.parse(await run('docker', ['context', 'inspect', '--format', '{{json .Endpoints.docker.Host}}'], { capture: true }));
    assert.ok(dockerEndpoint.startsWith('unix://') || dockerEndpoint.startsWith('npipe://'), 'Disposable proof refuses non-local Docker engines');
    for (const project of [source, target]) {
      assert.equal(await run('docker', ['ps', '-aq', '--filter', `label=com.docker.compose.project=${project}`], { capture: true }), '', 'Proof project must start without containers');
      assert.equal(await run('docker', ['volume', 'ls', '-q', '--filter', `label=com.docker.compose.project=${project}`], { capture: true }), '', 'Proof project must start with fresh volumes');
    }
    sourceCreated = true;
    await compose(source, ['build', 'backend', 'hocuspocus']);
    await run('docker', ['image', 'tag', `${source}-backend`, `${target}-backend`]);
    await run('docker', ['image', 'tag', `${source}-hocuspocus`, `${target}-hocuspocus`]);
    await compose(source, ['up', '-d', '--wait', '--wait-timeout', '240', 'typedb', 'backend', 'hocuspocus', 'proof-io']);
    await compose(source, ['exec', '-T', 'proof-io', 'node', '-e', "fetch('http://127.0.0.1:8090/health').then(r=>{if(!r.ok)process.exit(1)})"]);
    await client(source, 'seed');
    await client(source, 'pending');
    // These are the actual operator commands, not a substitute backup implementation.
    await run(path.join(ROOT, 'scripts/backup'), [source]);
    await client(source, 'fenced');
    targetCreated = true;
    await compose(target, ['up', '-d', '--wait', '--wait-timeout', '180', 'typedb']);
    const ioContainer = await compose(source, ['ps', '-q', 'proof-io'], { capture: true });
    await run('docker', ['network', 'connect', '--alias', 'proof-drive', `${target}_default`, ioContainer]);
    await run(path.join(ROOT, 'scripts/restore'), [target, '--from-drive', 'latest']);
    const runningOutput = await compose(target, ['ps', '--format', 'json', '--status', 'running'], { capture: true });
    const running = runningOutput.startsWith('[') ? JSON.parse(runningOutput) : runningOutput.split('\n').filter(Boolean).map((line) => JSON.parse(line));
    assert.ok(running.every((service) => !['backend', 'hocuspocus', 'frontend'].includes(service.Service)), 'Restore must leave application writers stopped');
    await compose(target, ['up', '-d', '--wait', '--wait-timeout', '240', 'backend', 'hocuspocus']);
    await client(target, 'verify');
    console.log('PASS disposable paired backup and off-site restore proof');
  } catch (error) {
    for (const project of [source, target]) {
      if ((project === source && sourceCreated) || (project === target && targetCreated)) await compose(project, ['logs', '--no-color', '--tail', '80', 'backend', 'hocuspocus', 'proof-io'], { check: false });
    }
    throw error;
  } finally {
    // Disconnect the shared local DAV endpoint before deleting the restore network.
    if (targetCreated && sourceCreated) {
      const ioContainer = await compose(source, ['ps', '-q', 'proof-io'], { capture: true, check: false });
      if (ioContainer) await run('docker', ['network', 'disconnect', `${target}_default`, ioContainer], { check: false });
    }
    if (targetCreated) await compose(target, ['down', '--volumes', '--remove-orphans'], { check: false });
    if (sourceCreated) await compose(source, ['down', '--volumes', '--remove-orphans'], { check: false });
    await run('docker', ['image', 'rm', `${target}-backend`, `${target}-hocuspocus`, `${source}-backend`, `${source}-hocuspocus`], { capture: true, check: false });
    await rm(directory, { recursive: true, force: true });
  }
}

try {
  if (process.argv[2] === '--io') await ioServer();
  else if (process.argv[2] === '--client') await protocolClient(process.argv[3]);
  else await disposableProof();
} catch (error) {
  console.error(error.stack ?? error.message);
  process.exitCode = 1;
}
