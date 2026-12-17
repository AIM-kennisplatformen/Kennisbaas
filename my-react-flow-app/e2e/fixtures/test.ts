import { test as base, createBdd } from 'playwright-bdd';
import { BrowserContext, Page, Browser, chromium, TestInfo } from '@playwright/test';

import { GraphPage } from './graph-page';
import { logError, logInfo, logWarn, redactCredentials, shouldForwardBrowserConsole } from '../support/logging';
import type { FlushKnowledgebaseResponse, JsonApiResponse, StructuredGraphPayload } from '../support/api-helpers';
import { TestWorkspaceFactory, WorkspaceEntry } from '../support/test-workspace';

export interface CreateUserSessionOptions {
  kbKey?: string;
  teamKey?: string;
  schemaName?: string;
  existing?: {
    email: string;
    knowledgebaseName: string;
    teamName: string;
  };
  viaUi?: boolean;
  replaceExisting?: boolean;
}

/** An isolated browser session for one named scenario user. */
export interface UserSession {
  browser?: Browser;
  context: BrowserContext;
  page: Page;
  graphPage: GraphPage;
  kbSlug: string;
  kbId: string;
  kbName: string;
  teamId: string;
  teamName: string;
  userToken: string;
  kbToken: string;
  logicalKbKey: string;
  logicalTeamKey: string;
  schemaName: string;
  existingEmail?: string;
  viaUi: boolean;
  consoleErrors: string[];
  pageErrors: string[];
}

export interface GraphStepState {
  initialPositionsById: Map<string, { x: number; y: number }>;
  initialPositionsByLabel: Map<string, { x: number; y: number }>;
  entityIdByLabel: Map<string, string>;
  /** The true origin position captured by "I note the position" (never mutated). */
  startPositionsByLabel: Map<string, { x: number; y: number }>;
  /** Last asserted per-drag position, separate from the true origin. */
  lastAssertedPositionsByLabel: Map<string, { x: number; y: number }>;
  notedEntityCount?: number;
  lastActedEntityId?: string;
  notedEdgeCount?: number;
}

export interface ApiTestState {
  kbSlug?: string;
  routeResponse?: JsonApiResponse<unknown>;
  initialGraphResponse?: JsonApiResponse<StructuredGraphPayload>;
  upsertResponse?: JsonApiResponse<unknown>;
  flushResponse?: FlushKnowledgebaseResponse;
  finalGraphResponse?: JsonApiResponse<StructuredGraphPayload>;
  graphDraft?: StructuredGraphPayload;
  createdConceptUuids: string[];
  createdArrowUuid?: string;
  mutatedConceptUuid?: string;
}

function collectPageErrors(page: Page, graphPage: GraphPage): void {
  page.on('console', (msg) => {
    const type = msg.type();
    const message = redactCredentials(msg.text());
    if (type === 'error') {
      graphPage.consoleErrors.push(message);
    }

    if (!shouldForwardBrowserConsole(type)) return;
    if (type === 'error') {
      logError(`[Browser console] ${type}: ${message}`);
    } else if (type === 'warning') {
      logWarn(`[Browser console] ${type}: ${message}`);
    } else {
      logInfo(`[Browser console] ${type}: ${message}`);
    }
  });

  page.on('pageerror', (error) => {
    const rawMessage = error instanceof Error ? error.message : String(error);
    const message = redactCredentials(rawMessage);
    graphPage.pageErrors.push(message);
    logError(`[Browser pageerror] ${message}`);
  });
}

async function attachGraphDiagnostics(
  testInfo: TestInfo,
  name: string,
  graphPage: GraphPage,
): Promise<void> {
  if (graphPage.page.isClosed()) {
    logWarn(`[Fixture] ${name} page was already closed before diagnostics collection.`);
  }
  try {
    const diagnostics = await graphPage.entryDiagnostics();
    await testInfo.attach(`${name}-diagnostics.json`, {
      body: Buffer.from(JSON.stringify(diagnostics, null, 2)),
      contentType: 'application/json',
    });
  } catch (error) {
    const message = redactCredentials(error instanceof Error ? error.message : String(error));
    logWarn(`[Fixture] Could not attach ${name} diagnostics: ${message}`);
  }
}

async function closeSession(session: UserSession): Promise<void> {
  await session.context.close().catch((error) => {
    const message = redactCredentials(error instanceof Error ? error.message : String(error));
    logWarn(`[Fixture] Could not close session context: ${message}`);
  });
  if (session.browser) {
    await session.browser.close().catch((error) => {
      const message = redactCredentials(error instanceof Error ? error.message : String(error));
      logWarn(`[Fixture] Could not close DEMO browser: ${message}`);
    });
  }
}

// Keep the first-visit dialog out of graph interactions and recordings.
// The Help component scenarios supply their own catalogue.
export function useEmptyVideoCatalog(context: BrowserContext) {
  return context.route('**/help-media/index.json', route => route.fulfill({ json: {} }));
}

export const test = base.extend<{
  graphPage: GraphPage;
  workspaceFactory: TestWorkspaceFactory;
  userSessions: Map<string, UserSession>;
  createUserSession: (
    userName: string,
    options?: CreateUserSessionOptions,
  ) => Promise<UserSession>;
  apiState: ApiTestState;
  scenarioKey: object;
}>({
  context: async ({ context, workspaceFactory: _workspaceFactory }, use) => {
    await useEmptyVideoCatalog(context);
    // A dependent fixture tears down first. Close every built-in page before
    // the workspace factory asks Hocuspocus to unload and deletes its resources.
    try {
      await use(context);
    } finally {
      await context.close();
    }
  },

  graphPage: async ({ page, workspaceFactory }, use, testInfo) => {
    const graphPage = new GraphPage(page);
    collectPageErrors(page, graphPage);

    const graphStepState: GraphStepState = {
      initialPositionsById: new Map<string, { x: number; y: number }>(),
      initialPositionsByLabel: new Map<string, { x: number; y: number }>(),
      entityIdByLabel: new Map<string, string>(),
      startPositionsByLabel: new Map<string, { x: number; y: number }>(),
      lastAssertedPositionsByLabel: new Map<string, { x: number; y: number }>(),
    };
    // Graph step files own this scenario state; GraphPage only carries the per-page value.
    const graphPageWithState = graphPage as unknown as { graphStepState: GraphStepState };
    graphPageWithState.graphStepState = graphStepState;

    const entry = await workspaceFactory.enterAsAdmin('isolated-music');
    await workspaceFactory.installEntry(page, entry);
    graphPage.setWorkspace(entry);

    await use(graphPage);

    if (testInfo.status !== testInfo.expectedStatus) {
      await attachGraphDiagnostics(testInfo, 'base-entry', graphPage);
    }
  },

  workspaceFactory: async ({ request }, use, testInfo) => {
    const factory = new TestWorkspaceFactory(request);
    await use(factory);
    // A failure here fails the test: a knowledgebase left behind keeps its
    // TypeDB databases until the next registry reset.
    const cleanupTimeoutMs = factory.cleanupTimeoutMs();
    testInfo.setTimeout(testInfo.timeout + cleanupTimeoutMs);
    await factory.cleanup({ timeoutMs: cleanupTimeoutMs });
  },

  userSessions: async ({ workspaceFactory: _workspaceFactory }, use, testInfo) => {
    const sessions = new Map<string, UserSession>();
    await use(sessions);

    const entries = Array.from(sessions.entries());
    if (testInfo.status !== testInfo.expectedStatus) {
      for (const [alias, session] of entries) {
        await attachGraphDiagnostics(testInfo, `session-${alias}`, session.graphPage);
      }
    }
    for (const [, session] of entries) {
      await closeSession(session);
    }
  },

  createUserSession: async ({ browser, userSessions, workspaceFactory }, use) => {
    const screenWidth = 1920;
    const screenHeight = 1080;
    const halfWidth = Math.floor(screenWidth / 2);

    const createSession = async (
      userName: string,
      options: CreateUserSessionOptions = {},
    ): Promise<UserSession> => {
      const logicalKbKey = options.kbKey ?? options.existing?.knowledgebaseName ?? 'shared-music';
      const logicalTeamKey = options.teamKey ?? options.existing?.teamName ?? `${logicalKbKey}-team`;
      const schemaName = options.schemaName ?? 'music';
      const viaUi = options.viaUi === true;
      const existingSession = userSessions.get(userName);

      if (existingSession && options.replaceExisting) {
        userSessions.delete(userName);
        await closeSession(existingSession);
      } else if (existingSession) {
        const sameContext = existingSession.logicalKbKey === logicalKbKey
          && existingSession.logicalTeamKey === logicalTeamKey
          && existingSession.schemaName === schemaName
          && existingSession.existingEmail === options.existing?.email
          && existingSession.viaUi === viaUi;
        if (sameContext) return existingSession;

        const active = `${existingSession.existingEmail ?? userName} in `
          + `${existingSession.logicalKbKey}/${existingSession.logicalTeamKey}`
          + ` (${existingSession.schemaName}) via ${existingSession.viaUi ? 'UI' : 'direct entry'}`;
        const requested = `${options.existing?.email ?? userName} in `
          + `${logicalKbKey}/${logicalTeamKey} (${schemaName}) via ${viaUi ? 'UI' : 'direct entry'}`;
        throw new Error(
          `Session alias ${userName} already uses ${active}; requested ${requested}. `
          + 'Pass replaceExisting:true only for an explicit reconnect.',
        );
      }

      const entry = options.existing
        ? await workspaceFactory.enterExistingUser(
          options.existing.email,
          options.existing.knowledgebaseName,
          options.existing.teamName,
        )
        : await workspaceFactory.enterAsUser(userName, logicalKbKey, logicalTeamKey, schemaName);

      let userBrowser: Browser | undefined;
      let context: BrowserContext;
      if (process.env.DEMO) {
        const userIndex = userSessions.size;
        const xPosition = userIndex === 0 ? 0 : halfWidth;
        userBrowser = await chromium.launch({
          headless: false,
          args: [
            `--window-position=${xPosition},0`,
            `--window-size=${halfWidth},${screenHeight}`,
          ],
          slowMo: 500,
        });
        context = await userBrowser.newContext({
          viewport: { width: halfWidth, height: screenHeight },
          storageState: undefined,
        });
        logInfo(
          `[Fixture] DEMO mode: ${userName} browser at x=${xPosition}, size=${halfWidth}x${screenHeight}`,
        );
      } else {
        context = await browser.newContext({ storageState: undefined });
      }

      await useEmptyVideoCatalog(context);
      const page = await context.newPage();
      const graphPage = new GraphPage(page);
      collectPageErrors(page, graphPage);
      graphPage.setWorkspace(entry);
      const session: UserSession = {
        browser: userBrowser,
        context,
        page,
        graphPage,
        kbSlug: entry.knowledgebase.slug,
        kbId: entry.kbId,
        kbName: entry.knowledgebase.name,
        teamId: entry.team?.teamId || '',
        teamName: entry.team?.name || 'Administrator access',
        userToken: entry.userToken,
        kbToken: entry.kbToken,
        logicalKbKey,
        logicalTeamKey,
        schemaName,
        existingEmail: options.existing?.email,
        viaUi,
        consoleErrors: graphPage.consoleErrors,
        pageErrors: graphPage.pageErrors,
      };
      userSessions.set(userName, session);
        let activeEntry: WorkspaceEntry = entry;
        if (viaUi) {
          await page.goto('/login');
          await page.getByTestId('login-screen').waitFor({ state: 'visible', timeout: 15_000 });
          await page.getByTestId('login-email-input').fill(entry.account.email);
          await page.getByTestId('login-password-input').fill(entry.account.password);
          await page.getByTestId('login-submit-button').click();

          const expectedPath = `/kb/${encodeURIComponent(entry.knowledgebase.slug)}`;
          const optionTestId = `kb-team-option-${entry.team?.teamId ?? '__admin__'}-${entry.knowledgebase.slug}`;
          await page.waitForFunction(
            ({ path, testId }) => (
              window.location.pathname === path
              || document.querySelector(`[data-testid="${testId}"]`) !== null
            ),
            { path: expectedPath, testId: optionTestId },
            { timeout: 15_000 },
          );
          if (new URL(page.url()).pathname !== expectedPath) {
            try {
              await page.getByTestId(optionTestId).click({ timeout: 1_000 });
            } catch {
              // A sole chooser option may auto-enter after it becomes visible but before
              // the explicit click lands. Only accept that race once the target URL wins.
              await page.waitForURL((url) => url.pathname === expectedPath, { timeout: 15_000 });
            }
          }
          await page.waitForURL((url) => url.pathname === expectedPath, { timeout: 15_000 });

          const tokens = await page.evaluate(() => ({
            userToken: window.localStorage.getItem('kg.auth.userToken'),
            kbToken: window.sessionStorage.getItem('kg.auth.token'),
            currentEntry: JSON.parse(window.sessionStorage.getItem('kg.kb.currentEntry') || 'null'),
          }));
          if (!tokens.userToken || !tokens.kbToken) {
            throw new Error('UI knowledgebase entry did not issue both account and knowledgebase tokens.');
          }
          if (tokens.currentEntry?.kbId !== entry.kbId || tokens.currentEntry?.accountId !== entry.accountId) {
            throw new Error('UI knowledgebase entry did not retain the authoritative KB and account identities.');
          }
          activeEntry = { ...entry, kbId: tokens.currentEntry.kbId, accountId: tokens.currentEntry.accountId, userToken: tokens.userToken, kbToken: tokens.kbToken };
          graphPage.setWorkspace(activeEntry);
          session.userToken = activeEntry.userToken;
          session.kbToken = activeEntry.kbToken;
        } else {
          await workspaceFactory.installEntry(page, entry);
          await graphPage.goto();
        }

        await graphPage.waitForGraphLoaded();

        logInfo(
          `[Fixture] Created session for ${userName} `
          + `(knowledgebase: ${entry.knowledgebase.slug}, team: ${entry.team?.name || 'admin'})`,
        );
        return session;
    };

    await use(createSession);
  },

  apiState: async ({}, use) => {
    const apiState: ApiTestState = { createdConceptUuids: [] };
    await use(apiState);
  },

  scenarioKey: async ({}, use) => {
    await use({});
  },
});

export const { Given, When, Then, Before, After } = createBdd(test);

// Scenarios that exercise dev-server-only UI (import.meta.env.DEV) run only
// when the stack runner serves the Vite dev server (`--dev-server`). Elsewhere
// they are reported as skipped, not silently dropped.
Before({ tags: '@dev-server' }, async ({ $test }) => {
  $test.skip(
    process.env.E2E_FRONTEND_MODE !== 'dev-server',
    'Needs the Vite dev server: rerun with `npm run test:e2e:dev-server`.',
  );
});
