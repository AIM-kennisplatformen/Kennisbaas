import { expect, Page } from '@playwright/test';
import { randomUUID } from 'crypto';
import { When, Then } from '../fixtures/test';
import type { GraphPage } from '../fixtures/graph-page';
import { getYjsEntityByLabel, waitForYjsEntityByLabel } from '../support/yjs-helpers';
import { GRAPH_CANVAS } from '../support/graph-helpers';

/**
 * Step definitions for story 031 — Back-Navigation via Client-Side Routing.
 *
 * The CCN (currently central node) lives in the URL as
 * `/kb/:slug/node/:conceptUuid`; clearing it navigates to `/kb/:slug`.
 * These steps drive node focus, browser Back/Forward, deep links, and assert
 * both the URL and the resulting CCN.
 */

const POLL = { timeout: 15_000 } as const;

const renamedNodes = new WeakMap<object, { id: string; label: string }>();

function knowledgebaseRootPath(kbSlug: string): string {
  return `/kb/${encodeURIComponent(kbSlug)}`;
}

function nodePath(kbSlug: string, conceptUuid: string): string {
  return `/kb/${encodeURIComponent(kbSlug)}/node/${encodeURIComponent(conceptUuid)}`;
}

function routeConceptUuid(pathname: string): string | null {
  const match = /\/node\/([^/]+)$/.exec(pathname);
  return match ? decodeURIComponent(match[1]) : null;
}

async function waitForRouteApplied(graphPage: GraphPage): Promise<void> {
  await expect.poll(async () => {
    const routeId = routeConceptUuid(new URL(graphPage.page.url()).pathname);
    return (await graphPage.getCcnNodeId()) === routeId;
  }, POLL).toBe(true);
}

async function uuidForLabel(page: Page, label: string): Promise<string> {
  await waitForYjsEntityByLabel(page, label, 15_000);
  const entity = await getYjsEntityByLabel(page, label);
  const uuid = (entity as { concept_uuid?: string } | null)?.concept_uuid;
  if (!uuid) throw new Error(`No Y.js entity found for label "${label}"`);
  return String(uuid);
}

async function currentCcnId(graphPage: GraphPage): Promise<string> {
  const id = await graphPage.getCcnNodeId();
  if (!id) throw new Error('No current central node is focused');
  return id;
}

async function rightClickCurrentCcn(graphPage: GraphPage): Promise<string> {
  const id = await currentCcnId(graphPage);
  const node = graphPage.getNodeById(id);
  await node.waitFor({ state: 'visible' });
  await node.click({ button: 'right' });
  return id;
}

// ─────────────────────────────────────────────────
// When steps (actions)
// ─────────────────────────────────────────────────

When('I focus the node titled {string}', async ({ graphPage, page }, title: string) => {
  const uuid = await uuidForLabel(page, title);
  await graphPage.clickNodeByLabel(title);
  await expect(graphPage.detailPanel).toBeVisible();
  await expect.poll(() => graphPage.getCcnNodeId(), POLL).toBe(uuid);
  await expect.poll(() => new URL(page.url()).pathname, POLL)
    .toBe(nodePath(graphPage.kbSlug, uuid));
  await graphPage.waitForViewportStable();
});

When('I press the browser back button', async ({ graphPage, page }) => {
  const before = new URL(page.url()).pathname;
  await page.goBack({ waitUntil: 'commit' });
  await expect.poll(() => new URL(page.url()).pathname, POLL).not.toBe(before);
  await waitForRouteApplied(graphPage);
});

When('I press the browser forward button', async ({ graphPage, page }) => {
  const before = new URL(page.url()).pathname;
  await page.goForward({ waitUntil: 'commit' });
  await expect.poll(() => new URL(page.url()).pathname, POLL).not.toBe(before);
  await waitForRouteApplied(graphPage);
});

When('I clear the central node by clicking empty canvas', async ({ graphPage }) => {
  await graphPage.clickEmptyCanvas();
});

When('I fit the map from the toolbar', async ({ page }) => {
  await page.getByRole('button', { name: /fit map/i }).click();
});

When('I clean up the layout from the toolbar', async ({ page }) => {
  await page.getByTestId('cleanup-layout-button').click();
});

When('I delete the current central node from the context menu', async ({ graphPage, page }) => {
  await rightClickCurrentCcn(graphPage);
  await page.getByTestId('context-menu-delete-concept').click();
  await page.getByTestId('delete-confirm-button').click();
});

When('I open the knowledgebase switch flow', async ({ page }) => {
  // The KB/team switcher now opens in-place as a popover from the integrated
  // identity panel (clicking the knowledge base name). It does not navigate
  // away, so the focused node / URL are preserved.
  await page.getByTestId('identity-kb-name').click();
  await expect(page.getByTestId('identity-switch-popover')).toBeVisible();
});

When('I choose to switch knowledgebase', async ({ page }) => {
  await page.getByTestId('identity-kb-name').click();
});

When('I open the deep link for node {string}', async ({ graphPage, page }, title: string) => {
  const uuid = await uuidForLabel(page, title);
  await page.goto(new URL(nodePath(graphPage.kbSlug, uuid), page.url()).toString());
  await graphPage.waitForGraphLoaded();
  await waitForRouteApplied(graphPage);
});

When('I open a deep link for a non-existent node', async ({ graphPage, page }) => {
  const path = nodePath(graphPage.kbSlug, randomUUID());
  await page.goto(new URL(path, page.url()).toString());
  await graphPage.waitForGraphLoaded();
});

When('I rename node {string} to {string}', async ({ graphPage, page, scenarioKey }, current: string, next: string) => {
  const uuid = await uuidForLabel(page, current);
  const node = graphPage.getNodeByLabel(current).first();
  await expect(node).toBeVisible();
  await node.dblclick();
  // The aria-label follows the live title, so keep the locator stable while
  // fill() writes each keystroke through Y.js and changes that label.
  const input = page.locator('input[aria-label^="Rename "]').first();
  await expect(input).toBeVisible();
  await input.fill(next);
  await input.press('Enter');
  await expect(input).toBeHidden();
  await waitForYjsEntityByLabel(page, next, 15_000);
  renamedNodes.set(scenarioKey, { id: uuid, label: next });
});

// ─────────────────────────────────────────────────
// Then steps (assertions)
// ─────────────────────────────────────────────────

Then('the URL should reference the node titled {string}', async ({ graphPage, page }, title: string) => {
  const uuid = await uuidForLabel(page, title);
  await expect.poll(() => new URL(page.url()).pathname, POLL).toBe(nodePath(graphPage.kbSlug, uuid));
});

Then(
  'the URL should match the canonical route {string} for node {string}',
  async ({ graphPage, page }, routeTemplate: string, title: string) => {
    expect(routeTemplate).toBe('/kb/:slug/node/:conceptUuid');
    const uuid = await uuidForLabel(page, title);
    await expect.poll(() => new URL(page.url()).pathname, POLL)
      .toBe(nodePath(graphPage.kbSlug, uuid));
  },
);

Then(
  'the URL should match the canonical knowledgebase root route {string}',
  async ({ graphPage, page }, routeTemplate: string) => {
    expect(routeTemplate).toBe('/kb/:slug');
    await expect.poll(() => new URL(page.url()).pathname, POLL)
      .toBe(knowledgebaseRootPath(graphPage.kbSlug));
  },
);

Then('node {string} is the current central node', async ({ graphPage, page }, title: string) => {
  const uuid = await uuidForLabel(page, title);
  await expect.poll(() => graphPage.getCcnNodeId(), POLL).toBe(uuid);
});

Then('no node is the current central node', async ({ graphPage }) => {
  await expect.poll(() => graphPage.isDetailPanelVisible(), POLL).toBe(false);
  await expect.poll(() => new URL(graphPage.page.url()).pathname, POLL)
    .toBe(knowledgebaseRootPath(graphPage.kbSlug));
});

Then('no application error is shown', async ({ graphPage, page }) => {
  await expect(page.getByTestId('collaboration-error-state')).toHaveCount(0);
  await expect(page.getByTestId('session-expired-dialog')).toHaveCount(0);
  await expect(page.locator(GRAPH_CANVAS)).toBeVisible();
  expect(graphPage.pageErrors).toEqual([]);
  expect(graphPage.unexpectedDialogs).toEqual([]);
  // Browser ResizeObserver delivery warnings are not application failures;
  // resource failures (including schema/graph requests) must remain visible.
  const significantErrors = graphPage.consoleErrors.filter(
    (message) => message !== 'ResizeObserver loop limit exceeded'
      && message !== 'ResizeObserver loop completed with undelivered notifications.',
  );
  expect(significantErrors).toEqual([]);
});

Then('the graph should not contain node {string}', async ({ graphPage, page }, title: string) => {
  await expect
    .poll(async () => (await getYjsEntityByLabel(page, title).catch(() => null)) === null, POLL)
    .toBe(true);
  await expect(graphPage.getNodeByLabel(title)).toHaveCount(0);
});

Then('I should see the team entry flow', async ({ page }) => {
  // The switcher popover shows team choices under each knowledgebase rather
  // than navigating to a separate entry screen.
  await expect(page.getByTestId('identity-switch-popover')).toBeVisible();
});

Then('the renamed node is still labeled {string}', async ({ scenarioKey, page }, label: string) => {
  const record = renamedNodes.get(scenarioKey);
  if (!record) throw new Error('No renamed node recorded for this scenario');
  await expect
    .poll(
      () =>
        page.evaluate((id) => {
          // @ts-expect-error window.ydoc is exposed by the app
          const entity = window.ydoc?.getMap('entities')?.get(id);
          return entity ? (entity as { label?: string }).label ?? null : null;
        }, record.id),
      POLL,
    )
    .toBe(label);
});
