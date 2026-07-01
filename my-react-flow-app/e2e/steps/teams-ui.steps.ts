import { expect } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_PASSWORD,
  submitLoginForm,
} from './user-authentication.steps';

/**
 * UI-driven step definitions for the teams management screen (issue #43).
 *
 * These reuse the API-level Background Givens from teams.steps.ts (registry
 * reset, registered users, "owns a team") and add UI interactions on the /teams
 * screen. Distinct phrasings ("through the UI", "in the UI") avoid colliding
 * with the API steps, which share the global playwright-bdd step registry.
 *
 * Testids come from src/pages/TeamsPage.jsx.
 */

const passwordByEmail = new Map<string, string>([
  ['carol@example.com', 'carol-pass-123'],
]);

async function signInUi(page: any, email: string, password: string): Promise<void> {
  await page.goto('/login');
  await submitLoginForm(page, email, password);
  await expect(page.getByTestId('login-screen')).toHaveCount(0);
}

// ── Sign-in + navigation ─────────────────────────────────────────

Given('the team browser auth storage is cleared', async ({ page }) => {
  if (page.url() === 'about:blank') {
    await page.goto('/');
  }
  await page.evaluate(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
  });
});

Given('{string} signs in through the UI', async ({ page }, email: string) => {
  const password = passwordByEmail.get(email) || 'carol-pass-123';
  await signInUi(page, email, password);
});

Given('the bootstrap admin signs in through the UI', async ({ page }) => {
  await signInUi(page, BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD);
});

When('she opens the teams screen', async ({ page }) => {
  await page.goto('/teams');
  await expect(page.getByTestId('teams-screen')).toBeVisible({ timeout: 15000 });
});

When('the admin opens the teams screen', async ({ page }) => {
  await page.goto('/teams');
  await expect(page.getByTestId('teams-screen')).toBeVisible({ timeout: 15000 });
});

// ── Create / rename / delete ─────────────────────────────────────

async function createTeamUi(page: any, name: string): Promise<void> {
  await page.getByTestId('teams-create-button').click();
  await expect(page.getByTestId('teams-create-dialog')).toBeVisible();
  await page.getByTestId('teams-create-name-input').fill(name);
  await page.getByTestId('teams-create-submit').click();
  await expect(page.getByTestId(`teams-team-${name}`)).toBeVisible({ timeout: 15000 });
}

When('she creates a team named {string} through the UI', async ({ page }, name: string) => {
  await createTeamUi(page, name);
});

When('the admin creates a team named {string} through the UI', async ({ page }, name: string) => {
  await createTeamUi(page, name);
});

When('she selects the team {string} in the UI', async ({ page }, name: string) => {
  await page.reload();
  await expect(page.getByTestId('teams-screen')).toBeVisible({ timeout: 15000 });
  await page.getByTestId(`teams-select-${name}`).click();
  await expect(page.getByTestId('team-detail-name')).toHaveText(name);
});

When(
  'the admin renames the selected team to {string} through the UI',
  async ({ page }, newName: string) => {
    const input = page.getByTestId('team-rename-input');
    await input.fill(newName);
    await page.getByTestId('team-rename-submit').click();
    await expect(page.getByTestId('team-detail-name')).toHaveText(newName, { timeout: 15000 });
  },
);

When('the admin deletes the selected team through the UI', async ({ page }) => {
  await page.getByTestId('team-delete-button').click();
  await expect(page.getByTestId('team-delete-dialog')).toBeVisible();
  await page.getByTestId('team-delete-confirm').click();
  await expect(page.getByTestId('team-delete-dialog')).toHaveCount(0);
});

// ── Invitations ──────────────────────────────────────────────────

When(
  'she invites {string} to the selected team through the UI',
  async ({ page }, email: string) => {
    await page.getByTestId('team-invite-email-input').fill(email);
    await page.getByTestId('team-invite-submit').click();
    await expect(page.getByTestId(`team-invitation-${email}`)).toBeVisible({ timeout: 15000 });
  },
);

When(
  'she revokes the invitation for {string} through the UI',
  async ({ page }, email: string) => {
    await page.getByTestId(`team-revoke-invitation-${email}`).click();
    await expect(page.getByTestId(`team-invitation-${email}`)).toHaveCount(0, { timeout: 15000 });
  },
);

// ── Assertions ───────────────────────────────────────────────────

Then('the teams list should include {string}', async ({ page }, name: string) => {
  await expect(page.getByTestId(`teams-team-${name}`)).toBeVisible({ timeout: 15000 });
});

Then('the teams list should not include {string}', async ({ page }, name: string) => {
  await expect(page.getByTestId(`teams-team-${name}`)).toHaveCount(0, { timeout: 15000 });
});

Then('the team detail should show {string}', async ({ page }, name: string) => {
  await expect(page.getByTestId('team-detail-name')).toHaveText(name);
});

Then('the team detail should list herself as an owner', async ({ page }) => {
  // The signed-in user appears as "You"; assert at least one Owner badge is in
  // the members list and the "You" row carries it.
  const youRow = page.getByTestId('team-members-list').getByText('You', { exact: true });
  await expect(youRow).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId('team-members-list').getByText('Owner').first()).toBeVisible();
});

Then('the invitations list should show {string} as pending', async ({ page }, email: string) => {
  const row = page.getByTestId(`team-invitation-${email}`);
  await expect(row).toBeVisible({ timeout: 15000 });
  await expect(row.getByText('Pending')).toBeVisible();
});

Then('the invitations list should not show {string}', async ({ page }, email: string) => {
  await expect(page.getByTestId(`team-invitation-${email}`)).toHaveCount(0, { timeout: 15000 });
});
