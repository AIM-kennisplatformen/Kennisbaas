import { clearDockerComposeUsageMarker, composeDown, wasDockerComposeUsed } from './support/docker-helpers';
import { logInfo, logWarn } from './support/logging';

async function globalTeardown() {
  if (!wasDockerComposeUsed()) {
    logInfo('[global-teardown] Skipping docker-compose down because no docker-backed scenarios started containers.');
    return;
  }

  try {
    composeDown('..');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('Cannot connect to the Docker daemon')) {
      logWarn('[global-teardown] docker-compose down skipped because Docker daemon is unavailable.');
      return;
    }

    // Do not fail teardown on cleanup issues.
    logWarn('[global-teardown] docker-compose down failed:', error);
  } finally {
    clearDockerComposeUsageMarker();
  }
}

export default globalTeardown;
