import { expect, Page } from '@playwright/test';
import * as Y from 'yjs';
import { Given, When, Then, UserSession } from '../fixtures/test';
import { apiGetBinary } from '../support/api-helpers';

const BACKEND_URL = process.env.BACKEND_URL || 'http://127.0.0.1:8000';
const HOCUSPOCUS_HEALTH_URL = 'http://localhost:1235';

function getSession(userSessions: Map<string, UserSession>, userName: string) {
  const session = userSessions.get(userName);
  if (!session) {
    throw new Error(`User ${userName} not found`);
  }
  return session;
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

async function backendDoc(teamSlug: string) {
  const response = await apiGetBinary(`${BACKEND_URL}/teams/${encodeURIComponent(teamSlug)}/ydoc`);
  return response;
}

async function flushTeamDocument(teamSlug: string, timeoutMs = 10_000, intervalMs = 500): Promise<void> {
  const docName = `team-${teamSlug}`;
  const flushUrl = `${HOCUSPOCUS_HEALTH_URL}/flush/${encodeURIComponent(docName)}`;

  console.log(`[phase3][diag] Flushing ${docName} to backend via ${flushUrl}`);

  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(flushUrl, { method: 'POST' });
      if (response.ok) {
        const body = await response.json();
        console.log(`[phase3][diag] Flush OK for ${docName}: ${body.bytes} bytes, ${body.entities} entities`);
        return;
      }

      console.log(`[phase3][diag] Flush returned ${response.status} for ${docName}`);
    } catch (error) {
      console.log(`[phase3][diag] Flush error for ${docName}: ${(error as Error).message}`);
    }

    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  console.warn(`[phase3][diag] Flush not confirmed within ${timeoutMs}ms for ${docName}`);
}

function decodeTitles(body: Buffer): string[] {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, new Uint8Array(body));
    const entitiesMap = doc.getMap('entities');
    const titles: string[] = [];
    entitiesMap.forEach((entity) => {
      const data = typeof (entity as { toJSON?: () => unknown })?.toJSON === 'function'
        ? (entity as { toJSON: () => unknown }).toJSON()
        : entity;
      const title = (data as { title?: string })?.title;
      if (title) {
        titles.push(title);
      }
    });
    return titles;
  } finally {
    doc.destroy();
  }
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

Then('they should see the team selector page', async ({ page }) => {
  await expect(page.getByTestId('team-selector')).toBeVisible();
});

Then('they should see a team name input', async ({ page }) => {
  await expect(page.getByTestId('team-name-input')).toBeVisible();
});

Given('a user is on the team selector page', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('team-selector')).toBeVisible();
});

When('they enter team name {string} and submit', async ({ page }, teamSlug: string) => {
  await page.getByTestId('team-name-input').fill(teamSlug);
  await page.getByTestId('team-join-button').click();
});

Then('the URL should contain {string}', async ({ page, userSessions }, expectedPath: string) => {
  const assertionPage = getActiveAssertionPage(page, userSessions);
  await expect(assertionPage).toHaveURL(new RegExp(expectedPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

Then('the Y.js room name should be {string} for {string}', async ({ userSessions }, roomName: string, userName: string) => {
  const session = getSession(userSessions, userName);
  await expect.poll(async () => {
    return await session.page.evaluate(() => {
      // @ts-expect-error - provider exposed on window for diagnostics
      const provider = window.yjsProvider;
      return provider?.configuration?.name ?? provider?.documentName ?? null;
    });
  }).toContain(roomName);
});

Then('the Y.js provider should connect to room {string}', async ({ page }, roomName: string) => {
  await expect.poll(async () => {
    return await page.evaluate(() => {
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

  await expect(first.page.locator('.react-flow__node').first()).toBeVisible();
  await expect(second.page.locator('.react-flow__node').first()).toBeVisible();
  await expect(first.page.locator('.react-flow__node').filter({ hasText: 'Luna Rivers' }).first()).toBeVisible();
  await expect(second.page.locator('.react-flow__node').filter({ hasText: 'Luna Rivers' }).first()).toBeVisible();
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

Then('{string} should still see node {string} with original title {string}', async ({ userSessions }, userName: string, _originalTitle: string, expectedTitle: string) => {
  const session = getSession(userSessions, userName);
  await expect(session.page.locator('.react-flow__node').filter({ hasText: expectedTitle }).first()).toBeVisible();
});

When('{string} navigates to the team selector', async ({ userSessions }, userName: string) => {
  const session = getSession(userSessions, userName);
  await session.page.goto('/');
});

When('{string} enters team name {string} and joins', async ({ userSessions }, userName: string, teamSlug: string) => {
  const session = getSession(userSessions, userName);
  await session.page.getByTestId('team-name-input').fill(teamSlug);
  await session.page.getByTestId('team-join-button').click();
});

Then('the backend should have a Y.Doc for team {string}', async ({ userSessions }, teamSlug: string) => {
  const effectiveTeamSlug = resolveEffectiveTeamSlug(userSessions, teamSlug);
  await flushTeamDocument(effectiveTeamSlug);

  await expect.poll(async () => {
    const response = await backendDoc(effectiveTeamSlug);
    return { status: response.status, bytes: response.body.byteLength };
  }, { timeout: 10000 }).toEqual(expect.objectContaining({ status: 200 }));
});

Then('the backend Y.Doc for team {string} should contain {string}', async ({ userSessions }, teamSlug: string, title: string) => {
  const effectiveTeamSlug = resolveEffectiveTeamSlug(userSessions, teamSlug);
  await flushTeamDocument(effectiveTeamSlug);

  await expect.poll(async () => {
    const response = await backendDoc(effectiveTeamSlug);
    if (response.status !== 200) {
      return [];
    }
    return decodeTitles(response.body);
  }, { timeout: 10000 }).toContain(title);
});

Then('the backend Y.Doc for team {string} should not contain {string}', async ({ userSessions }, teamSlug: string, title: string) => {
  const effectiveTeamSlug = resolveEffectiveTeamSlug(userSessions, teamSlug);
  await flushTeamDocument(effectiveTeamSlug);

  await expect.poll(async () => {
    const response = await backendDoc(effectiveTeamSlug);
    if (response.status !== 200) {
      return [];
    }
    return decodeTitles(response.body);
  }, { timeout: 10000 }).not.toContain(title);
});
