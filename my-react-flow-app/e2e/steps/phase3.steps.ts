import { expect, Page } from '@playwright/test';
import { Given, When, Then, UserSession } from '../fixtures/test';
import { apiGetStructuredGraph } from '../support/api-helpers';
import type { StructuredGraphPayload } from '../support/api-helpers';
import { logInfo, logWarn } from '../support/logging';
import { waitForYjsConnection } from '../support/yjs-helpers';

const BACKEND_URL = process.env.BACKEND_URL || 'http://127.0.0.1:8000';
const HOCUSPOCUS_HEALTH_URL = 'http://localhost:1235';

function getSession(userSessions: Map<string, UserSession>, userName: string) {
  const session = userSessions.get(userName);
  if (!session) {
    throw new Error(`User ${userName} not found`);
  }
  return session;
}

async function expectRootEntryScreen(page: Page) {
  await page.waitForLoadState('domcontentloaded');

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

function getActiveAssertionPage(page: Page, userSessions: Map<string, UserSession>) {
  const sessions = Array.from(userSessions.values());
  if (sessions.length === 1) {
    return sessions[0].page;
  }
  return page;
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
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(flushUrl, { method: 'POST' });
      if (response.ok) {
        const body = await response.json();
        logInfo(`[phase3][diag] Flush OK for ${docName}: ${body.bytes} bytes, ${body.entities} entities`);
        return;
      }

      logInfo(`[phase3][diag] Flush returned ${response.status} for ${docName}`);
    } catch (error) {
      logInfo(`[phase3][diag] Flush error for ${docName}: ${(error as Error).message}`);
    }

    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  logWarn(`[phase3][diag] Flush not confirmed within ${timeoutMs}ms for ${docName}`);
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

  // Representative seed entity titles across different types
  const representativeTitles = ['Luna Rivers', 'Midnight Dreams', 'Rock'];

  for (const session of [first, second]) {
    // Verify a meaningful number of nodes loaded (seed has 34 entities)
    const nodeCount = await session.page.locator('.react-flow__node').count();
    expect(nodeCount).toBeGreaterThanOrEqual(10);

    // Verify representative titles are visible
    for (const title of representativeTitles) {
      await expect(
        session.page.locator('.react-flow__node').filter({ hasText: title }).first()
      ).toBeVisible();
    }
  }
});

Then('{string} and {string} are on different Y.js rooms', async ({ userSessions }, firstUser: string, secondUser: string) => {
  const first = getSession(userSessions, firstUser);
  const second = getSession(userSessions, secondUser);

  const [firstRoom, secondRoom] = await Promise.all([
    first.page.evaluate(() => {
      // @ts-expect-error - provider exposed on window for diagnostics
      const provider = window.yjsProvider;
      return provider?.configuration?.name ?? provider?.documentName ?? null;
    }),
    second.page.evaluate(() => {
      // @ts-expect-error - provider exposed on window for diagnostics
      const provider = window.yjsProvider;
      return provider?.configuration?.name ?? provider?.documentName ?? null;
    }),
  ]);

  expect(firstRoom).not.toBeNull();
  expect(secondRoom).not.toBeNull();
  expect(firstRoom).not.toBe(secondRoom);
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

  expect(
    nodeIdentifier,
    `Cross-team node identity is title-based in this step, so ` +
    `node "${nodeIdentifier}" must still retain original title "${originalTitle}" for ${userName}`,
  ).toBe(originalTitle);

  await expect(
    session.page.locator('.react-flow__node').filter({ hasText: originalTitle }).first(),
  ).toBeVisible();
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
    if (response.status !== 200) {
      return [];
    }
    return decodeTitles(response.json);
  }, { timeout: 10000 }).toContain(title);
});

Then('the backend Y.Doc for team {string} should not contain {string}', async ({ userSessions }, teamSlug: string, title: string) => {
  const effectiveTeamSlug = resolveEffectiveTeamSlug(userSessions, teamSlug);
  await flushTeamDocument(effectiveTeamSlug);

  await expect.poll(async () => {
    const response = await backendGraph(effectiveTeamSlug);
    if (response.status !== 200) {
      return [];
    }
    return decodeTitles(response.json);
  }, { timeout: 10000 }).not.toContain(title);
});
