#!/usr/bin/env node
/**
 * Enrich a seed data JSON file with client-generated graph positions.
 *
 * Usage:
 *   node scripts/enrich-seed-positions.mjs knowledge-graph/demand-seed-data.json
 *   node scripts/enrich-seed-positions.mjs knowledge-graph/music-seed-data.json --force
 *   node scripts/enrich-seed-positions.mjs knowledge-graph/demand-seed-data.json --check-only
 */

import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const FRONTEND_PACKAGE = path.join(ROOT, 'my-react-flow-app', 'package.json');

let playwrightModule = null;

function loadPlaywright() {
  if (!playwrightModule) {
    const requireFromFrontend = createRequire(FRONTEND_PACKAGE);
    playwrightModule = requireFromFrontend('@playwright/test');
  }
  return playwrightModule;
}

const SERVICES = ['mailpit', 'typedb', 'backend', 'hocuspocus', 'frontend'];
const HEALTH_URLS = [
  ['Backend', 'http://localhost:8000/health'],
  ['TypeDB through backend', 'http://localhost:8000/health/typedb'],
  ['Hocuspocus', 'http://localhost:1235/health'],
  ['Frontend', 'http://localhost:5173/'],
  ['MailPit', 'http://localhost:8025/livez'],
];
const DEFAULT_SEED_FILES = new Map([
  ['music', 'music-seed-data.json'],
  ['culinary', 'culinary-seed-data.json'],
  ['demand', 'demand-seed-data.json'],
]);
const SEED_CONCEPT_NAMESPACE = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';
const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';
const HOCUSPOCUS_CONTROL_URL = process.env.HOCUSPOCUS_CONTROL_URL || 'http://localhost:1235';
const HOCUSPOCUS_SERVICE_TOKEN = process.env.HOCUSPOCUS_SERVICE_TOKEN || 'local-dev-hocuspocus-service-token';
const BOOTSTRAP_ADMIN_EMAIL = process.env.BOOTSTRAP_ADMIN_EMAIL || 'admin@example.com';
const BOOTSTRAP_ADMIN_PASSWORD = process.env.BOOTSTRAP_ADMIN_PASSWORD || 'change-me-admin';

function usage() {
  return `Usage: node scripts/enrich-seed-positions.mjs <seed-json> [options]\n\nOptions:\n  --schema <name>     Schema to create for the temporary knowledgebase.\n                      Defaults from the standard knowledge-graph/*-seed-data.json filename.\n  --force             Recompute positions even when useful positions already exist.\n  --check-only        Only report whether useful positions are present; do not start Compose.\n  --dry-run           Run layout and print what would change without writing the seed file.\n  --keep-stack        Leave the Compose stack running after this script started it.\n  --precision <n>     Decimal places for written positions (default: 2).\n  -h, --help          Show this help.\n`;
}

function parseArgs(argv) {
  const options = {
    force: false,
    checkOnly: false,
    dryRun: false,
    keepStack: false,
    precision: 2,
    schema: null,
    seedPath: null,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '-h' || arg === '--help') {
      options.help = true;
    } else if (arg === '--force') {
      options.force = true;
    } else if (arg === '--check-only') {
      options.checkOnly = true;
    } else if (arg === '--dry-run') {
      options.dryRun = true;
    } else if (arg === '--keep-stack') {
      options.keepStack = true;
    } else if (arg === '--schema') {
      const schema = argv[index + 1];
      if (!schema || schema.startsWith('-')) throw new Error('--schema requires a value');
      options.schema = schema;
      index += 1;
    } else if (arg === '--precision') {
      const raw = argv[index + 1];
      if (!raw || raw.startsWith('-')) throw new Error('--precision requires a value');
      const precision = Number(raw);
      if (!Number.isInteger(precision) || precision < 0 || precision > 6) {
        throw new Error('--precision must be an integer from 0 through 6');
      }
      options.precision = precision;
      index += 1;
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (!options.seedPath) {
      options.seedPath = arg;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }

  return options;
}

function entityArrayName(seedData) {
  if (Array.isArray(seedData?.nuggets)) return 'nuggets';
  if (Array.isArray(seedData?.entities)) return 'entities';
  throw new Error('Seed file must contain a nuggets[] or entities[] array');
}

function positionState(entities) {
  const missing = [];
  const finitePositions = [];
  for (const entity of entities) {
    const x = Number(entity?.position?.x);
    const y = Number(entity?.position?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      missing.push(entity?.id ?? entity?.title ?? '<unknown>');
    } else {
      finitePositions.push({ x, y });
    }
  }
  const distinctPositions = new Set(finitePositions.map(({ x, y }) => `${x},${y}`)).size;
  const complete = entities.length > 0
    && missing.length === 0
    && (entities.length === 1 || distinctPositions > 1);
  return {
    complete,
    entityCount: entities.length,
    finiteCount: finitePositions.length,
    missingCount: missing.length,
    distinctPositions,
    missing,
  };
}

function createLayoutSeedJson(seedData, collectionName) {
  const layoutSeedData = JSON.parse(JSON.stringify(seedData));
  for (const entity of layoutSeedData[collectionName]) {
    entity.position = { x: 0, y: 0 };
  }
  return `${JSON.stringify(layoutSeedData, null, 2)}\n`;
}

function inferSchema(seedPath, explicitSchema) {
  if (explicitSchema) return explicitSchema;
  const basename = path.basename(seedPath);
  for (const [schema, filename] of DEFAULT_SEED_FILES) {
    if (basename === filename) return schema;
  }
  throw new Error('Could not infer schema from seed filename; pass --schema <name>');
}

function uuidV5(name, namespace) {
  const namespaceBytes = uuidToBytes(namespace);
  const hash = createHash('sha1')
    .update(Buffer.from(namespaceBytes))
    .update(String(name))
    .digest();
  const bytes = [...hash.subarray(0, 16)];
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return bytesToUuid(bytes);
}

function uuidToBytes(uuid) {
  const hex = uuid.replaceAll('-', '');
  if (!/^[0-9a-f]{32}$/i.test(hex)) throw new Error(`Invalid UUID namespace: ${uuid}`);
  return hex.match(/../g).map((byte) => Number.parseInt(byte, 16));
}

function bytesToUuid(bytes) {
  const hex = bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function roundPosition(value, precision) {
  return Number(Number(value).toFixed(precision));
}

async function run(command, args, options = {}) {
  const capture = options.capture === true;
  const quiet = options.quiet === true;
  return await new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd ?? ROOT,
      env: options.env ?? process.env,
      stdio: capture ? ['ignore', 'pipe', 'pipe'] : quiet ? ['ignore', 'ignore', 'pipe'] : 'inherit',
    });
    let stdout = '';
    let stderr = '';
    if (capture) {
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk) => { stdout += chunk; });
      child.stderr.on('data', (chunk) => { stderr += chunk; });
    } else if (quiet) {
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk) => { stderr += chunk; });
    }
    child.once('error', reject);
    child.once('close', (code, signal) => {
      const exitCode = code ?? (signal ? 128 : 1);
      if (exitCode !== 0 && options.check !== false) {
        const detail = stderr.trim();
        reject(new Error(`${command} ${args.join(' ')} exited with ${exitCode}${detail ? `: ${detail}` : ''}`));
        return;
      }
      resolve({ code: exitCode, stdout, stderr });
    });
  });
}

async function compose(args, options = {}, stagedFile = null) {
  const files = stagedFile ? ['-f', path.join(ROOT, 'docker-compose.yml'),
    '-f', path.join(ROOT, 'docker-compose.override.yml'), '-f', stagedFile] : [];
  return await run('docker', ['compose', ...files, ...args], options);
}

function parseJsonRecords(output) {
  const trimmed = output.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[')) return JSON.parse(trimmed);
  return trimmed.split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

async function composeContainers(stagedFile = null) {
  const result = await compose(['ps', '--format', 'json'], { capture: true }, stagedFile);
  return parseJsonRecords(result.stdout);
}

async function waitForHealth(stagedFile, timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      for (const [name, url] of HEALTH_URLS) {
        const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
        if (!response.ok) throw new Error(`${name} returned HTTP ${response.status}`);
      }
      const containers = await composeContainers(stagedFile);
      const byService = new Map(containers.map((container) => [container.Service, container]));
      for (const service of SERVICES) {
        const container = byService.get(service);
        if (!container || container.State !== 'running' || container.Health !== 'healthy') {
          throw new Error(`${service} has not reached Docker health status healthy`);
        }
      }
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
  }
  throw new Error(`Services did not become healthy within ${timeoutMs}ms: ${lastError?.message ?? lastError}`);
}

async function ensureStack(stagedFile) {
  console.log('[seed-layout] Starting Compose stack with temporary read-only seed input...');
  await compose(['up', '--build', '--force-recreate', '-d', '--remove-orphans', ...SERVICES], {}, stagedFile);
  await waitForHealth(stagedFile);
}

async function cleanupStack(stackState, keepStack, stagedFile) {
  if (!stackState) return;
  if (stackState.startedByScript && !keepStack) {
    console.log('[seed-layout] Stopping Compose stack started by this script...');
    await compose(['down', '--remove-orphans'], {}, stagedFile);
  } else {
    console.log('[seed-layout] Restoring Hocuspocus to its canonical image seed input...');
    await compose(['up', '-d', '--no-deps', '--force-recreate', 'hocuspocus']);
  }
}

async function assertReadableFile(filePath) {
  try {
    await fs.access(filePath, fsConstants.R_OK | fsConstants.W_OK);
  } catch (error) {
    throw new Error(`Seed file must be readable and writable: ${filePath}`, { cause: error });
  }
}

async function stageSeedForSchema(schema, layoutSeedJson) {
  const filename = DEFAULT_SEED_FILES.get(schema);
  if (!filename) throw new Error(`Schema "${schema}" is not one of the compose seed schemas`);
  const directory = await fs.mkdtemp(path.join(tmpdir(), 'kb-seed-layout-'));
  try {
    const seedPath = path.join(directory, filename);
    const composeFile = path.join(directory, 'compose.seed.json');
    await fs.writeFile(seedPath, layoutSeedJson, 'utf8');
    await fs.writeFile(composeFile, JSON.stringify({ services: { hocuspocus: {
      volumes: [{ type: 'bind', source: seedPath, target: `/knowledge-graph/${filename}`, read_only: true }],
    } } }), 'utf8');
    console.log(`[seed-layout] Staged read-only layout input in ${directory}.`);
    return { directory, composeFile };
  } catch (error) {
    await fs.rm(directory, { recursive: true, force: true });
    throw error;
  }
}

async function apiRequest(api, method, url, options = {}) {
  const response = await api[method](url, options);
  const text = await response.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  if (!response.ok()) {
    throw new Error(`${method.toUpperCase()} ${url} returned HTTP ${response.status()}: ${text}`);
  }
  return json;
}

async function createFreshKnowledgebase(schema) {
  const { request: playwrightRequest } = loadPlaywright();
  const api = await playwrightRequest.newContext({ baseURL: BACKEND_URL });
  try {
    const login = await apiRequest(api, 'post', '/auth/login', {
      data: { email: BOOTSTRAP_ADMIN_EMAIL, password: BOOTSTRAP_ADMIN_PASSWORD },
    });
    const authHeaders = { Authorization: `Bearer ${login.token}` };
    const name = `seed-position-${schema}-${randomUUID().slice(0, 8)}`;
    const knowledgebase = await apiRequest(api, 'post', '/registry/knowledgebases', {
      headers: authHeaders,
      data: { name, schema_name: schema },
    });
    const kbLogin = await apiRequest(api, 'post', '/auth/kb-login', {
      headers: authHeaders,
      data: { kb_slug: knowledgebase.slug, admin_context: true },
    });
    return { api, login, knowledgebase, kbToken: kbLogin.token };
  } catch (error) {
    await api.dispose();
    throw error;
  }
}

async function deleteKnowledgebase(api, adminToken, knowledgebase) {
  if (!knowledgebase?.kb_id) return;
  try {
    await fetch(`${HOCUSPOCUS_CONTROL_URL}/unload/${encodeURIComponent(`kb-${knowledgebase.slug}`)}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${HOCUSPOCUS_SERVICE_TOKEN}` },
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    // Best effort only; deletion below is still attempted.
  }
  try {
    const response = await api.delete(`/registry/knowledgebases/${encodeURIComponent(knowledgebase.kb_id)}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
      timeout: 10_000,
    });
    if (!response.ok() && response.status() !== 404) {
      console.warn(`[seed-layout] Could not delete temporary knowledgebase ${knowledgebase.slug}: HTTP ${response.status()} ${await response.text()}`);
    }
  } catch (error) {
    console.warn(`[seed-layout] Could not delete temporary knowledgebase ${knowledgebase.slug}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function acceptKnowledgebaseDocument(page, kbSlug) {
  return await page.evaluate((slug) => {
    const provider = window.yjsProvider;
    const generation = window.yjsStartup?.roomGeneration;
    if (!provider || provider.configuration.name !== `kb-${slug}` || !generation) {
      throw new Error('Cannot accept without the current authenticated collaboration document');
    }
    return new Promise((resolve, reject) => {
      const requestId = crypto.randomUUID();
      const timeout = setTimeout(() => {
        provider.off('stateless', receive);
        reject(new Error('Journal acceptance timed out'));
      }, 15_000);
      function receive({ payload }) {
        let receipt;
        try { receipt = JSON.parse(payload); } catch { return; }
        if (receipt.type !== 'acceptance' || receipt.request_id !== requestId || receipt.room_generation !== generation) return;
        clearTimeout(timeout);
        provider.off('stateless', receive);
        if (receipt.status !== 'ok') reject(new Error(receipt.errorCode));
        else resolve(receipt);
      }
      provider.on('stateless', receive);
      provider.flushPendingUpdates();
      provider.sendStateless(JSON.stringify({
        type: 'accept', request_id: requestId, room_generation: generation,
      }));
    });
  }, kbSlug);
}

async function flushKnowledgebase(page, kbSlug) {
  const receipt = await acceptKnowledgebaseDocument(page, kbSlug);
  const response = await fetch(`${HOCUSPOCUS_CONTROL_URL}/flush/${encodeURIComponent(`kb-${kbSlug}`)}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${HOCUSPOCUS_SERVICE_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      checkpoint: {
        kb_id: receipt.kb_id,
        data_epoch: receipt.data_epoch,
        accepted_sequence: receipt.accepted_sequence,
      },
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`Collaboration flush failed for ${kbSlug}: HTTP ${response.status} ${body}`);
  }
}

async function layoutSeedInBrowser({ schema, entityCount }) {
  const { chromium } = loadPlaywright();
  const workspace = await createFreshKnowledgebase(schema);
  let browser;
  let context;
  try {
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({ storageState: undefined, viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    await page.addInitScript((values) => {
      window.localStorage.setItem('kg.auth.userToken', values.userToken);
      window.localStorage.setItem('kg.kb.lastSlug', values.kbSlug);
      window.sessionStorage.setItem('kg.auth.token', values.kbToken);
      window.sessionStorage.setItem('kg.kb.currentEntry', values.currentEntry);
    }, {
      userToken: workspace.login.token,
      kbToken: workspace.kbToken,
      kbSlug: workspace.knowledgebase.slug,
      currentEntry: JSON.stringify({
        kbSlug: workspace.knowledgebase.slug,
        kbName: workspace.knowledgebase.name,
        teamId: '',
        teamName: 'Administrator access',
      }),
    });

    const publicSlug = workspace.knowledgebase.public_slug;
    if (!publicSlug) throw new Error('The created knowledgebase response has no public_slug.');
    await page.goto(`${FRONTEND_URL}/${encodeURIComponent(publicSlug)}/editor`);
    await page.waitForFunction((expectedCount) => {
      const startup = window.yjsStartup;
      const provider = window.yjsProvider;
      const ydoc = window.ydoc;
      const startupReady = startup?.startupState === 'ready' || startup?.startupState === 'missing-doc-and-seeded';
      return startupReady
        && provider?.configuration?.websocketProvider?.status === 'connected'
        && provider?.synced === true
        && ydoc?.getMap('entities').size === expectedCount
        && document.querySelector('.react-flow__node') !== null;
    }, entityCount, { timeout: 60_000 });

    await page.waitForFunction((expectedCount) => {
      const metrics = window.__layoutMetrics;
      const ydoc = window.ydoc;
      if (!ydoc || ydoc.getMap('entities').size !== expectedCount) return false;
      if (metrics?.isAnimating) return false;
      const completed = metrics?.lastLayoutCompletedSource === 'auto-seeded' || Boolean(metrics?.autoFcoseCompletedAt);
      if (!completed && expectedCount > 1) return false;
      const positions = [...ydoc.getMap('entities').values()].map((value) => {
        const entity = typeof value?.toJSON === 'function' ? value.toJSON() : value;
        return { x: Number(entity?.position_x), y: Number(entity?.position_y) };
      });
      if (positions.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y))) return false;
      return expectedCount === 1 || new Set(positions.map(({ x, y }) => `${x},${y}`)).size > 1;
    }, entityCount, { timeout: 60_000 });

    const positionsByUuid = await page.evaluate(() => Object.fromEntries(
      [...window.ydoc.getMap('entities').entries()].map(([uuid, value]) => {
        const entity = typeof value?.toJSON === 'function' ? value.toJSON() : value;
        return [String(uuid), { x: Number(entity.position_x), y: Number(entity.position_y), label: entity.label }];
      }),
    ));

    await flushKnowledgebase(page, workspace.knowledgebase.slug);
    return positionsByUuid;
  } finally {
    if (context) await context.close().catch(() => {});
    if (browser) await browser.close().catch(() => {});
    await deleteKnowledgebase(workspace.api, workspace.login.token, workspace.knowledgebase);
    await workspace.api.dispose();
  }
}

function applyPositions(seedData, collectionName, positionsByUuid, precision) {
  let updated = 0;
  const missing = [];
  for (const entity of seedData[collectionName]) {
    const uuid = uuidV5(String(entity.id), SEED_CONCEPT_NAMESPACE);
    const position = positionsByUuid[uuid];
    if (!position) {
      missing.push(entity.id);
      continue;
    }
    entity.position = {
      x: roundPosition(position.x, precision),
      y: roundPosition(position.y, precision),
    };
    updated += 1;
  }
  if (missing.length > 0) {
    throw new Error(`The laid-out knowledgebase missed ${missing.length} seed entities: ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ', ...' : ''}`);
  }
  return updated;
}

async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help) {
    process.stdout.write(usage());
    return;
  }
  if (!options.seedPath) throw new Error(`Missing seed JSON path.\n\n${usage()}`);

  const seedPath = path.resolve(ROOT, options.seedPath);
  await assertReadableFile(seedPath);
  const rawSeedJson = await fs.readFile(seedPath, 'utf8');
  const seedData = JSON.parse(rawSeedJson);
  const collectionName = entityArrayName(seedData);
  const entities = seedData[collectionName];
  const state = positionState(entities);
  const schema = inferSchema(seedPath, options.schema);

  console.log(`[seed-layout] Seed file: ${path.relative(ROOT, seedPath)}`);
  console.log(`[seed-layout] Schema: ${schema}`);
  console.log(`[seed-layout] Position state: ${state.finiteCount}/${state.entityCount} finite, ${state.distinctPositions} distinct coordinate pair(s).`);

  if (state.complete && !options.force) {
    console.log('[seed-layout] Useful position data is already present; use --force to recompute.');
    return;
  }
  if (options.checkOnly) {
    console.log(state.complete ? '[seed-layout] Check passed: useful positions are present.' : '[seed-layout] Check failed: positions are missing or degenerate.');
    process.exitCode = state.complete ? 0 : 1;
    return;
  }
  if (entities.length === 0) {
    throw new Error('Cannot lay out an empty seed graph');
  }

  let stackState = null;
  let stagedSeed = null;
  try {
    stagedSeed = await stageSeedForSchema(schema, createLayoutSeedJson(seedData, collectionName));
    stackState = { startedByScript: (await composeContainers()).length === 0 };
    await ensureStack(stagedSeed.composeFile);
    const positionsByUuid = await layoutSeedInBrowser({ schema, entityCount: entities.length });
    const updated = applyPositions(seedData, collectionName, positionsByUuid, options.precision);

    if (options.dryRun) {
      console.log(`[seed-layout] Dry run: would write positions for ${updated} entities.`);
      return;
    }

    await fs.writeFile(seedPath, `${JSON.stringify(seedData, null, 2)}\n`, 'utf8');
    console.log(`[seed-layout] Wrote positions for ${updated} entities to ${path.relative(ROOT, seedPath)}.`);
  } finally {
    await cleanupStack(stackState, options.keepStack, stagedSeed?.composeFile);
    if (stagedSeed) await fs.rm(stagedSeed.directory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(`[seed-layout] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
