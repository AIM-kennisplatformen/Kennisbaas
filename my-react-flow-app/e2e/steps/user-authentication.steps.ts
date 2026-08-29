import { expect, Page, request as playwrightRequest } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_PASSWORD,
} from '../support/auth-helpers';

/**
 * Step definitions for real email + password authentication (issue #82).
 *
 * These exercise a NEW login layer that sits in front of the existing
 * team-entry screen. The user identity token is stored in localStorage under
 * `kg.auth.userToken` (distinct from the team token in sessionStorage under
 * `kg.auth.token`).
 *
 * The users registry is a single global TypeDB database. To keep these serial
 * scenarios deterministic, the backend exposes a guarded test-only reset
 * endpoint (`POST /auth/test-reset`, enabled by ALLOW_TEST_RESET) that wipes
 * the registry back to just the bootstrap admin.
 */

export const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';

// Re-exported from the shared helper so existing importers (admin-users.steps)
// keep working while the credentials live in one place (support/auth-helpers).
export { BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD };

export const USER_TOKEN_STORAGE_KEY = 'kg.auth.userToken';

const notedUserTokens = new WeakMap<Page, string>();
const releaseDevUsersResponses = new WeakMap<Page, () => void>();

async function backendRequest() {
  return playwrightRequest.newContext();
}

export async function resetUsersRegistry(): Promise<void> {
  let lastError = 'unknown reset error';
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const request = await backendRequest();
    try {
      const response = await request.post(`${BACKEND_URL}/auth/test-reset`);
      if (response.status() === 200 || response.status() === 204) {
        return;
      }
      lastError = `${response.status()} ${await response.text()}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    } finally {
      await request.dispose();
    }
  }
  throw new Error(`Failed to reset users registry after retries: ${lastError}`);
}

export async function ensureRegisteredUser(
  email: string,
  password: string,
  name: string,
  isAdmin = false,
): Promise<void> {
  // Log in as the bootstrap admin to obtain an admin token, then create the
  // user via the admin API. This mirrors how a real admin would provision a
  // user, exercising the production code path.
  const request = await backendRequest();
  try {
    const loginResponse = await request.post(`${BACKEND_URL}/auth/login`, {
      data: { email: BOOTSTRAP_ADMIN_EMAIL, password: BOOTSTRAP_ADMIN_PASSWORD },
    });
    if (loginResponse.status() !== 200) {
      throw new Error(
        `Bootstrap admin login failed: ${loginResponse.status()} ${await loginResponse.text()}`,
      );
    }
    const { token } = (await loginResponse.json()) as { token: string };

    const createResponse = await request.post(`${BACKEND_URL}/admin/users`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { email, password, name, is_admin: isAdmin },
    });
    if (
      createResponse.status() !== 200
      && createResponse.status() !== 201
      && createResponse.status() !== 409
    ) {
      throw new Error(
        `Failed to create user ${email}: ${createResponse.status()} ${await createResponse.text()}`,
      );
    }
  } finally {
    await request.dispose();
  }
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
  await page.getByTestId('login-submit-button').click();
}

// ── Givens ──────────────────────────────────────────────────────

Given('the users registry is reset to the bootstrap admin', async ({}) => {
  await resetUsersRegistry();
});

Given(
  'a registered user {string} with password {string} and name {string} exists',
  async ({}, email: string, password: string, name: string) => {
    await ensureRegisteredUser(email, password, name, false);
  },
);

Given('the development user list is delayed', async ({ page }) => {
  let releaseResponse!: () => void;
  const responseGate = new Promise<void>((resolve) => {
    releaseResponse = resolve;
  });
  releaseDevUsersResponses.set(page, releaseResponse);
  await page.route('**/auth/dev-users', async (route) => {
    await responseGate;
    await route.continue();
  });
});

When('the user opens the login page', async ({ page }) => {
  await page.goto('/login');
});

When('the development user list finishes loading', async ({ page }) => {
  releaseDevUsersResponses.get(page)?.();
});

When('the user opens a protected page', async ({ page }) => {
  await page.goto('/admin');
});

Given('the user is viewing protected destination {string}', async ({ page }, destination: string) => {
  await page.goto(destination);
  await expect(page).toHaveURL(new RegExp(destination.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'));
});

When('the active user session expires', async ({ page }) => {
  await page.evaluate(() => {
    window.localStorage.removeItem('kg.auth.userToken');
    window.dispatchEvent(new Event('kg:user-session-change'));
    window.dispatchEvent(new CustomEvent('kg:user-session-expired', {
      detail: { destination: window.location.pathname + window.location.search },
    }));
  });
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
  'they change their password from {string} to {string}',
  async ({ page }, currentPassword: string, newPassword: string) => {
    const token = await getUserToken(page);
    const request = await backendRequest();
    try {
      const response = await request.post(`${BACKEND_URL}/auth/change-password`, {
        headers: { Authorization: `Bearer ${token}` },
        data: { current_password: currentPassword, new_password: newPassword },
      });
      (page as unknown as { __lastPwChangeStatus?: number }).__lastPwChangeStatus =
        response.status();
    } finally {
      await request.dispose();
    }
  },
);

When(
  'a locked-out user {string} resets their password to {string} via the reset flow',
  async ({}, email: string, newPassword: string) => {
    // AC-14 reset flow for a user who cannot log in. The verified channel is the
    // single-use reset token: request it, then redeem it to set a new password.
    const request = await backendRequest();
    try {
      const reqResponse = await request.post(`${BACKEND_URL}/auth/request-password-reset`, {
        data: { email },
      });
      expect(reqResponse.status()).toBe(200);
      const { reset_token: resetToken } = (await reqResponse.json()) as {
        reset_token: string | null;
      };
      expect(resetToken).toBeTruthy();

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

Then('the login form should be interactive', async ({ page }) => {
  await expect(page.getByTestId('login-screen')).toBeVisible();
  await expect(page.getByTestId('login-email-input')).toBeEditable();
  await expect(page.getByTestId('login-submit-button')).toBeEnabled();
});

Then('the protected destination {string} should be restored', async ({ page }, destination: string) => {
  await expect(page).toHaveURL(new RegExp(destination.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'));
});

Then('the login screen should show an inline error', async ({ page }) => {
  const error = page.getByTestId('login-error-message');
  await expect(error).toBeVisible();
  await expect(error).not.toHaveText('');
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
});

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
  async ({}, email: string, plaintext: string) => {
    const request = await backendRequest();
    try {
      // 1) The admin API must NOT expose the hash (or plaintext) at all.
      const loginResponse = await request.post(`${BACKEND_URL}/auth/login`, {
        data: { email: BOOTSTRAP_ADMIN_EMAIL, password: BOOTSTRAP_ADMIN_PASSWORD },
      });
      const { token } = (await loginResponse.json()) as { token: string };
      const usersResponse = await request.get(`${BACKEND_URL}/admin/users`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(usersResponse.status()).toBe(200);
      const users = (await usersResponse.json()) as Array<Record<string, unknown>>;
      const record = users.find(
        (u) => String(u.email).toLowerCase() === email.toLowerCase(),
      );
      expect(record).toBeTruthy();
      expect(JSON.stringify(record)).not.toContain(plaintext);
      expect(record).not.toHaveProperty('password');
      expect(record).not.toHaveProperty('password_hash');

      // 2) Inspect the ACTUAL stored credential (test-only endpoint) and assert
      //    it is a salted bcrypt hash, never the plaintext (AC-3).
      const inspect = await request.get(
        `${BACKEND_URL}/auth/test-inspect-credential?email=${encodeURIComponent(email)}`,
      );
      expect(inspect.status()).toBe(200);
      const { password_hash: hash } = (await inspect.json()) as { password_hash: string | null };
      expect(hash).toBeTruthy();
      // bcrypt modular-crypt prefix ($2a$ / $2b$ / $2y$) + cost + 53-char tail.
      expect(hash).toMatch(/^\$2[aby]\$\d{2}\$.{53}$/);
      expect(hash).not.toContain(plaintext);
      expect(hash).not.toBe(plaintext);
    } finally {
      await request.dispose();
    }
  },
);

Then('the password change should succeed', async ({ page }) => {
  const status = (page as unknown as { __lastPwChangeStatus?: number }).__lastPwChangeStatus;
  expect(status).toBe(200);
});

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
