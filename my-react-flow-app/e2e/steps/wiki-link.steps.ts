import { expect, Locator, Page } from '@playwright/test';
import { When, Then } from '../fixtures/test';
import { getYjsEntityByLabel } from '../support/yjs-helpers';

const DEFAULT_TIMEOUT_MS = 15000;

function getWikiEditor(page: Page): Locator {
  return page.getByTestId('detail-panel').locator('[contenteditable="true"]').first();
}

function getWikiLink(page: Page, target: string): Locator {
  return getWikiEditor(page).locator(`.wiki-link[data-wiki-target="${target}"]`).first();
}

async function caretToEnd(page: Page): Promise<void> {
  const editor = getWikiEditor(page);
  await editor.evaluate((element) => {
    const el = element as HTMLElement;
    el.focus();
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
  });
}

// ─────────────────────────────────────────────────
// When
// ─────────────────────────────────────────────────

When('I type {string} into the wiki editor by keystrokes', async ({ page }, text: string) => {
  const editor = getWikiEditor(page);
  await expect(editor).toBeEditable({ timeout: DEFAULT_TIMEOUT_MS });
  await editor.focus();
  await caretToEnd(page);
  // Let the freshly-seeded graph's entities propagate into the editor before
  // typing, so the `[[` autocomplete has concepts to match (realistic — a user
  // does not type within milliseconds of the panel opening).
  await page.waitForTimeout(600);
  // Real keystrokes (with a small delay) so the `]]` markdown trigger fires and
  // the WikiLinkTransformer converts [[Concept]] into a WikiLinkNode.
  await page.keyboard.type(text, { delay: 12 });
  await page.waitForTimeout(250);
});

// ─────────────────────────────────────────────────
// Then
// ─────────────────────────────────────────────────

Then('a wiki link for {string} should appear in the wiki editor', async ({ page }, target: string) => {
  await expect(getWikiLink(page, target)).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS });
});

Then('the wiki link for {string} should carry the UUID of entity {string}', async ({ page }, target: string, entityLabel: string) => {
  const link = getWikiLink(page, target);
  await expect(link).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS });

  const entity = await getYjsEntityByLabel(page, entityLabel);
  expect(entity, `entity "${entityLabel}" should exist in Y.js`).not.toBeNull();
  const expectedUuid = String((entity as { concept_uuid: string }).concept_uuid);

  await expect
    .poll(async () => link.getAttribute('data-entity-id'), { timeout: DEFAULT_TIMEOUT_MS })
    .toBe(expectedUuid);
});

Then('the wiki link for {string} should carry no UUID', async ({ page }, target: string) => {
  const link = getWikiLink(page, target);
  await expect(link).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS });
  // Give the resolver a moment, then assert it never set an entity id.
  await page.waitForTimeout(500);
  expect(await link.getAttribute('data-entity-id')).toBeNull();
});
