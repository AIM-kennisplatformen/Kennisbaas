import { expect, type APIRequestContext } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';

type KnowledgebaseSwitchingState = { staleKnowledgebaseToken?: string };
const states = new WeakMap<object, KnowledgebaseSwitchingState>();

function getState(scenarioKey: object): KnowledgebaseSwitchingState {
  let state = states.get(scenarioKey);
  if (!state) {
    state = {};
    states.set(scenarioKey, state);
  }
  return state;
}

const BACKEND_URL = 'http://localhost:8000';

async function ensureDevWorkspaceSeeded(request: APIRequestContext): Promise<void> {
  const response = await request.get(`${BACKEND_URL}/auth/dev-users?reconcile=true`);
  expect(
    response.status(),
    'The dev workspace seed could not be reconciled before opening a seeded knowledgebase',
  ).toBe(200);
}

Given(
  'I am authenticated and authorized for the Demand Research knowledgebase',
  async ({ graphPage, page, request, workspaceFactory }) => {
    const admin = await workspaceFactory.getAdminAccount();
    const readKnowledgebases = async () => {
      const response = await request.get(`${BACKEND_URL}/registry/knowledgebases`, {
        headers: { Authorization: `Bearer ${admin.token}` },
      });
      expect(response.ok()).toBe(true);
      return await response.json();
    };
    let knowledgebases = await readKnowledgebases();
    let knowledgebase = knowledgebases.find((candidate) => candidate.slug === 'demand-research');
    if (!knowledgebase) {
      await ensureDevWorkspaceSeeded(request);
      knowledgebases = await readKnowledgebases();
      knowledgebase = knowledgebases.find((candidate) => candidate.slug === 'demand-research');
    }
    expect(knowledgebase, 'Demand Research must exist in the local registry').toBeTruthy();

    const loginResponse = await request.post(`${BACKEND_URL}/auth/kb-login`, {
      headers: { Authorization: `Bearer ${admin.token}` },
      data: { kb_slug: knowledgebase.slug, admin_context: true },
    });
    expect(loginResponse.ok()).toBe(true);
    const { token } = await loginResponse.json();
    const entry = {
      account: admin,
      knowledgebase: {
        kbId: knowledgebase.kb_id,
        name: knowledgebase.name,
        slug: knowledgebase.slug,
        schemaName: knowledgebase.schema_name,
      },
      userToken: admin.token,
      kbToken: token,
      adminContext: true,
    };

    await workspaceFactory.installEntry(page, entry);
    graphPage.setWorkspace(entry);
    await graphPage.goto();
  },
);

Given('the Demand graph is connected', async ({ graphPage, page }) => {
  await graphPage.waitForGraphLoaded();
  await expect
    .poll(() => page.evaluate(() => {
      const startupState = window.yjsStartup?.startupState ?? null;
      return {
        startupReady: startupState === 'ready' || startupState === 'missing-doc-and-seeded',
        hasDemandSeed: (window.ydoc?.getMap('entities').size ?? 0) > 400,
      };
    }), {
      timeout: 30_000,
      message: 'The Demand graph did not finish hydrating its seeded entities',
    })
    .toEqual({ startupReady: true, hasDemandSeed: true });
});

When('I open the knowledgebase switcher', async ({ page }) => {
  await page.getByTestId('identity-kb-name').click();
  await expect(page.getByTestId('identity-switch-popover')).toBeVisible();
});

Then('the knowledgebase choices should load promptly', async ({ page }) => {
  await expect(page.getByTestId('identity-switch-list')).toBeVisible({ timeout: 5_000 });
  await expect(page.getByTestId('identity-switch-loading')).toHaveCount(0);
});

Then('the switcher should group teams under knowledgebases', async ({ page }) => {
  const group = page.locator('[data-testid^="identity-switch-kb-group-"]').filter({
    has: page.getByTestId('identity-switch-option-kb').filter({ hasText: /^Demand Research$/ }),
  });
  await expect(group).toHaveCount(1);
  await expect(group.getByTestId('identity-switch-option-team')).toHaveText('Administrator access');
});

When('I reload the current knowledgebase', async ({ page }) => {
  await page.reload();
});

Given('the stored knowledgebase token is stale', async ({ page, scenarioKey }) => {
  const state = getState(scenarioKey);
  state.staleKnowledgebaseToken = await page.evaluate(() => {
    const current = window.sessionStorage.getItem('kg.auth.token');
    if (!current) throw new Error('No knowledgebase token exists to make stale');
    const [header, payload] = current.split('.');
    return `${header}.${payload}.invalid-signature`;
  });
  await page.addInitScript((token) => {
    window.sessionStorage.setItem('kg.auth.token', token);
  }, state.staleKnowledgebaseToken);
  await page.evaluate(
    (token) => window.sessionStorage.setItem('kg.auth.token', token),
    state.staleKnowledgebaseToken,
  );
});

Then('the Demand graph should load again', async ({ graphPage, page }) => {
  await graphPage.waitForGraphLoaded();
  await expect
    .poll(
      async () => page.evaluate(() => window.ydoc?.getMap('entities').size ?? 0),
      {
        timeout: 20_000,
        message: 'The Demand graph did not become available after reloading',
      },
    )
    .toBeGreaterThan(400);
});

Then('the Demand schema should load without a network error', async ({ page }) => {
  await expect
    .poll(() => page.evaluate(() => {
      const startup = window.yjsStartup;
      return startup?.startupState ?? null;
    }), { timeout: 20_000 })
    .not.toBe('error');
  await expect(page.getByTestId('collaboration-error-state')).toHaveCount(0);
});

Then('structured sync startup should succeed', async ({ page }) => {
  await expect
    .poll(() => page.evaluate(() => {
      const startupState = window.yjsStartup?.startupState ?? null;
      return {
        startupReady: startupState === 'ready' || startupState === 'missing-doc-and-seeded',
        errorKind: window.yjsStartup?.errorKind ?? null,
      };
    }), {
      timeout: 20_000,
    })
    .toEqual({ startupReady: true, errorKind: null });
});

Then('the stored knowledgebase token should be renewed', async ({ page, scenarioKey }) => {
  const staleKnowledgebaseToken = getState(scenarioKey).staleKnowledgebaseToken;
  if (!staleKnowledgebaseToken) throw new Error('No stale knowledgebase token was recorded');
  await expect
    .poll(() => page.evaluate(() => window.sessionStorage.getItem('kg.auth.token')), {
      timeout: 15_000,
    })
    .not.toBe(staleKnowledgebaseToken);
  const token = await page.evaluate(() => window.sessionStorage.getItem('kg.auth.token'));
  expect(token?.split('.')).toHaveLength(3);
});

When(
  'I switch to {string} from the graph header',
  async ({ page, request }, knowledgebaseName: string) => {
    await ensureDevWorkspaceSeeded(request);
    await page.getByTestId('identity-kb-name').click();
    const group = page.locator('[data-testid^="identity-switch-kb-group-"]').filter({
      has: page.getByTestId('identity-switch-option-kb').filter({
        hasText: new RegExp(`^${knowledgebaseName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
      }),
    });
    const option = group.getByRole('button');
    await expect(option).toHaveCount(1, { timeout: 15_000 });
    await option.click();
    await expect(page).toHaveURL(/\/kb\/world-cuisine$/);
  },
);

Then('only the World Cuisine graph data should be rendered', async ({ page }) => {
  await expect
    .poll(
      async () => page.evaluate(() => {
        const entities = window.ydoc?.getMap('entities');
        const entityIds = window.ydoc?.getArray('entityIds');
        const edges = window.ydoc?.getMap('edges');
        return {
          entities: entities?.size ?? 0,
          entityIds: entityIds?.length ?? 0,
          edges: edges?.size ?? 0,
          renderedNodes: document.querySelectorAll('.react-flow__node').length,
        };
      }),
      {
        timeout: 20_000,
        message: 'The switched graph did not converge to the World Cuisine seed only',
      },
    )
    .toEqual({
      entities: 34,
      entityIds: 34,
      edges: 52,
      renderedNodes: 34,
    });

  await expect(page.locator('.react-flow__node').filter({ hasText: 'Luna Rivers' })).toHaveCount(0);
  await expect(
    page.locator('.react-flow__node').filter({
      hasText: 'Margaux Delacroix',
    }),
  ).toHaveCount(1);
});

Then('the World Cuisine graph should be laid out', async ({ page }) => {
  await expect
    .poll(
      async () => page.evaluate(() => {
        const entities = Array.from(window.ydoc?.getMap('entities').values() ?? [])
          .filter((entity) => entity?.type_name === 'chef' || entity?.type_name === 'restaurant');
        const positions = new Set(
          entities.map((entity) => `${entity.position_x},${entity.position_y}`),
        );
        return positions.size;
      }),
      {
        timeout: 30_000,
        message: 'World Cuisine nodes remained stacked at one position after switching',
      },
    )
    .toBeGreaterThan(1);
});