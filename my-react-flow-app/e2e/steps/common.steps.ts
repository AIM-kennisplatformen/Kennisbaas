import { expect } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import { waitForYjs, waitForYjsEntities } from '../support/yjs-helpers';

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

Given('the graph has loaded', async ({ graphPage, page }) => {
  await graphPage.waitForGraphLoaded();
  // Also wait for Y.js to be ready
  await waitForYjs(page);
});

Given('Y.js has entities loaded', async ({ page }) => {
  await waitForYjsEntities(page, 1);
});

// ─────────────────────────────────────────────────
// When steps (actions)
// ─────────────────────────────────────────────────

When('I wait for {int} seconds', async ({ page }, seconds: number) => {
  await page.waitForTimeout(seconds * 1000);
});

When('I wait for the graph to stabilize', async ({ page }) => {
  // Wait for any animations to complete
  await page.waitForTimeout(1000);
});

// ─────────────────────────────────────────────────
// Then steps (assertions)
// ─────────────────────────────────────────────────

Then('I should see the page title {string}', async ({ page }, title: string) => {
  await expect(page).toHaveTitle(title);
});

Then('Y.js should be initialized', async ({ page }) => {
  const state = await page.evaluate(() => {
    // @ts-expect-error - window.ydoc is exposed by the app
    if (typeof window.ydoc === 'undefined') {
      return { ready: false, reason: 'ydoc undefined' };
    }

    // @ts-expect-error - accessing Y.js API
    const entitiesMap = window.ydoc.getMap('entities');
    const hasEntitiesMap = typeof entitiesMap !== 'undefined';

    return {
      ready: hasEntitiesMap,
      reason: hasEntitiesMap ? 'ok' : 'entities map missing',
    };
  });

  expect(state.ready).toBe(true);
});

Then('Y.js should be connected to the server', async ({ page }) => {
  const isConnected = await page.evaluate(() => {
    // Prefer explicit provider exposure if available
    // @ts-expect-error - yjs provider may be exposed for tests
    if (typeof window.yjsProvider !== 'undefined') {
      // @ts-expect-error - provider shape is app-defined
      return window.yjsProvider.synced === true;
    }

    // Fallback: ensure Y.js has received entities
    // @ts-expect-error - window.ydoc is exposed by the app
    if (typeof window.ydoc !== 'undefined') {
      // @ts-expect-error - accessing Y.js API
      return window.ydoc.getArray('entityIds').length > 0;
    }

    return false;
  });

  expect(isConnected).toBe(true);
});

Then('Y.js should have at least {int} entities', async ({ page }, count: number) => {
  const entityCount = await page.evaluate(() => {
    // @ts-expect-error - window.ydoc is exposed by the app
    if (!window.ydoc) return 0;
    // @ts-expect-error - accessing Y.js API
    return window.ydoc.getArray('entityIds').length;
  });
  expect(entityCount).toBeGreaterThanOrEqual(count);
});

Then('I should not see any console errors', async ({ graphPage }) => {
  const errors = (graphPage as unknown as { consoleErrors: string[] }).consoleErrors || [];
  const significantErrors = errors.filter((message) => !message.includes('ResizeObserver'));
  expect(significantErrors).toHaveLength(0);
});
