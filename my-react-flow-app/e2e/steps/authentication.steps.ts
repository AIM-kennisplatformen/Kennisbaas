import { expect, type Page } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import { GRAPH_CANVAS_READY, GRAPH_NODE } from '../support/graph-helpers';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_PASSWORD,
  submitLoginForm,
} from './user-authentication.steps';

async function clearAuthStorage(page: Page): Promise<void> {
  if (page.url() === 'about:blank') {
    await page.goto('/');
  }
  await page.evaluate(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });
}

Given('auth storage is cleared for the test browser', async ({ page }) => {
  await clearAuthStorage(page);
});

Given('the account is signed in as the bootstrap admin', async ({ page }) => {
  await page.goto('/login');
  await submitLoginForm(page, BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD);
  await expect(page.getByTestId('login-screen')).toHaveCount(0, { timeout: 15000 });
  await page.goto('/?forceTeamEntry=1');
});

When('they reload the page', async ({ page }) => {
  await page.reload({ waitUntil: 'domcontentloaded' });
});

When('they log out', async ({ page }) => {
  const logoutButton = page.getByTestId('identity-logout-button');
  if (await logoutButton.count() === 0) {
    await page.getByTestId('identity-self').click();
  }
  await logoutButton.click();
  await expect(page.getByTestId('login-screen')).toBeVisible({ timeout: 15000 });
});

Then('the graph should become usable', async ({ page }) => {
  await expect(page.locator(GRAPH_CANVAS_READY)).toBeVisible({ timeout: 15000 });
  await expect(page.locator(GRAPH_NODE).first()).toBeVisible({ timeout: 15000 });
});

Then('the canonical root chooser URL should be {string}', async ({ page }, path: string) => {
  await expect(page).toHaveURL(new RegExp(`${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
});

Then('no Y.js provider or document should exist', async ({ page }) => {
  await expect(page.getByTestId('kb-team-chooser')).toBeVisible({ timeout: 15000 });
  const state = await page.evaluate(() => ({
    // @ts-expect-error exposed only when a collaboration workspace starts.
    provider: Boolean(window.yjsProvider),
    // @ts-expect-error exposed only when a collaboration workspace starts.
    document: Boolean(window.ydoc),
  }));
  expect(state).toEqual({ provider: false, document: false });
});
