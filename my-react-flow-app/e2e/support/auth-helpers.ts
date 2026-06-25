import type { Page } from '@playwright/test';

/**
 * Shared Stage-1 (email/password) auth helpers for the E2E suite (issue #82).
 *
 * A real login gates the whole app. Several feature areas (graph fixture,
 * authentication steps, team-isolation steps) need to get past that gate as the
 * bootstrap admin before exercising the Stage-2 team-entry screen. This module
 * is the single source of truth for that logic so it isn't copy-pasted.
 */

export const BOOTSTRAP_ADMIN_EMAIL =
  process.env.BOOTSTRAP_ADMIN_EMAIL || 'admin@example.com';
export const BOOTSTRAP_ADMIN_PASSWORD =
  process.env.BOOTSTRAP_ADMIN_PASSWORD || 'change-me-admin';

// Selectors that indicate the page has settled past any in-flight client-side
// redirect: the login screen, the team-entry screen, the team selector, or the
// graph canvas.
const SETTLED_SELECTOR =
  '[data-testid="login-screen"], [data-testid="auth-screen"], [data-testid="team-selector"], .react-flow';

/**
 * Sign in with the bootstrap admin credentials if the Stage-1 login screen is
 * showing. No-op when already authenticated.
 *
 * Navigating to a protected route while logged out triggers an async client
 * redirect to /login. To avoid racing it, we first wait for EITHER the login
 * screen or the post-login UI to settle, so a mid-redirect check doesn't
 * falsely conclude "no login screen".
 */
export async function loginStage1IfNeeded(
  page: Page,
  email: string = BOOTSTRAP_ADMIN_EMAIL,
  password: string = BOOTSTRAP_ADMIN_PASSWORD,
): Promise<void> {
  const loginScreen = page.getByTestId('login-screen');

  await page
    .locator(SETTLED_SELECTOR)
    .first()
    .waitFor({ state: 'visible', timeout: 15000 })
    .catch(() => undefined);

  const visible = await loginScreen.isVisible().catch(() => false);
  if (!visible) {
    return;
  }

  await page.getByTestId('login-email-input').fill(email);
  await page.getByTestId('login-password-input').fill(password);
  await page.getByTestId('login-submit-button').click();
  await loginScreen.waitFor({ state: 'hidden' }).catch(() => undefined);
}
