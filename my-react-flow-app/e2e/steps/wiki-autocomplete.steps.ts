import { expect, Locator, Page } from '@playwright/test';
import { When, Then } from '../fixtures/test';

const DEFAULT_TIMEOUT_MS = 15000;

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
