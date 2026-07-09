import { expect, Page } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import { getYjsConnectionState, waitForYjsReady } from '../support/yjs-helpers';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_PASSWORD,
  loginStage1IfNeeded,
} from '../support/auth-helpers';

const AUTH_TOKEN_KEY = 'kg.auth.token';
const AUTH_USERNAME_KEY = 'kg.auth.username';
const AUTH_TEAM_KEY = 'kg.auth.teamSlug';

const notedAuthTokens = new WeakMap<Page, string>();

function normalizeTeamSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-_]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function resolvePlaceholder(value: string): string {
  return value === '[empty]' ? '' : value;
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

async function getStorageSnapshot(page: Page) {
  return await page.evaluate(({ tokenKey, usernameKey, teamKey }) => ({
    token: window.sessionStorage.getItem(tokenKey),
    rememberedUsername: window.localStorage.getItem(usernameKey),
    rememberedTeamSlug: window.localStorage.getItem(teamKey),
  }), {
    tokenKey: AUTH_TOKEN_KEY,
    usernameKey: AUTH_USERNAME_KEY,
    teamKey: AUTH_TEAM_KEY,
  });
}

async function fillAndSubmitAuthForm(
  page: Page,
  displayName: string,
  teamName: string,
  options: { schemaName?: string } = {},
): Promise<void> {
  await loginStage1IfNeeded(page);
  await expect(page.getByTestId('auth-screen')).toBeVisible();
  await page.getByTestId('auth-name-input').fill(resolvePlaceholder(displayName));
  await page.getByTestId('auth-team-input').fill(resolvePlaceholder(teamName));

  // Optionally pick a schema. A brand-new team has no existing schema, so
  // leaving the default "Use existing team schema" option makes the backend
  // reject the login ("We could not verify your session"), the Y.js doc never
  // initialises and downstream readiness waits time out. Callers that create a
  // fresh team (e.g. the logged-in fixture) pass a concrete schema; the auth
  // scenarios that exercise the default/existing-team path pass nothing so
  // their behaviour is unchanged. Only select when the option is actually
  // present, mirroring GraphPage.authenticateIfNeeded.
  const { schemaName } = options;
  if (schemaName) {
    const schemaSelect = page.getByTestId('auth-schema-input');
    // The schema catalog loads asynchronously; wait for the requested option to
    // appear before selecting so a fresh-team login is not submitted without a
    // schema (which the backend rejects, leaving the form stuck on "Opening…").
    const option = schemaSelect.locator(`option[value="${schemaName}"]`);
    await option.waitFor({ state: 'attached', timeout: 15000 }).catch(() => undefined);
    const hasOption = await option
      .count()
      .then((count) => count > 0)
      .catch(() => false);
    if (hasOption) {
      await schemaSelect.selectOption(schemaName);
    }
  }

  await page.getByTestId('auth-submit-button').click();
}

async function decodeJwtPayload(page: Page): Promise<Record<string, unknown> | null> {
  return await page.evaluate((tokenKey) => {
    const token = window.sessionStorage.getItem(tokenKey);
    if (!token) {
      return null;
    }

    const payloadSegment = token.split('.')[1];
    if (!payloadSegment) {
      return null;
    }

    const normalized = payloadSegment.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    const json = atob(padded);
    return JSON.parse(json);
  }, AUTH_TOKEN_KEY);
}

Given('auth storage is cleared for the test browser', async ({ page }) => {
  await clearAuthStorage(page);
});

When('the user opens the root login page', async ({ page }) => {
  // The team-entry (Stage 2) auth screen now lives on the team route; the root
  // screen (`/`) shows the KB chooser. These scenarios exercise the team-entry
  // form, so open a team page to surface it. The team field on the form stays
  // editable so scenarios can still submit an arbitrary team name.
  await page.goto('/team/alpha');
});

When('the user opens the auth-gated team page {string}', async ({ page }, teamSlug: string) => {
  await page.goto(`/team/${encodeURIComponent(teamSlug)}`);
});

When('they submit the login form with display name {string} and team {string}', async ({ page }, displayName: string, teamName: string) => {
  const resolvedDisplayName = resolvePlaceholder(displayName);
  const resolvedTeamName = resolvePlaceholder(teamName);

  await fillAndSubmitAuthForm(page, displayName, teamName, {
    // For non-empty submissions, pick a concrete schema so fresh-team logins
    // are deterministic and do not depend on prior test-created team state.
    schemaName: resolvedDisplayName && resolvedTeamName ? 'music' : undefined,
  });
});

Given('the account is signed in as the bootstrap admin', async ({ page }) => {
  // Establish the Stage-1 user identity token so the team-entry screen is the
  // first thing the team scenarios encounter. Logs in via the real backend.
  await page.goto('/login');
  await page.getByTestId('login-email-input').fill(BOOTSTRAP_ADMIN_EMAIL);
  await page.getByTestId('login-password-input').fill(BOOTSTRAP_ADMIN_PASSWORD);
  await page.getByTestId('login-submit-button').click();
  await page.getByTestId('login-screen').waitFor({ state: 'hidden' }).catch(() => undefined);
});

Given('the login API will fail once with status {int}', async ({ page }, statusCode: number) => {
  // The team-entry screen posts to /auth/team-login (issue #82 renamed the old
  // single-stage /auth/login to /auth/team-login).
  await page.route('**/auth/team-login', async (route) => {
    await route.fulfill({
      status: statusCode,
      contentType: 'application/json',
      body: JSON.stringify({ detail: 'Injected login failure for BDD test' }),
    });
  }, { times: 1 });
});

Given('session storage contains an invalid JWT auth token', async ({ page }) => {
  await page.addInitScript(([tokenKey]) => {
    window.sessionStorage.setItem(tokenKey, 'invalid.jwt.token');
  }, [AUTH_TOKEN_KEY]);
});

Given('the user is logged in as {string} for team {string}', async ({ page }, displayName: string, teamName: string) => {
  await clearAuthStorage(page);
  // The team-entry (Stage 2) auth screen now lives on the team route (`/` shows
  // the KB chooser). Open the team page directly so the team-entry form appears.
  await page.goto(`/team/${encodeURIComponent(normalizeTeamSlug(teamName))}`);
  // This fixture must reach a *usable* graph (it waits for entities below), so it
  // may be creating a brand-new team room — select a seedable schema so the
  // backend accepts the login and the workspace seeds.
  await fillAndSubmitAuthForm(page, displayName, teamName, { schemaName: 'music' });
  await waitForYjsReady(page, { timeout: 15000, minEntities: 1 });
});

Given('I note the current JWT auth token', async ({ page }) => {
  const storage = await getStorageSnapshot(page);
  if (!storage.token) {
    throw new Error('No JWT auth token is present to note');
  }
  notedAuthTokens.set(page, storage.token);
});

When('they reload the page', async ({ page }) => {
  await page.reload({ waitUntil: 'domcontentloaded' });
});

When('they log out', async ({ page }) => {
  // Logout now lives in the identity panel: click your avatar to open the
  // logout popover, then confirm.
  const logoutAction = page.getByTestId('identity-logout-button');
  const logoutVisible = await logoutAction.isVisible().catch(() => false);

  if (!logoutVisible) {
    await page.getByTestId('identity-self').click();
    await expect(logoutAction).toBeVisible();
  }

  await logoutAction.click();
});

When('they open the team menu', async ({ page }) => {
  // The identity panel exposes the switcher via the knowledge base label.
  await page.getByTestId('identity-kb-name').click();
});

Then('the authentication dialog should be visible', async ({ page }) => {
  // Re-showing the auth dialog can require a full server round-trip. The
  // invalid-token scenario (@p4-6) must traverse startup-status → Y.js
  // WebSocket connect → backend /auth/verify rejection → onAuthFailure before
  // the AuthScreen re-renders, which legitimately exceeds Playwright's 5s
  // default under backend/TypeDB load. Give the dialog a generous ceiling;
  // it still resolves immediately when the screen is already present.
  await expect(page.getByTestId('auth-screen')).toBeVisible({ timeout: 15000 });
});

Then('the authentication dialog should not be visible', async ({ page }) => {
  await expect(page.getByTestId('auth-screen')).toHaveCount(0);
});

Then('the graph should be blocked', async ({ page }) => {
  await expect(page.locator('.react-flow__node')).toHaveCount(0);
});

Then('no collaborative connection should have started', async ({ page }) => {
  const state = await getYjsConnectionState(page);
  expect(state.providerPresent).toBe(false);
  expect(state.connected).toBe(false);
  expect(state.synced).toBe(false);
});

Then('the auth screen should show an inline error', async ({ page }) => {
  const errorMessage = page.getByTestId('auth-error-message');
  await expect(errorMessage).toBeVisible();
  await expect(errorMessage).not.toHaveText('');
});

Then('session storage should contain a JWT auth token', async ({ page }) => {
  const storage = await getStorageSnapshot(page);
  expect(storage.token).toBeTruthy();
  expect(storage.token?.split('.')).toHaveLength(3);
});

Then('session storage should still contain the same JWT auth token', async ({ page }) => {
  const expectedToken = notedAuthTokens.get(page);
  if (!expectedToken) {
    throw new Error('No JWT auth token was noted earlier in this scenario');
  }

  const storage = await getStorageSnapshot(page);
  expect(storage.token).toBe(expectedToken);
});

Then('session storage should not contain a JWT auth token', async ({ page }) => {
  const storage = await getStorageSnapshot(page);
  expect(storage.token).toBeNull();
});

Then('local storage should remember display name {string} and team slug {string}', async ({ page }, displayName: string, teamSlug: string) => {
  const storage = await getStorageSnapshot(page);
  expect(storage.rememberedUsername).toBe(displayName);
  expect(storage.rememberedTeamSlug).toBe(teamSlug);
});

Then('the JWT auth token should contain username {string} and team slug {string}', async ({ page }, displayName: string, teamSlug: string) => {
  const payload = await decodeJwtPayload(page);
  expect(payload).not.toBeNull();
  expect(payload?.username).toBe(displayName);
  expect(payload?.team_slug).toBe(teamSlug);
});

Then('the graph should become usable', async ({ page }) => {
  await waitForYjsReady(page, { timeout: 15000, minEntities: 1 });
  await expect(page.locator('.react-flow__node').first()).toBeVisible();
});

Then('Y.js should not be connected to the server', async ({ page }) => {
  const state = await getYjsConnectionState(page);
  expect(state.connected || state.synced).toBe(false);
});

Then('the login form should be prefilled with display name {string} and team {string}', async ({ page }, displayName: string, teamName: string) => {
  await expect(page.getByTestId('auth-name-input')).toHaveValue(displayName);
  await expect(page.getByTestId('auth-team-input')).toHaveValue(teamName);
});

Then('the URL should contain the normalized auth team path for {string}', async ({ page }, rawTeamName: string) => {
  const teamSlug = normalizeTeamSlug(rawTeamName);
  await expect(page).toHaveURL(new RegExp(`/team/${teamSlug.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')}$`));
});

Then('the team menu trigger should be visible', async ({ page }) => {
  // The integrated identity panel replaces the old team menu trigger.
  await expect(page.getByTestId('identity-panel')).toBeVisible();
});

Then('the identity panel should offer switching knowledge base', async ({ page }) => {
  await page.getByTestId('identity-kb-name').click();
  await expect(page.getByTestId('identity-switch-popover')).toBeVisible();
  // Close the popover so a subsequent avatar-click isn't intercepted.
  await page.keyboard.press('Escape');
});

Then('the identity panel should offer logging out', async ({ page }) => {
  await page.getByTestId('identity-self').click();
  await expect(page.getByTestId('identity-logout-button')).toBeVisible();
  await page.keyboard.press('Escape');
});
