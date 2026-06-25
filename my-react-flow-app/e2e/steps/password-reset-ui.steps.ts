import { expect } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import { waitForEmailTo } from '../support/mailpit-helpers';

/**
 * Step definitions for the forgot-password / invite UI (issue #82, AC-14).
 *
 * These drive the real browser screens (login → forgot-password → emailed link
 * → set-password) and read the reset/invite link from MailPit, mirroring how a
 * user would click through the flow. Reuses Givens/Thens from
 * user-authentication.steps and email.steps (registry reset, registered user,
 * mailbox empty, admin invite, login form, token-in-storage).
 */

function pathFromEmailLink(body: string): string | null {
  // The email contains an absolute link like http://localhost:5173/<path>?token=…
  // We navigate by path so the test hits the app under test, not the From URL.
  const match = body.match(/https?:\/\/[^/\s"']+(\/[^\s"'<>]+)/);
  return match ? match[1] : null;
}

When('they follow the forgot-password link', async ({ page }) => {
  await page.getByTestId('login-forgot-password-link').click();
  await expect(page.getByTestId('forgot-password-screen')).toBeVisible();
});

When('they request a reset for {string}', async ({ page }, email: string) => {
  await page.getByTestId('forgot-email-input').fill(email);
  await page.getByTestId('forgot-password-submit-button').click();
});

Then('the forgot-password confirmation is shown', async ({ page }) => {
  await expect(page.getByTestId('forgot-password-confirmation')).toBeVisible();
});

When(
  'they open the emailed {string} link for {string}',
  async ({ page }, kind: string, email: string) => {
    const linkPathContains = kind === 'invite' ? '/accept-invite' : '/reset-password';
    const message = await waitForEmailTo(email, { linkPathContains });
    const path = pathFromEmailLink(message.Text) || pathFromEmailLink(message.HTML);
    expect(path, 'email body should contain a link path').toBeTruthy();
    await page.goto(path as string);
    const screen = kind === 'invite' ? 'accept-invite-screen' : 'reset-password-screen';
    await expect(page.getByTestId(screen)).toBeVisible();
  },
);

When('they submit a new password {string}', async ({ page }, password: string) => {
  await page.getByTestId('set-password-input').fill(password);
  await page.getByTestId('set-password-confirm-input').fill(password);
  await page.getByTestId('set-password-submit-button').click();
});

When(
  'they submit a new password {string} with confirmation {string}',
  async ({ page }, password: string, confirmation: string) => {
    await page.getByTestId('set-password-input').fill(password);
    await page.getByTestId('set-password-confirm-input').fill(confirmation);
    await page.getByTestId('set-password-submit-button').click();
  },
);

Then('the set-password success message is shown', async ({ page }) => {
  await expect(page.getByTestId('set-password-success')).toBeVisible();
});

Then('the set-password screen shows an inline error', async ({ page }) => {
  const error = page.getByTestId('set-password-error-message');
  await expect(error).toBeVisible();
  await expect(error).not.toHaveText('');
});
