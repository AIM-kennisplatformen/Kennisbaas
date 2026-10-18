import { expect, request as playwrightRequest, type Page, type Route } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_PASSWORD,
} from '../support/auth-helpers';

/**
 * Account email/password authentication steps. Account JWTs live in local
 * storage and authorize registry and user-facing knowledgebase routes. The
 * separate KB-entry JWT remains session-scoped for browser collaboration.
 */

export const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';

export { BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD };

export const USER_TOKEN_STORAGE_KEY = 'kg.auth.userToken';

const notedUserTokens = new WeakMap<Page, string>();
const loginResponses = new WeakMap<Page, { status: number; errorCode: string | null }>();
const releaseDevUsersResponses = new WeakMap<
  Page,
  {
    release: () => void;
    handler: (route: Route) => Promise<void>;
    pendingRequests: Promise<void>[];
  }
>();

async function backendRequest() {
  return playwrightRequest.newContext();
}


async function loginViaApi(email: string, password: string) {
  const request = await backendRequest();
  try {
    const response = await request.post(`${BACKEND_URL}/auth/login`, {
      data: { email, password },
    });
    return { status: response.status(), body: await response.text() };
  } finally {
    await request.dispose();
  }
}

async function clearAuthStorage(page: Page): Promise<void> {
  if (page.url() === 'about:blank') {
    await page.goto('/');
  }
  await page.evaluate(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
  });
}

export async function getUserToken(page: Page): Promise<string | null> {
  return await page.evaluate(
    (key) => window.localStorage.getItem(key),
    USER_TOKEN_STORAGE_KEY,
  );
}

function decodeJwt(token: string): Record<string, unknown> | null {
  const segment = token.split('.')[1];
  if (!segment) {
    return null;
  }
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf-8'));
}

export async function submitLoginForm(page: Page, email: string, password: string): Promise<void> {
  await expect(page.getByTestId('login-screen')).toBeVisible({ timeout: 15000 });
  await page.getByTestId('login-email-input').fill(email);
  await page.getByTestId('login-password-input').fill(password);
  const responsePromise = page.waitForResponse((response) => (
    new URL(response.url()).pathname === '/auth/login' && response.request().method() === 'POST'
  ));
  await page.getByTestId('login-submit-button').click();
  const response = await responsePromise;
  loginResponses.set(page, {
    status: response.status(),
    errorCode: response.headers()['x-auth-error-code'] ?? null,
  });
}

// ── Givens ──────────────────────────────────────────────────────


Given('the development user list is delayed', async ({ page }) => {
  const { promise: responseGate, resolve: release } = Promise.withResolvers<void>();
  const pendingRequests: Promise<void>[] = [];
  const handler = async (route: Route) => {
    const request = responseGate.then(() => route.continue());
    pendingRequests.push(request);
    await request;
  };
  releaseDevUsersResponses.set(page, { release, handler, pendingRequests });
  await page.route('**/auth/dev-users', handler);
});

When('the user opens the login page', async ({ page }) => {
  await page.goto('/login');
});

When('the development user list finishes loading', async ({ page }) => {
  const installedRoute = releaseDevUsersResponses.get(page);
  if (!installedRoute) throw new Error('No delayed development-user route is installed.');
  installedRoute.release();
  await Promise.all(installedRoute.pendingRequests);
  await page.unroute('**/auth/dev-users', installedRoute.handler);
  releaseDevUsersResponses.delete(page);
});

When('the user opens a protected page', async ({ page }) => {
  await page.goto('/admin');
});

Given('the user is viewing protected destination {string}', async ({ page }, destination: string) => {
  await page.goto(destination);
  await expect(page).toHaveURL(new RegExp(destination.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'));
});

When('their session expires and they try to create a team', async ({ page, workspaceFactory }) => {
  await expect(page.getByTestId('teams-empty')).toBeVisible();
  await page.getByTestId('teams-create-button').click();
  await expect(page.getByTestId('teams-create-dialog')).toBeVisible();
  await page.getByTestId('teams-create-name-input').fill('Session recovery');

  const admin = await workspaceFactory.getAdminAccount();
  const reset = await page.request.post(`${BACKEND_URL}/auth/test-reset`, {
    headers: { Authorization: `Bearer ${admin.token}` },
  });
  expect(reset.status()).toBe(200);
  const renewedAdmin = await page.request.post(`${BACKEND_URL}/auth/login`, {
    data: { email: BOOTSTRAP_ADMIN_EMAIL, password: BOOTSTRAP_ADMIN_PASSWORD },
  });
  expect(renewedAdmin.status()).toBe(200);
  const renewedAdminToken = ((await renewedAdmin.json()) as { token: string }).token;
  const recreated = await page.request.post(`${BACKEND_URL}/admin/users`, {
    headers: { Authorization: `Bearer ${renewedAdminToken}` },
    data: {
      email: 'member@example.com',
      name: 'Mona Member',
      password: 'Sup3rSecret!',
      is_admin: false,
    },
  });
  expect(recreated.status()).toBe(201);
  await Promise.all([
    page.waitForResponse((response) => (
      new URL(response.url()).pathname === '/registry/teams'
      && response.request().method() === 'POST'
      && response.status() === 401
    )),
    page.getByTestId('teams-create-submit').click(),
  ]);
  await expect(page.getByTestId('session-expired-dialog')).toBeVisible();
});

When('they choose to sign in again', async ({ page }) => {
  await page.getByRole('button', { name: 'Sign in again', exact: true }).click();
});

When(
  'they submit the login form with email {string} and password {string}',
  async ({ page }, email: string, password: string) => {
    await submitLoginForm(page, email, password);
  },
);

Given(
  'the user has logged in with email {string} and password {string}',
  async ({ page }, email: string, password: string) => {
    await page.goto('/login');
    await page.evaluate(() => {
      window.localStorage.clear();
      window.sessionStorage.clear();
    });
    await page.reload();
    await submitLoginForm(page, email, password);
    await expect(page.getByTestId('login-screen')).toHaveCount(0);
  },
);

Given('I note the current user auth token', async ({ page }) => {
  const token = await getUserToken(page);
  if (!token) {
    throw new Error('No user auth token is present to note');
  }
  notedUserTokens.set(page, token);
});

Given('local storage contains an expired user auth token', async ({ page }) => {
  await page.goto('/');
  // A structurally-valid JWT whose exp is far in the past.
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({ sub: 'expired', email: 'expired@example.com', is_admin: false, exp: 1 }),
  ).toString('base64url');
  const expiredToken = `${header}.${payload}.signature`;
  await page.evaluate(
    ({ key, token }) => window.localStorage.setItem(key, token),
    { key: USER_TOKEN_STORAGE_KEY, token: expiredToken },
  );
});

// NOTE: "they reload the page" is defined in authentication.steps.ts (global step).

When('they log out of their account', async ({ page }) => {
  await page.getByTestId('account-logout-button').click();
});


When(
  'they open Account management from the account menu',
  async ({ page }) => {
    await page.getByTestId('identity-self').click();
    await page.getByTestId('identity-manage-account').click();
    await expect(page.getByTestId('account-settings')).toBeVisible({ timeout: 15000 });
  },
);

When(
  'they change their password from {string} to {string} through the Account drawer',
  async ({ page }, currentPassword: string, newPassword: string) => {
    const account = page.getByTestId('account-settings');
    await account.getByLabel('Current password').fill(currentPassword);
    await account.getByLabel('New password', { exact: true }).fill(newPassword);
    await account.getByLabel('Confirm new password').fill(newPassword);
    await account.getByRole('button', { name: 'Change password', exact: true }).click();
  },
);

When(
  'the backend password-reset API redeems a test-only token for {string} with new password {string}',
  async ({}, email: string, newPassword: string) => {
    const request = await backendRequest();
    try {
      const requestResponse = await request.post(`${BACKEND_URL}/auth/request-password-reset`, {
        data: { email },
      });
      expect(requestResponse.status()).toBe(200);
      const { reset_token: resetToken } = (await requestResponse.json()) as {
        reset_token?: string | null;
      };
      if (!resetToken) throw new Error('The guarded reset endpoint did not return a test token.');
      const resetResponse = await request.post(`${BACKEND_URL}/auth/reset-password`, {
        data: { reset_token: resetToken, new_password: newPassword },
      });
      expect(resetResponse.status()).toBe(200);
    } finally {
      await request.dispose();
    }
  },
);

// ── Thens ───────────────────────────────────────────────────────

Then('the login dialog should be visible', async ({ page }) => {
  await expect(page.getByTestId('login-screen')).toBeVisible({ timeout: 15000 });
});

Then('the development login control should already be visible', async ({ page }) => {
  await expect(page.getByTestId('dev-login-panel')).toBeVisible({ timeout: 500 });
});

Then('the development login control should become interactive', async ({ page }) => {
  await expect(page.getByTestId('dev-login-select')).toBeEnabled({ timeout: 5000 });
});

Then('the login dialog should not be visible', async ({ page }) => {
  await expect(page.getByTestId('login-screen')).toHaveCount(0);
});

Then('the session-expired dialog should not be visible', async ({ page }) => {
  await expect(page.getByTestId('session-expired-dialog')).toHaveCount(0);
});

Then('the Account management drawer should be visible', async ({ page }) => {
  await expect(page.getByTestId('management-drawer')).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('tab', { name: 'Account', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByTestId('account-settings')).toBeVisible();
});

Then('the Account drawer should confirm the password change', async ({ page }) => {
  await expect(page.getByTestId('account-settings').getByRole('status')).toHaveText(
    'Password changed.',
  );
});

Then('the login form should be interactive', async ({ page }) => {
  await expect(page.getByTestId('login-screen')).toBeVisible();
  await expect(page.getByTestId('login-email-input')).toBeEditable();
  await expect(page.getByTestId('login-submit-button')).toBeEnabled();
});

Then('the protected destination {string} should be restored', async ({ page }, destination: string) => {
  await expect(page).toHaveURL(new RegExp(destination.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'));
});

Then('the login screen should show an inline error', async ({ page }) => {
  const response = loginResponses.get(page);
  expect(response).toEqual({ status: 401, errorCode: 'INVALID_CREDENTIALS' });
  const error = page.getByTestId('login-error-message');
  await expect(error).toBeVisible();
  await expect(error).toHaveText('Invalid email or password');
});

Then('local storage should contain a user auth token', async ({ page }) => {
  const token = await getUserToken(page);
  expect(token).toBeTruthy();
  expect(token?.split('.')).toHaveLength(3);
});

Then('local storage should not contain a user auth token', async ({ page }) => {
  const token = await getUserToken(page);
  expect(token).toBeFalsy();
});

Then('the user auth token should identify {string}', async ({ page }, email: string) => {
  const token = await getUserToken(page);
  expect(token).toBeTruthy();
  const claims = decodeJwt(token as string);
  expect(String(claims?.email).toLowerCase()).toBe(email.toLowerCase());
  expect(typeof claims?.sub).toBe('string');
  expect(claims?.is_admin).toBe(false);
  expect(Number(claims?.exp)).toBeGreaterThan(Math.floor(Date.now() / 1000));
});

Then(
  'the authenticated {string} response should identify {string}',
  async ({ page }, path: string, email: string) => {
    const token = await getUserToken(page);
    expect(token).toBeTruthy();
    const response = await page.request.get(`${BACKEND_URL}${path}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(response.status()).toBe(200);
    const body = await response.json() as { email?: string };
    expect(body.email?.toLowerCase()).toBe(email.toLowerCase());
  },
);

Then('local storage should still contain the same user auth token', async ({ page }) => {
  const expected = notedUserTokens.get(page);
  if (!expected) {
    throw new Error('No user auth token was noted earlier in this scenario');
  }
  const token = await getUserToken(page);
  expect(token).toBe(expected);
});

Then(
  'the registry credential for {string} is a salted hash and not the plaintext password {string}',
  async ({ workspaceFactory }, email: string, plaintext: string) => {
    const admin = await workspaceFactory.getAdminAccount();
    const request = await backendRequest();
    try {
      const usersResponse = await request.get(`${BACKEND_URL}/admin/users`, {
        headers: { Authorization: `Bearer ${admin.token}` },
      });
      expect(usersResponse.status()).toBe(200);
      const users = (await usersResponse.json()) as Array<Record<string, unknown>>;
      const record = users.find(
        (user) => String(user.email).toLowerCase() === email.toLowerCase(),
      );
      expect(record).toBeTruthy();
      expect(JSON.stringify(record)).not.toContain(plaintext);
      expect(record).not.toHaveProperty('password');
      expect(record).not.toHaveProperty('password_hash');

      const inspect = await request.get(
        `${BACKEND_URL}/auth/test-inspect-credential?email=${encodeURIComponent(email)}`,
        { headers: { Authorization: `Bearer ${admin.token}` } },
      );
      expect(inspect.status()).toBe(200);
      const { password_hash: hash } = (await inspect.json()) as { password_hash: string | null };
      expect(hash).toMatch(/^\$2[aby]\$\d{2}\$.{53}$/);
      expect(hash).not.toContain(plaintext);
      expect(hash).not.toBe(plaintext);
    } finally {
      await request.dispose();
    }
  },
);



Then(
  'login with email {string} and password {string} should be rejected',
  async ({}, email: string, password: string) => {
    const result = await loginViaApi(email, password);
    expect(result.status).toBe(401);
  },
);

Then(
  'login with email {string} and password {string} should succeed',
  async ({}, email: string, password: string) => {
    const result = await loginViaApi(email, password);
    expect(result.status).toBe(200);
  },
);
