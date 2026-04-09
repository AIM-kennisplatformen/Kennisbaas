import { execSync } from 'child_process';
import { existsSync, writeFileSync, rmSync } from 'fs';
import { logInfo } from './logging';

type ComposeArgs = {
  args: string[];
  cwd?: string;
};

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';
const HOCUSPOCUS_HEALTH_URL = process.env.HOCUSPOCUS_HEALTH_URL || 'http://localhost:1235/health';
const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';
const SERVICE_READY_TIMEOUT_MS = 60_000;
const SERVICE_POLL_INTERVAL_MS = 2_000;
const DOCKER_USAGE_MARKER = '.docker-compose-used';

function markDockerComposeUsed(): void {
  writeFileSync(DOCKER_USAGE_MARKER, '1', 'utf-8');
}

function runCompose({ args, cwd }: ComposeArgs): string {
  const command = `docker compose ${args.join(' ')}`;
  return execSync(command, {
    cwd,
    stdio: 'pipe',
    encoding: 'utf-8',
  });
}

/**
 * Synchronous sleep using the shell `sleep` command.
 */
function sleepSync(ms: number): void {
  const seconds = Math.max(ms / 1000, 0.1);
  execSync(`sleep ${seconds}`, { stdio: 'pipe' });
}

/**
 * Poll a URL until it returns a successful HTTP response.
 * Uses `curl` so we stay synchronous without needing async APIs.
 * Throws if the service doesn't respond with success within the timeout.
 */
function waitForUrl(
  url: string,
  timeoutMs = SERVICE_READY_TIMEOUT_MS,
  intervalMs = SERVICE_POLL_INTERVAL_MS,
): void {
  const start = Date.now();
  logInfo(`[docker-helpers] Waiting for ${url} to be ready (timeout: ${timeoutMs}ms)...`);

  while (Date.now() - start < timeoutMs) {
    try {
      // -s silent, -o /dev/null discard body, -w '%{http_code}' print status code
      // -f makes curl fail for non-2xx responses so health endpoints gate readiness.
      execSync(`curl -sf -o /dev/null -w '%{http_code}' "${url}"`, {
        stdio: 'pipe',
        timeout: 5000,
      });
      const elapsed = Date.now() - start;
      logInfo(`[docker-helpers] ${url} is ready (took ${elapsed}ms)`);
      return;
    } catch {
      // Service not responding yet — wait and retry
      sleepSync(intervalMs);
    }
  }

  throw new Error(`[docker-helpers] Service at ${url} not ready after ${timeoutMs}ms`);
}

/**
 * Wait for the full Docker Compose application stack to be ready for tests:
 * frontend, backend, Hocuspocus, and TypeDB-backed persistence.
 */
function waitForServicesReady(): void {
  // 1. Wait for the backend and its TypeDB dependency to report healthy.
  waitForUrl(`${BACKEND_URL}/health`);

  // 2. Wait for the browser-facing Hocuspocus service to be reachable.
  waitForUrl(HOCUSPOCUS_HEALTH_URL);

  // 3. Wait for the browser-facing frontend to be reachable.
  waitForUrl(FRONTEND_URL);
}

export function composeUp(services: string[] = [], cwd?: string): string {
  markDockerComposeUsed();
  const args = ['up', '--build', '-d', '--force-recreate', ...services];
  const result = runCompose({ args, cwd });

  // Wait for services to be ready before returning
  waitForServicesReady();

  return result;
}

export function composeStart(services: string[] = [], cwd?: string): string {
  markDockerComposeUsed();
  const args = ['up', '-d', ...services];
  const result = runCompose({ args, cwd });

  // Wait for services to be ready before returning.
  waitForServicesReady();

  return result;
}

export function composeRestart(services: string[] = [], cwd?: string): string {
  markDockerComposeUsed();
  const args = ['restart', ...services];
  const result = runCompose({ args, cwd });

  // Wait for services to be ready after restart
  waitForServicesReady();

  return result;
}

export function composeStop(services: string[] = [], cwd?: string): string {
  markDockerComposeUsed();
  const args = services.length > 0 ? ['stop', ...services] : ['stop'];
  return runCompose({ args, cwd });
}

export function wasDockerComposeUsed(): boolean {
  return existsSync(DOCKER_USAGE_MARKER);
}

export function clearDockerComposeUsageMarker(): void {
  if (existsSync(DOCKER_USAGE_MARKER)) {
    rmSync(DOCKER_USAGE_MARKER);
  }
}

export function composeDown(cwd?: string): string {
  return runCompose({ args: ['down', '--remove-orphans'], cwd });
}

export function composePs(cwd?: string): string {
  return runCompose({ args: ['ps'], cwd });
}
