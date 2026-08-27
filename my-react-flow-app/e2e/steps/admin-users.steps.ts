import { expect, request as playwrightRequest } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import {
  BACKEND_URL,
  BOOTSTRAP_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_PASSWORD,
  getUserToken,
  submitLoginForm,
} from './user-authentication.steps';

/**
 * Step definitions for the admin users registry management screen (issue #82).
 *
 * The admin screen lives at `/admin`, gated on the `is_admin` JWT claim both in
 * the UI and at the API layer. Testids used:
 *   admin-screen, admin-users-table, admin-user-row-<email>,
 *   admin-user-admin-flag-<email>, admin-create-user-button,
 *   admin-create-email-input / -name-input / -password-input / -admin-checkbox /
 *   -submit, admin-toggle-admin-<email>, admin-delete-user-<email>,
 *   admin-error-message, admin-access-denied.
 */

// ── Givens ──────────────────────────────────────────────────────

Given('the user has logged in as the bootstrap admin', async ({ page }) => {
  await page.goto('/login');
  await submitLoginForm(page, BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD);
  await expect(page.getByTestId('login-screen')).toHaveCount(0);
});

When('the user opens the admin screen', async ({ page }) => {
  await page.goto('/admin');
});

When('the user opens the root screen', async ({ page }) => {
  await page.goto('/');
});

When('they follow the admin link from the root screen', async ({ page }) => {
  await page.getByTestId('account-admin-link').click();
});

Given('the admin screen is open', async ({ page }) => {
  await page.goto('/admin');
  await expect(page.getByTestId('admin-screen')).toBeVisible({ timeout: 15000 });
});

// ── Whens ───────────────────────────────────────────────────────

When(
  'they create a user with email {string} name {string} and password {string}',
  async ({ page }, email: string, name: string, password: string) => {
    await page.getByTestId('admin-create-user-button').click();
    await page.getByRole('checkbox', { name: 'Set a temporary password instead of sending an invite' }).click();
    await page.getByTestId('admin-create-email-input').fill(email);
    await page.getByTestId('admin-create-name-input').fill(name);
    await page.getByTestId('admin-create-password-input').fill(password);
    await page.getByTestId('admin-create-submit').click();
  },
);

When('they toggle the admin flag for {string}', async ({ page }, email: string) => {
  await page.getByTestId(`admin-toggle-admin-${email}`).click();
});

When('they delete the user {string}', async ({ page }, email: string) => {
  await page.getByTestId(`admin-delete-user-${email}`).click();
  // Deletion is destructive and always goes through a confirmation dialog.
  const confirm = page.getByTestId('admin-delete-confirm');
  await expect(confirm).toBeVisible();
  await confirm.click();
});

When('they attempt to delete the bootstrap admin', async ({ page }) => {
  await page.getByTestId(`admin-delete-user-${BOOTSTRAP_ADMIN_EMAIL}`).click();
  const confirm = page.getByTestId('admin-delete-confirm');
  await expect(confirm).toBeVisible();
  await confirm.click();
});

When('they attempt to remove the admin flag from the bootstrap admin', async ({ page }) => {
  await page.getByTestId(`admin-toggle-admin-${BOOTSTRAP_ADMIN_EMAIL}`).click();
});

When('the admin users API is called with the current user token', async ({ page }) => {
  const token = await getUserToken(page);
  const request = await playwrightRequest.newContext();
  try {
    const response = await request.get(`${BACKEND_URL}/admin/users`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    (page as unknown as { __lastAdminApiStatus?: number }).__lastAdminApiStatus =
      response.status();
  } finally {
    await request.dispose();
  }
});

// ── Thens ───────────────────────────────────────────────────────

Then('the admin users screen should be visible', async ({ page }) => {
  await expect(page.getByTestId('admin-screen')).toBeVisible({ timeout: 15000 });
});

Then('the admin link should be visible on the root screen', async ({ page }) => {
  await expect(page.getByTestId('account-admin-link')).toBeVisible({ timeout: 15000 });
});

Then('the admin link should not be visible on the root screen', async ({ page }) => {
  // The root screen must have settled first (KB chooser visible), then the
  // admin link must be absent for a non-admin.
  await expect(page.getByTestId('kb-team-chooser')).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId('account-admin-link')).toHaveCount(0);
});

Then('the admin users list should include {string}', async ({ page }, email: string) => {
  await expect(page.getByTestId(`admin-user-row-${email}`)).toBeVisible();
});

Then('the admin users list should not include {string}', async ({ page }, email: string) => {
  await expect(page.getByTestId(`admin-user-row-${email}`)).toHaveCount(0);
});

Then(
  'the admin users list should include {string} with admin flag {string}',
  async ({ page }, email: string, flag: string) => {
    const row = page.getByTestId(`admin-user-row-${email}`);
    await expect(row).toBeVisible();
    await expect(page.getByTestId(`admin-user-admin-flag-${email}`)).toHaveAttribute(
      'data-admin',
      flag,
    );
  },
);

When('the admin selects user {string}', async ({ page }, email: string) => {
  await page.getByTestId(`admin-user-row-${email}`).click();
});

Then('the selected user should be encoded in the URL', async ({ page }) => {
  await expect(page).toHaveURL(/[?&]user=[^&]+/);
});

Then('refreshing should restore the selected user detail', async ({ page }) => {
  await page.reload();
  await expect(page.getByTestId('admin-user-detail')).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId('admin-user-detail')).toContainText('member@example.com');
});

Then(
  'the admin users list should include the bootstrap admin with admin flag {string}',
  async ({ page }, flag: string) => {
    await expect(page.getByTestId(`admin-user-admin-flag-${BOOTSTRAP_ADMIN_EMAIL}`)).toHaveAttribute(
      'data-admin',
      flag,
    );
  },
);

Then('the action should be refused with a last-admin error', async ({ page }) => {
  const error = page.getByTestId('admin-error-message');
  await expect(error).toBeVisible();
  await expect(error).toContainText(/admin/i);
  // The bootstrap admin must still be present and still an admin.
  await expect(page.getByTestId(`admin-user-row-${BOOTSTRAP_ADMIN_EMAIL}`)).toBeVisible();
  await expect(page.getByTestId(`admin-user-admin-flag-${BOOTSTRAP_ADMIN_EMAIL}`)).toHaveAttribute(
    'data-admin',
    'true',
  );
});

Then('the user creation should be refused as a duplicate email', async ({ page }) => {
  const error = page.getByTestId('admin-error-message');
  await expect(error).toBeVisible();
  await expect(error).toContainText(/email/i);
});

Then('access to the admin screen should be denied', async ({ page }) => {
  // A non-admin must not see the admin table. Either an explicit denial element
  // is shown, or they are redirected away from /admin.
  const denied = page.getByTestId('admin-access-denied');
  const adminTable = page.getByTestId('admin-users-table');
  await expect(adminTable).toHaveCount(0);
  const deniedVisible = await denied.isVisible().catch(() => false);
  const redirected = !page.url().includes('/admin');
  expect(deniedVisible || redirected).toBe(true);
});

Then('the admin API response status should be {int}', async ({ page }, expectedStatus: number) => {
  const status = (page as unknown as { __lastAdminApiStatus?: number }).__lastAdminApiStatus;
  expect(status).toBe(expectedStatus);
});
