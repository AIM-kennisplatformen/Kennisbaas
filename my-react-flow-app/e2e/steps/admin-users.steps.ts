import { expect, request as playwrightRequest, type Page } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import {
  BACKEND_URL,
  BOOTSTRAP_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_PASSWORD,
  getUserToken,
  submitLoginForm,
} from './user-authentication.steps';

interface AdminUsersScenarioState {
  apiStatus?: number;
  selectedUserEmail?: string;
  selectedUserId?: string;
  creationEmail?: string;
  originalMatchingUsers?: Array<{ user_id: string; email: string; name: string }>;
  refusal?: { status: number; code: string | undefined; detail: string };
}

const stateByScenario = new WeakMap<object, AdminUsersScenarioState>();

function scenarioState(scenarioKey: object): AdminUsersScenarioState {
  let state = stateByScenario.get(scenarioKey);
  if (!state) {
    state = {};
    stateByScenario.set(scenarioKey, state);
  }
  return state;
}
async function selectUser(
  page: Page,
  scenarioKey: object,
  email: string,
): Promise<void> {
  await page
    .getByTestId(`admin-user-row-${email}`)
    .getByRole('button', { name: `Select user: ${email}`, exact: true })
    .click();
  await expect(page).toHaveURL(/[?&]user=[^&]+/);
  const userId = new URL(page.url()).searchParams.get('user');
  if (!userId) throw new Error(`Selecting ${email} did not encode a user ID in the URL.`);
  Object.assign(scenarioState(scenarioKey), { selectedUserEmail: email, selectedUserId: userId });
}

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

When('the user opens the compatibility admin route', async ({ page }) => {
  await page.goto('/admin');
});

Given('the Users management drawer is open', async ({ page }) => {
  await page.goto('/?panel=users');
  await expect(page.getByTestId('management-drawer')).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId('admin-screen')).toBeVisible();
});

When('the user opens {string}', async ({ page }, path: string) => {
  await page.goto(path);
});

// ── Whens ───────────────────────────────────────────────────────

When(
  'they create a user with email {string} name {string} and password {string}',
  async ({ page, scenarioKey }, email: string, name: string, password: string) => {
    scenarioState(scenarioKey).creationEmail = email;
    const usersResponse = await page.request.get(`${BACKEND_URL}/admin/users`, {
      headers: { Authorization: `Bearer ${await getUserToken(page)}` },
    });
    expect(usersResponse.status()).toBe(200);
    const users = await usersResponse.json() as Array<{ user_id: string; email: string; name: string }>;
    scenarioState(scenarioKey).originalMatchingUsers = users.filter((user) =>
      user.email.toLowerCase() === email.toLowerCase());
    await page.getByTestId('admin-create-user-button').click();
    await page.getByRole('checkbox', { name: 'Set a temporary password instead of sending an invite' }).click();
    await page.getByTestId('admin-create-email-input').fill(email);
    await page.getByTestId('admin-create-name-input').fill(name);
    await page.getByTestId('admin-create-password-input').fill(password);
    const responsePromise = page.waitForResponse((response) =>
      new URL(response.url()).pathname === '/admin/users'
      && response.request().method() === 'POST');
    await page.getByTestId('admin-create-submit').click();
    const response = await responsePromise;
    scenarioState(scenarioKey).refusal = {
      status: response.status(), code: response.headers()['x-auth-error-code'],
      detail: (await response.json()).detail ?? '',
    };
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

When('they attempt to delete the bootstrap admin', async ({ page, scenarioKey }) => {
  await page.reload();
  await expect(page.getByTestId('admin-error-message')).toHaveCount(0);
  await page.getByTestId(`admin-delete-user-${BOOTSTRAP_ADMIN_EMAIL}`).click();
  const confirm = page.getByTestId('admin-delete-confirm');
  await expect(confirm).toBeVisible();
  const responsePromise = page.waitForResponse((response) =>
    /\/admin\/users\/[^/]+$/.test(new URL(response.url()).pathname)
    && response.request().method() === 'DELETE');
  await confirm.click();
  const response = await responsePromise;
  scenarioState(scenarioKey).refusal = {
    status: response.status(), code: response.headers()['x-auth-error-code'],
    detail: (await response.json()).detail,
  };
});

When('they attempt to remove the admin flag from the bootstrap admin', async ({ page, scenarioKey }) => {
  await page.reload();
  await expect(page.getByTestId('admin-error-message')).toHaveCount(0);
  const responsePromise = page.waitForResponse((response) =>
    /\/admin\/users\/[^/]+$/.test(new URL(response.url()).pathname)
    && response.request().method() === 'PATCH'
    && response.request().postDataJSON().is_admin === false);
  await page.getByTestId(`admin-toggle-admin-${BOOTSTRAP_ADMIN_EMAIL}`).click();
  const response = await responsePromise;
  scenarioState(scenarioKey).refusal = {
    status: response.status(), code: response.headers()['x-auth-error-code'],
    detail: (await response.json()).detail,
  };
});

When(
  'the admin users API is called with the current user token',
  async ({ page, scenarioKey }) => {
    const token = await getUserToken(page);
    const request = await playwrightRequest.newContext();
    try {
      const response = await request.get(`${BACKEND_URL}/admin/users`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      scenarioState(scenarioKey).apiStatus = response.status();
    } finally {
      await request.dispose();
    }
  },
);

// ── Thens ───────────────────────────────────────────────────────

Then('the admin users screen should be visible', async ({ page }) => {
  await expect(page.getByTestId('admin-screen')).toBeVisible({ timeout: 15000 });
});

Then('the Users management drawer should be visible', async ({ page }) => {
  await expect(page.getByTestId('management-drawer')).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('tab', { name: 'Users', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByTestId('admin-screen')).toBeVisible();
});

Then('the Users management drawer should not be visible', async ({ page }) => {
  await expect(page.getByTestId('admin-screen')).toHaveCount(0);
  await expect(page.getByTestId('management-drawer')).toHaveCount(0);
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

When(
  'the admin selects user {string}',
  async ({ page, scenarioKey }, email: string) => {
    await selectUser(page, scenarioKey, email);
  },
);

When('the admin selects the bootstrap admin', async ({ page, scenarioKey }) => {
  await selectUser(page, scenarioKey, BOOTSTRAP_ADMIN_EMAIL);
});

Then('the selected user should be encoded in the URL', async ({ page, scenarioKey }) => {
  const expectedId = scenarioState(scenarioKey).selectedUserId;
  if (!expectedId) throw new Error('No selected user ID was recorded.');
  expect(new URL(page.url()).searchParams.get('user')).toBe(expectedId);
});

Then(
  'the canonical Users URL should encode the selected bootstrap admin',
  async ({ page, scenarioKey }) => {
    const state = scenarioState(scenarioKey);
    expect(state.selectedUserEmail).toBe(BOOTSTRAP_ADMIN_EMAIL);
    expect(page.url()).toMatch(/\/?\?panel=users&user=[^&]+$/);
    expect(new URL(page.url()).searchParams.get('user')).toBe(state.selectedUserId);
  },
);

When('they reload the Users management drawer', async ({ page }) => {
  await page.reload();
  await expect(page.getByTestId('admin-screen')).toBeVisible({ timeout: 15000 });
});

Then(
  'the selected user detail should still show the bootstrap admin',
  async ({ page, scenarioKey }) => {
    const state = scenarioState(scenarioKey);
    if (!state.selectedUserId || !state.selectedUserEmail) {
      throw new Error('No selected user was recorded before reload.');
    }
    expect(new URL(page.url()).searchParams.get('user')).toBe(state.selectedUserId);
    const detail = page.getByTestId('admin-user-detail');
    await expect(detail).toBeVisible({ timeout: 15000 });
    await expect(detail).toContainText(state.selectedUserEmail);
  },
);

Then('refreshing should restore the selected user detail', async ({ page, scenarioKey }) => {
  await page.reload();
  const state = scenarioState(scenarioKey);
  if (!state.selectedUserEmail) throw new Error('No selected user email was recorded.');
  await expect(page.getByTestId('admin-user-detail')).toContainText(state.selectedUserEmail, {
    timeout: 15000,
  });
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

Then('the action should be refused with a last-admin error', async ({ page, scenarioKey }) => {
  const refusal = scenarioState(scenarioKey).refusal;
  expect(refusal?.status).toBe(409);
  expect(refusal?.code).toBe('LAST_ADMIN');
  const error = page.getByTestId('admin-error-message');
  await expect(error).toBeVisible();
  await expect(error).toHaveText(refusal!.detail);
  // The bootstrap admin must still be present and still an admin.
  await expect(page.getByTestId(`admin-user-row-${BOOTSTRAP_ADMIN_EMAIL}`)).toBeVisible();
  await expect(page.getByTestId(`admin-user-admin-flag-${BOOTSTRAP_ADMIN_EMAIL}`)).toHaveAttribute(
    'data-admin',
    'true',
  );
});

Then('the user creation should be refused as a duplicate email', async ({ page, scenarioKey }) => {
  const state = scenarioState(scenarioKey);
  expect(state.refusal?.status).toBe(409);
  expect(state.refusal?.code).toBe('DUPLICATE_EMAIL');
  const error = page.getByTestId('admin-error-message');
  await expect(error).toBeVisible();
  await expect(error).toHaveText(state.refusal!.detail);
  if (!state.creationEmail) throw new Error('No creation email was recorded.');
  const response = await page.request.get(`${BACKEND_URL}/admin/users`, {
    headers: { Authorization: `Bearer ${await getUserToken(page)}` },
  });
  expect(response.status()).toBe(200);
  const users = await response.json() as Array<{ email: string; name: string }>;
  const matches = users.filter((user) => user.email.toLowerCase() === state.creationEmail!.toLowerCase());
  expect(matches).toHaveLength(1);
  expect(matches).toEqual(state.originalMatchingUsers);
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

Then(
  'the admin API response status should be {int}',
  async ({ scenarioKey }, expectedStatus: number) => {
    const status = scenarioState(scenarioKey).apiStatus;
    if (status === undefined) throw new Error('No admin API response status was recorded.');
    expect(status).toBe(expectedStatus);
  },
);
