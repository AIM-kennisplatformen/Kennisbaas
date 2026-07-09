import { expect, Page } from '@playwright/test';
import { randomUUID } from 'crypto';
import { When, Then } from '../fixtures/test';
import type { GraphPage } from '../fixtures/graph-page';
import { getYjsEntityByLabel, waitForYjsEntityByLabel } from '../support/yjs-helpers';

/**
 * Step definitions for story 031 — Back-Navigation via Client-Side Routing.
 *
 * The CCN (currently central node) lives in the URL as
 * `/team/:slug/node/:conceptUuid`; clearing it navigates to `/team/:slug`.
 * These steps drive node focus, browser Back/Forward, deep links, and assert
 * both the URL and the resulting CCN.
 */

const POLL = { timeout: 15_000 } as const;

// Per-scenario state, keyed by the fresh graphPage instance so it cannot leak
// across scenarios (a new graphPage is created per test by the fixture).
const renamedNodes = new WeakMap<GraphPage, { id: string; label: string }>();

function teamRootPath(teamSlug: string): string {
  return `/team/${encodeURIComponent(teamSlug)}`;
}

function nodePath(teamSlug: string, conceptUuid: string): string {
  return `/team/${encodeURIComponent(teamSlug)}/node/${encodeURIComponent(conceptUuid)}`;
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
  await graphPage.clickNodeByTitle(title);
  // CCN activation is intentionally delayed (~250ms) and the URL push follows;
  // poll both so the assertion is not racing the selection timer.
  await expect.poll(() => graphPage.getCcnNodeId(), POLL).toBe(uuid);
  await expect.poll(() => new URL(page.url()).pathname, POLL).toBe(nodePath(graphPage.teamSlug, uuid));
  // Let the focus animation settle. The route param (useParams) only flushes on
  // the renders the animation triggers; without this wait a very fast Back can
  // race that flush and become a no-op. A real user never clicks Back mid-focus.
  await graphPage.waitForViewportStable();
});

When('I press the browser back button', async ({ page }) => {
  await page.goBack({ waitUntil: 'commit' }).catch(() => {});
});

When('I press the browser forward button', async ({ page }) => {
  await page.goForward({ waitUntil: 'commit' }).catch(() => {});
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
  const id = await rightClickCurrentCcn(graphPage);
  await page.getByTestId('context-menu-delete-concept').click();
  // #32: node deletion now asks for confirmation; accept it.
  await page.getByTestId('delete-confirm-button').click();
  await expect
    .poll(
      () =>
        page.evaluate((conceptId) => {
          // @ts-expect-error window.ydoc is exposed by the app
          return window.ydoc?.getMap('entities')?.has(conceptId) ?? false;
        }, id),
      POLL,
    )
    .toBe(false);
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
  await page.goto(nodePath(graphPage.teamSlug, uuid));
  await graphPage.authenticateIfNeeded('E2E User', graphPage.teamSlug);
  await graphPage.waitForGraphLoaded();
});

When('I open a deep link for a non-existent node', async ({ graphPage, page }) => {
  await page.goto(nodePath(graphPage.teamSlug, randomUUID()));
  await graphPage.authenticateIfNeeded('E2E User', graphPage.teamSlug);
  await graphPage.waitForGraphLoaded();
});

When('I rename node {string} to {string}', async ({ graphPage, page }, current: string, next: string) => {
  const uuid = await uuidForLabel(page, current);
  await page.evaluate(
    ({ id, label }) => {
      // @ts-expect-error window.ydoc is exposed by the app
      const entitiesMap = window.ydoc?.getMap('entities');
      const existing = entitiesMap?.get(id);
      if (existing) entitiesMap.set(id, { ...existing, label });
    },
    { id: uuid, label: next },
  );
  await waitForYjsEntityByLabel(page, next, 15_000);
  renamedNodes.set(graphPage, { id: uuid, label: next });
});

// ─────────────────────────────────────────────────
// Then steps (assertions)
// ─────────────────────────────────────────────────

Then('the URL should reference the node titled {string}', async ({ graphPage, page }, title: string) => {
  const uuid = await uuidForLabel(page, title);
  await expect.poll(() => new URL(page.url()).pathname, POLL).toBe(nodePath(graphPage.teamSlug, uuid));
});

Then('the URL should be the team root', async ({ graphPage, page }) => {
  await expect.poll(() => new URL(page.url()).pathname, POLL).toBe(teamRootPath(graphPage.teamSlug));
});

Then('node {string} is the current central node', async ({ graphPage, page }, title: string) => {
  const uuid = await uuidForLabel(page, title);
  await expect.poll(() => graphPage.getCcnNodeId(), POLL).toBe(uuid);
});

Then('no node is the current central node', async ({ graphPage }) => {
  await expect.poll(() => graphPage.isDetailPanelVisible(), POLL).toBe(false);
  await expect.poll(() => new URL(graphPage.page.url()).pathname, POLL).toBe(teamRootPath(graphPage.teamSlug));
});

Then('no application error is shown', async ({ page }) => {
  await expect(page.getByTestId('collaboration-error-state')).toHaveCount(0);
  await expect(page.locator('.react-flow')).toBeVisible();
});

Then('the graph should not contain node {string}', async ({ page }, title: string) => {
  await expect
    .poll(async () => (await getYjsEntityByLabel(page, title).catch(() => null)) === null, POLL)
    .toBe(true);
});

Then('I should see the team entry flow', async ({ page }) => {
  // The switcher popover shows the knowledgebases grouped by team (the in-place
  // entry flow) rather than navigating to a separate screen.
  await expect(page.getByTestId('identity-switch-popover')).toBeVisible();
});

Then('the renamed node is still labeled {string}', async ({ graphPage, page }, label: string) => {
  const record = renamedNodes.get(graphPage);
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
