import { defineConfig, devices } from '@playwright/test';
import { defineBddConfig } from 'playwright-bdd';
import { assertValidLoggingEnv, isE2EQuiet, isE2EVerbose } from './e2e/support/logging';

assertValidLoggingEnv();

/**
 * BDD Configuration for playwright-bdd.
 *
 * This tells the code generator where to find feature files and step definitions,
 * and where to output the generated test files.
 */
const testDir = defineBddConfig({
  features: 'e2e/features/**/*.feature',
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

  /* Default test timeout — 60s for persistence tests that restart Docker */
  timeout: 60_000,

  /* Run tests in files in parallel */
  fullyParallel: true,

  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,

  /* Retry on CI only */
  retries: process.env.CI ? 2 : 0,

  /* Use 1 worker to avoid race conditions on shared Y.js documents */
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

  /* Configure projects for major browsers */
  projects: [
    // Regular tests run in parallel (go first so serial tests don't block them)
    {
      name: 'chromium',
      testIgnore: ['**/collaboration.feature.spec.js', '**/phase3-team-isolation.feature.spec.js'],
      use: { ...devices['Desktop Chrome'] },
    },
    // Serial tests (like collaboration tests) run with 1 worker to avoid conflicts
    // They depend on chromium completing first to avoid shared Hocuspocus resource contention
    {
      name: 'chromium-serial',
      testMatch: '**/collaboration.feature.spec.js',
      use: { ...devices['Desktop Chrome'] },
      fullyParallel: false,
      dependencies: ['chromium'],
    },
    {
      name: 'chromium-phase3',
      testMatch: '**/phase3-team-isolation.feature.spec.js',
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
      command: "docker compose up --build -d --remove-orphans typedb backend hocuspocus frontend && until curl -sf http://localhost:8000/health >/dev/null; do sleep 2; done && until curl -sf http://localhost:1235/health >/dev/null; do sleep 2; done && until curl -sf http://localhost:5173/ >/dev/null; do sleep 2; done && printf '1' > my-react-flow-app/.docker-compose-used && tail -f /dev/null",
      cwd: '..',
      url: 'http://localhost:5173',
      reuseExistingServer: true,
      timeout: 180 * 1000, // 3 minutes to start the full Docker-backed stack
      stdout: isE2EVerbose ? 'pipe' : 'ignore',
      stderr: isE2EQuiet ? 'ignore' : 'pipe',
    },
  ],
});
