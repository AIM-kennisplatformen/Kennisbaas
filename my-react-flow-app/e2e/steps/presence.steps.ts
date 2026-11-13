import { expect, Page } from '@playwright/test';
import { Given, When, Then, UserSession } from '../fixtures/test';
import {
  getAwarenessUserCount,
  waitForAwarenessUser,
  waitForAwarenessUserCount,
  waitForYjsConnection,
} from '../support/yjs-helpers';

const notedPresenceColors = new WeakMap<Page, Map<string, string>>();

function getSession(userSessions: Map<string, UserSession>, userName: string): UserSession {
  const session = userSessions.get(userName);
  if (!session) {
    throw new Error(`User ${userName} not found`);
  }
  return session;
}

function escapeCssAttributeValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function getPresenceBar(page: Page) {
  return page.getByTestId('presence-bar');
}

function getPresenceAvatars(page: Page) {
  return page.locator('[data-testid="presence-avatar"]');
}

function getPresenceAvatarByUsername(page: Page, username: string) {
  const escapedUsername = escapeCssAttributeValue(username);
  return page.locator(`[data-testid="presence-avatar"][data-username="${escapedUsername}"]`);
}

function getPresenceOverflow(page: Page) {
  return page.getByTestId('presence-overflow');
}


async function waitForPresenceBar(page: Page, timeout = 15000): Promise<void> {
  await page.waitForSelector('[data-testid="presence-bar"]', { state: 'visible', timeout });
}


async function expectPresenceAvatarCount(page: Page, count: number, timeout = 15000): Promise<void> {
  // Always wait for the presence bar first, including when asserting 0 avatars.
  // Otherwise a count of 0 could be satisfied simply because the presence UI
  // never loaded, hiding a broken presence feature.
  await waitForPresenceBar(page, timeout);

  await expect.poll(
    async () => await getPresenceAvatars(page).count(),
    {
      timeout,
      intervals: [250, 500, 1000, 2000],
    }
  ).toBe(count);
}

async function getPresenceAvatarColor(
  page: Page,
  username: string,
): Promise<{ declared: string; computed: string; supported: boolean }> {
  const avatar = getPresenceAvatarByUsername(page, username);
  await expect(avatar).toBeVisible();
  return avatar.evaluate((element) => {
    const declared = element.getAttribute('data-color') ?? '';
    return {
      declared,
      computed: getComputedStyle(element).backgroundColor,
      supported: CSS.supports('color', declared),
    };
  });
}

async function getPresenceAvatarInitials(page: Page, username: string): Promise<string> {
  const avatar = getPresenceAvatarByUsername(page, username);
  await expect(avatar).toBeVisible();
  return (await avatar.innerText()).trim();
}

Given('all connected users have synchronized presence awareness', async ({ userSessions }) => {
  const sessions = Array.from(userSessions.values());
  expect(sessions.length).toBeGreaterThan(0);

  for (const session of sessions) {
    await waitForYjsConnection(session.page, 15000);
  }

  for (const session of sessions) {
    await waitForAwarenessUserCount(session.page, sessions.length, 30000);
  }
});

Given(
  'these users sign in and view knowledgebase {string} as team {string}:',
  async (
    { createUserSession },
    knowledgebaseName: string,
    teamName: string,
    dataTable: { raw(): string[][] },
  ) => {
    for (const [email, name] of dataTable.raw().slice(1)) {
      await createUserSession(name, {
        existing: { email, knowledgebaseName, teamName },
      });
    }
  },
);

When('{string} closes their browser tab', async ({ userSessions }, userName: string) => {
  const session = getSession(userSessions, userName);
  await session.page.close();
  await session.context.close();
  if (session.browser) {
    await session.browser.close();
  }
  userSessions.delete(userName);
});

When(
  '{string} signs in again as {string} and reopens knowledgebase {string} as team {string}',
  async (
    { createUserSession },
    userName: string,
    email: string,
    knowledgebaseName: string,
    teamName: string,
  ) => {
    await createUserSession(userName, {
      existing: { email, knowledgebaseName, teamName },
      viaUi: true,
      replaceExisting: true,
    });
  },
);

When('{string} hovers over the presence avatar for {string}', async ({ userSessions }, actingUser: string, targetUser: string) => {
  const session = getSession(userSessions, actingUser);
  await waitForPresenceBar(session.page, 15000);
  await waitForAwarenessUser(session.page, targetUser, 15000);
  await getPresenceAvatarByUsername(session.page, targetUser).hover();
});

Then('{string} should see the presence bar', async ({ userSessions }, userName: string) => {
  const session = getSession(userSessions, userName);
  await waitForYjsConnection(session.page, 15000);
  await waitForPresenceBar(session.page, 15000);
});

Then('the Y.js provider should connect to room {string}', async ({ page }, roomName: string) => {
  await waitForYjsConnection(page, 15000);
  await expect.poll(async () => {
    return await page.evaluate(() => {
      // @ts-expect-error - provider exposed on window for diagnostics
      const provider = window.yjsProvider;
      return provider?.configuration?.name ?? provider?.documentName ?? null;
    });
  }).toBe(roomName);
});

When(
  '{string} opens the signed-in knowledgebase chooser through the UI',
  async ({ userSessions }, userName: string) => {
    const page = getSession(userSessions, userName).page;
    await page.goto('/?panel=choose');
    await expect(page.getByTestId('kb-team-chooser')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('kb-team-chooser-loading')).toHaveCount(0, { timeout: 15_000 });
  },
);

Then('{string} should have no selected knowledgebase', async ({ userSessions }, userName: string) => {
  const page = getSession(userSessions, userName).page;
  await expect(page.getByTestId('kb-team-chooser')).toBeVisible();
  const selectedEntry = await page.evaluate(() => window.sessionStorage.getItem('kg.kb.currentEntry'));
  expect(selectedEntry).toBeNull();
});

Then('{string} should have no Y.js provider', async ({ userSessions }, userName: string) => {
  const page = getSession(userSessions, userName).page;
  await expect(page.getByTestId('kb-team-chooser')).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(window.yjsProvider)), {
    timeout: 1_000,
    intervals: [100, 200, 300],
  }).toBe(false);
});

Then('{string} should have no Y.Doc', async ({ userSessions }, userName: string) => {
  const page = getSession(userSessions, userName).page;
  await expect(page.getByTestId('kb-team-chooser')).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(window.ydoc)), {
    timeout: 1_000,
    intervals: [100, 200, 300],
  }).toBe(false);
});

Then('{string} should see no presence avatars', async ({ userSessions }, userName: string) => {
  const page = getSession(userSessions, userName).page;
  await expect(page.getByTestId('kb-team-chooser')).toBeVisible();
  await expect(getPresenceAvatars(page)).toHaveCount(0);
});

Then('the presence bar should be hidden or empty', async ({ page }) => {
  const presenceBar = getPresenceBar(page);
  const count = await presenceBar.count();

  if (count === 0) {
    return;
  }

  const isVisible = await presenceBar.isVisible().catch(() => false);
  if (!isVisible) {
    return;
  }

  await expect(getPresenceAvatars(page)).toHaveCount(0);
});

Then('{string} should see awareness user {string} within {int} seconds', async ({ userSessions }, userName: string, observedUser: string, seconds: number) => {
  const session = getSession(userSessions, userName);
  const awarenessUser = await waitForAwarenessUser(session.page, observedUser, seconds * 1000);
  expect(awarenessUser.name).toBe(observedUser);
});

Then('{string} should see {int} awareness users', async ({ userSessions }, userName: string, count: number) => {
  const session = getSession(userSessions, userName);
  await waitForAwarenessUserCount(session.page, count, 15000);
  expect(await getAwarenessUserCount(session.page)).toBe(count);
});

Then('{string} should see {int} awareness users within {int} seconds', async ({ userSessions }, userName: string, count: number, seconds: number) => {
  const session = getSession(userSessions, userName);
  await waitForAwarenessUserCount(session.page, count, seconds * 1000);
  expect(await getAwarenessUserCount(session.page)).toBe(count);
});

Then('{string} should see {int} presence avatars', async ({ userSessions }, userName: string, count: number) => {
  const session = getSession(userSessions, userName);
  await expectPresenceAvatarCount(session.page, count, 15000);
});

Then('{string} should see {int} presence avatars within {int} seconds', async ({ userSessions }, userName: string, count: number, seconds: number) => {
  const session = getSession(userSessions, userName);
  await expectPresenceAvatarCount(session.page, count, seconds * 1000);
});

Then('{string} should see presence avatar for {string}', async ({ userSessions }, userName: string, observedUser: string) => {
  const session = getSession(userSessions, userName);
  await waitForAwarenessUser(session.page, observedUser, 15000);
  await expect(getPresenceAvatarByUsername(session.page, observedUser)).toBeVisible();
});

Then('{string} should not see presence avatar for {string}', async ({ userSessions }, userName: string, observedUser: string) => {
  const session = getSession(userSessions, userName);
  // Fail closed: confirm the presence UI is actually loaded before asserting the
  // observed user's avatar is absent, so this can't pass before sync settles.
  await waitForPresenceBar(session.page, 15000);
  await expect.poll(
    async () => await getPresenceAvatarByUsername(session.page, observedUser).count(),
    {
      timeout: 15000,
      intervals: [250, 500, 1000, 2000],
    },
  ).toBe(0);
});

Then('{string} should see initials {string} for presence avatar {string}', async ({ userSessions }, userName: string, expectedInitials: string, observedUser: string) => {
  const session = getSession(userSessions, userName);
  expect(await getPresenceAvatarInitials(session.page, observedUser)).toBe(expectedInitials);
});

Then('{string} should see a color on presence avatar {string}', async ({ userSessions }, userName: string, observedUser: string) => {
  const session = getSession(userSessions, userName);
  const color = await getPresenceAvatarColor(session.page, observedUser);
  expect(color.supported).toBe(true);
  expect(color.computed).not.toBe('rgba(0, 0, 0, 0)');
  expect(color.computed).not.toBe('transparent');
});

Then('{string} should see the same color for {string} as {string}', async ({ userSessions }, viewer: string, observedUser: string, otherViewer: string) => {
  const firstColor = await getPresenceAvatarColor(getSession(userSessions, viewer).page, observedUser);
  const secondColor = await getPresenceAvatarColor(getSession(userSessions, otherViewer).page, observedUser);
  expect(firstColor.supported).toBe(true);
  expect(secondColor.supported).toBe(true);
  expect(firstColor.computed).toBe(secondColor.computed);
});

When('{string} notes the presence colors', async ({ userSessions }, userName: string) => {
  const { page } = getSession(userSessions, userName);
  const colors = new Map<string, string>();
  for (const name of userSessions.keys()) {
    colors.set(name, (await getPresenceAvatarColor(page, name)).computed);
  }
  notedPresenceColors.set(page, colors);
});

Then('{string} sees the noted presence colors', async ({ userSessions }, userName: string) => {
  const { page } = getSession(userSessions, userName);
  const colors = notedPresenceColors.get(page);
  if (!colors) throw new Error('Presence colors have not been noted');
  for (const [name, color] of colors) {
    await expect.poll(async () => (await getPresenceAvatarColor(page, name)).computed).toBe(color);
  }
});

Then('{string} should see at most {int} presence avatars', async ({ userSessions }, userName: string, maxCount: number) => {
  const session = getSession(userSessions, userName);
  await waitForYjsConnection(session.page, 30000);
  await waitForAwarenessUserCount(session.page, userSessions.size, 30000);
  await waitForPresenceBar(session.page, 30000);
  // Own presence must render before the upper-bound assertion can pass.
  await expect(getPresenceAvatarByUsername(session.page, userName)).toBeVisible({ timeout: 30000 });
  await expect.poll(() => getPresenceAvatars(session.page).count(), { timeout: 30000 })
    .toBeLessThanOrEqual(maxCount);
});

Then('{string} should see presence overflow indicator {string}', async ({ userSessions }, userName: string, overflowText: string) => {
  const session = getSession(userSessions, userName);
  const overflow = getPresenceOverflow(session.page);
  await expect(overflow).toBeVisible();
  await expect(overflow).toHaveText(overflowText);
});

Then('{string} should see a tooltip with full username {string}', async ({ userSessions }, userName: string, fullUsername: string) => {
  const session = getSession(userSessions, userName);
  const tooltip = session.page.getByRole('tooltip');
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText(fullUsername);
});

Then(
  'the knowledgebase label, team label, and presence bar should be aligned at the top right',
  async ({ userSessions }) => {
    expect(userSessions.size, 'alignment assertion requires exactly one named session').toBe(1);
    const page = Array.from(userSessions.values())[0].page;
    await waitForPresenceBar(page, 15_000);

    const [panelBox, knowledgebaseBox, teamBox, presenceBox] = await Promise.all([
      page.getByTestId('identity-panel').boundingBox(),
      page.getByTestId('identity-kb-name').boundingBox(),
      page.getByTestId('identity-team-name').boundingBox(),
      page.getByTestId('presence-bar').boundingBox(),
    ]);
    const viewport = page.viewportSize();
    expect(panelBox).not.toBeNull();
    expect(knowledgebaseBox).not.toBeNull();
    expect(teamBox).not.toBeNull();
    expect(presenceBox).not.toBeNull();
    expect(viewport).not.toBeNull();

    expect(panelBox!.x).toBeGreaterThan(viewport!.width / 2);
    expect(knowledgebaseBox!.x).toBeGreaterThanOrEqual(panelBox!.x - 1);
    expect(teamBox!.x).toBeGreaterThanOrEqual(knowledgebaseBox!.x + knowledgebaseBox!.width - 1);
    expect(presenceBox!.x).toBeGreaterThanOrEqual(teamBox!.x + teamBox!.width - 1);
    expect(presenceBox!.x + presenceBox!.width).toBeLessThanOrEqual(panelBox!.x + panelBox!.width + 1);
    expect(Math.abs(knowledgebaseBox!.y - teamBox!.y)).toBeLessThanOrEqual(2);
    const verticalCenters = [knowledgebaseBox!, teamBox!, presenceBox!]
      .map((box) => box.y + box.height / 2);
    expect(Math.max(...verticalCenters) - Math.min(...verticalCenters)).toBeLessThanOrEqual(3);
    expect(panelBox!.y).toBeGreaterThanOrEqual(0);
    expect(panelBox!.x + panelBox!.width).toBeLessThanOrEqual(viewport!.width);
  },
);
