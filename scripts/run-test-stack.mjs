#!/usr/bin/env node

import { createHash, randomUUID } from 'node:crypto';
import {
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { BACKEND_ROOT, backendPytestEnvironment } from './run-backend-pytest.mjs';
import { reportLane } from './test-all-events.mjs';

const REPOSITORY_ROOT = fileURLToPath(new URL('../', import.meta.url));
const FRONTEND_ROOT = path.join(REPOSITORY_ROOT, 'my-react-flow-app');
const LOCK_DIRECTORY = path.join(REPOSITORY_ROOT, '.test-stack.lock');
const LOCK_OWNER_FILE = path.join(LOCK_DIRECTORY, 'owner.json');
const SERVICES = ['mailpit', 'typedb', 'backend', 'hocuspocus', 'frontend'];
const FINGERPRINT_SERVICES = ['backend', 'hocuspocus', 'frontend'];
const LOCAL_SERVICE_TOKEN = 'dev-hocuspocus-service-token';
// Compose files per frontend mode. Production (the Dockerfile's Nginx
// `production` target) is the default; `--dev-server` keeps the Vite dev server
// of a bare `docker compose up` for readable stacks and React's development
// warnings.
const COMPOSE_FILES = {
  production: ['docker-compose.yml', 'docker-compose.override.yml', 'docker-compose.e2e-production.yml'],
  'dev-server': ['docker-compose.yml', 'docker-compose.override.yml'],
};

function commandError(command, args, code, stderr) {
  const detail = stderr.trim();
  return new Error(`${command} ${args.join(' ')} exited with ${code}${detail ? `: ${detail}` : ''}`);
}

async function run(command, args, options = {}) {
  const capture = options.capture === true;
  return await new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd ?? REPOSITORY_ROOT,
      env: options.env ?? process.env,
      stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    });
    let stdout = '';
    let stderr = '';
    if (capture) {
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk) => { stdout += chunk; });
      child.stderr.on('data', (chunk) => { stderr += chunk; });
    }
    child.once('error', reject);
    child.once('close', (code, signal) => {
      const exitCode = code ?? (signal ? 128 : 1);
      if (exitCode !== 0 && options.check !== false) {
        reject(commandError(command, args, exitCode, stderr));
        return;
      }
      resolve({ code: exitCode, stdout, stderr });
    });
  });
}

async function compose(args, options = {}) {
  return await run('docker', ['compose', ...args], options);
}

/**
 * Host URLs of this worktree's stack, read from the resolved Compose config so
 * `.env`, PORT_PREFIX and explicit *_HOST_PORT overrides are honoured exactly
 * as `docker compose up` applies them. Lets several stacks run side by side.
 */
async function resolveHostEndpoints() {
  const config = JSON.parse((await compose(['config', '--format', 'json'], { capture: true })).stdout);
  if (!config.name?.trim()) throw new Error('Compose config resolves no project name.');
  const hostPort = (service, target) => {
    const published = config.services?.[service]?.ports?.find((port) => Number(port.target) === target)?.published;
    if (!published) throw new Error(`Compose config publishes no host port for ${service}:${target}.`);
    return published;
  };
  const backend = `http://localhost:${hostPort('backend', 8000)}`;
  const hocuspocusControl = `http://localhost:${hostPort('hocuspocus', 1235)}`;
  const frontend = `http://localhost:${hostPort('frontend', 5173)}`;
  const mailpit = `http://localhost:${hostPort('mailpit', 8025)}`;
  const roomTimeoutEnvironment = Object.fromEntries(
    ['ROOM_EVICTION_DRAIN_TIMEOUT_MS', 'ROOM_STORE_SETTLE_TIMEOUT_MS']
      .map((key) => [key, String(config.services.hocuspocus.environment[key])]),
  );
  return {
    healthUrls: [
      ['Backend', `${backend}/health`],
      ['TypeDB through backend', `${backend}/health/typedb`],
      ['Hocuspocus', `${hocuspocusControl}/health`],
      ['Frontend', `${frontend}/`],
      ['MailPit', `${mailpit}/livez`],
    ],
    // Names already read by the Playwright steps and config.
    e2eEnvironment: {
      ...roomTimeoutEnvironment,
      COMPOSE_PROJECT_NAME: config.name,
      E2E_TEST_STACK_CONTEXT: JSON.stringify({ projectName: config.name, backend, hocuspocusControl, frontend }),
      BACKEND_URL: backend,
      HOCUSPOCUS_CONTROL_URL: hocuspocusControl,
      HOCUSPOCUS_HEALTH_URL: hocuspocusControl,
      FRONTEND_URL: frontend,
      MAILPIT_URL: mailpit,
    },
    // HOCUSPOCUS_CONTROL_URL is deliberately absent: it is also a backend
    // Settings field, and pytest runs parts of the backend in-process.
    apiEnvironment: {
      ...roomTimeoutEnvironment,
      BACKEND_URL: backend,
      HOCUSPOCUS_HEALTH_URL: hocuspocusControl,
      MAILPIT_URL: mailpit,
      TYPEDB_HOST: '127.0.0.1',
      TYPEDB_PORT: hostPort('typedb', 1729),
    },
  };
}

async function collectFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...await collectFiles(absolutePath));
    } else if (entry.isFile()) {
      files.push(absolutePath);
    }
  }
  return files;
}

async function stackFingerprint() {
  const selected = [
    path.join(REPOSITORY_ROOT, 'docker-compose.yml'),
    path.join(REPOSITORY_ROOT, 'docker-compose.override.yml'),
    path.join(REPOSITORY_ROOT, 'docker-compose.e2e-production.yml'),
    path.join(REPOSITORY_ROOT, 'backend', 'Dockerfile'),
    path.join(REPOSITORY_ROOT, 'backend', 'uv.lock'),
    path.join(REPOSITORY_ROOT, 'hocuspocus-server', 'Dockerfile'),
    path.join(REPOSITORY_ROOT, 'hocuspocus-server', 'package-lock.json'),
    path.join(FRONTEND_ROOT, 'Dockerfile'),
    path.join(FRONTEND_ROOT, 'vite.config.js'),
    path.join(FRONTEND_ROOT, 'package.json'),
    path.join(FRONTEND_ROOT, 'package-lock.json'),
    ...await collectFiles(path.join(REPOSITORY_ROOT, 'backend', 'app')),
    ...await collectFiles(path.join(REPOSITORY_ROOT, 'hocuspocus-server', 'src')),
    ...await collectFiles(path.join(FRONTEND_ROOT, 'src')),
    ...await collectFiles(path.join(FRONTEND_ROOT, 'patches')),
  ];

  const uniqueFiles = [...new Set(selected)].sort((left, right) =>
    path.relative(REPOSITORY_ROOT, left).localeCompare(path.relative(REPOSITORY_ROOT, right)));
  const hash = createHash('sha256');
  for (const file of uniqueFiles) {
    const relativePath = path.relative(REPOSITORY_ROOT, file);
    hash.update(relativePath);
    hash.update('\0');
    hash.update(await readFile(file));
    hash.update('\0');
  }
  return hash.digest('hex');
}

function processIsAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

function parseJsonRecords(output) {
  const trimmed = output.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[')) return JSON.parse(trimmed);
  return trimmed.split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

async function composeContainers() {
  const result = await compose(['ps', '--format', 'json'], { capture: true });
  return parseJsonRecords(result.stdout);
}

async function containerEnvironment(containerId) {
  const result = await run('docker', [
    'inspect',
    containerId,
    '--format',
    '{{range .Config.Env}}{{println .}}{{end}}',
  ], { capture: true });
  return new Set(result.stdout.split('\n').filter(Boolean));
}

async function composeHasRun(runId) {
  if (!runId) return (await composeContainers()).length > 0;
  for (const container of await composeContainers()) {
    const environment = await containerEnvironment(container.ID);
    if (environment.has(`E2E_DOCKER_RUN_ID=${runId}`)) return true;
  }
  return false;
}

async function acquireLock(owner) {
  try {
    await mkdir(LOCK_DIRECTORY);
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;

    let previousOwner = null;
    try {
      previousOwner = JSON.parse(await readFile(LOCK_OWNER_FILE, 'utf8'));
    } catch {
      previousOwner = null;
    }
    if (processIsAlive(previousOwner?.pid)) {
      throw new Error(`Test stack is owned by live PID ${previousOwner.pid} (run ${previousOwner.runId ?? 'unknown'}).`);
    }
    if (await composeHasRun(previousOwner?.runId)) {
      throw new Error(
        `Test stack lock is stale: its owner (PID ${previousOwner?.pid ?? 'unknown'}, run ${previousOwner?.runId ?? 'unknown'}) `
        + 'exited without tearing down its Compose services, usually because it was killed. '
        + `Recover with \`docker compose down --remove-orphans\` in ${REPOSITORY_ROOT}, then rerun; `
        + 'the lock is cleared automatically once those services are gone.',
      );
    }
    await rm(LOCK_DIRECTORY, { recursive: true, force: true });
    await mkdir(LOCK_DIRECTORY);
  }
  await writeFile(LOCK_OWNER_FILE, `${JSON.stringify(owner, null, 2)}\n`, { flag: 'wx' });
}

async function releaseLock(owner) {
  let currentOwner;
  try {
    currentOwner = JSON.parse(await readFile(LOCK_OWNER_FILE, 'utf8'));
  } catch {
    return;
  }
  if (currentOwner.runId === owner.runId && currentOwner.pid === owner.pid) {
    await rm(LOCK_DIRECTORY, { recursive: true, force: true });
  }
}

function parseConfigHashes(output) {
  return new Map(output.trim().split('\n').filter(Boolean).map((line) => {
    const [service, hash] = line.trim().split(/\s+/, 2);
    return [service, hash];
  }));
}

async function containerInspection(containerId, format) {
  const result = await run('docker', ['inspect', containerId, '--format', format], { capture: true });
  return result.stdout.trim();
}

async function verifyComposeState(fingerprint) {
  const containers = await composeContainers();
  const byService = new Map(containers.map((container) => [container.Service, container]));
  const missing = SERVICES.filter((service) => !byService.has(service));
  if (missing.length > 0) throw new Error(`Compose services are missing: ${missing.join(', ')}`);

  const expectedHashes = parseConfigHashes((await compose(
    ['config', '--hash', '*'],
    { capture: true },
  )).stdout);
  for (const service of SERVICES) {
    const container = byService.get(service);
    if (container.State !== 'running' || container.Health !== 'healthy') {
      throw new Error(`${service} is not running and healthy: state=${container.State}, health=${container.Health}`);
    }
    const configHash = await containerInspection(
      container.ID,
      '{{ index .Config.Labels "com.docker.compose.config-hash" }}',
    );
    if (configHash !== expectedHashes.get(service)) {
      throw new Error(
        `${service} Compose config hash is stale; the running stack was started from other Compose files `
        + `or settings (for example the other frontend mode than ${process.env.E2E_FRONTEND_MODE}).`,
      );
    }
    const runningImageId = await containerInspection(container.ID, '{{.Image}}');
    const localImage = await run('docker', ['image', 'inspect', container.Image, '--format', '{{.Id}}'], {
      capture: true,
    });
    if (runningImageId !== localImage.stdout.trim()) {
      throw new Error(`${service} is not running the current local image.`);
    }
  }

  for (const service of FINGERPRINT_SERVICES) {
    const result = await compose(
      ['exec', '-T', service, 'printenv', 'E2E_STACK_FINGERPRINT'],
      { capture: true },
    );
    if (result.stdout.trim() !== fingerprint) {
      throw new Error(`${service} has a stale E2E_STACK_FINGERPRINT.`);
    }
  }
}

async function waitForHealth(healthUrls, timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      for (const [name, url] of healthUrls) {
        const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
        if (!response.ok) throw new Error(`${name} returned HTTP ${response.status}`);
      }
      const containers = await composeContainers();
      const byService = new Map(containers.map((container) => [container.Service, container]));
      for (const service of SERVICES) {
        const container = byService.get(service);
        if (!container || container.State !== 'running' || container.Health !== 'healthy') {
          throw new Error(`${service} has not reached Docker health status healthy.`);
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

async function startOwnedStack() {
  const existing = await composeContainers();
  if (existing.length > 0) {
    await compose(['down', '--remove-orphans']);
  }
  await compose(['up', '--build', '-d', '--remove-orphans', ...SERVICES]);
}

async function cleanupOwnedStack() {
  const failures = [];
  try {
    await compose(['down', '--remove-orphans']);
  } catch (error) {
    failures.push(error);
  }

  let remaining = [];
  try {
    remaining = await composeContainers();
  } catch (error) {
    failures.push(error);
  }
  for (const container of remaining) {
    try {
      await run('docker', ['container', 'rm', '--force', container.ID]);
    } catch (error) {
      failures.push(error);
    }
  }
  return failures;
}

function parseArguments(argv) {
  const separator = argv.indexOf('--');
  const commandArguments = separator === -1 ? [] : argv.slice(separator + 1);
  const runnerArguments = separator === -1 ? argv : argv.slice(0, separator);
  const [mode, ...flags] = runnerArguments;
  const knownFlags = new Set(['--smoke', '--dev-server']);
  if (
    !['e2e', 'api-integration'].includes(mode)
    || flags.some((flag) => !knownFlags.has(flag))
    || new Set(flags).size !== flags.length
  ) {
    throw new Error(
      'Usage: node scripts/run-test-stack.mjs <e2e|api-integration> [--smoke] [--dev-server] [-- <runner arguments>]',
    );
  }
  return {
    mode,
    smoke: flags.includes('--smoke'),
    frontendMode: flags.includes('--dev-server') ? 'dev-server' : 'production',
    commandArguments,
  };
}

async function runTests(mode, commandArguments, smoke, endpoints) {
  if (mode === 'e2e') {
    const e2eEnvironment = { ...process.env, ...endpoints.e2eEnvironment };
    await run('npx', ['bddgen'], { cwd: FRONTEND_ROOT });
    if (commandArguments.length > 0) {
      return await run('npx', ['playwright', 'test', ...commandArguments], {
        cwd: FRONTEND_ROOT,
        env: { ...e2eEnvironment, E2E_REPORT_LANE: 'focused' },
        check: false,
      });
    }

    const grep = smoke ? ['--grep', '@smoke'] : [];
    const lanes = [
      ['parallel', ['--project=chromium', ...grep]],
      ['serial', ['--project=chromium-serial', '--workers=1', '--no-deps', ...grep]],
      ['isolation', ['--project=chromium-knowledgebase-isolation', '--workers=1', '--no-deps', ...grep]],
    ];
    let exitCode = 0;
    for (const [lane, args] of lanes) {
      reportLane(lane);
      const result = await run('npx', ['playwright', 'test', ...args], {
        cwd: FRONTEND_ROOT,
        env: { ...e2eEnvironment, E2E_REPORT_LANE: lane },
        check: false,
      });
      reportLane(lane, result.code);
      if (result.code !== 0 && exitCode === 0) exitCode = result.code;
    }
    return { code: exitCode };
  }
  const pytestArguments = ['-m', 'integration', ...commandArguments];
  return await run('uv', ['run', 'pytest', ...pytestArguments], {
    cwd: BACKEND_ROOT,
    env: {
      ...await backendPytestEnvironment(process.env),
      ...endpoints.apiEnvironment,
    },
    check: false,
  });
}

async function writeTimingReport(mode, owner, lifecycleStartedAt, testStartedAt, testEndedAt) {
  const outputDirectory = path.join(REPOSITORY_ROOT, 'test-results');
  await mkdir(outputDirectory, { recursive: true });
  const report = {
    mode,
    runId: owner.runId,
    lifecycleMs: testStartedAt - lifecycleStartedAt,
    testRunMs: testEndedAt - testStartedAt,
  };
  await writeFile(
    path.join(outputDirectory, `stack-${mode}-${owner.runId}.json`),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(`[test-stack] lifecycleMs=${report.lifecycleMs} testRunMs=${report.testRunMs}`);
}

export async function main(argv = process.argv.slice(2)) {
  const { mode, smoke, frontendMode, commandArguments } = parseArguments(argv);
  const lifecycleStartedAt = Date.now();
  const owner = { runId: randomUUID(), pid: process.pid, startedAt: new Date().toISOString() };
  if (process.env.CI && !process.env.HOCUSPOCUS_SERVICE_TOKEN?.trim()) {
    throw new Error('CI requires an explicit HOCUSPOCUS_SERVICE_TOKEN.');
  }
  // Every `docker compose` call below, including the endpoint lookup, reads the
  // same file set through COMPOSE_FILE. E2E_FRONTEND_MODE lets scenarios that
  // need the dev server (tagged @dev-server) skip visibly in production mode.
  process.env.COMPOSE_FILE = COMPOSE_FILES[frontendMode].join(path.delimiter);
  process.env.E2E_FRONTEND_MODE = frontendMode;
  console.log(`[test-stack] frontend: ${frontendMode}`);
  const environment = {
    ...process.env,
    E2E_DOCKER_RUN_ID: owner.runId,
    HOCUSPOCUS_SERVICE_TOKEN: process.env.HOCUSPOCUS_SERVICE_TOKEN?.trim() || LOCAL_SERVICE_TOKEN,
  };
  Object.assign(process.env, environment);

  let ownsStack = false;
  let testResult = { code: 1 };
  let testStartedAt;
  let testEndedAt;
  let primaryError;
  const cleanupFailures = [];
  await acquireLock(owner);
  try {
    const fingerprint = await stackFingerprint();
    process.env.E2E_STACK_FINGERPRINT = fingerprint;
    const endpoints = await resolveHostEndpoints();
    if (process.env.E2E_REUSE_EXISTING_SERVER === 'true') {
      await waitForHealth(endpoints.healthUrls);
      await verifyComposeState(fingerprint);
    } else {
      ownsStack = true;
      await startOwnedStack();
      await waitForHealth(endpoints.healthUrls);
      await verifyComposeState(fingerprint);
    }
    testStartedAt = Date.now();
    testResult = await runTests(mode, commandArguments, smoke, endpoints);
    testEndedAt = Date.now();
    await writeTimingReport(mode, owner, lifecycleStartedAt, testStartedAt, testEndedAt);
  } catch (error) {
    primaryError = error;
  } finally {
    if (ownsStack) cleanupFailures.push(...await cleanupOwnedStack());
    try {
      await releaseLock(owner);
    } catch (error) {
      cleanupFailures.push(error);
    }
  }

  if (primaryError) {
    if (cleanupFailures.length > 0) {
      throw new AggregateError([primaryError, ...cleanupFailures], 'Test stack run and cleanup failed');
    }
    throw primaryError;
  }
  if (cleanupFailures.length > 0) {
    for (const error of cleanupFailures) console.error('[test-stack] cleanup failure:', error);
    if (testResult.code === 0) testResult.code = 1;
  }
  return testResult.code;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => { process.exitCode = code; },
    (error) => {
      console.error('[test-stack]', error);
      process.exitCode = 1;
    },
  );
}
