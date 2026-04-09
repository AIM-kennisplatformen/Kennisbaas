import { clearDockerComposeUsageMarker, composeDown, wasDockerComposeUsed } from './support/docker-helpers';

async function globalTeardown() {
  if (!wasDockerComposeUsed()) {
    console.log('[global-teardown] Skipping docker-compose down because no docker-backed scenarios started containers.');
    return;
  }

  try {
    composeDown('..');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('Cannot connect to the Docker daemon')) {
      console.warn('[global-teardown] docker-compose down skipped because Docker daemon is unavailable.');
      return;
    }

    // Do not fail teardown on cleanup issues.
    console.warn('[global-teardown] docker-compose down failed:', error);
  } finally {
    clearDockerComposeUsageMarker();
  }
}

export default globalTeardown;
