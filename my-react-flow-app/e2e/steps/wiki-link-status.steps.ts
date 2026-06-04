import { expect, Locator, Page } from '@playwright/test';
import { Then } from '../fixtures/test';

const DEFAULT_TIMEOUT_MS = 15000;

function getWikiLink(page: Page, target: string): Locator {
  return page
    .getByTestId('detail-panel')
    .locator(`[contenteditable="true"] .wiki-link[data-wiki-target="${target}"]`)
    .first();
}

Then('the wiki link for {string} should be marked {string}', async ({ page }, target: string, status: string) => {
  const link = getWikiLink(page, target);
  await expect(link).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS });
  await expect
    .poll(async () => link.getAttribute('data-link-status'), { timeout: DEFAULT_TIMEOUT_MS })
    .toBe(status);
});
