import { expect, type Page } from '@playwright/test';

import { Given, When, Then, type UserSession } from '../fixtures/test';
import { GraphPage } from '../fixtures/graph-page';
import {
  flushKnowledgebaseDocument,
  getInternalKnowledgebaseGraph,
  resolveHocuspocusServiceToken,
} from '../support/api-helpers';
import { waitForYjsConnection, waitForYjsEntityByLabel } from '../support/yjs-helpers';
import { redactCredentials } from '../support/logging';

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';
const HOCUSPOCUS_CONTROL_URL = process.env.HOCUSPOCUS_CONTROL_URL || 'http://localhost:1235';
const ACCOUNT_PASSWORDS = new Map([
  ['alice@example.com', 'alice-pass-123'],
  ['bob@example.com', 'bob-pass-123'],
  ['charlie@example.com', 'charlie-pass-123'],
]);

function getSession(userSessions: Map<string, UserSession>, alias: string): UserSession {
  const session = userSessions.get(alias);
  if (!session) throw new Error(`No browser session exists for ${alias}`);
  return session;
}

function getKnowledgebaseSession(
  userSessions: Map<string, UserSession>,
  logicalKnowledgebaseName: string,
): UserSession {
  const expected = logicalKnowledgebaseName.toLowerCase();
  const session = Array.from(userSessions.values()).find(
    (candidate) => candidate.logicalKbKey.toLowerCase() === expected,
  );
  if (!session) {
    throw new Error(`No open session resolves knowledgebase ${logicalKnowledgebaseName}`);
  }
  return session;
}

function accountPassword(email: string): string {
  const password = ACCOUNT_PASSWORDS.get(email.toLowerCase());
  if (!password) {
    throw new Error(`No reset-managed E2E password is registered for ${email}`);
  }
  return password;
}

function graphLabels(graph: { concepts: Array<Record<string, unknown>> }): string[] {
  return graph.concepts.flatMap((concept) =>
    typeof concept.label === 'string' ? [concept.label] : [],
  );
}

async function waitForChooser(page: Page): Promise<void> {
  await expect(page.getByTestId('kb-team-chooser')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('kb-team-chooser-loading')).toHaveCount(0, { timeout: 15_000 });
}

Given(
  '{string} is signed in as {string}',
  async ({ browser, userSessions, workspaceFactory }, alias: string, email: string) => {
    if (userSessions.has(alias)) {
      throw new Error(`A browser session already exists for ${alias}`);
    }

    const password = accountPassword(email);
    const account = await workspaceFactory.ensureExactAccount(email, alias, password);
    const context = await browser.newContext({ storageState: undefined });
    const page = await context.newPage();
    const graphPage = new GraphPage(page);
    page.on('console', (message) => {
      if (message.type() === 'error') {
        graphPage.consoleErrors.push(redactCredentials(message.text()));
      }
    });
    page.on('pageerror', (error) => graphPage.pageErrors.push(redactCredentials(error.message)));

    await page.addInitScript((token) => {
      window.localStorage.setItem('kg.auth.userToken', token);
    }, account.token);
    await page.goto('/?panel=choose');
    await waitForChooser(page);
    const userToken = account.token;

    userSessions.set(alias, {
      context,
      page,
      graphPage,
      kbSlug: '',
      kbId: '',
      kbName: '',
      teamId: '',
      teamName: '',
      userToken,
      kbToken: '',
      logicalKbKey: '',
      logicalTeamKey: '',
      schemaName: '',
      existingEmail: email,
      viaUi: true,
      consoleErrors: graphPage.consoleErrors,
      pageErrors: graphPage.pageErrors,
    });
  },
);

When('{string} opens the root URL', async ({ userSessions }, alias: string) => {
  const session = getSession(userSessions, alias);
  await session.page.goto('/');
  await waitForChooser(session.page);
});

Then('{string} should see the knowledgebase chooser', async ({ userSessions }, alias: string) => {
  await waitForChooser(getSession(userSessions, alias).page);
});

Then(
  '{string} and {string} should both be connected to Y.js room {string}',
  async ({ userSessions }, firstAlias: string, secondAlias: string, expectedRoom: string) => {
    const sessions = [
      getSession(userSessions, firstAlias),
      getSession(userSessions, secondAlias),
    ];
    await Promise.all(sessions.map((session) => waitForYjsConnection(session.page, 15_000)));
    for (const session of sessions) {
      await expect.poll(() => session.page.evaluate(() =>
        window.yjsProvider?.configuration?.name
          ?? window.yjsProvider?.documentName
          ?? null,
      )).toBe(expectedRoom);
    }
  },
);

When(
  '{string} creates an entity titled {string} through the graph UI',
  async ({ userSessions }, alias: string, label: string) => {
    const session = getSession(userSessions, alias);
    await waitForYjsConnection(session.page, 15_000);
    await session.graphPage.contextClickEmptyCanvas();
    await session.page.getByTestId('context-menu-add-concept').click();
    await expect(session.page.getByTestId('type-selector-menu')).toBeVisible();
    await session.page.getByTestId('tsm-type-unidentified_flying_concept').click();

    const renameInput = session.page.locator('input[aria-label^="Rename "]').first();
    await expect(renameInput).toBeVisible({ timeout: 5_000 });
    await renameInput.fill(label);
    await renameInput.press('Enter');
    await waitForYjsEntityByLabel(session.page, label, 15_000);
    await expect(session.graphPage.getNodeByLabel(label).first()).toBeVisible();
  },
);


When(
  '{string} deletes node {string} through the graph UI',
  async ({ userSessions }, alias: string, label: string) => {
    const session = getSession(userSessions, alias);
    const node = session.graphPage.getNodeByLabel(label).first();
    await expect(node).toBeVisible();
    await node.click({ button: 'right' });
    await session.page.getByTestId('context-menu-delete-concept').click();
    await expect(session.page.getByTestId('delete-confirm-dialog')).toBeVisible();
    await session.page.getByTestId('delete-confirm-button').click();

    await expect.poll(
      () => session.page.evaluate((expectedLabel) =>
        Array.from(window.ydoc?.getMap('entities').values() ?? [])
          .some((record) => window.graphRecords.readGraphRecord(record)?.label === expectedLabel), label),
      { timeout: 15_000 },
    ).toBe(false);
    await expect(session.graphPage.getNodeByLabel(label)).toHaveCount(0);
  },
);

When(
  '{string} opens the grouped knowledgebase and team switcher through the UI',
  async ({ userSessions }, alias: string) => {
    const page = getSession(userSessions, alias).page;
    await page.getByTestId('identity-kb-name').click();
    await expect(page.getByTestId('identity-switch-list')).toBeVisible({ timeout: 15_000 });
  },
);

When(
  '{string} chooses knowledgebase {string} under team {string} through the UI',
  async ({ request, userSessions }, alias: string, knowledgebaseName: string, teamName: string) => {
    const session = getSession(userSessions, alias);
    const knowledgebasesResponse = await request.get(`${BACKEND_URL}/registry/knowledgebases`, {
      headers: { Authorization: `Bearer ${session.userToken}` },
    });
    if (knowledgebasesResponse.status() !== 200) {
      throw new Error(
        `Could not resolve switched knowledgebase: ${knowledgebasesResponse.status()} ${await knowledgebasesResponse.text()}`,
      );
    }
    const knowledgebases = (await knowledgebasesResponse.json()) as Array<{
      kb_id: string;
      name: string;
      slug: string;
      schema_name: string;
    }>;
    const matchingKnowledgebases = knowledgebases.filter(
      (candidate) => candidate.name === knowledgebaseName,
    );
    if (matchingKnowledgebases.length !== 1) {
      throw new Error(
        `Expected one accessible knowledgebase named ${knowledgebaseName}, found ${matchingKnowledgebases.length}.`,
      );
    }
    const knowledgebase = matchingKnowledgebases[0];

    const row = session.page.getByRole('row', {
      name: `${knowledgebase.name}, ${teamName}`,
      exact: true,
    });
    await expect(row).toBeVisible({ timeout: 15_000 });
    await row.getByRole('button').click();
    await session.page.waitForURL(
      (url) => url.pathname === `/kb/${knowledgebase.slug}`,
      { timeout: 15_000 },
    );

    await expect.poll(
      () => session.page.evaluate(() => {
        const rawEntry = window.sessionStorage.getItem('kg.kb.currentEntry');
        const kbToken = window.sessionStorage.getItem('kg.auth.token');
        if (!rawEntry) return null;
        const entry = JSON.parse(rawEntry) as {
          kbSlug?: string;
          kbName?: string;
          teamName?: string;
        };
        return {
          kbSlug: entry.kbSlug ?? '',
          kbName: entry.kbName ?? '',
          teamName: entry.teamName ?? '',
          hasKbToken: Boolean(kbToken),
        };
      }),
      { timeout: 15_000 },
    ).toEqual({
      kbSlug: knowledgebase.slug,
      kbName: knowledgebase.name,
      teamName,
      hasKbToken: true,
    });

    const entryState = await session.page.evaluate(() => {
      const rawEntry = window.sessionStorage.getItem('kg.kb.currentEntry');
      const kbToken = window.sessionStorage.getItem('kg.auth.token');
      if (!rawEntry || !kbToken) return null;
      return { ...JSON.parse(rawEntry), kbToken } as {
        kbId: string;
        accountId: string;
        kbSlug: string;
        kbName: string;
        teamId: string;
        teamName: string;
        kbToken: string;
      };
    });
    if (!entryState) throw new Error('Knowledgebase switch did not install an active entry');
    expect(entryState.kbId).toBe(knowledgebase.kb_id);

    session.kbSlug = knowledgebase.slug;
    session.kbId = entryState.kbId;
    session.kbName = entryState.kbName;
    session.teamId = entryState.teamId;
    session.teamName = entryState.teamName;
    session.kbToken = entryState.kbToken;
    session.logicalKbKey = knowledgebaseName;
    session.logicalTeamKey = teamName;
    session.schemaName = knowledgebase.schema_name;
    session.graphPage.setWorkspace({
      kbId: entryState.kbId,
      accountId: entryState.accountId,
      account: {
        userId: entryState.accountId,
        email: session.existingEmail || '',
        name: alias,
        password: '',
        token: session.userToken,
        isAdmin: false,
      },
      knowledgebase: {
        kbId: session.kbId,
        name: session.kbName,
        slug: session.kbSlug,
        schemaName: session.schemaName,
      },
      team: { teamId: session.teamId, name: session.teamName },
      userToken: session.userToken,
      kbToken: session.kbToken,
      adminContext: false,
    });
  },
);

Then(
  'knowledgebases {string} and {string} should use different backing graph databases',
  async ({ request, userSessions, workspaceFactory }, firstName: string, secondName: string) => {
    const first = getKnowledgebaseSession(userSessions, firstName);
    const second = getKnowledgebaseSession(userSessions, secondName);
    expect(first.kbSlug).not.toBe(second.kbSlug);

    const admin = await workspaceFactory.getAdminAccount();
    const inspect = async (kbSlug: string) => {
      const response = await request.get(
        `${BACKEND_URL}/registry/knowledgebases/test-databases/${encodeURIComponent(kbSlug)}`,
        { headers: { Authorization: `Bearer ${admin.token}` } },
      );
      expect(response.status(), `inspecting backing database for ${kbSlug}`).toBe(200);
      return (await response.json()) as { slug: string; exists: boolean; database_name: string };
    };

    const [firstDatabase, secondDatabase] = await Promise.all([
      inspect(first.kbSlug),
      inspect(second.kbSlug),
    ]);
    expect(firstDatabase).toMatchObject({ slug: first.kbSlug, exists: true });
    expect(secondDatabase).toMatchObject({ slug: second.kbSlug, exists: true });
    expect(firstDatabase.database_name).not.toBe(secondDatabase.database_name);
  },
);

Then(
  'the backing graph database for knowledgebase {string} should contain label {string}',
  async ({ userSessions }, knowledgebaseName: string, label: string) => {
    const session = getKnowledgebaseSession(userSessions, knowledgebaseName);
    const serviceToken = resolveHocuspocusServiceToken();
    await flushKnowledgebaseDocument(
      session.page,
      HOCUSPOCUS_CONTROL_URL,
      session.kbSlug,
      serviceToken,
      { waitForLabel: label },
    );
    const response = await getInternalKnowledgebaseGraph(
      BACKEND_URL,
      session.kbSlug,
      serviceToken,
    );
    expect(response.status).toBe(200);
    expect(graphLabels(response.json)).toContain(label);
  },
);

Then(
  'the backing graph database for knowledgebase {string} should not contain label {string}',
  async ({ userSessions }, knowledgebaseName: string, label: string) => {
    const session = getKnowledgebaseSession(userSessions, knowledgebaseName);
    const serviceToken = resolveHocuspocusServiceToken();
    await flushKnowledgebaseDocument(session.page, HOCUSPOCUS_CONTROL_URL, session.kbSlug, serviceToken);
    const response = await getInternalKnowledgebaseGraph(
      BACKEND_URL,
      session.kbSlug,
      serviceToken,
    );
    expect(response.status).toBe(200);
    expect(graphLabels(response.json)).not.toContain(label);
  },
);
