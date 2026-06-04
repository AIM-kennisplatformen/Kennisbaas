import { expect, Locator, Page } from '@playwright/test';
import { When, Then } from '../fixtures/test';

const DEFAULT_TIMEOUT_MS = 15000;

// Single-worker/serial run: remember the concept inserted in the current
// scenario so the follow-up assertions can refer to it.
let insertedTitle: string | null = null;

function getList(page: Page): Locator {
  return page.getByTestId('unmentioned-relations');
}

function getItems(page: Page): Locator {
  return getList(page).locator('[data-testid="unmentioned-item"]');
}

Then('the unmentioned relations list should be visible', async ({ page }) => {
  await expect(getList(page)).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS });
  await expect(getList(page)).toContainText('Overige relaties');
});

Then('the unmentioned relations list should have at least {int} relation', async ({ page }, count: number) => {
  await expect
    .poll(async () => getItems(page).count(), { timeout: DEFAULT_TIMEOUT_MS })
    .toBeGreaterThanOrEqual(count);
});

When('I insert the first unmentioned relation into the wiki text', async ({ page }) => {
  const first = getItems(page).first();
  await expect(first).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS });
  insertedTitle = await first.getAttribute('data-title');
  expect(insertedTitle, 'first unmentioned item should have a title').toBeTruthy();
  await first.scrollIntoViewIfNeeded();
  await first.click();
  await page.waitForTimeout(400);
});

Then('that concept should now be a wiki link in the wiki editor', async ({ page }) => {
  const link = page
    .getByTestId('detail-panel')
    .locator(`[contenteditable="true"] .wiki-link[data-wiki-target="${insertedTitle}"]`);
  await expect(link.first()).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS });
});

Then('that concept should no longer appear in the unmentioned relations list', async ({ page }) => {
  await expect(getList(page).locator(`[data-testid="unmentioned-item"][data-title="${insertedTitle}"]`)).toHaveCount(
    0,
    { timeout: DEFAULT_TIMEOUT_MS },
  );
});
