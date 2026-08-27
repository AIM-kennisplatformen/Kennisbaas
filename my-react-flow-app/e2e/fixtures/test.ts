import { test as base, createBdd } from 'playwright-bdd';
import { BrowserContext, Page, Browser, chromium } from '@playwright/test';
import { GraphPage } from './graph-page';
import { logError, logInfo, logWarn, shouldForwardBrowserConsole } from '../support/logging';
import { TestWorkspaceFactory } from '../support/test-workspace';

/**
 * User session for collaboration testing.
 * Each user has their own browser context and page.
 * In DEMO mode, each user also has their own browser instance for window positioning.
 */
export interface UserSession {
  browser?: Browser; // Only set in DEMO mode (separate browser per user)
  context: BrowserContext;
  page: Page;
  graphPage: GraphPage;
  kbSlug: string;
  kbId: string;
  teamId: string;
  teamName: string;
  userToken: string;
  kbToken: string;
  consoleErrors: string[];
  pageErrors: string[];
}

export interface GraphStepState {
  initialPositionsById: Map<string, { x: number; y: number }>;
  initialPositionsByTitle: Map<string, { x: number; y: number }>;
  entityIdByTitle: Map<string, string>;
  /** The true origin position captured by "I note the position" (never mutated). */
  startPositionsByTitle: Map<string, { x: number; y: number }>;
  /**
   * The last position asserted by the per-drag "moved by approximately" step,
   * used as the baseline for the next incremental delta. Kept separate from
   * `startPositionsByTitle` so the cumulative "...from start" variant always
   * measures against the true origin.
   */
  lastAssertedPositionsByTitle: Map<string, { x: number; y: number }>;
  /**
   * Baseline entity count captured by "I note the current entity and edge
   * counts". Scenario-scoped (lives on the per-test graphPage) so it cannot
   * leak across scenarios after a mid-scenario failure.
   */
  notedEntityCount?: number;
}

export interface ApiTestState {
  kbSlug?: string;
  responseStatus?: number;
  responseBody?: Buffer;
  responseHeaders?: Record<string, string>;
  error?: string;
}

/**
 * Extended Playwright test fixtures for BDD testing.
 *
 * IMPORTANT: In playwright-bdd v8+, we must import `test` from 'playwright-bdd'
 * (not '@playwright/test') to ensure the BDD fixtures are included.
 *
 * Fixtures in Playwright are reusable test dependencies that are
 * lazily instantiated and automatically cleaned up. Think of them
 * as dependency injection for tests.
 *
 * We extend the base test with:
 * - `graphPage`: A page object for interacting with the React Flow graph
 * - `userSessions`: Map of user names to their sessions (for collaboration tests)
 * - `createUserSession`: Factory to create new user sessions
 */
export const test = base.extend<{
  graphPage: GraphPage;
  workspaceFactory: TestWorkspaceFactory;
  userSessions: Map<string, UserSession>;
  createUserSession: (
    userName: string,
    kbKey?: string,
    teamKey?: string,
  ) => Promise<UserSession>;
  apiState: ApiTestState;
}>({
  // Standard single-user graphPage fixture
  graphPage: async ({ page, workspaceFactory }, use) => {
    const consoleErrors: string[] = [];

    page.on('console', (msg) => {
      const type = msg.type();
      const message = msg.text();
      if (type === 'error') {
        consoleErrors.push(message);
      }

      if (!shouldForwardBrowserConsole(type)) {
        return;
      }

      if (type === 'error') {
        logError(`[Browser console] ${type}: ${message}`);
      } else if (type === 'warning') {
        logWarn(`[Browser console] ${type}: ${message}`);
      } else {
        logInfo(`[Browser console] ${type}: ${message}`);
      }
    });

    const graphPage = new GraphPage(page);
    const graphStepState: GraphStepState = {
      initialPositionsById: new Map<string, { x: number; y: number }>(),
      initialPositionsByTitle: new Map<string, { x: number; y: number }>(),
      entityIdByTitle: new Map<string, string>(),
      startPositionsByTitle: new Map<string, { x: number; y: number }>(),
      lastAssertedPositionsByTitle: new Map<string, { x: number; y: number }>(),
    };

    (graphPage as unknown as { consoleErrors: string[] }).consoleErrors = consoleErrors;
    (graphPage as unknown as { graphStepState: GraphStepState }).graphStepState = graphStepState;

    const entry = await workspaceFactory.enterAsAdmin('isolated-music');
    await workspaceFactory.installEntry(page, entry);
    graphPage.setWorkspace(entry);

    await use(graphPage);
    await page.close().catch(() => undefined);
  },

  workspaceFactory: async ({ request }, use, testInfo) => {
    const factory = new TestWorkspaceFactory(request);
    const startedAt = Date.now();
    await use(factory);
    const remainingMs = testInfo.timeout - (Date.now() - startedAt);
    if (testInfo.status === testInfo.expectedStatus && remainingMs > 10_000) {
      await factory.cleanup();
    } else {
      logWarn(
        `[Fixture] Skipping best-effort workspace cleanup for ${testInfo.title}; `
        + `status=${testInfo.status}, remainingMs=${remainingMs}`,
      );
    }
  },

  // Map to store user sessions for collaboration tests
  userSessions: async ({}, use) => {
    const sessions = new Map<string, UserSession>();
    await use(sessions);

    // Cleanup: close all user contexts and browsers after test
    const entries = Array.from(sessions.values());
    for (const session of entries) {
      await session.context.close();
      // In DEMO mode, also close the separate browser instance
      if (session.browser) {
        await session.browser.close();
      }
    }
  },

  // Factory function to create user sessions
  createUserSession: async ({ browser, userSessions, workspaceFactory }, use) => {
    // Screen dimensions for DEMO mode window positioning
    // Default to 1920x1080, will be split in half for two users
    const screenWidth = 1920;
    const screenHeight = 1080;
    const halfWidth = Math.floor(screenWidth / 2);
    
    const createSession = async (
      userName: string,
      kbKey = 'shared-music',
      teamKey = `${kbKey}-team`,
    ): Promise<UserSession> => {
      // Check if session already exists
      if (userSessions.has(userName)) {
        return userSessions.get(userName)!;
      }

      let userBrowser: Browser | undefined;
      let context: BrowserContext;
      
      // In DEMO mode, launch a separate browser per user with window positioning
      if (process.env.DEMO) {
        // Calculate window position: first user (Alice) on left, second user (Bob) on right
        const userIndex = userSessions.size; // 0 for first user, 1 for second, etc.
        const xPosition = userIndex === 0 ? 0 : halfWidth;
        
        userBrowser = await chromium.launch({
          headless: false,
          args: [
            `--window-position=${xPosition},0`,
            `--window-size=${halfWidth},${screenHeight}`,
          ],
          slowMo: 500, // Slow down for demo visibility
        });
        
        context = await userBrowser.newContext({
          viewport: { width: halfWidth, height: screenHeight },
          storageState: undefined,
        });
        
        logInfo(`[Fixture] DEMO mode: ${userName} browser at x=${xPosition}, size=${halfWidth}x${screenHeight}`);
      } else {
        // Normal mode: use shared browser, create isolated context
        context = await browser.newContext({
          // Each context has isolated cookies/storage
          storageState: undefined,
        });
      }

      const page = await context.newPage();
      const graphPage = new GraphPage(page);
      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];

      page.on('console', (msg) => {
        const type = msg.type();
        const message = msg.text();

        if (type === 'error') {
          consoleErrors.push(message);
        }

        if (!shouldForwardBrowserConsole(type)) {
          return;
        }

        if (type === 'error') {
          logError(`[Browser console] ${type}: ${message}`);
        } else if (type === 'warning') {
          logWarn(`[Browser console] ${type}: ${message}`);
        } else {
          logInfo(`[Browser console] ${type}: ${message}`);
        }
      });

      page.on('pageerror', (error) => {
        const message = error instanceof Error ? error.message : String(error);
        pageErrors.push(message);
        logError(`[Browser pageerror] ${message}`);
      });

      const entry = await workspaceFactory.enterAsUser(userName, kbKey, teamKey);
      await workspaceFactory.installEntry(page, entry);
      graphPage.setWorkspace(entry);
      await page.goto(`/kb/${encodeURIComponent(entry.knowledgebase.slug)}`);

      // Wait for the graph to load
      await graphPage.waitForGraphLoaded();

      const session: UserSession = {
        browser: userBrowser,
        context,
        page,
        graphPage,
        kbSlug: entry.knowledgebase.slug,
        kbId: entry.knowledgebase.kbId,
        teamId: entry.team?.teamId || '',
        teamName: entry.team?.name || '',
        userToken: entry.userToken,
        kbToken: entry.kbToken,
        consoleErrors,
        pageErrors,
      };
      userSessions.set(userName, session);

      logInfo(
        `[Fixture] Created session for ${userName} `
        + `(knowledgebase: ${entry.knowledgebase.slug}, team: ${entry.team?.name || 'admin'})`,
      );
      return session;
    };

    await use(createSession);
  },

  apiState: async ({}, use) => {
    const apiState: ApiTestState = {};
    await use(apiState);
  },
});

/**
 * Create BDD bindings using our extended test.
 *
 * The `Given`, `When`, `Then` functions returned here are bound to
 * our custom fixtures, so step definitions can access `graphPage`.
 */
export const { Given, When, Then, Before, After } = createBdd(test);
