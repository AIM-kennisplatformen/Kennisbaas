import { expect, Page } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import { flushKnowledgebaseDocument, resolveHocuspocusServiceToken } from '../support/api-helpers';
import {
  getYjsEntityByLabel,
  getYjsEntityPositionByLabel,
  waitForYjsConnection,
  waitForYjsEntities,
  waitForYjsEntityByLabel,
} from '../support/yjs-helpers';

/**
 * Step definitions for concept title editing (Kennisbaas #100 regression /
 * story #4).
 *
 * Every step here drives the actual rename `<input>` (canvas card or detail
 * panel) rather than mutating `window.ydoc` directly, per the issue's
 * "how this escaped the tests" note: existing rename-adjacent steps in
 * back-navigation.steps.ts and wiki-link-uuid.steps.ts write to Y.js directly
 * and therefore cannot catch a broken editor interaction.
 */

const RENAME_INPUT = 'input[aria-label^="Rename "]';
const PANEL_TITLE_INPUT = 'input[aria-label="Edit concept title"]';
const HOCUSPOCUS_HEALTH_URL = process.env.HOCUSPOCUS_HEALTH_URL || 'http://localhost:1235';

type TitleEditingState = {
  viewportTransform?: string | null;
  nodePositions: Map<string, { x: number; y: number }>;
  entityId?: string;
  expectedPrefixes?: string[];
  observerUsers: Set<string>;
};

const titleEditingStates = new WeakMap<object, TitleEditingState>();

function getTitleEditingState(scenarioKey: object): TitleEditingState {
  let state = titleEditingStates.get(scenarioKey);
  if (!state) {
    state = { nodePositions: new Map(), observerUsers: new Set() };
    titleEditingStates.set(scenarioKey, state);
  }
  return state;
}

function detailPanel(page: Page) {
  return page.getByTestId('detail-panel');
}


// ─────────────────────────────────────────────────
// Given steps
// ─────────────────────────────────────────────────

Given(
  'two clients are connected to the same shared knowledgebase for title editing',
  async ({ createUserSession }) => {
    const sessionA = await createUserSession('Alice', { kbKey: 'shared-title-editing' });
    await waitForYjsConnection(sessionA.page, 15000);
    await waitForYjsEntities(sessionA.page, 1, 15000);

    const sessionB = await createUserSession('Bob', { kbKey: 'shared-title-editing' });
    await waitForYjsConnection(sessionB.page, 15000);
    await waitForYjsEntities(sessionB.page, 1, 15000);
  },
);

// ─────────────────────────────────────────────────
// When steps — canvas rename input
// ─────────────────────────────────────────────────

When('I right-click the node titled {string}', async ({ graphPage }, title: string) => {
  const node = graphPage.getNodeByLabel(title).first();
  await node.waitFor({ state: 'visible' });
  await node.click({ button: 'right' });
});

When('I choose {string} from the context menu', async ({ page }, itemLabel: string) => {
  const testId = `context-menu-${itemLabel.toLowerCase().replace(/\s+/g, '-')}`;
  const item = page.getByTestId(testId);
  await expect(item).toBeVisible();
  await item.click();
});

When('I type {string} into the rename input', async ({ page }, text: string) => {
  const input = page.locator(RENAME_INPUT).first();
  await expect(input).toBeVisible();
  await input.fill(text);
});

When('I press Enter in the rename input', async ({ page }) => {
  await page.locator(RENAME_INPUT).first().press('Enter');
});

When('I press Tab in the rename input', async ({ page }) => {
  await page.locator(RENAME_INPUT).first().press('Tab');
});

When('I press Escape in the rename input', async ({ page }) => {
  await page.locator(RENAME_INPUT).first().press('Escape');
});

When('I click on empty canvas', async ({ graphPage }) => {
  await graphPage.clickEmptyCanvas();
});

When('the knowledgebase document is flushed to the backend', async ({ graphPage }) => {
  await flushKnowledgebaseDocument(
    graphPage.page,
    HOCUSPOCUS_HEALTH_URL,
    graphPage.kbSlug,
    resolveHocuspocusServiceToken(),
  );
});

When('I note the current viewport', async ({ page, scenarioKey }) => {
  getTitleEditingState(scenarioKey).viewportTransform = await page
    .locator('.react-flow__viewport')
    .evaluate((el) => (el as HTMLElement).style.transform)
    .catch(() => null);
});

When('I note the position of node {string}', async ({ page, scenarioKey }, title: string) => {
  const position = await getYjsEntityPositionByLabel(page, title);
  if (!position) throw new Error(`Y.js entity for "${title}" has no position to note`);
  getTitleEditingState(scenarioKey).nodePositions.set(title, position);
});

When('I select text in the rename input by dragging', async ({ page }) => {
  const input = page.locator(RENAME_INPUT).first();
  await expect(input).toBeVisible();
  const box = await input.boundingBox();
  if (!box) throw new Error('Rename input has no bounding box');
  // Drag from the left edge to the right edge of the input to select text —
  // this must stay inside the input (which opts out via `nodrag`/`nopan`) and
  // must not start a node drag or a canvas pan.
  await page.mouse.move(box.x + 4, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 4, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
});

// ─────────────────────────────────────────────────
// When steps — detail-panel title input
// ─────────────────────────────────────────────────

When('I click the detail panel title', async ({ page }) => {
  const panel = detailPanel(page);
  await expect(panel).toBeVisible();
  await panel.locator('h1').first().click();
});

When('I type {string} into the detail panel title input', async ({ page }, text: string) => {
  const input = page.locator(PANEL_TITLE_INPUT);
  await expect(input).toBeVisible();
  await input.fill(text);
});

When('I press Enter in the detail panel title input', async ({ page }) => {
  await page.locator(PANEL_TITLE_INPUT).press('Enter');
});

When('I press Tab in the detail panel title input', async ({ page }) => {
  await page.locator(PANEL_TITLE_INPUT).press('Tab');
});

When('I press Escape in the detail panel title input', async ({ page }) => {
  await page.locator(PANEL_TITLE_INPUT).press('Escape');
});

When('I click elsewhere in the detail panel', async ({ page }) => {
  const panel = detailPanel(page);
  // Click the panel's own background (not the title, not the wiki editor) so
  // the title input blurs via a real DOM focus change, not a synthetic blur.
  const box = await panel.boundingBox();
  if (!box) throw new Error('Detail panel has no bounding box');
  await page.mouse.click(box.x + box.width / 2, box.y + 8);
});

// ─────────────────────────────────────────────────
// When steps — collaboration
// ─────────────────────────────────────────────────

When('{string} double-clicks the node titled {string}', async ({ userSessions, scenarioKey }, userName: string, title: string) => {
  const session = userSessions.get(userName);
  if (!session) throw new Error(`User ${userName} not found`);
  await waitForYjsEntityByLabel(session.page, title, 15000);
  const entity = await getYjsEntityByLabel(session.page, title);
  if (!entity?.concept_uuid) throw new Error(`No exact UUID found for "${title}"`);
  getTitleEditingState(scenarioKey).entityId = entity.concept_uuid;
  const node = session.graphPage.getNodeById(entity.concept_uuid);
  await expect(node).toHaveCount(1);
  await expect(node.getByTestId('node-title')).toHaveText(title);
  await node.dblclick();
});

When('{string} types {string} into the rename input', async ({ userSessions, scenarioKey }, userName: string, text: string) => {
  const session = userSessions.get(userName);
  if (!session) throw new Error(`User ${userName} not found`);
  const state = getTitleEditingState(scenarioKey);
  if (!state.entityId) throw new Error('No title-editing UUID captured before typing');
  state.expectedPrefixes = Array.from({ length: text.length }, (_, index) => text.slice(0, index + 1));
  for (const [candidateName, candidateSession] of userSessions) {
    if (candidateName === userName) continue;
    state.observerUsers.add(candidateName);
    await candidateSession.page.evaluate(({ id }) => {
      const entities = window.ydoc?.getMap('entities');
      if (!entities) throw new Error('Remote entities map is unavailable');
      const diagnostics = window as typeof window & { __observedTitlePrefixes?: string[] };
      diagnostics.__observedTitlePrefixes = [];
      entities.observeDeep((events) => {
        if (!window.graphRecords.getChangedRecordIds(events, entities).has(id)) return;
        const stored = entities.get(id);
        const record = window.graphRecords.readGraphRecord(stored);
        diagnostics.__observedTitlePrefixes!.push(String(record?.label ?? ''));
      });
    }, { id: state.entityId });
  }
  const input = session.page.locator(RENAME_INPUT);
  await expect(input).toHaveCount(1);
  await expect(input).toBeVisible();
  await input.clear();
  for (const char of text) await input.type(char, { delay: 15 });
});

// ─────────────────────────────────────────────────
// Then steps
// ─────────────────────────────────────────────────

Then('the node titled {string} should not be in rename mode', async ({ page }, title: string) => {
  await expect(page.locator(`input[aria-label="Rename ${title}"]`)).toHaveCount(0);
});

Then('the rename input text should be fully selected', async ({ page }) => {
  const input = page.locator(RENAME_INPUT).first();
  await expect(input).toBeVisible();
  const selection = await input.evaluate((el) => {
    const inputEl = el as HTMLInputElement;
    return {
      start: inputEl.selectionStart,
      end: inputEl.selectionEnd,
      length: inputEl.value.length,
    };
  });
  expect(selection.start).toBe(0);
  expect(selection.end).toBe(selection.length);
  expect(selection.length).toBeGreaterThan(0);
});

Then('the viewport should not have changed', async ({ page, scenarioKey }) => {
  const state = getTitleEditingState(scenarioKey);
  if (!('viewportTransform' in state)) {
    throw new Error('No viewport was recorded. Use "I note the current viewport" first.');
  }
  const current = await page
    .locator('.react-flow__viewport')
    .evaluate((el) => (el as HTMLElement).style.transform)
    .catch(() => null);
  expect(current).toBe(state.viewportTransform);
});

Then('node {string} should not have moved', async ({ page, scenarioKey }, title: string) => {
  const noted = getTitleEditingState(scenarioKey).nodePositions.get(title);
  if (!noted) throw new Error(`No noted position found for "${title}". Use "I note the position of node" first.`);
  const current = await getYjsEntityPositionByLabel(page, title);
  expect(current, `Y.js entity for "${title}" not found`).toBeTruthy();
  expect(current!.x, `Node "${title}" x position changed`).toBeCloseTo(noted.x, 0);
  expect(current!.y, `Node "${title}" y position changed`).toBeCloseTo(noted.y, 0);
});

Then('the detail panel title input should be visible', async ({ page }) => {
  await expect(page.locator(PANEL_TITLE_INPUT)).toBeVisible();
});

Then('the detail panel title input should not be visible', async ({ page }) => {
  await expect(page.locator(PANEL_TITLE_INPUT)).toHaveCount(0);
});

Then('the detail panel title input should contain {string}', async ({ page }, expected: string) => {
  await expect(page.locator(PANEL_TITLE_INPUT)).toHaveValue(expected);
});

Then('the detail panel heading should read {string}', async ({ page }, expected: string) => {
  await expect(detailPanel(page).locator('h1').first()).toHaveText(expected);
});

Then('Y.js should not have node titled {string}', async ({ page }, title: string) => {
  const entity = await getYjsEntityByLabel(page, title);
  expect(entity, `Expected no Y.js entity titled "${title}"`).toBeNull();
});

Then(
  '{string} should see Y.js node titled {string}',
  async ({ userSessions, scenarioKey }, userName: string, title: string) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);
    const state = getTitleEditingState(scenarioKey);
    if (!state.entityId) throw new Error('No title-editing UUID captured');
    await expect.poll(() => session.page.evaluate(({ id }) => {
      const stored = window.ydoc?.getMap('entities').get(id);
      const record = window.graphRecords.readGraphRecord(stored);
      return record?.label ?? null;
    }, { id: state.entityId! }), { timeout: 15_000 }).toBe(title);
    if (state.observerUsers.has(userName) && state.expectedPrefixes) {
      await expect.poll(() => session.page.evaluate((expected) => {
        const observed = (window as typeof window & { __observedTitlePrefixes?: string[] }).__observedTitlePrefixes ?? [];
        let cursor = 0;
        for (const value of observed) {
          if (value === expected[cursor]) cursor += 1;
        }
        return cursor === expected.length;
      }, state.expectedPrefixes!), { timeout: 15_000 }).toBe(true);
    }
  },
);

Then(
  '{string} should see a node titled {string} on the canvas',
  async ({ userSessions }, userName: string, title: string) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);
    await expect(session.graphPage.getNodeByLabel(title).first()).toBeVisible();
  },
);
