import { execSync } from 'child_process';
import { existsSync, writeFileSync, rmSync } from 'fs';

type ComposeArgs = {
  args: string[];
  cwd?: string;
};

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';
const SERVICE_READY_TIMEOUT_MS = 60_000;
const SERVICE_POLL_INTERVAL_MS = 2_000;
const DOCKER_USAGE_MARKER = '.docker-compose-used';

function markDockerComposeUsed(): void {
  writeFileSync(DOCKER_USAGE_MARKER, '1', 'utf-8');
}

function runCompose({ args, cwd }: ComposeArgs): string {
  const command = `docker-compose ${args.join(' ')}`;
  return execSync(command, {
    cwd,
    stdio: 'pipe',
    encoding: 'utf-8',
  });
}

function getComposeErrorOutput(error: unknown): string {
  if (!(error instanceof Error)) return String(error);

  const execError = error as Error & {
    stdout?: Buffer | string;
    stderr?: Buffer | string;
  };

  const stdout = execError.stdout
    ? Buffer.isBuffer(execError.stdout)
      ? execError.stdout.toString('utf-8')
      : execError.stdout
    : '';
  const stderr = execError.stderr
    ? Buffer.isBuffer(execError.stderr)
      ? execError.stderr.toString('utf-8')
      : execError.stderr
    : '';

  return [error.message, stdout, stderr].filter(Boolean).join('\n');
}

function extractConflictingContainerName(errorOutput: string): string | null {
  const match = errorOutput.match(/container name "\/([a-zA-Z0-9_.-]+)"/i);
  return match?.[1] ?? null;
}

function removeContainer(containerName: string, cwd?: string): string {
  return execSync(`docker rm -f ${containerName}`, {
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
 * Poll a URL until it returns an HTTP response (any status code).
 * Uses `curl` so we stay synchronous without needing async APIs.
 * Throws if the service doesn't respond within the timeout.
 */
function waitForUrl(
  url: string,
  timeoutMs = SERVICE_READY_TIMEOUT_MS,
  intervalMs = SERVICE_POLL_INTERVAL_MS,
): void {
  const start = Date.now();
  console.log(`[docker-helpers] Waiting for ${url} to be ready (timeout: ${timeoutMs}ms)...`);

  while (Date.now() - start < timeoutMs) {
    try {
      // -s silent, -o /dev/null discard body, -w '%{http_code}' print status code
      // We consider ANY HTTP response as "ready" (even 500 means the server is up)
      execSync(`curl -sf -o /dev/null -w '%{http_code}' "${url}"`, {
        stdio: 'pipe',
        timeout: 5000,
      });
      const elapsed = Date.now() - start;
      console.log(`[docker-helpers] ${url} is ready (took ${elapsed}ms)`);
      return;
    } catch {
      // Service not responding yet — wait and retry
      sleepSync(intervalMs);
    }
  }

  throw new Error(`[docker-helpers] Service at ${url} not ready after ${timeoutMs}ms`);
}

/**
 * Wait for all docker-compose services to be ready for incoming requests.
 * Checks both the FastAPI backend HTTP server AND that its TypeDB connection
 * is operational (the backend returns 500 when TypeDB is still starting).
 */
function waitForServicesReady(): void {
  // 1. Wait for the backend HTTP server to be up
  waitForUrl(`${BACKEND_URL}/docs`);

  // 2. Wait for the backend→TypeDB connection to work.
  //    GET /teams/__healthcheck__/ydoc should return 404 (not found) when
  //    TypeDB is ready, or 500 if TypeDB is still starting.
  const healthUrl = `${BACKEND_URL}/teams/__healthcheck__/ydoc`;
  const start = Date.now();
  const timeout = SERVICE_READY_TIMEOUT_MS;
  console.log(`[docker-helpers] Verifying TypeDB readiness via ${healthUrl}...`);

  while (Date.now() - start < timeout) {
    try {
      const result = execSync(
        `curl -s -o /dev/null -w '%{http_code}' "${healthUrl}"`,
        { stdio: 'pipe', timeout: 5000, encoding: 'utf-8' },
      ).trim();
      const statusCode = parseInt(result, 10);
      // 404 = TypeDB is ready, query ran fine, no data found (expected)
      // 200 = Also fine (data exists)
      // 500 = TypeDB not ready yet
      if (statusCode !== 500) {
        const elapsed = Date.now() - start;
        console.log(`[docker-helpers] TypeDB ready (HTTP ${statusCode}, took ${elapsed}ms)`);
        return;
      }
    } catch {
      // curl failed — service not responding yet
    }
    sleepSync(SERVICE_POLL_INTERVAL_MS);
  }

  console.warn(`[docker-helpers] TypeDB readiness not confirmed within ${timeout}ms`);
}

export function composeUp(services: string[] = [], cwd?: string): string {
  markDockerComposeUsed();
  const args = ['up', '-d', '--force-recreate', ...services];
  let result: string;

  try {
    result = runCompose({ args, cwd });
  } catch (error) {
    const errorOutput = getComposeErrorOutput(error);
    const conflictingContainer = extractConflictingContainerName(errorOutput);

    if (!conflictingContainer) {
      throw error;
    }

    removeContainer(conflictingContainer, cwd);
    result = runCompose({ args, cwd });
  }

  // Wait for services to be ready before returning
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
