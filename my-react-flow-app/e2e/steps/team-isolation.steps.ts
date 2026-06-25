import { expect, Page } from '@playwright/test';
import { Given, When, Then, UserSession } from '../fixtures/test';
import { apiGetStructuredGraph } from '../support/api-helpers';
import type { StructuredGraphPayload } from '../support/api-helpers';
import { logInfo } from '../support/logging';
import { waitForYjsConnection } from '../support/yjs-helpers';
import { SEED_MIN_ENTITY_COUNT, SEED_REPRESENTATIVE_TITLES } from '../support/seed-data';

const BACKEND_URL = process.env.BACKEND_URL || 'http://127.0.0.1:8000';
const HOCUSPOCUS_HEALTH_URL = 'http://localhost:1235';

const BOOTSTRAP_ADMIN_EMAIL = process.env.BOOTSTRAP_ADMIN_EMAIL || 'admin@example.com';
const BOOTSTRAP_ADMIN_PASSWORD = process.env.BOOTSTRAP_ADMIN_PASSWORD || 'change-me-admin';

function getSession(userSessions: Map<string, UserSession>, userName: string) {
  const session = userSessions.get(userName);
  if (!session) {
    throw new Error(`User ${userName} not found`);
  }
  return session;
}

/**
 * Issue #82: sign in as the bootstrap admin if the Stage-1 login screen gates
 * the page. No-op once authenticated.
 */
async function loginStage1IfNeeded(page: Page) {
  const loginScreen = page.getByTestId('login-screen');

  // Navigating to a protected route while logged out triggers a client-side
  // redirect to /login. Wait for the login screen, team-entry screen, or graph
  // canvas to settle so a mid-redirect check doesn't miss the login gate.
  await page
    .locator('[data-testid="login-screen"], [data-testid="auth-screen"], [data-testid="team-selector"], .react-flow')
    .first()
    .waitFor({ state: 'visible', timeout: 15000 })
    .catch(() => undefined);

  const visible = await loginScreen.isVisible().catch(() => false);
  if (!visible) {
    return;
  }
  await page.getByTestId('login-email-input').fill(BOOTSTRAP_ADMIN_EMAIL);
  await page.getByTestId('login-password-input').fill(BOOTSTRAP_ADMIN_PASSWORD);
  await page.getByTestId('login-submit-button').click();
  await loginScreen.waitFor({ state: 'hidden' }).catch(() => undefined);
}

async function expectRootEntryScreen(page: Page) {
  await page.waitForLoadState('domcontentloaded');
  await loginStage1IfNeeded(page);

  await expect.poll(async () => {
    const authVisible = await page.getByTestId('auth-screen').isVisible().catch(() => false);
    const legacyVisible = await page.getByTestId('team-selector').isVisible().catch(() => false);

    if (authVisible) {
      return 'auth';
    }

    if (legacyVisible) {
      return 'legacy';
    }

    return 'none';
  }, {
    timeout: 10000,
    message: `Root entry UI never appeared. Current URL: ${page.url()}`,
  }).not.toBe('none');
}

async function fillRootEntryForm(page: Page, teamSlug: string, displayName = 'Phase3 User') {
  await page.waitForLoadState('domcontentloaded');
  await loginStage1IfNeeded(page);

  let authVisible = await page.getByTestId('auth-screen').isVisible().catch(() => false);
  let authTeamInputVisible = await page.getByTestId('auth-team-input').isVisible().catch(() => false);
  let teamSelectorVisible = await page.getByTestId('team-name-input').isVisible().catch(() => false);
  let hasSessionToken = await page.evaluate(() => Boolean(window.sessionStorage.getItem('kg.auth.token')));

  logInfo(
    `[phase3][diag] fillRootEntryForm before submit ` +
    `url=${page.url()} authVisible=${authVisible} authTeamInputVisible=${authTeamInputVisible} ` +
    `teamSelectorVisible=${teamSelectorVisible} hasSessionToken=${hasSessionToken} ` +
    `displayName=${displayName} teamSlug=${teamSlug}`,
  );

  if (!authVisible && !teamSelectorVisible && hasSessionToken) {
    logInfo('[phase3][diag] fillRootEntryForm clearing session token to reach root entry UI');
    await page.evaluate(() => {
      window.sessionStorage.removeItem('kg.auth.token');
    });
    await page.goto('/');
    await expectRootEntryScreen(page);

    authVisible = await page.getByTestId('auth-screen').isVisible().catch(() => false);
    authTeamInputVisible = await page.getByTestId('auth-team-input').isVisible().catch(() => false);
    teamSelectorVisible = await page.getByTestId('team-name-input').isVisible().catch(() => false);
    hasSessionToken = await page.evaluate(() => Boolean(window.sessionStorage.getItem('kg.auth.token')));

    logInfo(
      `[phase3][diag] fillRootEntryForm after clearing session ` +
      `url=${page.url()} authVisible=${authVisible} authTeamInputVisible=${authTeamInputVisible} ` +
      `teamSelectorVisible=${teamSelectorVisible} hasSessionToken=${hasSessionToken}`,
    );
  }

  if (authVisible) {
    logInfo('[phase3][diag] fillRootEntryForm using auth-screen branch');
    await page.getByTestId('auth-name-input').fill(displayName);
    await page.getByTestId('auth-team-input').fill(teamSlug);

    // A schema must be selected when the team doesn't exist yet on a fresh DB,
    // otherwise the backend rejects the login with 400 "Schema selection is
    // required when creating a new team." and navigation never happens.
    const schemaInput = page.getByTestId('auth-schema-input');
    if (await schemaInput.isVisible().catch(() => false)) {
      await schemaInput.selectOption('music');
    }

    await page.getByTestId('auth-submit-button').click();
    logInfo(`[phase3][diag] fillRootEntryForm after auth submit url=${page.url()}`);
    return;
  }

  logInfo('[phase3][diag] fillRootEntryForm using legacy team-selector branch');
  await page.getByTestId('team-name-input').fill(teamSlug);
  await page.getByTestId('team-join-button').click();
  logInfo(`[phase3][diag] fillRootEntryForm after legacy submit url=${page.url()}`);
}

/**
 * Resolve the single page an unscoped (no named user) assertion should target.
 *
 * - 0 sessions: fall back to the bare fixture `page` (used by root-entry/team
 *   selector scenarios that never create a named session).
 * - 1 session: target that session's page.
 * - >1 sessions: AMBIGUOUS. Previously this silently returned the bare fixture
 *   `page` (which never navigated/authenticated), so multi-user URL/badge/room
 *   assertions checked the wrong page and could pass without verifying anything.
 *   Fail closed instead and direct the author to a per-user step variant.
 */
function getActiveAssertionPage(page: Page, userSessions: Map<string, UserSession>) {
  const sessions = Array.from(userSessions.values());
  if (sessions.length === 0) {
    return page;
  }
  if (sessions.length === 1) {
    return sessions[0].page;
  }
  throw new Error(
    `Ambiguous assertion target: ${sessions.length} user sessions are active ` +
    `(${Array.from(userSessions.keys()).join(', ')}). Use a per-user step variant ` +
    `("... for {string}") so the assertion targets a specific user's page.`,
  );
}

function resolveEffectiveTeamSlug(
  userSessions: Map<string, UserSession>,
  requestedTeamSlug: string,
) {
  for (const session of Array.from(userSessions.values())) {
    if (session.teamSlug === requestedTeamSlug || session.teamSlug.startsWith(`${requestedTeamSlug}-`)) {
      return session.teamSlug;
    }
  }

  return requestedTeamSlug;
}

async function backendGraph(teamSlug: string) {
  const response = await apiGetStructuredGraph(BACKEND_URL, teamSlug);
  return response;
}

async function flushTeamDocument(teamSlug: string, timeoutMs = 10_000, intervalMs = 500): Promise<void> {
  const docName = `team-${teamSlug}`;
  const flushUrl = `${HOCUSPOCUS_HEALTH_URL}/flush/${encodeURIComponent(docName)}`;

  logInfo(`[phase3][diag] Flushing ${docName} to backend via ${flushUrl}`);

  const start = Date.now();
  let lastError = 'unknown error';
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(flushUrl, { method: 'POST' });
      if (response.ok) {
        const body = await response.json();
        logInfo(`[phase3][diag] Flush OK for ${docName}: ${body.bytes} bytes, ${body.entities} entities`);
        return;
      }

      lastError = `HTTP ${response.status}: ${await response.text().catch(() => '')}`;
      logInfo(`[phase3][diag] Flush returned ${response.status} for ${docName}`);
    } catch (error) {
      lastError = (error as Error).message;
      logInfo(`[phase3][diag] Flush error for ${docName}: ${lastError}`);
    }

    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  // Fail closed: if the flush never confirmed, downstream isolation assertions
  // would otherwise read stale/un-flushed backend data and pass spuriously.
  throw new Error(`Flush not confirmed within ${timeoutMs}ms for ${docName}: ${lastError}`);
}

function decodeTitles(graph: StructuredGraphPayload): string[] {
  return graph.concepts
    .map((concept) => {
      const label = (concept as { label?: unknown }).label;
      if (typeof label === 'string') {
        return label;
      }

      const legacyTitle = (concept as { title?: unknown }).title;
      return typeof legacyTitle === 'string' ? legacyTitle : null;
    })
    .filter((title): title is string => Boolean(title));
}

Given('{string} is viewing team {string} knowledge graph', async ({ createUserSession }, userName: string, teamSlug: string) => {
  await createUserSession(userName, teamSlug);
});

When('{string} creates an entity titled {string}', async ({ userSessions }, userName: string, title: string) => {
  const session = getSession(userSessions, userName);
  const docName = `team-${session.teamSlug}`;
  const mutateUrl = `${HOCUSPOCUS_HEALTH_URL}/mutate/${encodeURIComponent(docName)}`;

  const response = await fetch(mutateUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'create', title }),
  });

  if (!response.ok) {
    throw new Error(`Server-side create failed: ${response.status} ${await response.text()}`);
  }
});

When('a user navigates to the root URL', async ({ page }) => {
  await page.goto('/');
});

Then('they should see the root entry screen', async ({ page }) => {
  await expectRootEntryScreen(page);
});

Then('they should see a team name input', async ({ page }) => {
  const authInput = page.getByTestId('auth-team-input');
  if (await authInput.isVisible().catch(() => false)) {
    await expect(authInput).toBeVisible();
    return;
  }

  await expect(page.getByTestId('team-name-input')).toBeVisible();
});

Given('a user is on the team selector page', async ({ page }) => {
  await page.goto('/');
  await expectRootEntryScreen(page);
});

When('they complete the entry form for team {string}', async ({ page }, teamSlug: string) => {
  await fillRootEntryForm(page, teamSlug);
});

Then('the URL should contain {string}', async ({ page, userSessions }, expectedPath: string) => {
  const assertionPage = getActiveAssertionPage(page, userSessions);
  await expect(assertionPage).toHaveURL(new RegExp(expectedPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

Then('the Y.js room name should contain {string} for {string}', async ({ userSessions }, roomName: string, userName: string) => {
  const session = getSession(userSessions, userName);
  await waitForYjsConnection(session.page, 15000);
  await expect.poll(async () => {
    return await session.page.evaluate(() => {
      // @ts-expect-error - provider exposed on window for diagnostics
      const provider = window.yjsProvider;
      return provider?.configuration?.name ?? provider?.documentName ?? null;
    });
  }).toContain(roomName);
});

Then('the Y.js provider should connect to a room containing {string}', async ({ page, userSessions }, roomName: string) => {
  const assertionPage = getActiveAssertionPage(page, userSessions);
  await waitForYjsConnection(assertionPage, 15000);
  await expect.poll(async () => {
    return await assertionPage.evaluate(() => {
      // @ts-expect-error - provider exposed on window for diagnostics
      const provider = window.yjsProvider;
      return provider?.configuration?.name ?? provider?.documentName ?? null;
    });
  }).toContain(roomName);
});

Then('the UI should display team name {string}', async ({ page, userSessions }, teamSlug: string) => {
  const assertionPage = getActiveAssertionPage(page, userSessions);
  await expect(assertionPage.getByTestId('team-badge')).toContainText(teamSlug);
});

Then('{string} and {string} should both see the seed data nodes', async ({ userSessions }, firstUser: string, secondUser: string) => {
  const first = getSession(userSessions, firstUser);
  const second = getSession(userSessions, secondUser);

  for (const session of [first, second]) {
    // Verify a meaningful number of nodes loaded (see SEED_TOTAL_ENTITY_COUNT).
    const nodeCount = await session.page.locator('.react-flow__node').count();
    expect(nodeCount).toBeGreaterThanOrEqual(SEED_MIN_ENTITY_COUNT);

    // Verify representative seed titles (artist/album/genre) are visible.
    for (const title of SEED_REPRESENTATIVE_TITLES) {
      await expect(
        session.page.locator('.react-flow__node').filter({ hasText: title }).first()
      ).toBeVisible();
    }
  }
});

Then('{string} and {string} are on different Y.js rooms', async ({ userSessions }, firstUser: string, secondUser: string) => {
  const first = getSession(userSessions, firstUser);
  const second = getSession(userSessions, secondUser);

  // Wait for both providers to actually connect first. Without this the rooms
  // could both read back as null, and a null-vs-null comparison would still
  // satisfy `.not.toBe(...)`, masking a broken isolation guarantee.
  await Promise.all([
    waitForYjsConnection(first.page, 15000),
    waitForYjsConnection(second.page, 15000),
  ]);

  const readRoom = (page: Page) =>
    page.evaluate(() => {
      // @ts-expect-error - provider exposed on window for diagnostics
      const provider = window.yjsProvider;
      return provider?.configuration?.name ?? provider?.documentName ?? null;
    });

  await expect.poll(async () => {
    const [firstRoom, secondRoom] = await Promise.all([readRoom(first.page), readRoom(second.page)]);
    return {
      bothPresent: Boolean(firstRoom) && Boolean(secondRoom),
      distinct: firstRoom !== secondRoom,
    };
  }, {
    timeout: 15000,
    message: `Expected both users to be connected to distinct, non-null Y.js rooms`,
  }).toEqual({ bothPresent: true, distinct: true });
});

Then('{string} should see node {string} in the graph', async ({ userSessions }, userName: string, title: string) => {
  const session = getSession(userSessions, userName);
  await expect(session.page.locator('.react-flow__node').filter({ hasText: title }).first()).toBeVisible();
});

Then('{string} should see node {string} in the graph within {int} seconds', async ({ userSessions }, userName: string, title: string, seconds: number) => {
  const session = getSession(userSessions, userName);
  await expect(session.page.locator('.react-flow__node').filter({ hasText: title }).first()).toBeVisible({ timeout: seconds * 1000 });
});

Then('{string} should not see node {string} in the graph', async ({ userSessions }, userName: string, title: string) => {
  const session = getSession(userSessions, userName);
  await expect(session.page.locator('.react-flow__node').filter({ hasText: title })).toHaveCount(0);
});

Then('{string} should still see node {string} with original title {string}', async ({ userSessions }, userName: string, nodeIdentifier: string, originalTitle: string) => {
  const session = getSession(userSessions, userName);

  logInfo(
    `[phase3][diag] verifying isolated node title continuity ` +
    `user=${userName} nodeIdentifier=${nodeIdentifier} originalTitle=${originalTitle}`,
  );

  // Assert the node retaining its original title is actually present (exactly
  // once) and visible for this user. The previous `expect(nodeIdentifier).toBe(
  // originalTitle)` compared the same step literal twice and could never fail.
  const originalTitleNode = session.page
    .locator('.react-flow__node')
    .filter({ hasText: originalTitle });
  await expect(originalTitleNode).toHaveCount(1);
  await expect(originalTitleNode).toBeVisible();
});

When('{string} navigates to the team selector', async ({ userSessions }, userName: string) => {
  const session = getSession(userSessions, userName);
  await session.page.goto('/');
});

When('{string} completes the entry form for team {string}', async ({ userSessions }, userName: string, teamSlug: string) => {
  const session = getSession(userSessions, userName);
  await fillRootEntryForm(session.page, teamSlug, userName);
});

Then('the backend should have a Y.Doc for team {string}', async ({ userSessions }, teamSlug: string) => {
  const effectiveTeamSlug = resolveEffectiveTeamSlug(userSessions, teamSlug);
  await flushTeamDocument(effectiveTeamSlug);

  await expect.poll(async () => {
    const response = await backendGraph(effectiveTeamSlug);
    return {
      status: response.status,
      conceptCount: response.json.concepts.length,
      arrowCount: response.json.arrows.length,
    };
  }, { timeout: 10000 }).toEqual(expect.objectContaining({ status: 200 }));
});

Then('the backend Y.Doc for team {string} should contain {string}', async ({ userSessions }, teamSlug: string, title: string) => {
  const effectiveTeamSlug = resolveEffectiveTeamSlug(userSessions, teamSlug);
  await flushTeamDocument(effectiveTeamSlug);

  await expect.poll(async () => {
    const response = await backendGraph(effectiveTeamSlug);
    // Fail closed: surface the backend status so a non-200 fetch can never
    // satisfy the positive containment check by returning an empty list.
    expect(response.status, `Backend graph fetch for team ${effectiveTeamSlug} must succeed`).toBe(200);
    return decodeTitles(response.json);
  }, { timeout: 10000 }).toContain(title);
});

Then('the backend Y.Doc for team {string} should not contain {string}', async ({ userSessions }, teamSlug: string, title: string) => {
  const effectiveTeamSlug = resolveEffectiveTeamSlug(userSessions, teamSlug);
  await flushTeamDocument(effectiveTeamSlug);

  await expect.poll(async () => {
    const response = await backendGraph(effectiveTeamSlug);
    // Fail closed: a failed fetch must not satisfy this negative-isolation
    // assertion. Assert the precondition (200) holds before checking absence.
    expect(response.status, `Backend graph fetch for team ${effectiveTeamSlug} must succeed`).toBe(200);
    return decodeTitles(response.json);
  }, { timeout: 10000 }).not.toContain(title);
});
