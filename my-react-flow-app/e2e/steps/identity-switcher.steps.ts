import { expect, Page, Route } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import { GRAPH_CANVAS_READY, GRAPH_NODE } from '../support/graph-helpers';

/**
 * Step definitions for issue #98 — the unified knowledgebase/team switcher
 * trigger and its cached `/registry/knowledgebases/my-access` menu.
 *
 * Testids exercised: identity-kb-switch-trigger (combined highlight wrapper),
 * identity-kb-name, identity-team-name, identity-switch-popover,
 * identity-switch-list, identity-switch-loading, identity-switch-refresh-error,
 * identity-switch-kb-group-<slug>.
 */

// ── Lighter alternative to the shared "the graph has loaded" step ──────────
//
// "the graph has loaded" (common.steps.ts) additionally waits for the
// auto-seeded fcose layout to settle via `waitForAutoLayoutSettled()`. As of
// this branch that wait ALWAYS times out — a pre-existing baseline bug (see
// repo memory / issue #101: newly seeded knowledgebases stack every node at
// one position, so the auto layout never "completes") that is unrelated to
// this issue's scope. None of these scenarios assert anything about node
// layout, so they only need the graph canvas + first node to be present.
//
// IMPORTANT: this deliberately takes only `page`, NOT `graphPage`. The
// `graphPage` fixture (fixtures/test.ts) eagerly provisions its own
// admin-context workspace on creation and calls `page.addInitScript(...)` to
// inject that workspace's tokens on every future navigation for the lifetime
// of the test — a side effect appropriate for scenarios that use `graphPage`
// as their one and only identity, but wrong for this feature's later
// "cache does not leak..." scenario, which manages its own logins/logouts
// across multiple identities within a single test. Merely destructuring
// `graphPage` in a step used by that scenario is enough for playwright-bdd to
// wire the fixture in (and run its side effect) even though its return value
// is never read: the stale init-script token got re-injected after each
// subsequent `page.goto()`, clobbering the scenario's real session and
// causing 401s ("Your account no longer exists" — the pre-reset admin
// user_id) that force-logged the browser out to `/login`. Do not add
// `graphPage` back to this step's fixtures.
Given('the graph is visible', async ({ page }) => {
  await page.locator(GRAPH_CANVAS_READY).waitFor({ state: 'visible', timeout: 15000 });
  await page.locator(GRAPH_NODE).first().waitFor({ state: 'visible' });
});

const MY_ACCESS_PATTERN = '**/registry/knowledgebases/my-access';

type InstalledRoute = {
  handler: (route: Route) => Promise<void>;
  release?: () => void;
  pendingRequests?: Promise<void>[];
};

const heldAccessRoutes = new WeakMap<Page, InstalledRoute>();
const failedAccessRoutes = new WeakMap<Page, InstalledRoute>();

function slugify(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-_]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

async function fulfillFromRealBackend(route: Route): Promise<void> {
  const response = await route.fetch();
  await route.fulfill({ response });
}

function getSwitchTrigger(page: Page) {
  return page.getByTestId('identity-kb-switch-trigger');
}

async function triggerBackgroundColor(page: Page): Promise<string> {
  return getSwitchTrigger(page).evaluate((el) => getComputedStyle(el).backgroundColor);
}

/**
 * The trigger's highlight background has a CSS color-mix transition, so right
 * after a hover/focus change ends it can briefly report a near-zero (but
 * non-zero) alpha rather than a fully transparent color. Parse whichever
 * `rgba(...)`/`oklab(... / a)` form the browser reports and return the alpha
 * channel so callers can poll a numeric threshold instead of matching an exact
 * string.
 */
async function triggerBackgroundAlpha(page: Page): Promise<number> {
  const color = await triggerBackgroundColor(page);
  if (color === 'transparent') {
    return 0;
  }
  const match = color.match(/\/\s*([0-9.]+)\s*\)$/) || color.match(/,\s*([0-9.]+)\s*\)$/);
  return match ? Number(match[1]) : 1;
}

// ── Combined hover/focus highlight ────────────────────────────────

Then('the combined knowledge base and team switcher trigger should not be highlighted', async ({ page }) => {
  // The unhighlighted state has (near-)zero alpha. The trigger has a 150ms
  // color transition, so poll rather than reading the computed style once —
  // right after unhovering it can still be mid-fade (e.g. alpha 0.03).
  await expect.poll(() => triggerBackgroundAlpha(page)).toBeLessThan(0.05);
});

Then('the combined knowledge base and team switcher trigger should be highlighted', async ({ page }) => {
  await expect.poll(() => triggerBackgroundAlpha(page)).toBeGreaterThan(0.05);
});

When('I hover over the knowledge base label', async ({ page }) => {
  await page.getByTestId('identity-kb-name').hover();
});

When('I hover over the team label', async ({ page }) => {
  await page.getByTestId('identity-team-name').hover();
});

When('I stop hovering the switcher trigger', async ({ page }) => {
  // Move the mouse well away from the trigger so no part of it is :hover.
  await page.mouse.move(10, 10);
});

When('I focus the team label with the keyboard', async ({ page }) => {
  await page.getByTestId('identity-team-name').focus();
});

Then('the knowledge base label and team label have distinct accessible names', async ({ page }) => {
  const kbLabel = await page.getByTestId('identity-kb-name').getAttribute('aria-label');
  const teamLabel = await page.getByTestId('identity-team-name').getAttribute('aria-label');
  expect(kbLabel).toBeTruthy();
  expect(teamLabel).toBeTruthy();
  expect(kbLabel).not.toBe(teamLabel);
});

When('I open the knowledgebase switcher via the team label', async ({ page }) => {
  await page.getByTestId('identity-team-name').click();
  await expect(page.getByTestId('identity-switch-popover')).toBeVisible();
});

Then('the switcher should not show a redundant title', async ({ page }) => {
  await expect(page.getByTestId('identity-switch-popover').getByText('Switch knowledge base', { exact: true })).toHaveCount(0);
});

Then('the switcher should show Knowledge base and Team table columns', async ({ page }) => {
  const table = page.getByRole('table', { name: 'Knowledge base and team choices' });
  await expect(table).toBeVisible();
  await expect(table.getByRole('columnheader')).toHaveText(['Knowledge base', 'Team']);
});

Then('the current switcher row should match the identity panel', async ({ page }) => {
  const currentRow = page.getByRole('row', { name: /Current selection/ });
  await expect(currentRow).toHaveCount(1);
  const [panelKb, panelTeam, rowKb, rowTeam] = await Promise.all([
    page.getByTestId('identity-kb-name').locator('span').last().textContent(),
    page.getByTestId('identity-team-name').locator('span').last().textContent(),
    currentRow.getByTestId('identity-switch-option-kb').textContent(),
    currentRow.getByTestId('identity-switch-option-team').textContent(),
  ]);
  expect(rowKb?.trim()).toBe(panelKb?.trim());
  expect(rowTeam?.trim()).toBe(panelTeam?.trim());
});

// ── Close (the "open" phrasing is already owned by
// knowledgebase-switching.steps.ts; steps are global/unique per e2e/README.md,
// so it is reused here rather than redefined) ───────────────────────────────

When('I close the knowledgebase switcher', async ({ page }) => {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('identity-switch-popover')).toHaveCount(0);
});

Then('the knowledgebase switcher popover should still be visible', async ({ page }) => {
  await expect(page.getByTestId('identity-switch-popover')).toBeVisible();
});

// ── Caching ─────────────────────────────────────────────────────

Given('the next knowledgebase access response is held until released', async ({ page }) => {
  // No `times` limit, for the same StrictMode double-effect reason as the
  // failure route above: both the mount and (dev-only) remount request must
  // be held by the same gate, or the second one races ahead unheld.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const pendingRequests: Promise<void>[] = [];
  const handler = async (route: Route) => {
    const request = gate.then(() => fulfillFromRealBackend(route));
    pendingRequests.push(request);
    await request;
  };
  heldAccessRoutes.set(page, { release, handler, pendingRequests });
  await page.route(MY_ACCESS_PATTERN, handler);
});

When('I release the held knowledgebase access response', async ({ page }) => {
  const installedRoute = heldAccessRoutes.get(page);
  if (!installedRoute?.release) {
    throw new Error('No held knowledgebase access response to release; call the Given step first.');
  }
  installedRoute.release();
  await Promise.all(installedRoute.pendingRequests ?? []);
  await page.unroute(MY_ACCESS_PATTERN, installedRoute.handler);
  heldAccessRoutes.delete(page);
});

Given('the next knowledgebase access response will fail with a server error', async ({ page }) => {
  // No `times` limit: React 19 StrictMode (dev-only) double-invokes the
  // switcher's fetch effect (mount → cleanup → remount), so a single request
  // is not a reliable unit here. The route is removed right after the
  // assertion below, so it cannot bleed into later steps in the scenario.
  const handler = async (route: Route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ detail: 'Injected refresh failure for BDD test' }),
    });
  };
  failedAccessRoutes.set(page, { handler });
  await page.route(MY_ACCESS_PATTERN, handler);
});

Then('the switcher should show a loading state', async ({ page }) => {
  await expect(page.getByTestId('identity-switch-loading')).toBeVisible();
});

Then('the switcher should show cached knowledgebases immediately', async ({ page }) => {
  // No "times" gate here — this assertion must hold on the very first
  // rendered frame after opening, before any network round-trip could have
  // resolved. Do not wait for network idle first.
  await expect(page.getByTestId('identity-switch-loading')).toHaveCount(0);
  await expect(page.getByTestId('identity-switch-list')).toBeVisible();
});

Then('the switcher should show a non-blocking refresh error', async ({ page }) => {
  const installedRoute = failedAccessRoutes.get(page);
  if (!installedRoute) throw new Error('No injected access failure route is installed.');
  try {
    await expect(page.getByTestId('identity-switch-refresh-error')).toBeVisible();
    await expect(page.getByTestId('identity-switch-list')).toBeVisible();
  } finally {
    await page.unroute(MY_ACCESS_PATTERN, installedRoute.handler);
    failedAccessRoutes.delete(page);
  }
});

Then('the switcher should list the current knowledgebase', async ({ page, graphPage }) => {
  const group = page.locator(`[data-testid="identity-switch-kb-group-${graphPage.kbSlug}"]`);
  await expect(group).toHaveCount(1, { timeout: 15_000 });
});

Then('the switcher should list knowledgebase {string}', async ({ page }, kbName: string) => {
  const slug = slugify(kbName);
  const group = page.locator(`[data-testid="identity-switch-kb-group-${slug}"]`);
  await expect(group).toHaveCount(1, { timeout: 15_000 });
});

Then('the switcher should not list knowledgebase {string}', async ({ page }, kbName: string) => {
  const slug = slugify(kbName);
  const group = page.locator(`[data-testid="identity-switch-kb-group-${slug}"]`);
  await expect(group).toHaveCount(0);
});
