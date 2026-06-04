import { expect, Locator, Page } from '@playwright/test';
import { When, Then } from '../fixtures/test';
import { getYjsEntityByLabel } from '../support/yjs-helpers';

const DEFAULT_TIMEOUT_MS = 15000;

function getWikiEditor(page: Page): Locator {
  return page.getByTestId('detail-panel').locator('[contenteditable="true"]').first();
}

function getAutocomplete(page: Page): Locator {
  return page.getByTestId('wiki-autocomplete');
}

function getOption(page: Page, title: string): Locator {
  return getAutocomplete(page).locator(`[data-testid="wiki-autocomplete-option"][data-title="${title}"]`);
}

When('I choose {string} from the wiki autocomplete', async ({ page }, title: string) => {
  const option = getOption(page, title);
  await expect(option).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS });
  await option.click();
  await page.waitForTimeout(200);
});

Then('the wiki link autocomplete should be visible', async ({ page }) => {
  await expect(getAutocomplete(page)).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS });
});

Then('the autocomplete should list {string}', async ({ page }, title: string) => {
  await expect(getOption(page, title)).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS });
});

Then('the autocomplete should not list {string}', async ({ page }, title: string) => {
  await expect(getAutocomplete(page)).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS });
  await expect(getOption(page, title)).toHaveCount(0);
});

When('I type {string} over the selection', async ({ page }, text: string) => {
  // Type without moving the caret, so it replaces the current selection
  // (the just-inserted, auto-selected wiki link display text).
  await page.keyboard.type(text, { delay: 12 });
  await page.waitForTimeout(200);
});

Then('the wiki link targeting {string} should display {string}', async ({ page }, target: string, display: string) => {
  const link = getWikiEditor(page).locator(`.wiki-link[data-wiki-target="${target}"]`).first();
  await expect(link).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS });
  await expect(link).toHaveText(display, { timeout: DEFAULT_TIMEOUT_MS });
});

When('I choose to create a new concept from the wiki autocomplete', async ({ page }) => {
  const createButton = getAutocomplete(page).locator('[data-testid="wiki-autocomplete-create"]');
  await expect(createButton).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS });
  await createButton.click();
  await page.waitForTimeout(300);
  // A type-selector menu opens for the new node; Escape finalizes it as UFC.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
});

Then('a concept named {string} should exist in the graph', async ({ page }, label: string) => {
  await expect
    .poll(async () => (await getYjsEntityByLabel(page, label)) != null, { timeout: DEFAULT_TIMEOUT_MS })
    .toBe(true);
});

Then('an edge from {string} to {string} should exist', async ({ page }, sourceLabel: string, targetLabel: string) => {
  await expect
    .poll(
      async () => {
        const src = await getYjsEntityByLabel(page, sourceLabel);
        const tgt = await getYjsEntityByLabel(page, targetLabel);
        if (!src || !tgt) {
          return false;
        }
        return page.evaluate(
          ({ s, t }) => {
            // @ts-expect-error window.ydoc is exposed by the app
            const ydoc = window.ydoc;
            if (!ydoc) return false;
            const edges = ydoc.getMap('edges');
            for (const [, edge] of edges.entries()) {
              const data = edge && typeof edge.toJSON === 'function' ? edge.toJSON() : edge;
              if (
                String(data?.source_concept_uuid) === String(s) &&
                String(data?.target_concept_uuid) === String(t)
              ) {
                return true;
              }
            }
            return false;
          },
          { s: src.concept_uuid, t: tgt.concept_uuid },
        );
      },
      { timeout: DEFAULT_TIMEOUT_MS },
    )
    .toBe(true);
});
