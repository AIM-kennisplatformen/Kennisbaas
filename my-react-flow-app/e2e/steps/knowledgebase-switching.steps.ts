import { expect, type APIRequestContext, type Page, type Route } from '@playwright/test';
import { Given, When, Then, test } from '../fixtures/test';
import type { WorkspaceEntry } from '../support/test-workspace';
import {
  flushKnowledgebaseDocument,
  resolveHocuspocusServiceToken,
} from '../support/api-helpers';
import { editorPath } from '../support/published-site';

type ProjectionTeam = 'A' | 'B';

type PreservationSnapshot = {
  entityCount: number;
  edgeCount: number;
  preservedEdit: string;
  wikiRootName: string;
  wikiState: string;
};

type SameKnowledgebaseSwitchState = {
  entries: Record<ProjectionTeam, WorkspaceEntry>;
  nodeIds: Record<ProjectionTeam, string>;
  subsetValues: Record<ProjectionTeam, string>;
  expectedVisibleIds: Record<ProjectionTeam, string[]>;
  schemaResponseBaseline: number;
  schemaResponses: Array<{ teamId: string; assignedValues: string[] }>;
  schemaRoute: { pattern: string; handler: (route: Route) => Promise<void> };
  roomName: string;
  preservationBeforeSwitch: PreservationSnapshot;
  releaseSchema?: () => void;
  heldSchema?: Promise<void>;
};

type KnowledgebaseSwitchingState = {
  staleKnowledgebaseToken?: string;
  demandEntry?: WorkspaceEntry;
  sameKnowledgebase?: SameKnowledgebaseSwitchState;
};
const states = new WeakMap<object, KnowledgebaseSwitchingState>();

function getState(scenarioKey: object): KnowledgebaseSwitchingState {
  let state = states.get(scenarioKey);
  if (!state) {
    state = {};
    states.set(scenarioKey, state);
  }
  return state;
}
const HOCUSPOCUS_CONTROL_URL = process.env.HOCUSPOCUS_CONTROL_URL || 'http://localhost:1235';

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';

async function ensureDevWorkspaceSeeded(request: APIRequestContext): Promise<void> {
  const response = await request.get(`${BACKEND_URL}/auth/dev-users?reconcile=true`);
  expect(
    response.status(),
    'The dev workspace seed could not be reconciled before opening a seeded knowledgebase',
  ).toBe(200);
}

function requireSameKnowledgebaseState(scenarioKey: object): SameKnowledgebaseSwitchState {
  const state = getState(scenarioKey).sameKnowledgebase;
  if (!state) {
    throw new Error('The same-knowledgebase team switching workspace is not ready');
  }
  return state;
}

async function capturePreservationSnapshot(page: Page): Promise<PreservationSnapshot> {
  return page.evaluate(() => {
    const ydoc = window.ydoc;
    if (!ydoc) throw new Error('The collaboration document is unavailable');
    const entities = ydoc.getMap('entities');
    const editedEntity = Array.from(entities.values()).map((record) => window.graphRecords.readGraphRecord(record)).find(
      (entity) => entity?.label === 'Team A projection node',
    );
    const editedEntityId = String(editedEntity?.concept_uuid ?? '');
    const wikiRootName = editedEntityId ? `wiki-root-${editedEntityId}` : '';
    const wikiRoot = wikiRootName ? ydoc.share.get(wikiRootName) : null;
    return {
      entityCount: entities.size,
      edgeCount: ydoc.getMap('edges').size,
      preservedEdit: String(editedEntity?.description ?? ''),
      wikiRootName,
      wikiState: JSON.stringify(wikiRoot?.toJSON?.() ?? null),
    };
  });
}

async function switchToProjectionTeam(
  page: Page,
  state: SameKnowledgebaseSwitchState,
  teamKey: ProjectionTeam,
): Promise<void> {
  const entry = state.entries[teamKey];
  if (!entry.team) throw new Error(`Projection team ${teamKey} is unavailable`);
  state.preservationBeforeSwitch = await capturePreservationSnapshot(page);
  state.schemaResponseBaseline = state.schemaResponses.length;
  await page.getByTestId('identity-kb-name').click();
  const option = page.getByTestId(
    `identity-switch-option-${entry.team.teamId}-${entry.knowledgebase.slug}`,
  );
  await expect(option).toBeVisible({ timeout: 15_000 });
  await option.click();
}

async function expectActiveTeam(
  page: Page,
  state: SameKnowledgebaseSwitchState,
  teamKey: ProjectionTeam,
): Promise<void> {
  const entry = state.entries[teamKey];
  if (!entry.team) throw new Error(`Projection team ${teamKey} is unavailable`);
  await expect(page.getByTestId('identity-team-name')).toContainText(entry.team.name);
  await expect.poll(() => page.evaluate(() => {
    const currentEntry = JSON.parse(
      window.sessionStorage.getItem('kg.kb.currentEntry') || 'null',
    );
    const token = window.sessionStorage.getItem('kg.auth.token');
    const encodedPayload = token?.split('.')[1] || '';
    const payload = encodedPayload
      ? JSON.parse(window.atob(encodedPayload.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(encodedPayload.length / 4) * 4, '=')))
      : null;
    return {
      teamId: currentEntry?.teamId ?? null,
      teamName: currentEntry?.teamName ?? null,
      tokenTeamId: payload?.team_id ?? null,
    };
  })).toEqual({
    teamId: entry.team.teamId,
    teamName: entry.team.name,
    tokenTeamId: entry.team.teamId,
  });
}

async function expectProjection(
  page: Page,
  state: SameKnowledgebaseSwitchState,
  visibleTeam: ProjectionTeam,
): Promise<void> {
  await expect.poll(() => page.locator('.react-flow__node').evaluateAll(
    (nodes) => nodes.map((node) => node.getAttribute('data-id')).sort(),
  ), { timeout: 15_000 }).toEqual(state.expectedVisibleIds[visibleTeam]);
}

async function expectSchemaForTeam(
  state: SameKnowledgebaseSwitchState,
  teamKey: ProjectionTeam,
): Promise<void> {
  const team = state.entries[teamKey].team;
  if (!team) throw new Error(`Projection team ${teamKey} is unavailable`);
  await expect.poll(() => state.schemaResponses.slice(state.schemaResponseBaseline).findLast(
    (response) => response.teamId === team.teamId,
  ) ?? null).toEqual({
    teamId: team.teamId,
    assignedValues: [state.subsetValues[teamKey]],
  });
}

async function expectCollaborationForTeam(
  page: Page,
  state: SameKnowledgebaseSwitchState,
  teamKey: ProjectionTeam,
): Promise<void> {
  const team = state.entries[teamKey].team;
  if (!team) throw new Error(`Projection team ${teamKey} is unavailable`);
  await expect.poll(() => page.evaluate(() => {
    const provider = window.yjsProvider;
    const storedToken = window.sessionStorage.getItem('kg.auth.token');
    const startupState = window.yjsStartup?.startupState ?? null;
    return {
      roomName: provider?.configuration?.name ?? null,
      providerUsesStoredToken: provider?.configuration?.token === storedToken,
      providerSynced: provider?.synced === true,
      startupReady: startupState === 'ready' || startupState === 'missing-doc-and-seeded',
    };
  }), { timeout: 20_000 }).toEqual({
    roomName: state.roomName,
    providerUsesStoredToken: true,
    providerSynced: true,
    startupReady: true,
  });
}

Given(
  'I am authenticated and authorized for the Demand Research knowledgebase',
  async ({ graphPage, page, request, workspaceFactory, scenarioKey }) => {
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
    getState(scenarioKey).demandEntry = entry;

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
        providerSynced: window.yjsProvider?.synced === true,
        roomName: window.yjsProvider?.configuration?.name ?? null,
        hasDemandIdentity: Array.from(window.ydoc?.getMap('entities').values() ?? [])
          .some((record) => window.graphRecords.readGraphRecord(record)?.label === 'Responsible Data Framework'),
        hasDemandSeed: (window.ydoc?.getMap('entities').size ?? 0) > 400,
      };
    }), {
      timeout: 30_000,
      message: 'The Demand graph did not finish hydrating its seeded entities',
    })
    .toEqual({ startupReady: true, providerSynced: true, roomName: 'kb-demand-research', hasDemandIdentity: true, hasDemandSeed: true });
});

When('I open the knowledgebase switcher', async ({ page }) => {
  await page.getByTestId('identity-kb-name').click();
  await expect(page.getByTestId('identity-switch-popover')).toBeVisible();
});

Then('the knowledgebase choices should load promptly', async ({ page }) => {
  await expect(page.getByTestId('identity-switch-list')).toBeVisible({ timeout: 5_000 });
  await expect(page.getByTestId('identity-switch-loading')).toHaveCount(0);
});

Then('the switcher should group teams under knowledgebases', async ({ page, scenarioKey }) => {
  const entry = getState(scenarioKey).demandEntry;
  if (!entry) throw new Error('The Demand workspace entry is unavailable');
  const popover = page.getByTestId('identity-switch-popover');
  await expect(popover).toBeVisible();
  const group = popover.getByTestId(`identity-switch-kb-group-${entry.knowledgebase.slug}`);
  await expect(group).toBeVisible();
  const option = group.getByTestId(`identity-switch-option-__admin__-${entry.knowledgebase.slug}`);
  await expect(option.getByTestId('identity-switch-option-kb')).toHaveText(entry.knowledgebase.name);
  await expect(option.getByTestId('identity-switch-option-team')).toHaveText('Administrator access');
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
  await page.evaluate(
    (token) => window.sessionStorage.setItem('kg.auth.token', token),
    state.staleKnowledgebaseToken,
  );
});

Then('the Demand graph should load again', async ({ page }) => {
  test.setTimeout(120_000);
  await expect
    .poll(
      () => page.evaluate(() => {
        const startupState = window.yjsStartup?.startupState;
        return {
          startupReady: startupState === 'ready' || startupState === 'missing-doc-and-seeded',
          providerSynced: window.yjsProvider?.synced === true,
          roomName: window.yjsProvider?.configuration?.name ?? null,
          hasDemandIdentity: Array.from(window.ydoc?.getMap('entities').values() ?? [])
            .some((record) => window.graphRecords.readGraphRecord(record)?.label === 'Responsible Data Framework'),
          hasDemandSeed: (window.ydoc?.getMap('entities').size ?? 0) > 400,
        };
      }),
      {
        timeout: 90_000,
      },
    )
    .toEqual({ startupReady: true, providerSynced: true, roomName: 'kb-demand-research', hasDemandIdentity: true, hasDemandSeed: true });
});

Then('the Demand schema should load without a network error', async ({ page }) => {
  await expect
    .poll(() => page.evaluate(() => {
      const startup = window.yjsStartup;
      return startup?.startupState ?? null;
    }), { timeout: 20_000 })
    .toMatch(/^(ready|missing-doc-and-seeded)$/);
  await expect(page.getByTestId('collaboration-error-state')).toHaveCount(0);
});

Then('structured sync startup should succeed', async ({ page }) => {
  await expect
    .poll(() => page.evaluate(() => ({
      state: window.yjsStartup?.startupState ?? null,
      errorKind: window.yjsStartup?.errorKind ?? null,
      synced: window.yjsProvider?.synced === true,
    })), { timeout: 20_000 })
    .toMatchObject({ state: expect.stringMatching(/^(ready|missing-doc-and-seeded)$/), errorKind: null, synced: true });
});

Then('the stored knowledgebase token should be renewed', async ({ page, request, graphPage, scenarioKey }) => {
  const staleKnowledgebaseToken = getState(scenarioKey).staleKnowledgebaseToken;
  if (!staleKnowledgebaseToken) throw new Error('No stale knowledgebase token was recorded');
  const entry = getState(scenarioKey).demandEntry;
  if (!entry) throw new Error('No expected Demand entry context was recorded');
  await expect
    .poll(() => page.evaluate(() => window.sessionStorage.getItem('kg.auth.token')), {
      timeout: 15_000,
    })
    .not.toBe(staleKnowledgebaseToken);
  const token = await page.evaluate(() => window.sessionStorage.getItem('kg.auth.token'));
  expect(token).toBeTruthy();
  const response = await request.post(`${BACKEND_URL}/auth/verify`, {
    data: { token, document_name: 'kb-demand-research' },
  });
  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({
    kb_slug: graphPage.kbSlug,
    schema_name: entry.knowledgebase.schemaName,
    username: entry.account.name || entry.account.email,
    team_id: null,
    is_admin_context: true,
  });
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
    const userToken = await page.evaluate(() => window.localStorage.getItem('kg.auth.userToken'));
    const knowledgebasesResponse = await request.get(`${BACKEND_URL}/registry/knowledgebases`, {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    expect(knowledgebasesResponse.ok()).toBe(true);
    const knowledgebases = (await knowledgebasesResponse.json()) as Array<{ slug: string; public_slug: string }>;
    const worldCuisine = knowledgebases.find((candidate) => candidate.slug === 'world-cuisine');
    expect(worldCuisine?.public_slug, 'World Cuisine must have a public slug').toBeTruthy();
    await expect(page).toHaveURL((url) => url.pathname === editorPath(worldCuisine!.public_slug));
  },
);

Then('only the World Cuisine graph data should be rendered', async ({ page }) => {
  await expect
    .poll(
      async () => page.evaluate(() => {
        const entities = window.ydoc?.getMap('entities');
        const edges = window.ydoc?.getMap('edges');
        return {
          entities: entities?.size ?? 0,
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
          .map((record) => window.graphRecords.readGraphRecord(record));
        return {
          entityCount: entities.length,
          allPositioned: entities.every((entity) => Number.isFinite(entity.position_x)
            && Number.isFinite(entity.position_y)),
          distinctPositions: new Set(entities.map(
            (entity) => `${entity.position_x},${entity.position_y}`,
          )).size,
        };
      }),
      {
        timeout: 30_000,
        message: 'World Cuisine nodes remained stacked at one position after switching',
      },
    )
    .toEqual({ entityCount: 34, allPositioned: true, distinctPositions: 34 });
});

Given(
  'I belong to two teams with disjoint subsets in one knowledgebase',
  async ({ graphPage, page, scenarioKey, workspaceFactory }) => {
    const entryA = await workspaceFactory.enterAsUser(
      'Same knowledgebase switcher',
      'same-knowledgebase-switching',
      'Projection team A',
      'demand',
    );
    const entryB = await workspaceFactory.enterAsUser(
      'Same knowledgebase switcher',
      'same-knowledgebase-switching',
      'Projection team B',
      'demand',
    );
    if (!entryA.team || !entryB.team) throw new Error('Both projection teams are required');
    expect(entryB.account.userId).toBe(entryA.account.userId);
    expect(entryB.knowledgebase.kbId).toBe(entryA.knowledgebase.kbId);

    const subsetValues: Record<ProjectionTeam, string> = {
      A: 'Team A only',
      B: 'Team B only',
    };
    await workspaceFactory.replaceSubsetValues(entryA.knowledgebase, Object.values(subsetValues));
    await workspaceFactory.replaceTeamSubsets(entryA.knowledgebase, entryA.team, [subsetValues.A]);
    await workspaceFactory.replaceTeamSubsets(entryA.knowledgebase, entryB.team, [subsetValues.B]);

    const schemaResponses: SameKnowledgebaseSwitchState['schemaResponses'] = [];
    const schemaPattern = '**/schema/knowledgebases/**/concept-types*';
    const schemaHandler = async (route: Route) => {
      const response = await route.fetch();
      const payload = await response.json() as {
        graph_subset?: { assigned_values?: string[] };
      };
      const url = new URL(route.request().url());
      if (url.pathname.includes(`/${entryA.knowledgebase.slug}/`)) {
        schemaResponses.push({
          teamId: url.searchParams.get('team_id') || '',
          assignedValues: payload.graph_subset?.assigned_values || [],
        });
      }
      await route.fulfill({ response });
    };
    await page.route(schemaPattern, schemaHandler);
    // Individual transition steps can hold the real destination response.

    await workspaceFactory.installEntry(page, entryA);
    graphPage.setWorkspace(entryA);
    await graphPage.goto();
    await expect.poll(() => page.evaluate(() => {
      const startupState = window.yjsStartup?.startupState;
      return startupState === 'ready' || startupState === 'missing-doc-and-seeded';
    }), { timeout: 20_000 }).toBe(true);

    const nodeIds = await page.evaluate((values) => {
      const ydoc = window.ydoc;
      if (!ydoc) throw new Error('The collaboration document is unavailable');
      const idA = crypto.randomUUID();
      const idB = crypto.randomUUID();
      const entities = ydoc.getMap('entities');
      ydoc.transact(() => {
        entities.set(idA, window.graphRecords.createEntityRecord({
          concept_uuid: idA,
          type_name: 'problem',
          label: 'Team A projection node',
          description: 'This edit must survive both team switches',
          domain: [values.A],
          position_x: 160,
          position_y: 160,
          has_wiki: true,
          is_unplaced: false,
        }, window.graphSchema));
        entities.set(idB, window.graphRecords.createEntityRecord({
          concept_uuid: idB,
          type_name: 'problem',
          label: 'Team B projection node',
          description: 'This edit must survive both team switches',
          domain: [values.B],
          position_x: 520,
          position_y: 160,
          has_wiki: true,
          is_unplaced: false,
        }, window.graphSchema));
        const wikiRoot = ydoc.getXmlElement(`wiki-root-${idA}`);
        wikiRoot.setAttribute('issue-106-draft', 'Wiki state survives team switching');
        ydoc.getMap('wikis').set(idA, 'registered');
      });
      return { A: idA, B: idB };
    }, subsetValues);

    await flushKnowledgebaseDocument(
      page,
      HOCUSPOCUS_CONTROL_URL,
      entryA.knowledgebase.slug,
      resolveHocuspocusServiceToken(),
      { waitForLabel: 'Team B projection node' },
    );

    const preservationBeforeSwitch = await capturePreservationSnapshot(page);
    expect(preservationBeforeSwitch.preservedEdit).toBe('This edit must survive both team switches');
    expect(preservationBeforeSwitch.wikiRootName).not.toBe('');
    expect(preservationBeforeSwitch.wikiState).not.toBe('null');
    const expectedVisibleIds = await page.evaluate((values) => {
      const entities = Array.from(window.ydoc!.getMap('entities').values())
        .map((record) => window.graphRecords.readGraphRecord(record));
      const idsFor = (subset: string) => entities.filter((entity) => {
        const domains = Array.isArray(entity.domain) ? entity.domain : entity.domain ? [entity.domain] : [];
        return domains.length === 0 || domains.includes(subset);
      }).map((entity) => String(entity.concept_uuid)).sort();
      return { A: idsFor(values.A), B: idsFor(values.B) };
    }, subsetValues);
    const sameKnowledgebase: SameKnowledgebaseSwitchState = {
      entries: { A: entryA, B: entryB },
      nodeIds,
      subsetValues,
      expectedVisibleIds,
      schemaResponseBaseline: 0,
      schemaResponses,
      schemaRoute: { pattern: schemaPattern, handler: schemaHandler },
      roomName: `kb-${entryA.knowledgebase.slug}`,
      preservationBeforeSwitch,
    };
    getState(scenarioKey).sameKnowledgebase = sameKnowledgebase;
    await expectProjection(page, sameKnowledgebase, 'A');
    await expectSchemaForTeam(sameKnowledgebase, 'A');
  },
);

Then('only team A\'s subset projection should be visible', async ({ page, scenarioKey }) => {
  await expectProjection(page, requireSameKnowledgebaseState(scenarioKey), 'A');
});

Given('team B\'s projection response is delayed', async ({ page, scenarioKey }) => {
  const state = requireSameKnowledgebaseState(scenarioKey);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  state.releaseSchema = release;
  const teamId = state.entries.B.team?.teamId;
  let markHeld!: () => void;
  state.heldSchema = new Promise<void>((resolve) => { markHeld = resolve; });
  await page.route(state.schemaRoute.pattern, async (route) => {
    if (new URL(route.request().url()).searchParams.get('team_id') !== teamId) {
      await route.fallback();
      return;
    }
    markHeld();
    await gate;
    await route.fallback();
  });
});

Then('a blocking wait modal should hide the graph until the projection is ready', async ({ page, scenarioKey }) => {
  const state = requireSameKnowledgebaseState(scenarioKey);
  await state.heldSchema;
  const modal = page.getByTestId('knowledgebase-transition-modal');
  await expect(modal).toBeVisible();
  await expect(page.locator('.react-flow__node')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(modal).toBeVisible();
  await expect(page.locator('[contenteditable="true"]')).toHaveCount(0);
});

When('team B\'s projection response arrives', async ({ scenarioKey }) => {
  const state = requireSameKnowledgebaseState(scenarioKey);
  if (!state.releaseSchema) throw new Error('No delayed projection response exists');
  state.releaseSchema();
});

When(
  'I switch to team B in the current knowledgebase',
  async ({ page, scenarioKey }) => {
    const state = requireSameKnowledgebaseState(scenarioKey);
    await switchToProjectionTeam(page, state, 'B');
  },
);

Then('team B should become the active stored identity', async ({ page, scenarioKey }) => {
  await expectActiveTeam(page, requireSameKnowledgebaseState(scenarioKey), 'B');
});

Then('the schema should be requested for team B\'s subset', async ({ scenarioKey }) => {
  await expectSchemaForTeam(requireSameKnowledgebaseState(scenarioKey), 'B');
});

Then('only team B\'s subset projection should be visible', async ({ page, scenarioKey }) => {
  await expectProjection(page, requireSameKnowledgebaseState(scenarioKey), 'B');
});

Then(
  'collaboration should reconnect to the same room with team B\'s token',
  async ({ page, scenarioKey }) => {
    await expectCollaborationForTeam(page, requireSameKnowledgebaseState(scenarioKey), 'B');
  },
);

Then('the collaboration document and wiki state should be preserved', async ({ page, scenarioKey }) => {
  const state = requireSameKnowledgebaseState(scenarioKey);
  const activeTeamId = await page.evaluate(() => JSON.parse(
    window.sessionStorage.getItem('kg.kb.currentEntry') || 'null',
  )?.teamId ?? null);
  const isFinalAssertion = activeTeamId === state.entries.A.team?.teamId;
  try {
    await expect.poll(() => capturePreservationSnapshot(page)).toEqual(state.preservationBeforeSwitch);
  } finally {
    if (isFinalAssertion) {
      await page.unroute(state.schemaRoute.pattern, state.schemaRoute.handler);
    }
  }
});

Then('team B and its subset projection should be restored', async ({ graphPage, page, scenarioKey }) => {
  const state = requireSameKnowledgebaseState(scenarioKey);
  await graphPage.waitForGraphLoaded();
  await expectActiveTeam(page, state, 'B');
  await expectSchemaForTeam(state, 'B');
  await expectProjection(page, state, 'B');
  await expectCollaborationForTeam(page, state, 'B');
});

When('I switch back to team A in the current knowledgebase', async ({ page, scenarioKey }) => {
  const state = requireSameKnowledgebaseState(scenarioKey);
  await switchToProjectionTeam(page, state, 'A');
});

Then('team A should become the active stored identity', async ({ page, scenarioKey }) => {
  await expectActiveTeam(page, requireSameKnowledgebaseState(scenarioKey), 'A');
});

Then('the schema should be requested for team A\'s subset', async ({ scenarioKey }) => {
  await expectSchemaForTeam(requireSameKnowledgebaseState(scenarioKey), 'A');
});

Then(
  'collaboration should reconnect to the same room with team A\'s token',
  async ({ page, scenarioKey }) => {
    await expectCollaborationForTeam(page, requireSameKnowledgebaseState(scenarioKey), 'A');
  },
);