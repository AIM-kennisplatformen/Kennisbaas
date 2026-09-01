import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';

import { defineConfig, devices } from '@playwright/test';
import { defineBddConfig } from 'playwright-bdd';
import { assertValidLoggingEnv, isE2EQuiet, isE2EVerbose } from './e2e/support/logging';
import {
  LOCAL_E2E_HOCUSPOCUS_SERVICE_TOKEN,
  resolveHocuspocusServiceToken,
} from './e2e/support/api-helpers';

assertValidLoggingEnv();
const inheritedDockerRunId = process.env.E2E_DOCKER_RUN_ID?.trim();
const dockerRunId = inheritedDockerRunId || randomUUID();
if (!process.env.HOCUSPOCUS_SERVICE_TOKEN?.trim()) {
  process.env.HOCUSPOCUS_SERVICE_TOKEN = LOCAL_E2E_HOCUSPOCUS_SERVICE_TOKEN;
}
const hocuspocusServiceToken = resolveHocuspocusServiceToken();
if (!inheritedDockerRunId) {
  rmSync(new URL('./.docker-compose-used', import.meta.url), { force: true });
}
process.env.E2E_DOCKER_RUN_ID = dockerRunId;
process.env.HOCUSPOCUS_SERVICE_TOKEN = hocuspocusServiceToken;


/**
 * BDD Configuration for playwright-bdd.
 *
 * This tells the code generator where to find feature files and step definitions,
 * and where to output the generated test files.
 */
const testDir = defineBddConfig({
  features: process.env.E2E_FEATURES || 'e2e/features/**/*.feature',
  steps: ['e2e/steps/**/*.ts', 'e2e/fixtures/test.ts'],
  outputDir: 'e2e/.features-gen',
});

/**
 * Playwright Configuration
 * @see https://playwright.dev/docs/test-configuration
 */
export default defineConfig({
  testDir,
  globalTeardown: './e2e/global-teardown.ts',

  /* Persistence and multi-user scenarios may need up to 60 seconds. */
  timeout: 60_000,

  /* Files may be scheduled independently, but the suite stays on one worker. */
  fullyParallel: true,

  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,

  /* Retries are disabled so infrastructure and product failures stay visible. */
  retries: 0,

  /* Registry-reset features are not yet safe for concurrent workers. */
  workers: 1,

  /* Reporter to use. See https://playwright.dev/docs/test-reporters */
  reporter: [['list', { printSteps: false }]],

  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    /* Base URL to use in actions like `await page.goto('/')`. */
    baseURL: 'http://localhost:5173',

    /* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
    trace: 'on-first-retry',

    /* Take screenshot on failure */
    screenshot: 'only-on-failure',

    /* Slow down actions for demo mode (DEMO=true npm run test:e2e:demo) */
    ...(process.env.DEMO && {
      launchOptions: {
        slowMo: 500,
      },
    }),
  },

  /*
   * Projects are selected by tag, not filename. Renaming a feature therefore
   * cannot silently change its execution lane.
   */
  projects: [
    {
      name: 'chromium',
      grepInvert: /@serial|@knowledgebase-isolation/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'chromium-serial',
      grep: /@serial/,
      grepInvert: /@knowledgebase-isolation/,
      use: { ...devices['Desktop Chrome'] },
      fullyParallel: false,
      dependencies: ['chromium'],
    },
    {
      name: 'chromium-knowledgebase-isolation',
      grep: /@knowledgebase-isolation/,
      use: { ...devices['Desktop Chrome'] },
      fullyParallel: false,
    },
    // Uncomment for cross-browser testing:
    // {
    //   name: 'firefox',
    //   use: { ...devices['Desktop Firefox'] },
    // },
    // {
    //   name: 'webkit',
    //   use: { ...devices['Desktop Safari'] },
    // },
  ],

  /**
   * Web Server Configuration
   *
   * Tests use the Docker Compose stack as the single source of truth for the
   * full application: frontend, backend, Hocuspocus, and TypeDB.
   */
  webServer: [
    {
      command: "docker compose up --build -d --remove-orphans mailpit typedb backend hocuspocus frontend && printf '%s' \"$E2E_DOCKER_RUN_ID\" > my-react-flow-app/.docker-compose-used && until curl -sf http://localhost:8000/health >/dev/null; do sleep 2; done && until curl -sf http://localhost:8000/health/typedb >/dev/null; do sleep 2; done && until curl -sf http://localhost:1235/health >/dev/null; do sleep 2; done && until curl -sf http://localhost:5173/ >/dev/null; do sleep 2; done && until curl -sf http://localhost:8025/livez >/dev/null; do sleep 2; done && tail -f /dev/null",
      cwd: '..',
      env: {
        E2E_DOCKER_RUN_ID: dockerRunId,
        HOCUSPOCUS_SERVICE_TOKEN: hocuspocusServiceToken,
      },
      url: 'http://localhost:5173',
      reuseExistingServer: true,
      timeout: 180 * 1000,
      stdout: isE2EVerbose ? 'pipe' : 'ignore',
      stderr: isE2EQuiet ? 'ignore' : 'pipe',
    },
  ],
});
