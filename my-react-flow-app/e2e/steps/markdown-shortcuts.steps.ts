import { expect, Locator, Page } from '@playwright/test';
import { Then } from '../fixtures/test';

const DEFAULT_TIMEOUT_MS = 15000;

function getWikiEditor(page: Page): Locator {
  return page.getByTestId('detail-panel').locator('[contenteditable="true"]').first();
}

Then('the wiki editor should contain a bullet list', async ({ page }) => {
  await expect(getWikiEditor(page).locator('ul li').first()).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS });
});

Then('the wiki editor should contain a numbered list', async ({ page }) => {
  await expect(getWikiEditor(page).locator('ol li').first()).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS });
});

Then('the wiki editor should not contain a heading', async ({ page }) => {
  await expect(getWikiEditor(page).locator('h1, h2, h3')).toHaveCount(0, { timeout: DEFAULT_TIMEOUT_MS });
});
