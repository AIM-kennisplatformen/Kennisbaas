import { expect, type ElementHandle, type JSHandle, type Page } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import type { TestWorkspaceFactory, WorkspaceEntry } from '../support/test-workspace';
import { editorPath, readPublicSlug } from '../support/published-site';

interface ManagementScenarioState {
  entry: WorkspaceEntry;
  originalDrawer?: ElementHandle<HTMLElement>;
  providerHandle?: JSHandle<unknown>;
  providerLifecycleCounts?: { connect: number; disconnect: number; close: number };
  ydocClientId?: number;
  historySnapshot?: { length: number; url: string };
  drawerWidth?: { variant: string; pixels: number };
}

const EXPECTED_WIDTH_ORDER = {
  compact: 0,
  medium: 1,
  wide: 2,
} as const;

type DrawerWidthVariant = keyof typeof EXPECTED_WIDTH_ORDER;

function assertDrawerWidthVariant(value: string): asserts value is DrawerWidthVariant {
  if (!(value in EXPECTED_WIDTH_ORDER)) {
    throw new Error(`Unknown drawer width "${value}".`);
  }
}

async function readSettledDrawerWidth(page: Page, variant: string): Promise<number> {
  assertDrawerWidthVariant(variant);
  const drawer = page.getByTestId('management-drawer');
  await expect(drawer).toHaveAttribute('data-width', variant);
  await waitForDrawerAnimations(page);
  const box = await drawer.boundingBox();
  if (!box) throw new Error('The management drawer has no layout box.');
  return box.width;
}

// Covers the drawer's 300 ms transition plus at least one rendered frame.
const PROVIDER_STABILITY_WINDOW_MS = 350;
const stateByPage = new WeakMap<Page, ManagementScenarioState>();

const PANEL_TEST_ID_BY_TAB: Record<string, string> = {
  Teams: 'teams-screen',
  Account: 'account-settings',
  'Knowledge bases': 'knowledgebases-screen',
  Users: 'admin-screen',
};

const AVATAR_MENU_TEST_ID_BY_TAB: Record<string, string> = {
  Teams: 'identity-manage-teams',
  Account: 'identity-manage-account',
  'Knowledge bases': 'identity-manage-knowledgebases',
  Users: 'identity-manage-users',
};

async function waitForSelectedPanel(page: Page, name: string): Promise<void> {
  const panelTestId = PANEL_TEST_ID_BY_TAB[name];
  if (!panelTestId) throw new Error(`Unknown management tab "${name}".`);
  await expect(page.getByRole('tab', { name, exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId(panelTestId)).toBeVisible({ timeout: 15_000 });
}

async function waitForDrawerAnimations(page: Page): Promise<void> {
  await page.getByTestId('management-drawer').evaluate(async (drawer) => {
    await Promise.allSettled(
      drawer.getAnimations({ subtree: true }).map((animation) => animation.finished),
    );
  });
}

async function openWorkspace(
  page: Page,
  workspaceFactory: TestWorkspaceFactory,
  role: 'member' | 'administrator',
): Promise<void> {
  const entry = role === 'administrator'
    ? await workspaceFactory.enterAsAdmin('management-tabs-admin')
    : await workspaceFactory.enterAsUser(
      'Management Tabs Member',
      'management-tabs-member',
      'management-tabs-team',
    );
  await workspaceFactory.installEntry(page, entry);
  stateByPage.set(page, { entry });
  await page.goto(editorPath(await readPublicSlug(entry.kbId, entry.userToken)));
  await expect(page.getByTestId('identity-panel')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.react-flow')).toBeVisible({ timeout: 15_000 });
}

function scenarioState(page: Page): ManagementScenarioState {
  const state = stateByPage.get(page);
  if (!state) throw new Error('The management-tabs workspace has not been opened.');
  return state;
}

async function rememberDrawer(page: Page): Promise<void> {
  const state = scenarioState(page);
  if (!state.originalDrawer) {
    const drawer = await page.getByTestId('management-drawer').elementHandle();
    if (!drawer) throw new Error('The management drawer is not mounted.');
    state.originalDrawer = drawer as ElementHandle<HTMLElement>;
  }
}

async function openTeamsFromAvatar(page: Page): Promise<void> {
  await page.getByTestId('identity-self').click();
  await page.getByTestId('identity-manage-teams').click();
  await expect(page.getByTestId('management-drawer')).toBeVisible();
  await expect(page.getByTestId('teams-screen')).toBeVisible({ timeout: 15_000 });
  await rememberDrawer(page);
}

Given(
  'a member is viewing a knowledge graph for management tabs',
  async ({ page, workspaceFactory }) => {
    await openWorkspace(page, workspaceFactory, 'member');
  },
);

Given(
  'an administrator is viewing a knowledge graph for management tabs',
  async ({ page, workspaceFactory }) => {
    await openWorkspace(page, workspaceFactory, 'administrator');
  },
);

When('they open Teams from the current-user menu', async ({ page }) => {
  await openTeamsFromAvatar(page);
});

When('they open {string} from the current-user menu', async ({ page }, name: string) => {
  const menuItemTestId = AVATAR_MENU_TEST_ID_BY_TAB[name];
  if (!menuItemTestId) throw new Error(`Unknown avatar-menu destination "${name}".`);
  await page.getByTestId('identity-self').click();
  await page.getByTestId(menuItemTestId).click();
  await waitForSelectedPanel(page, name);
});

When('they reopen Teams from the current-user menu', async ({ page }) => {
  const state = scenarioState(page);
  state.originalDrawer = undefined;
  await openTeamsFromAvatar(page);
});

Then(
  'the management tab list should contain, in order:',
  async ({ page }, dataTable: { raw(): string[][] }) => {
    const expected = dataTable.raw().flat();
    const tabList = page.getByRole('tablist', { name: 'Management sections' });
    await expect(tabList).toBeVisible();
    await expect(tabList.getByRole('tab')).toHaveText(expected);
  },
);

Then('the management drawer should show the Teams panel', async ({ page }) => {
  await expect(page.getByRole('tab', { name: 'Teams' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('teams-screen')).toBeVisible();
});

Then('the management drawer should show the Account panel', async ({ page }) => {
  await expect(page.getByRole('tab', { name: 'Account' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('account-settings')).toBeVisible();
});

Then('the management drawer should show the Knowledge bases panel', async ({ page }) => {
  await expect(page.getByRole('tab', { name: 'Knowledge bases' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('knowledgebases-screen')).toBeVisible();
});

Then('the management drawer should show the Users panel', async ({ page }) => {
  await expect(page.getByRole('tab', { name: 'Users' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('admin-screen')).toBeVisible();
});

Then(
  'the management drawer should show the {string} panel as its only drawer',
  async ({ page }, name: string) => {
    await waitForSelectedPanel(page, name);
    await expect(page.getByTestId('management-drawer')).toHaveCount(1);
  },
);

Then('the management tabs should not contain avatar-menu actions', async ({ page }) => {
  const tabList = page.getByRole('tablist', { name: 'Management sections' });
  await expect(tabList.getByRole('tab', { name: 'Log out' })).toHaveCount(0);
});

When('they note the management drawer and collaboration document', async ({ page }) => {
  await rememberDrawer(page);
  const state = scenarioState(page);
  state.providerHandle = await page.evaluateHandle(() => {
    // @ts-expect-error The provider is exposed by the application for E2E diagnostics.
    return window.yjsProvider;
  });
  expect(await state.providerHandle.evaluate((provider) => provider != null)).toBe(true);
  state.providerLifecycleCounts = await page.evaluate(() => {
    // @ts-expect-error Provider lifecycle counters are exposed for E2E diagnostics.
    return { ...window.__yjsProviderLifecycleCounts };
  });
  state.ydocClientId = await page.evaluate(() => {
    // @ts-expect-error Y.Doc is exposed by the application for E2E diagnostics.
    return window.ydoc?.clientID ?? undefined;
  });
  expect(state.ydocClientId).toBeDefined();
});

When('they select their team in the management drawer', async ({ page }) => {
  const { entry } = scenarioState(page);
  if (!entry.team) throw new Error('The member workspace has no team.');
  await page.getByTestId(`teams-select-${entry.team.name}`).click();
  await expect(page.getByTestId('team-detail-name')).toHaveText(entry.team.name);
});

Then('the canonical management URL should select that team in the Teams panel', async ({ page }) => {
  const { entry } = scenarioState(page);
  if (!entry.team) throw new Error('The member workspace has no team.');
  const expectedPath = editorPath(await readPublicSlug(entry.kbId, entry.userToken));
  await expect.poll(() => {
    const url = new URL(page.url());
    return {
      pathname: url.pathname,
      panel: url.searchParams.get('panel'),
      team: url.searchParams.get('team'),
      knowledgebase: url.searchParams.get('knowledgebase'),
      user: url.searchParams.get('user'),
    };
  }).toEqual({
    pathname: expectedPath,
    panel: 'teams',
    team: entry.team.teamId,
    knowledgebase: null,
    user: null,
  });
});

When('they select the {string} management tab', async ({ page }, name: string) => {
  await page.getByRole('tab', { name, exact: true }).click();
  await waitForSelectedPanel(page, name);
});

When('they press Home on the active management tab', async ({ page }) => {
  const state = scenarioState(page);
  const teamsTab = page.getByRole('tab', { name: 'Teams', exact: true });
  await teamsTab.focus();
  state.historySnapshot = await page.evaluate(() => ({
    length: window.history.length,
    url: window.location.href,
  }));
  await page.keyboard.press('Home');
});

Then('management history should not gain an entry', async ({ page }) => {
  const snapshot = scenarioState(page).historySnapshot;
  if (!snapshot) throw new Error('Management history was not recorded.');
  expect(await page.evaluate(() => window.history.length)).toBe(snapshot.length);
  expect(page.url()).toBe(snapshot.url);
});

When('they move to the next management tab with the keyboard', async ({ page }) => {
  const teamsTab = page.getByRole('tab', { name: 'Teams', exact: true });
  await teamsTab.focus();
  await page.keyboard.press('ArrowRight');
  await waitForSelectedPanel(page, 'Account');
});

Then('the canonical management URL should select only the Account panel', async ({ page }) => {
  const { entry } = scenarioState(page);
  const expectedPath = editorPath(await readPublicSlug(entry.kbId, entry.userToken));
  await expect.poll(() => {
    const url = new URL(page.url());
    return { pathname: url.pathname, query: url.searchParams.toString() };
  }).toEqual({
    pathname: expectedPath,
    query: 'panel=account',
  });
});

Then('the original management drawer should still be open', async ({ page }) => {
  const originalDrawer = scenarioState(page).originalDrawer;
  if (!originalDrawer) throw new Error('The original management drawer was not recorded.');
  expect(await originalDrawer.evaluate((element) => element.isConnected)).toBe(true);
  await expect(page.getByTestId('management-drawer')).toHaveCount(1);
});

Then('the active collaboration document should not have reconnected', async ({ page }) => {
  const state = scenarioState(page);
  if (!state.providerHandle) throw new Error('The collaboration provider was not recorded.');
  if (!state.providerLifecycleCounts) throw new Error('Provider lifecycle counts were not recorded.');
  await waitForDrawerAnimations(page);

  const stability = await page.getByTestId('management-drawer').evaluate(
    async (drawer, { baseline, windowMs }) => {
      type Violation = { atMs: number; counts: typeof baseline };
      const { promise, resolve } = Promise.withResolvers<{
        violation: Violation | null;
        counts: typeof baseline;
        observedFrames: number;
      }>();
      const startedAt = performance.now();
      let violation: Violation | null = null;
      let observedFrames = 0;

      const inspect = (now: number) => {
        // @ts-expect-error Provider lifecycle counters are exposed for E2E diagnostics.
        const current = { ...window.__yjsProviderLifecycleCounts };
        if (
          violation === null
          && (
            current.connect !== baseline.connect
            || current.disconnect !== baseline.disconnect
            || current.close !== baseline.close
          )
        ) {
          violation = { atMs: now - startedAt, counts: current };
        }
        observedFrames += 1;

        if (now - startedAt >= windowMs && observedFrames >= 2) {
          resolve({ violation, counts: current, observedFrames });
          return;
        }
        requestAnimationFrame(inspect);
      };

      requestAnimationFrame(inspect);
      return promise;
    },
    { baseline: state.providerLifecycleCounts, windowMs: PROVIDER_STABILITY_WINDOW_MS },
  );

  expect(stability).toEqual({
    violation: null,
    counts: state.providerLifecycleCounts,
    observedFrames: expect.any(Number),
  });
  expect(await state.providerHandle.evaluate((provider) => {
    // @ts-expect-error The provider is exposed by the application for E2E diagnostics.
    return provider === window.yjsProvider;
  })).toBe(true);
  expect(state.ydocClientId).toBeDefined();
  await expect.poll(() => page.evaluate(() => {
    // @ts-expect-error Y.Doc is exposed by the application for E2E diagnostics.
    return window.ydoc?.clientID ?? undefined;
  })).toBe(state.ydocClientId);
});

Then('the {string} management tab should be selected', async ({ page }, name: string) => {
  const selectedTab = page.getByRole('tab', { name, exact: true });
  await expect(selectedTab).toHaveAttribute('aria-selected', 'true');
  await expect(selectedTab).toHaveAttribute('tabindex', '0');
});

When('they press the browser back button in management history', async ({ page }) => {
  const before = page.url();
  await page.goBack({ waitUntil: 'commit' });
  await expect.poll(() => page.url()).not.toBe(before);
});

When('they press the browser forward button in management history', async ({ page }) => {
  const before = page.url();
  await page.goForward({ waitUntil: 'commit' });
  await expect.poll(() => page.url()).not.toBe(before);
});

Then('the selected team detail should be restored', async ({ page }) => {
  const { entry } = scenarioState(page);
  if (!entry.team) throw new Error('The member workspace has no team.');
  await expect(page.getByTestId('team-detail-name')).toHaveText(entry.team.name, { timeout: 15_000 });
});

When('they reload the management drawer', async ({ page }) => {
  await page.reload();
  await expect(page.getByTestId('management-drawer')).toBeVisible({ timeout: 15_000 });
});

When('they press Escape in the management drawer tabs', async ({ page }) => {
  await page.keyboard.press('Escape');
});

When('they use the management drawer close button', async ({ page }) => {
  await page.getByTestId('management-drawer-close').click();
});

Then('the management drawer should close', async ({ page }) => {
  await expect(page.getByTestId('management-drawer')).toHaveCount(0, { timeout: 2_000 });
});

Then('focus should return to the current-user avatar', async ({ page }) => {
  await expect(page.getByTestId('identity-self')).toBeFocused();
});

Then('the management drawer should use the {word} width', async ({ page }, variant: string) => {
  const pixels = await readSettledDrawerWidth(page, variant);
  scenarioState(page).drawerWidth = { variant, pixels };
});

Then(
  'the management drawer should animate from {word} to {word} width',
  async ({ page }, fromVariant: string, toVariant: string) => {
    assertDrawerWidthVariant(fromVariant);
    assertDrawerWidthVariant(toVariant);
    const previous = scenarioState(page).drawerWidth;
    expect(previous?.variant).toBe(fromVariant);

    const drawer = page.getByTestId('management-drawer');
    await expect(drawer).toHaveAttribute('data-width', toVariant);
    const transition = await drawer.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        property: style.transitionProperty,
        durationMs: Math.max(
          ...style.transitionDuration.split(',').map((value) => Number.parseFloat(value) * (value.includes('ms') ? 1 : 1000)),
        ),
      };
    });
    expect(transition.property.split(',').map((value) => value.trim())).toContain('width');
    expect(transition.durationMs).toBeGreaterThan(0);
    expect(transition.durationMs).toBeLessThanOrEqual(300);

    const pixels = await readSettledDrawerWidth(page, toVariant);
    const direction = Math.sign(EXPECTED_WIDTH_ORDER[toVariant] - EXPECTED_WIDTH_ORDER[fromVariant]);
    expect(Math.sign(pixels - previous!.pixels)).toBe(direction);
    scenarioState(page).drawerWidth = { variant: toVariant, pixels };
  },
);

Then(
  'every management tab should be usable in the {word} drawer',
  async ({ page }, width: string) => {
    assertDrawerWidthVariant(width);
    const selectedTab = page.getByRole('tab', { selected: true });
    await expect(selectedTab).toBeVisible();
    await expect(page.getByTestId('management-drawer')).toHaveAttribute('data-width', width);
    await waitForDrawerAnimations(page);

    const drawer = page.getByTestId('management-drawer');
    const tabList = page.getByRole('tablist', { name: 'Management sections' });
    await expect.poll(async () => {
      const [drawerBox, tabListBox] = await Promise.all([
        drawer.boundingBox(),
        tabList.boundingBox(),
      ]);
      if (!drawerBox || !tabListBox) return false;
      return tabListBox.x >= drawerBox.x
        && tabListBox.x + tabListBox.width <= drawerBox.x + drawerBox.width + 1;
    }).toBe(true);

    const overflow = await tabList.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        clientWidth: element.clientWidth,
        scrollWidth: element.scrollWidth,
        overflowX: style.overflowX,
      };
    });
    expect(
      overflow.scrollWidth <= overflow.clientWidth
      || overflow.overflowX === 'auto'
      || overflow.overflowX === 'scroll',
    ).toBe(true);

    const tabs = tabList.getByRole('tab');
    for (let index = 0; index < await tabs.count(); index += 1) {
      const tab = tabs.nth(index);
      await tab.scrollIntoViewIfNeeded();
      await expect(tab).toBeVisible();
      await expect(tab).toBeEnabled();
      await tab.focus();
      await expect(tab).toBeFocused();
      const tabBox = await tab.boundingBox();
      const viewportBox = await tabList.boundingBox();
      if (!tabBox || !viewportBox) throw new Error('A management tab has no layout box.');
      expect(tabBox.x).toBeGreaterThanOrEqual(viewportBox.x - 1);
      expect(tabBox.x + tabBox.width).toBeLessThanOrEqual(viewportBox.x + viewportBox.width + 1);
    }

    const before = await page.evaluate(() => ({ length: window.history.length, url: location.href }));
    await selectedTab.click();
    expect(await page.evaluate(() => window.history.length)).toBe(before.length);
    expect(page.url()).toBe(before.url);
  },
);
