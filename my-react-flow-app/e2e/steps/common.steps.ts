import { expect } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import {
  formatYjsReadinessSnapshot,
  waitForYjsConnection,
  waitForYjsEntities,
  waitForYjsReady,
} from '../support/yjs-helpers';
import { GRAPH_NODE } from '../support/graph-helpers';

/**
 * Common Step Definitions
 *
 * These are shared steps used across multiple feature files.
 * They handle common operations like navigation, waiting for load,
 * and basic assertions.
 */

// ─────────────────────────────────────────────────
// Given steps (preconditions)
// ─────────────────────────────────────────────────

Given('I am on the knowledge graph', async ({ graphPage }) => {
  await graphPage.goto();
});

Given(
  'I am authenticated and authorized for a unique music knowledgebase',
  async ({ graphPage }) => {
    await graphPage.goto();
  },
);

Given('the graph has loaded', async ({ graphPage, page }) => {
  await graphPage.waitForGraphLoaded();
  // Also wait for Y.js data hydration so subsequent assertions do not race initial sync.
  await waitForYjsReady(page, { timeout: 15000, minEntities: 1 });
  // Wait for the auto-seeded fcose layout to finish. It runs asynchronously
  // after sync on a freshly-seeded room and rewrites every node's position; if
  // it fires mid-scenario it shifts nodes by hundreds of flow-units and breaks
  // precise position-delta assertions (e.g. "moved by ~50px"). Gating here means
  // "the graph has loaded" implies the layout has settled.
  await graphPage.waitForAutoLayoutSettled();
});

Given('Y.js has entities loaded', async ({ page }) => {
  await waitForYjsReady(page, { timeout: 15000, minEntities: 1 });
});

// ─────────────────────────────────────────────────
// When steps (actions)
// ─────────────────────────────────────────────────

When('I wait for {int} seconds', async ({ page }, seconds: number) => {
  await page.waitForTimeout(seconds * 1000);
});

When('I wait for the graph to stabilize', async ({ graphPage, page }) => {
  await graphPage.waitForGraphLoaded();
  await waitForYjsReady(page, { timeout: 15000, minEntities: 1 });
  await graphPage.waitForAutoLayoutSettled();
  let previous: string | null = null;
  let stableReads = 0;
  await expect.poll(async () => {
    const snapshot = await page.evaluate((nodeSelector) => {
      if (window.__layoutMetrics?.isAnimating) return null;
      const nodes = [...document.querySelectorAll(nodeSelector)].map((node) => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return [node.getAttribute('data-id'), x, y, width, height];
      }).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
      if (nodes.length === 0) return null;
      const api = window.__graphApi;
      if (!api?.isAttached()) return null;
      return JSON.stringify([api.getViewport(), nodes]);
    }, GRAPH_NODE);
    stableReads = snapshot !== null && snapshot === previous ? stableReads + 1 : 0;
    previous = snapshot;
    return stableReads;
  }, {
    timeout: 15_000,
    intervals: [100],
    message: 'Graph node geometry and viewport did not stabilize',
  }).toBeGreaterThanOrEqual(3);
});

// ─────────────────────────────────────────────────
// Then steps (assertions)
// ─────────────────────────────────────────────────

Then('I should see the page title {string}', async ({ page }, title: string) => {
  await expect(page).toHaveTitle(title);
});

Then('Y.js should be initialized', async ({ page }) => {
  const state = await waitForYjsReady(page, { timeout: 15000 });
  const message = formatYjsReadinessSnapshot(state);

  expect(state.ydocPresent, message).toBe(true);
  expect(state.hasEntitiesMap, message).toBe(true);
});

Then('Y.js should be connected to the server', async ({ page }) => {
  await waitForYjsConnection(page, 15000);
});

Then('Y.js should have at least {int} entities', async ({ page }, count: number) => {
  const state = await waitForYjsEntities(page, count, 15000);
  const message = formatYjsReadinessSnapshot(state);

  expect(state.entityIdsCount, message).toBeGreaterThanOrEqual(count);
  expect(state.entitiesMapSize, message).toBeGreaterThanOrEqual(count);
});

Then('I should not see any console errors', async ({ graphPage }) => {
  const errors = (graphPage as unknown as { consoleErrors: string[] }).consoleErrors || [];
  const significantErrors = errors.filter((message) => !message.includes('ResizeObserver'));
  expect(significantErrors).toHaveLength(0);
});
