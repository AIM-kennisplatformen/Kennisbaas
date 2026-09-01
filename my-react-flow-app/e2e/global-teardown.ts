import { existsSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { composeDown } from './support/docker-helpers';
import { logInfo, logWarn } from './support/logging';

const DOCKER_USAGE_MARKER = new URL('../.docker-compose-used', import.meta.url);
const REPOSITORY_ROOT = fileURLToPath(new URL('../..', import.meta.url));

async function globalTeardown() {
  const expectedRunId = process.env.E2E_DOCKER_RUN_ID;
  if (!expectedRunId || !existsSync(DOCKER_USAGE_MARKER)) {
    logInfo('[global-teardown] Reused an existing stack; Docker Compose remains running.');
    return;
  }

  const markerRunId = readFileSync(DOCKER_USAGE_MARKER, 'utf8').trim();
  if (markerRunId !== expectedRunId) {
    logWarn('[global-teardown] Docker ownership marker belongs to another run; leaving the stack and marker untouched.');
    return;
  }

  try {
    composeDown(REPOSITORY_ROOT);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('Cannot connect to the Docker daemon')) {
      logWarn('[global-teardown] Docker Compose cleanup skipped because the Docker daemon is unavailable.');
      return;
    }
    logWarn('[global-teardown] Docker Compose cleanup failed:', error);
  } finally {
    rmSync(DOCKER_USAGE_MARKER, { force: true });
  }
}

export default globalTeardown;
