import { expect, Locator, Page } from '@playwright/test';
import { When, Then } from '../fixtures/test';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const DEFAULT_TIMEOUT_MS = 15000;

function getWikiEditor(page: Page): Locator {
  return page.getByTestId('detail-panel').locator('[contenteditable="true"]').first();
}

function getPopover(page: Page): Locator {
  return page.getByTestId('link-edit-popover');
}

async function clickInsideLink(page: Page, locator: Locator): Promise<void> {
  await expect(locator).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS });
  // Click the link text to place the caret inside it (wiki links are not
  // navigation-intercepted in the editor, external links place the caret too).
  await locator.click();
  await page.waitForTimeout(250);
}

When('I place the caret inside the wiki link {string}', async ({ page }, target: string) => {
  const link = getWikiEditor(page).locator(`.wiki-link[data-wiki-target="${target}"]`).first();
  await clickInsideLink(page, link);
});

When('I place the caret inside the external link {string}', async ({ page }, text: string) => {
  const link = getWikiEditor(page).locator('a').filter({ hasText: text }).first();
  await clickInsideLink(page, link);
});

When('I click the link-edit {string} action', async ({ page }, action: string) => {
  const button = page.getByTestId(`link-edit-${action}`);
  await expect(button).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS });
  await button.click();
  await page.waitForTimeout(250);
});

When('I press the insert-link shortcut', async ({ page }) => {
  await getWikiEditor(page).focus();
  await page.keyboard.press(`${MOD}+k`);
  await page.waitForTimeout(250);
});

When('I enter the URL {string} into the link input', async ({ page }, url: string) => {
  const input = page.getByTestId('link-edit-url-input');
  await expect(input).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS });
  await input.fill(url);
  await input.press('Enter');
  await page.waitForTimeout(300);
});

Then('the link-edit popover should be visible', async ({ page }) => {
  await expect(getPopover(page)).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS });
});

Then('the link-edit popover should offer to open and unlink', async ({ page }) => {
  await expect(page.getByTestId('link-edit-open')).toBeVisible();
  await expect(page.getByTestId('link-edit-unlink')).toBeVisible();
});

Then('the link-edit popover should show the URL {string}', async ({ page }, url: string) => {
  await expect(page.getByTestId('link-edit-url-input')).toHaveValue(url, { timeout: DEFAULT_TIMEOUT_MS });
});

Then('no wiki link for {string} should remain in the wiki editor', async ({ page }, target: string) => {
  await expect(getWikiEditor(page).locator(`.wiki-link[data-wiki-target="${target}"]`)).toHaveCount(0, {
    timeout: DEFAULT_TIMEOUT_MS,
  });
});

Then('the wiki editor should still contain the text {string}', async ({ page }, text: string) => {
  await expect.poll(async () => (await getWikiEditor(page).textContent()) ?? '', { timeout: DEFAULT_TIMEOUT_MS })
    .toContain(text);
});

Then('{string} should be an external link to {string} in the wiki editor', async ({ page }, text: string, href: string) => {
  const link = getWikiEditor(page).locator(`a[href="${href}"]`).filter({ hasText: text }).first();
  await expect(link).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS });
});
