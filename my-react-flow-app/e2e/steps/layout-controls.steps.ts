import { expect, type Page, type Route } from '@playwright/test';
import { Given, Then, When } from '../fixtures/test';
import {
  flushKnowledgebaseDocument,
  getInternalKnowledgebaseGraph,
  resolveHocuspocusServiceToken,
} from '../support/api-helpers';
import { getYjsEntityByLabel } from '../support/yjs-helpers';
import { SEED_TOTAL_ENTITY_COUNT } from '../support/seed-data';

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';
const HOCUSPOCUS_HEALTH_URL = process.env.HOCUSPOCUS_HEALTH_URL || 'http://localhost:1235';


type LayoutControlState = {
  notedPositionsByUser: Map<string, Map<string, { x: number; y: number }>>;
  notedGeometryByPage: WeakMap<Page, Map<string, NodeGeometry>>;
  storedSeedPositionsByUuid?: Map<string, { x: number; y: number }>;
};

const layoutControlStates = new WeakMap<object, LayoutControlState>();

function getLayoutControlState(scenarioKey: object): LayoutControlState {
  let state = layoutControlStates.get(scenarioKey);
  if (!state) {
    state = { notedPositionsByUser: new Map(), notedGeometryByPage: new WeakMap() };
    layoutControlStates.set(scenarioKey, state);
  }
  return state;
}

type DataTable = { raw(): string[][] };

type NodeGeometry = {
  nodeHeight: number;
  cardHeight: number;
  topHandleOffset: number;
  bottomHandleOffset: number;
};

type SeededLayoutSnapshot = {
  claimStatus: string | null;
  claimClientId: number | null;
  localClientId: number | null;
  isAnimating: boolean | null;
  lastLayoutCompletedSource: string | null;
  autoFcoseStartedAt: number | null;
  autoFcoseCompletedAt: number | null;
  entityCount: number;
  finitePositionCount: number;
  distinctPositionCount: number;
};


function parseTableValue(rawValue: string): { remove: boolean; value?: string | number } {
  if (rawValue === '[missing]') {
    return { remove: true };
  }
  if (rawValue === '[empty]') {
    return { remove: false, value: '' };
  }
  if (/^-?\d+$/.test(rawValue)) {
    return { remove: false, value: Number(rawValue) };
  }
  return { remove: false, value: rawValue };
}

async function getNodeIdByLabel(page: Page, label: string): Promise<string> {
  const entity = await getYjsEntityByLabel(page, label);
  if (!entity?.concept_uuid) {
    throw new Error(`Node "${label}" was not found in Y.js`);
  }
  return String(entity.concept_uuid);
}

async function readNodeGeometry(page: Page, nodeId: string): Promise<NodeGeometry> {
  const node = page.locator(`.react-flow__node[data-id="${nodeId}"]`);
  await expect(node).toBeVisible();
  return node.evaluate((element) => {
    const card = element.querySelector<HTMLElement>('[data-testid="node-drag-handle"]');
    const topHandle = element.querySelector<HTMLElement>('[data-testid="node-source-handle-top"]');
    const bottomHandle = element.querySelector<HTMLElement>('[data-testid="node-source-handle-bottom"]');
    if (!card || !topHandle || !bottomHandle) {
      throw new Error('Node card or source handles were not rendered');
    }

    const viewport = document.querySelector<HTMLElement>('.react-flow__viewport');
    const transform = viewport ? getComputedStyle(viewport).transform : 'none';
    const zoom = transform === 'none' ? 1 : Math.abs(new DOMMatrixReadOnly(transform).a);
    if (!Number.isFinite(zoom) || zoom <= 0) {
      throw new Error(`Invalid React Flow viewport zoom: ${zoom}`);
    }

    const nodeRect = element.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const topRect = topHandle.getBoundingClientRect();
    const bottomRect = bottomHandle.getBoundingClientRect();
    const topHandleCenter = topRect.top + topRect.height / 2;
    const bottomHandleCenter = bottomRect.top + bottomRect.height / 2;
    return {
      nodeHeight: nodeRect.height / zoom,
      cardHeight: cardRect.height / zoom,
      topHandleOffset: (topHandleCenter - cardRect.top) / zoom,
      bottomHandleOffset: (bottomHandleCenter - cardRect.bottom) / zoom,
    };
  });
}

function getNamedSession(userSessions: Map<string, UserSession>, userName: string): UserSession {
  const session = userSessions.get(userName);
  if (!session) {
    throw new Error(`User ${userName} not found`);
  }

  return session;
}

function getFirstSession(userSessions: Map<string, UserSession>): UserSession {
  const session = Array.from(userSessions.values())[0];
  if (!session) {
    throw new Error('No active user session found');
  }

  return session;
}

/**
 * Read every entity's `concept_uuid` -> `{ x, y }` position straight from the
 * page's Y.Doc. Keyed by `concept_uuid` (stable across reload) rather than
 * DOM bounding boxes, which are viewport/zoom dependent and would drift on
 * reload even when the underlying Y.js position hasn't changed.
 */
async function getAllYjsPositions(page: Page): Promise<Map<string, { x: number; y: number }>> {
  const entries = await page.evaluate(() => {
    // @ts-expect-error - window.ydoc is exposed by the app
    if (!window.ydoc) return [];
    // @ts-expect-error - accessing Y.js API
    const entitiesMap = window.ydoc.getMap('entities');
    const result: Array<[string, { x: number; y: number }]> = [];
    for (const [id, entity] of entitiesMap.entries()) {
      const data = window.graphRecords.readGraphRecord(entity);
      const x = data?.position_x;
      const y = data?.position_y;
      if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) {
        throw new Error(`Entity ${String(id)} has malformed layout coordinates: ${JSON.stringify({ x, y })}`);
      }
      result.push([String(id), { x, y }]);
    }
    return result;
  });

  return new Map(entries);
}

async function removeStoredSeedLayout(page: Page): Promise<void> {
  await expect.poll(() => seededLayoutSnapshot(page), { timeout: 15_000 }).toMatchObject({
    claimStatus: null,
    autoFcoseStartedAt: null,
    autoFcoseCompletedAt: null,
    lastLayoutCompletedSource: null,
    entityCount: SEED_TOTAL_ENTITY_COUNT,
    finitePositionCount: SEED_TOTAL_ENTITY_COUNT,
    distinctPositionCount: SEED_TOTAL_ENTITY_COUNT,
  });
  const fixture = await page.evaluate(() => {
    const ydoc = window.ydoc;
    if (!ydoc || window.__layoutMetrics?.autoFcoseStartedAt != null
      || window.__layoutMetrics?.autoFcoseCompletedAt != null
      || window.__layoutMetrics?.lastLayoutCompletedSource != null
      || ydoc.getMap('layoutMeta').has('auto-seeded-layout')) {
      throw new Error('The seeded fixture must not have claimed an automatic layout');
    }
    const entities = ydoc.getMap('entities');
    // Recreate the legacy seed's origin-only positions before this client's
    // first claimant layout. Keep real entities, schema, and collaboration.
    ydoc.transact(() => {
      for (const [uuid, entity] of entities.entries()) {
        if (!window.graphRecords.setGraphPosition(entity, { x: 0, y: 0 })) {
          throw new Error(`Could not reset seed position ${String(uuid)}`);
        }
      }
    });
    return {
      entityCount: entities.size,
      allAtOrigin: [...entities.values()].every((record) => {
        const entity = window.graphRecords.readGraphRecord(record);
        return entity?.position_x === 0 && entity?.position_y === 0;
      }),
    };
  });
  expect(fixture).toEqual({ entityCount: SEED_TOTAL_ENTITY_COUNT, allAtOrigin: true });
}

Given(
  '{string} is viewing a music knowledgebase whose seed has no stored layout',
  async ({ createUserSession }, userName: string) => {
    const session = await createUserSession(userName, { kbKey: 'unpositioned-layout' });
    await removeStoredSeedLayout(session.page);
  },
);

When(
  '{string} reloads with subtitle attributes for {string} ordered as:',
  async ({ userSessions }, userName: string, typeName: string, dataTable: DataTable) => {
    const session = getNamedSession(userSessions, userName);
    const orderedAttributes = dataTable.raw().flat();
    const schemaPattern = '**/schema/knowledgebases/**/concept-types*';
    const handler = async (route: Route) => {
      const response = await route.fetch();
      const payload = await response.json() as {
        concept_types?: Array<{ type_name?: string; subtitle_attributes?: string[] }>;
      };
      const conceptType = payload.concept_types?.find((candidate) => candidate.type_name === typeName);
      if (!conceptType) {
        throw new Error(`Schema response did not contain concept type "${typeName}"`);
      }
      conceptType.subtitle_attributes = orderedAttributes;
      await route.fulfill({ response, json: payload });
    };
    await session.page.route(schemaPattern, handler);

    try {
      await session.page.reload({ waitUntil: 'domcontentloaded' });
      await session.graphPage.waitForGraphLoaded();
    } finally {
      await session.page.unroute(schemaPattern, handler);
    }
  },
);

When(
  '{string} sets these attributes on node {string}:',
  async ({ userSessions }, userName: string, nodeLabel: string, dataTable: DataTable) => {
    const session = getNamedSession(userSessions, userName);
    const nodeId = await getNodeIdByLabel(session.page, nodeLabel);
    const updates = dataTable.raw().map(([fieldName, rawValue]) => ({
      fieldName,
      ...parseTableValue(rawValue),
    }));

    await session.page.evaluate(
      ({ id, attributeUpdates }) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        const entitiesMap = window.ydoc.getMap('entities');
        const current = entitiesMap.get(id);
        if (!current) {
          throw new Error(`Y.js entity "${id}" was not found`);
        }

        const expectedTypedScope = current.get('typed');
        for (const update of attributeUpdates) {
          if (!window.graphRecords.setGraphField(current, update.fieldName,
            update.remove ? null : update.value, window.graphSchema, { expectedTypedScope })) {
            throw new Error(`Could not update ${update.fieldName} on entity ${id}`);
          }
        }
      },
      { id: nodeId, attributeUpdates: updates },
    );
  },
);

When(
  '{string} notes the rendered geometry of node {string}',
  async ({ userSessions, scenarioKey }, userName: string, nodeLabel: string) => {
    const session = getNamedSession(userSessions, userName);
    const nodeId = await getNodeIdByLabel(session.page, nodeLabel);
    const state = getLayoutControlState(scenarioKey);
    let geometries = state.notedGeometryByPage.get(session.page);
    if (!geometries) {
      geometries = new Map();
      state.notedGeometryByPage.set(session.page, geometries);
    }
    geometries.set(nodeLabel, await readNodeGeometry(session.page, nodeId));
  },
);

Then(
  '{string} should see no subtitle lines on node {string}',
  async ({ userSessions }, userName: string, nodeLabel: string) => {
    const session = getNamedSession(userSessions, userName);
    const nodeId = await getNodeIdByLabel(session.page, nodeLabel);
    await expect(
      session.page.locator(`.react-flow__node[data-id="${nodeId}"]`).getByTestId('node-subtitle-line'),
    ).toHaveCount(0);
  },
);

Then(
  '{string} should see these subtitle lines on node {string}:',
  async ({ userSessions }, userName: string, nodeLabel: string, dataTable: DataTable) => {
    const session = getNamedSession(userSessions, userName);
    const nodeId = await getNodeIdByLabel(session.page, nodeLabel);
    const expectedLines = dataTable.raw().flat();
    const lines = session.page
      .locator(`.react-flow__node[data-id="${nodeId}"]`)
      .getByTestId('node-subtitle-line');
    await expect(lines).toHaveText(expectedLines, { timeout: 2_000 });
    await expect(lines).toHaveCount(expectedLines.length);
    for (let index = 0; index < expectedLines.length; index += 1) {
      await expect(lines.nth(index), `Subtitle line ${index + 1} should be visible`).toBeVisible({ timeout: 2_000 });
    }
  },
);

Then(
  '{string} should see a visually distinct title above the subtitle lines on node {string}',
  async ({ userSessions }, userName: string, nodeLabel: string) => {
    const session = getNamedSession(userSessions, userName);
    const nodeId = await getNodeIdByLabel(session.page, nodeLabel);
    const node = session.page.locator(`.react-flow__node[data-id="${nodeId}"]`);
    const title = node.getByTestId('node-title');
    const firstSubtitle = node.getByTestId('node-subtitle-line').first();

    await expect(title).toBeVisible();
    await expect(firstSubtitle).toBeVisible();
    const hierarchy = await node.evaluate((element) => {
      const titleElement = element.querySelector<HTMLElement>('[data-testid="node-title"]');
      const subtitleElement = element.querySelector<HTMLElement>('[data-testid="node-subtitle-line"]');
      if (!titleElement || !subtitleElement) return null;
      const titleStyle = getComputedStyle(titleElement);
      const subtitleStyle = getComputedStyle(subtitleElement);
      return {
        titleComesFirst: Boolean(
          titleElement.compareDocumentPosition(subtitleElement) & Node.DOCUMENT_POSITION_FOLLOWING,
        ),
        titleFontSize: Number.parseFloat(titleStyle.fontSize),
        subtitleFontSize: Number.parseFloat(subtitleStyle.fontSize),
        titleFontWeight: Number(titleStyle.fontWeight),
        subtitleFontWeight: Number(subtitleStyle.fontWeight),
      };
    });

    expect(hierarchy).not.toBeNull();
    expect(hierarchy!.titleComesFirst).toBe(true);
    expect(hierarchy!.titleFontSize).toBeGreaterThan(hierarchy!.subtitleFontSize);
    expect(hierarchy!.titleFontWeight).toBeGreaterThan(hierarchy!.subtitleFontWeight);
  },
);

Then(
  '{string} should see node {string} remeasured around its subtitle lines',
  async ({ userSessions, scenarioKey }, userName: string, nodeLabel: string) => {
    const session = getNamedSession(userSessions, userName);
    const initial = getLayoutControlState(scenarioKey).notedGeometryByPage.get(session.page)?.get(nodeLabel);
    if (!initial) {
      throw new Error(`No rendered geometry was noted for node "${nodeLabel}"`);
    }
    const nodeId = await getNodeIdByLabel(session.page, nodeLabel);

    await expect.poll(
      async () => (await readNodeGeometry(session.page, nodeId)).nodeHeight,
      { timeout: 10_000, message: 'React Flow node height did not grow after subtitles rendered' },
    ).toBeGreaterThan(initial.nodeHeight + 1);
    await expect.poll(
      async () => (await readNodeGeometry(session.page, nodeId)).cardHeight,
      { timeout: 10_000, message: 'Rendered card height did not grow after subtitles rendered' },
    ).toBeGreaterThan(initial.cardHeight + 1);
    await expect.poll(
      async () => Math.abs((await readNodeGeometry(session.page, nodeId)).topHandleOffset),
      { timeout: 10_000, message: 'Top source handle did not align with the resized card boundary' },
    ).toBeLessThanOrEqual(2);
    await expect.poll(
      async () => Math.abs((await readNodeGeometry(session.page, nodeId)).bottomHandleOffset),
      { timeout: 10_000, message: 'Bottom source handle did not align with the resized card boundary' },
    ).toBeLessThanOrEqual(2);
  },
);

Then('the clean-up layout button should be visible', async ({ page, userSessions }) => {
  const assertionPage = userSessions.size > 0 ? getFirstSession(userSessions).page : page;
  await expect(assertionPage.getByTestId('cleanup-layout-button')).toBeVisible();
});

Then('the clean-up layout button should contain text {string}', async ({ page, userSessions }, label: string) => {
  const assertionPage = userSessions.size > 0 ? getFirstSession(userSessions).page : page;
  await expect(assertionPage.getByTestId('cleanup-layout-button')).toContainText(label);
});

async function seededLayoutSnapshot(page: Page): Promise<SeededLayoutSnapshot> {
  return await page.evaluate(() => {
    const entitiesMap = window.ydoc?.getMap('entities');
    const claim = window.ydoc?.getMap('layoutMeta').get('auto-seeded-layout') ?? null;
    const metrics = window.__layoutMetrics ?? null;
    const positions = [];
    entitiesMap?.forEach((entity) => {
      const data = window.graphRecords.readGraphRecord(entity);
      positions.push({ x: Number(data?.position_x), y: Number(data?.position_y) });
    });
    const finitePositions = positions.filter(({ x, y }) => Number.isFinite(x) && Number.isFinite(y));
    const distinctPositions = new Set(finitePositions.map(({ x, y }) => `${x},${y}`));
    return {
      claimStatus: claim?.status ?? null,
      claimClientId: claim?.clientId ?? null,
      localClientId: window.ydoc?.clientID ?? null,
      isAnimating: metrics?.isAnimating ?? null,
      lastLayoutCompletedSource: metrics?.lastLayoutCompletedSource ?? null,
      autoFcoseStartedAt: metrics?.autoFcoseStartedAt ?? null,
      autoFcoseCompletedAt: metrics?.autoFcoseCompletedAt ?? null,
      entityCount: positions.length,
      finitePositionCount: finitePositions.length,
      distinctPositionCount: distinctPositions.size,
    };
  });
}

Then('the claimant graph layout should complete for {string}', async ({ userSessions }, userName: string) => {
  const session = getNamedSession(userSessions, userName);
  await expect.poll(() => seededLayoutSnapshot(session.page), {
    timeout: 20_000,
    intervals: [250, 500, 1000, 2000],
  }).toEqual({
    claimStatus: 'complete',
    claimClientId: expect.any(Number),
    localClientId: expect.any(Number),
    isAnimating: false,
    lastLayoutCompletedSource: 'auto-seeded',
    autoFcoseStartedAt: expect.any(Number),
    autoFcoseCompletedAt: expect.any(Number),
    entityCount: SEED_TOTAL_ENTITY_COUNT,
    finitePositionCount: SEED_TOTAL_ENTITY_COUNT,
    distinctPositionCount: SEED_TOTAL_ENTITY_COUNT,
  });
});

Then(
  'every node card should have at least {int} flow units of clearance for {string}',
  async ({ userSessions }, minimumClearance: number, userName: string) => {
    const session = userSessions.get(userName);
    if (!session) {
      throw new Error(`User ${userName} not found`);
    }

    await expect.poll(
      async () => session.page.evaluate(() => {
        const viewport = document.querySelector('.react-flow__viewport');
        const transform = viewport ? getComputedStyle(viewport).transform : '';
        const matrix = transform.match(/matrix\(([^)]+)\)/);
        const zoom = matrix ? Math.abs(Number(matrix[1].split(',')[0])) : 1;
        const rects = Array.from(document.querySelectorAll('.react-flow__node'))
          .map((node) => node.getBoundingClientRect());

        if (!Number.isFinite(zoom) || zoom <= 0 || rects.length < 2) {
          return -1;
        }

        let minimum = Infinity;
        for (let index = 0; index < rects.length; index += 1) {
          for (let otherIndex = index + 1; otherIndex < rects.length; otherIndex += 1) {
            const first = rects[index];
            const second = rects[otherIndex];
            const horizontalGap = Math.max(first.left - second.right, second.left - first.right, 0);
            const verticalGap = Math.max(first.top - second.bottom, second.top - first.bottom, 0);
            minimum = Math.min(minimum, Math.hypot(horizontalGap, verticalGap) / zoom);
          }
        }

        return minimum;
      }),
      {
        timeout: 20_000,
        message: `Node cards did not reach ${minimumClearance} flow units of clearance`,
      },
    ).toBeGreaterThanOrEqual(minimumClearance);
  },
);

// ─────────────────────────────────────────────────
// Issue #101: seeded-layout-persistence.feature steps
// ─────────────────────────────────────────────────

Then('every node should occupy a distinct position for {string}', async ({ userSessions }, userName: string) => {
  const session = getNamedSession(userSessions, userName);

  // Read authoritative Y.js coordinates after the claimant completion check;
  // all seed entities must have distinct final positions.
  await expect.poll(
    async () => {
      const positions = await getAllYjsPositions(session.page);
      if (positions.size === 0) return -1;
      const distinct = new Set(
        Array.from(positions.values()).map(({ x, y }) => `${Math.round(x)},${Math.round(y)}`),
      );
      return distinct.size === positions.size ? positions.size : -1;
    },
    {
      timeout: 20_000,
      message: 'Every node never reached a distinct Y.js position',
    },
  ).toBe(SEED_TOTAL_ENTITY_COUNT);
});

When('{string} notes every node\'s position', async ({ userSessions, scenarioKey }, userName: string) => {
  const session = getNamedSession(userSessions, userName);
  const positions = await getAllYjsPositions(session.page);
  expect(positions.size, 'Expected at least one entity to note positions for').toBeGreaterThan(0);

  const notedByUser = getLayoutControlState(scenarioKey).notedPositionsByUser;
  let notedForUser = notedByUser.get(userName);
  if (!notedForUser) {
    notedForUser = new Map();
    notedByUser.set(userName, notedForUser);
  }
  notedForUser.clear();
  for (const [id, position] of positions) notedForUser.set(id, position);
});


When('{string} reloads the page', async ({ userSessions }, userName: string) => {
  const session = getNamedSession(userSessions, userName);
  await flushKnowledgebaseDocument(
    session.page,
    HOCUSPOCUS_HEALTH_URL,
    session.kbSlug,
    resolveHocuspocusServiceToken(),
  );
  await session.page.reload({ waitUntil: 'domcontentloaded' });
  await session.graphPage.waitForGraphLoaded();
});

Then('{string} sees every node at its noted position', async ({ userSessions, scenarioKey }, userName: string) => {
  const session = getNamedSession(userSessions, userName);
  const notedForUser = getLayoutControlState(scenarioKey).notedPositionsByUser.get(userName);
  if (!notedForUser || notedForUser.size === 0) {
    throw new Error(`No noted positions found for "${userName}". Use "notes every node's position" first.`);
  }

  await expect.poll(
    async () => {
      const currentPositions = await getAllYjsPositions(session.page);
      return currentPositions.size >= notedForUser.size;
    },
    {
      timeout: 15_000,
      message: 'Y.js entities did not reload with the expected count',
    },
  ).toBe(true);

  const currentPositions = await getAllYjsPositions(session.page);
  for (const [id, notedPosition] of notedForUser) {
    const currentPosition = currentPositions.get(id);
    expect(currentPosition, `Entity "${id}" should still exist after reload`).toBeDefined();
    expect(currentPosition!.x, `Entity "${id}" x position changed after reload`).toBeCloseTo(notedPosition.x, 0);
    expect(currentPosition!.y, `Entity "${id}" y position changed after reload`).toBeCloseTo(notedPosition.y, 0);
  }
});

When(
  'the knowledgebase document for {string} is flushed to the backend',
  async ({ userSessions }, userName: string) => {
    const session = getNamedSession(userSessions, userName);
    await flushKnowledgebaseDocument(
      session.page,
      HOCUSPOCUS_HEALTH_URL,
      session.kbSlug,
      resolveHocuspocusServiceToken(),
    );
  },
);

Then(
  'the backend graph for {string} matches every Y.js coordinate by UUID',
  async ({ userSessions }, userName: string) => {
    const session = getNamedSession(userSessions, userName);
    const url = `${BACKEND_URL}/internal/knowledgebases/${encodeURIComponent(session.kbSlug)}/graph`;
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${resolveHocuspocusServiceToken()}` },
    });
    expect(response.ok, `Fetching internal graph for ${session.kbSlug} should succeed`).toBe(true);

    const body = await response.json() as {
      concepts: Array<{ concept_uuid: string; position_x: number; position_y: number }>;
    };
    const yjsPositions = await getAllYjsPositions(session.page);
    expect(yjsPositions.size).toBe(SEED_TOTAL_ENTITY_COUNT);
    expect(body.concepts.length).toBe(SEED_TOTAL_ENTITY_COUNT);
    const backendByUuid = new Map(body.concepts.map((concept) => [concept.concept_uuid, concept]));
    for (const [uuid, expectedPosition] of yjsPositions) {
      const persisted = backendByUuid.get(uuid);
      expect(persisted, `TypeDB concept ${uuid} should exist`).toBeDefined();
      expect(Number.isFinite(persisted?.position_x)).toBe(true);
      expect(Number.isFinite(persisted?.position_y)).toBe(true);
      expect(persisted?.position_x).toBeCloseTo(expectedPosition.x, 5);
      expect(persisted?.position_y).toBeCloseTo(expectedPosition.y, 5);
    }
  },
);

Given(
  '{string} and {string} are viewing the same music knowledgebase whose seed has no stored layout',
  async ({ createUserSession }, firstUserName: string, secondUserName: string) => {
    const kbKey = 'unpositioned-layout-multi';
    const first = await createUserSession(firstUserName, { kbKey });
    const second = await createUserSession(secondUserName, { kbKey });
    await expect.poll(() => seededLayoutSnapshot(second.page), { timeout: 15_000 }).toMatchObject({
      claimStatus: null,
      autoFcoseStartedAt: null,
      autoFcoseCompletedAt: null,
      lastLayoutCompletedSource: null,
      isAnimating: false,
    });
    await removeStoredSeedLayout(first.page);
  },
);

Given(
  '{string} and {string} are viewing the same newly seeded music knowledgebase',
  async ({ createUserSession }, firstUserName: string, secondUserName: string) => {
    await createUserSession(firstUserName, { kbKey: 'fresh-layout-multi' });
    await createUserSession(secondUserName, { kbKey: 'fresh-layout-multi' });
  },
);

Then('exactly one client should complete the claimant layout', async ({ userSessions }) => {
  const sessions = Array.from(userSessions.values());
  expect(sessions).toHaveLength(2);
  const completedClientIds = new Set<number | null>();
  let snapshots: SeededLayoutSnapshot[] = [];
  await expect.poll(async () => {
    snapshots = await Promise.all(sessions.map((session) => seededLayoutSnapshot(session.page)));
    for (const snapshot of snapshots) {
      if (typeof snapshot.autoFcoseCompletedAt === 'number') completedClientIds.add(snapshot.localClientId);
    }
    return {
      completedClaims: snapshots.filter((snapshot) => snapshot.claimStatus === 'complete').length,
      settledClients: snapshots.filter((snapshot) => snapshot.isAnimating === false).length,
      claimClientIds: new Set(snapshots.map((snapshot) => snapshot.claimClientId)).size,
    };
  }, { timeout: 20_000, intervals: [250, 500, 1000, 2000] }).toEqual({
    completedClaims: sessions.length,
    settledClients: sessions.length,
    claimClientIds: 1,
  });
  // Local completion survives a later shared-claim overwrite. Count it outside
  // the retrying wait so two completed clients can never become acceptable.
  expect(completedClientIds.size, 'Only one client may have completed an automatic layout').toBe(1);
  const completedClients = snapshots.filter((snapshot) => typeof snapshot.autoFcoseCompletedAt === 'number');
  expect(completedClients).toHaveLength(1);
  expect(completedClients[0]).toMatchObject({
    claimClientId: completedClients[0].localClientId,
    localClientId: expect.any(Number),
    lastLayoutCompletedSource: 'auto-seeded',
    autoFcoseStartedAt: expect.any(Number),
  });
});

Then('every connected client should observe the completed seeded layout', async ({ userSessions }) => {
  const sessions = Array.from(userSessions.values());
  expect(sessions.length).toBeGreaterThanOrEqual(2);
  for (const session of sessions) {
    await expect.poll(() => seededLayoutSnapshot(session.page), {
      timeout: 20_000,
      intervals: [250, 500, 1000, 2000],
    }).toMatchObject({
      claimStatus: 'complete',
      isAnimating: false,
      entityCount: SEED_TOTAL_ENTITY_COUNT,
      finitePositionCount: SEED_TOTAL_ENTITY_COUNT,
      distinctPositionCount: SEED_TOTAL_ENTITY_COUNT,
    });
  }
  await expect.poll(async () => {
    const positions = await Promise.all(sessions.map((session) => getAllYjsPositions(session.page)));
    const expected = Array.from(positions[0].entries()).sort(([a], [b]) => a.localeCompare(b));
    expect(expected).toHaveLength(SEED_TOTAL_ENTITY_COUNT);
    return positions.slice(1).every((clientPositions) => (
      JSON.stringify(Array.from(clientPositions.entries()).sort(([a], [b]) => a.localeCompare(b)))
        === JSON.stringify(expected)
    ));
  }, { timeout: 20_000, intervals: [250, 500, 1000, 2000] }).toBe(true);
  const snapshots = await Promise.all(sessions.map((session) => seededLayoutSnapshot(session.page)));
  expect(snapshots.filter((snapshot) => typeof snapshot.autoFcoseCompletedAt === 'number')).toHaveLength(1);
});

Given(
  '{string} and {string} are viewing the same music knowledgebase with stored seed positions',
  async ({ createUserSession, scenarioKey }, firstUserName: string, secondUserName: string) => {
    const kbKey = 'stored-seed-layout';
    const first = await createUserSession(firstUserName, { kbKey });
    await expect.poll(() => seededLayoutSnapshot(first.page), { timeout: 15_000 }).toMatchObject({
      claimStatus: null,
      autoFcoseStartedAt: null,
      autoFcoseCompletedAt: null,
      entityCount: SEED_TOTAL_ENTITY_COUNT,
      finitePositionCount: SEED_TOTAL_ENTITY_COUNT,
      distinctPositionCount: SEED_TOTAL_ENTITY_COUNT,
    });
    await flushKnowledgebaseDocument(
      first.page,
      HOCUSPOCUS_HEALTH_URL,
      first.kbSlug,
      resolveHocuspocusServiceToken(),
    );
    const response = await getInternalKnowledgebaseGraph(
      BACKEND_URL, first.kbSlug, resolveHocuspocusServiceToken(),
    );
    expect(response.status).toBe(200);
    expect(response.json.concepts).toHaveLength(SEED_TOTAL_ENTITY_COUNT);
    const storedPositions = new Map(response.json.concepts.map((concept) => {
      expect(typeof concept.concept_uuid).toBe('string');
      expect(Number.isFinite(concept.position_x)).toBe(true);
      expect(Number.isFinite(concept.position_y)).toBe(true);
      return [String(concept.concept_uuid), {
        x: Number(concept.position_x), y: Number(concept.position_y),
      }] as const;
    }));
    expect(storedPositions.size).toBe(SEED_TOTAL_ENTITY_COUNT);
    getLayoutControlState(scenarioKey).storedSeedPositionsByUuid = storedPositions;
    await createUserSession(secondUserName, { kbKey });
  },
);

Then(
  'every connected client should preserve the stored seed positions without automatic layout',
  async ({ userSessions, scenarioKey }) => {
    const expectedPositions = getLayoutControlState(scenarioKey).storedSeedPositionsByUuid;
    if (!expectedPositions) throw new Error('No authoritative stored seed positions were captured');
    expect(userSessions.size).toBe(2);
    for (const session of userSessions.values()) {
      await session.graphPage.waitForViewportStable();
      await expect.poll(() => getAllYjsPositions(session.page), { timeout: 15_000 }).toEqual(expectedPositions);
      expect(await seededLayoutSnapshot(session.page)).toMatchObject({
        claimStatus: null,
        autoFcoseStartedAt: null,
        autoFcoseCompletedAt: null,
        lastLayoutCompletedSource: null,
        isAnimating: false,
        entityCount: SEED_TOTAL_ENTITY_COUNT,
        finitePositionCount: SEED_TOTAL_ENTITY_COUNT,
        distinctPositionCount: SEED_TOTAL_ENTITY_COUNT,
      });
    }
  },
);
