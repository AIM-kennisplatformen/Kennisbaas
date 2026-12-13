import { expect, Page } from '@playwright/test';
import { randomUUID } from 'crypto';
import { Given, When, Then, test } from '../fixtures/test';
import type { GraphPage } from '../fixtures/graph-page';
import type { WorkspaceEntry } from '../support/test-workspace';
import { getYjsEntityByLabel, waitForYjsEntityByLabel } from '../support/yjs-helpers';

/**
 * Step definitions for story 031 — Back-Navigation via Client-Side Routing.
 *
 * The CCN (currently central node) lives in the URL as
 * `/:publicSlug/editor/concepts/:conceptUuid`; clearing it navigates to `/:publicSlug/editor`.
 * These steps drive node focus, browser Back/Forward, deep links, and assert
 * both the URL and the resulting CCN.
 */

const POLL = { timeout: 15_000 } as const;
/**
 * Each knowledgebase the switcher step creates, with its team, took 12–15 s under the four-worker run. The
 * Background's own knowledgebase and the assertions already use the 60 s default test timeout, so the step
 * adds this much per knowledgebase it creates. A further team of a knowledgebase it already has costs little.
 */
const CREATED_KNOWLEDGEBASE_ALLOWANCE_MS = 20_000;

const renamedNodes = new WeakMap<object, { id: string; label: string }>();
const switcherEntries = new WeakMap<object, WorkspaceEntry[]>();

function routeConceptUuid(pathname: string): string | null {
  const match = /\/concepts\/([^/]+)$/.exec(pathname);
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

Given('I have multiple knowledgebases with distinct team choices', async ({ graphPage, page, workspaceFactory, scenarioKey }) => {
  const choices = [
    ['switcher-music', 'Music editors'],
    ['switcher-music', 'Music reviewers'],
    ['switcher-other-music', 'Other music editors'],
  ] as const;
  test.setTimeout(test.info().timeout + CREATED_KNOWLEDGEBASE_ALLOWANCE_MS * new Set(choices.map(([kbKey]) => kbKey)).size);
  const entries: WorkspaceEntry[] = [];
  for (const [kbKey, teamName] of choices) {
    entries.push(await workspaceFactory.enterAsUser('Grouped switcher user', kbKey, teamName));
  }
  switcherEntries.set(scenarioKey, entries);
  await workspaceFactory.installEntry(page, entries[0]);
  graphPage.setWorkspace(entries[0]);
  await graphPage.goto();
  await graphPage.waitForGraphLoaded();
});

// ─────────────────────────────────────────────────
// When steps (actions)
// ─────────────────────────────────────────────────

When('I focus the node titled {string}', async ({ graphPage, page }, title: string) => {
  const uuid = await uuidForLabel(page, title);
  await graphPage.clickNodeByLabel(title);
  await expect(graphPage.detailPanel).toBeVisible();
  await expect.poll(() => graphPage.getCcnNodeId(), POLL).toBe(uuid);
  const expectedPath = await graphPage.editorPath(uuid);
  await expect.poll(() => new URL(page.url()).pathname, POLL).toBe(expectedPath);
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

When('I delete the current central node from the context menu', async ({ graphPage, page }) => {
  await rightClickCurrentCcn(graphPage);
  await page.getByTestId('context-menu-delete-concept').click();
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
  await page.goto(new URL(await graphPage.editorPath(uuid), page.url()).toString());
  await graphPage.waitForGraphLoaded();
  await waitForRouteApplied(graphPage);
});

When('I open a deep link for a non-existent node', async ({ graphPage, page }) => {
  const path = await graphPage.editorPath(randomUUID());
  await page.goto(new URL(path, page.url()).toString());
  await graphPage.waitForGraphLoaded();
});

// The old editor links keep working: they resolve the editor slug and land on the new editor URL.
When('I open the legacy editor link for node {string}', async ({ graphPage, page }, title: string) => {
  const uuid = await uuidForLabel(page, title);
  const legacyPath = `/kb/${encodeURIComponent(graphPage.kbSlug)}/node/${encodeURIComponent(uuid)}`;
  await page.goto(new URL(legacyPath, page.url()).toString());
  await graphPage.waitForGraphLoaded();
  await waitForRouteApplied(graphPage);
});

When('I open the legacy editor link for the knowledgebase', async ({ graphPage, page }) => {
  const legacyPath = `/kb/${encodeURIComponent(graphPage.kbSlug)}`;
  await page.goto(new URL(legacyPath, page.url()).toString());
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
  const expectedPath = await graphPage.editorPath(uuid);
  await expect.poll(() => new URL(page.url()).pathname, POLL).toBe(expectedPath);
});

Then(
  'the URL should match the canonical route {string} for node {string}',
  async ({ graphPage, page }, routeTemplate: string, title: string) => {
    expect(routeTemplate).toBe('/:publicSlug/editor/concepts/:conceptUuid');
    const uuid = await uuidForLabel(page, title);
    const expectedPath = await graphPage.editorPath(uuid);
    await expect.poll(() => new URL(page.url()).pathname, POLL).toBe(expectedPath);
  },
);

Then(
  'the URL should match the canonical knowledgebase root route {string}',
  async ({ graphPage, page }, routeTemplate: string) => {
    expect(routeTemplate).toBe('/:publicSlug/editor');
    const expectedPath = await graphPage.editorPath();
    await expect.poll(() => new URL(page.url()).pathname, POLL).toBe(expectedPath);
  },
);

Then('node {string} is the current central node', async ({ graphPage, page }, title: string) => {
  const uuid = await uuidForLabel(page, title);
  await expect.poll(() => graphPage.getCcnNodeId(), POLL).toBe(uuid);
});

Then('no node is the current central node', async ({ graphPage }) => {
  await expect.poll(() => graphPage.isDetailPanelVisible(), POLL).toBe(false);
  const expectedPath = await graphPage.editorPath();
  await expect.poll(() => new URL(graphPage.page.url()).pathname, POLL).toBe(expectedPath);
});

Then('no application error is shown', async ({ graphPage, page }) => {
  await expect(page.getByTestId('collaboration-error-state')).toHaveCount(0);
  await expect(page.getByTestId('session-expired-dialog')).toHaveCount(0);
  await expect(page.locator('.react-flow')).toBeVisible();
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

Then('I should see the team entry flow', async ({ page, scenarioKey }) => {
  const entries = switcherEntries.get(scenarioKey);
  if (!entries) throw new Error('The grouped switcher workspace is unavailable');
  const popover = page.getByTestId('identity-switch-popover');
  await expect(popover).toBeVisible();
  const expectedSlugs = [...new Set(entries.map((entry) => entry.knowledgebase.slug))];
  await expect(popover.locator('[data-testid^="identity-switch-kb-group-"]')).toHaveCount(expectedSlugs.length);
  for (const slug of expectedSlugs) {
    const group = popover.getByTestId(`identity-switch-kb-group-${slug}`);
    const expectedEntries = entries.filter((entry) => entry.knowledgebase.slug === slug);
    await expect(group).toBeVisible();
    await expect(group.getByRole('button')).toHaveCount(expectedEntries.length);
    for (const entry of expectedEntries) {
      if (!entry.team) throw new Error('Every switcher choice must belong to a real team');
      const option = group.getByTestId(`identity-switch-option-${entry.team.teamId}-${slug}`);
      await expect(option).toBeVisible();
      await expect(option.getByTestId('identity-switch-option-kb')).toHaveText(entry.knowledgebase.name);
      await expect(option.getByTestId('identity-switch-option-team')).toHaveText(entry.team.name);
    }
  }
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
          return window.graphRecords.readGraphRecord(entity)?.label ?? null;
        }, record.id),
      POLL,
    )
    .toBe(label);
});
