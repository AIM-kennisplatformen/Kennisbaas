
import { fileURLToPath } from 'node:url';

import { defineConfig, devices } from '@playwright/test';
import { defineBddConfig } from 'playwright-bdd';
import { assertValidLoggingEnv } from './e2e/support/logging';

assertValidLoggingEnv();
if (process.env.CI && !process.env.HOCUSPOCUS_SERVICE_TOKEN?.trim()) {
  throw new Error('CI requires an explicit HOCUSPOCUS_SERVICE_TOKEN.');
}
const configuredWorkers = Number.parseInt(process.env.E2E_WORKERS || '', 10);
const defaultWorkers = Number.isFinite(configuredWorkers) && configuredWorkers > 0
  ? configuredWorkers
  : process.env.CI
    ? 2
    : 4;

const reportLane = (process.env.E2E_REPORT_LANE || 'single').replace(/[^a-z0-9_-]/gi, '-');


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

  /* Persistence and multi-user scenarios may need up to 60 seconds. */
  timeout: 60_000,

  fullyParallel: true,

  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,

  /* Retries are disabled so infrastructure and product failures stay visible. */
  retries: 0,

  workers: defaultWorkers,

  outputDir: `test-results/artifacts-${reportLane}`,

  /* Reporter to use. See https://playwright.dev/docs/test-reporters */
  reporter: [
    [fileURLToPath(new URL('./e2e/support/redacting-reporter.ts', import.meta.url))],
    ['list', { printSteps: false }],
    ['json', { outputFile: `test-results/e2e-${reportLane}.json` }],
    ...(process.env.TEST_ALL_EVENT_FILE
      ? [[fileURLToPath(new URL('../scripts/test-all-playwright-reporter.mjs', import.meta.url))] as [string]]
      : []),
  ],

  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    /* Base URL to use in actions like `await page.goto('/')`. The stack runner
       (scripts/run-test-stack.mjs) sets FRONTEND_URL from the Compose config. */
    baseURL: process.env.FRONTEND_URL || 'http://localhost:5173',

    /* Keep traces only for failed tests. */
    trace: 'retain-on-failure',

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
      use: {
        ...devices['Desktop Chrome'],
        ...(process.env.HELP_VIDEO_TIMES && {
          viewport: { width: 1280, height: 720 },
          // Chromium records in device pixels only with the matching browser scale.
          deviceScaleFactor: 2,
          launchOptions: { args: ['--force-device-scale-factor=2'] },
          video: { mode: 'on' as const, size: { width: 2560, height: 1440 } },
          trace: 'off' as const,
        }),
      },
    },
    {
      name: 'chromium-serial',
      grep: /@serial/,
      grepInvert: /@knowledgebase-isolation/,
      use: { ...devices['Desktop Chrome'] },
      fullyParallel: false,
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

});
