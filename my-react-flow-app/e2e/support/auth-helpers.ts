import type { Page } from '@playwright/test';

import { GRAPH_CANVAS } from './graph-helpers';

/** Shared account-authentication helpers for chooser and management scenarios. */

export const BOOTSTRAP_ADMIN_EMAIL =
  process.env.BOOTSTRAP_ADMIN_EMAIL || 'admin@example.com';
export const BOOTSTRAP_ADMIN_PASSWORD =
  process.env.BOOTSTRAP_ADMIN_PASSWORD || 'change-me-admin';

// Current shell states that indicate client-side routing has settled.
const SETTLED_SELECTOR =
  `[data-testid="login-screen"], [data-testid="kb-team-chooser"], [data-testid="collaboration-loading"], [data-testid="collaboration-error"], ${GRAPH_CANVAS}`;
const AUTHENTICATED_SHELL_SELECTOR =
  `[data-testid="kb-team-chooser"], [data-testid="collaboration-loading"], [data-testid="collaboration-error"], ${GRAPH_CANVAS}`;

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
    .waitFor({ state: 'visible', timeout: 15000 });

  const visible = await loginScreen.isVisible();
  if (!visible) {
    return;
  }

  await page.getByTestId('login-email-input').fill(email);
  await page.getByTestId('login-password-input').fill(password);
  await page.getByTestId('login-submit-button').click();
  await loginScreen.waitFor({ state: 'hidden', timeout: 15000 });
  await page.locator(AUTHENTICATED_SHELL_SELECTOR).first().waitFor({ state: 'visible', timeout: 15000 });
}
