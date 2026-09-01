import { expect } from '@playwright/test';

import { Given, Then, When } from '../fixtures/test';
import type { UserSession } from '../fixtures/test';
import {
  getYjsConnectionState,
  waitForYjsConnection,
  waitForYjsEntities,
} from '../support/yjs-helpers';

function requireSession(sessions: Map<string, UserSession>, alias: string): UserSession {
  const session = sessions.get(alias);
  if (!session) {
    throw new Error(`No user session exists for ${alias}.`);
  }
  return session;
}

async function waitForWorkspace(session: UserSession): Promise<void> {
  await waitForYjsConnection(session.page, 15_000);
  await waitForYjsEntities(session.page, 1, 15_000);
}

async function expectConnectedRoom(session: UserSession, expectedRoom: string): Promise<void> {
  await expect.poll(
    async () => {
      const connection = await getYjsConnectionState(session.page);
      return { ready: connection.connected || connection.synced, room: connection.roomName };
    },
    { timeout: 15_000 },
  ).toEqual({ ready: true, room: expectedRoom });
}

Given(
  '{string} is signed in as {string} and viewing knowledgebase {string} as team {string}',
  async ({ createUserSession }, alias: string, email: string, kb: string, team: string) => {
    const session = await createUserSession(alias, {
      existing: { email, knowledgebaseName: kb, teamName: team },
    });
    await waitForWorkspace(session);
  },
);

When(
  '{string} signs in as {string} and opens knowledgebase {string} as team {string} through the UI',
  async ({ createUserSession }, alias: string, email: string, kb: string, team: string) => {
    const session = await createUserSession(alias, {
      existing: { email, knowledgebaseName: kb, teamName: team },
      viaUi: true,
    });
    await waitForWorkspace(session);
  },
);

Then(
  '{string} should be at knowledgebase URL {string}',
  async ({ userSessions }, alias: string, expectedPath: string) => {
    const session = requireSession(userSessions, alias);
    await expect(session.page).toHaveURL((url) => (
      `${url.pathname}${url.search}` === expectedPath
    ));
  },
);

Then(
  '{string} should be connected to Y.js room {string}',
  async ({ userSessions }, alias: string, expectedRoom: string) => {
    await expectConnectedRoom(requireSession(userSessions, alias), expectedRoom);
  },
);

Given(
  '{string} is connected to Y.js room {string}',
  async ({ userSessions }, alias: string, expectedRoom: string) => {
    await expectConnectedRoom(requireSession(userSessions, alias), expectedRoom);
  },
);

Then(
  '{string} should see node {string} in the graph',
  async ({ userSessions }, alias: string, label: string) => {
    const session = requireSession(userSessions, alias);
    await expect(session.graphPage.getNodeByLabel(label).first()).toBeVisible();
  },
);

Then(
  '{string} should see node {string} in the graph within {int} seconds',
  async ({ userSessions }, alias: string, label: string, seconds: number) => {
    const session = requireSession(userSessions, alias);
    await expect(session.graphPage.getNodeByLabel(label).first()).toBeVisible({
      timeout: seconds * 1000,
    });
  },
);

Then(
  '{string} should not see node {string} in the graph',
  async ({ userSessions }, alias: string, label: string) => {
    const session = requireSession(userSessions, alias);
    await waitForWorkspace(session);
    await expect(session.graphPage.getNodeByLabel(label)).toHaveCount(0);
  },
);

Then(
  '{string} should not see node {string} during a {int} second stable observation',
  async ({ userSessions }, alias: string, label: string, seconds: number) => {
    const session = requireSession(userSessions, alias);
    await waitForWorkspace(session);
    const node = session.graphPage.getNodeByLabel(label);
    const deadline = Date.now() + seconds * 1000;
    do {
      await expect(node).toHaveCount(0);
      await session.page.waitForTimeout(100);
    } while (Date.now() < deadline);
  },
);

Then(
  '{string} should see knowledgebase label {string}',
  async ({ userSessions }, alias: string, logicalName: string) => {
    const session = requireSession(userSessions, alias);
    if (session.logicalKbKey !== logicalName && session.kbName !== logicalName) {
      throw new Error(
        `${alias} is in logical knowledgebase ${session.logicalKbKey}, not ${logicalName}.`,
      );
    }
    await expect(session.page.getByTestId('identity-kb-name')).toContainText(session.kbName);
  },
);

Then(
  '{string} should see team label {string} separately from the knowledgebase label',
  async ({ userSessions }, alias: string, logicalName: string) => {
    const session = requireSession(userSessions, alias);
    if (session.logicalTeamKey !== logicalName && session.teamName !== logicalName) {
      throw new Error(`${alias} is using logical team ${session.logicalTeamKey}, not ${logicalName}.`);
    }
    const kbLabel = session.page.getByTestId('identity-kb-name');
    const teamLabel = session.page.getByTestId('identity-team-name');
    await expect(teamLabel).toContainText(session.teamName);
    await expect(kbLabel).toContainText(session.kbName);
    await expect(kbLabel).toBeVisible();
    await expect(teamLabel).toBeVisible();
  },
);
