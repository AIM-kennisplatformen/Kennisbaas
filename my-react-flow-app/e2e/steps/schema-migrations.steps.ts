/**
 * Schema migration behavior across TypeDB, the structured graph response, and
 * the collaboration document.
 */

import { expect, Page } from '@playwright/test';
import { When, Then } from '../fixtures/test';
import type { ApiTestState, UserSession } from '../fixtures/test';
import {
  waitForYjsEdges,
  waitForYjsEntities,
} from '../support/yjs-helpers';
import { logInfo } from '../support/logging';


// ── Types ────────────────────────────────────────────────────────

type GraphConcept = Record<string, unknown> & {
  concept_uuid: string;
  label: string;
  is_unplaced?: boolean;
};

type GraphArrow = Record<string, unknown> & {
  arrow_uuid: string;
  source_concept_uuid: string;
  target_concept_uuid: string;
  flipped_direction?: boolean;
};

type StructuredGraphResponse = {
  concepts: GraphConcept[];
  arrows: GraphArrow[];
};

type SchemaMigrationStepState = {
  trackedEdgeUuid: string | null;
  trackedEntityUuid: string | null;
};

const schemaMigrationState = new WeakMap<Map<string, UserSession>, SchemaMigrationStepState>();

function getSchemaMigrationState(userSessions: Map<string, UserSession>): SchemaMigrationStepState {
  let state = schemaMigrationState.get(userSessions);
  if (!state) {
    state = { trackedEdgeUuid: null, trackedEntityUuid: null };
    schemaMigrationState.set(userSessions, state);
  }
  return state;
}


function primarySession(userSessions: Map<string, UserSession>): UserSession | undefined {
  return userSessions.get('Alice')
    ?? [...userSessions.entries()].find(([alias]) => alias !== 'Seeder')?.[1]
    ?? userSessions.values().next().value;
}

async function getAllYjsEdges(page: Page): Promise<Record<string, unknown>[]> {
  return page.evaluate(() => {
    // @ts-expect-error - window.ydoc is exposed by the app
    const ydoc = window.ydoc;
    if (!ydoc) return [];
    const edgesMap = ydoc.getMap('edges');
    const result: Record<string, unknown>[] = [];
    edgesMap.forEach((value: unknown, key: string) => {
      const plain = typeof (value as { toJSON?: () => unknown })?.toJSON === 'function'
        ? (value as { toJSON: () => Record<string, unknown> }).toJSON()
        : value;
      result.push({ ...(plain as Record<string, unknown>), arrow_uuid: key });
    });
    return result;
  });
}

async function getAllYjsEntities(page: Page): Promise<Record<string, unknown>[]> {
  return page.evaluate(() => {
    // @ts-expect-error - window.ydoc is exposed by the app
    const ydoc = window.ydoc;
    if (!ydoc) return [];
    const entitiesMap = ydoc.getMap('entities');
    const entityIds = ydoc.getArray('entityIds').toArray();
    const result: Record<string, unknown>[] = [];
    for (const id of entityIds) {
      const key = String(id);
      const value = entitiesMap.get(key);
      if (!value) continue;
      const plain = typeof (value as { toJSON?: () => unknown })?.toJSON === 'function'
        ? (value as { toJSON: () => Record<string, unknown> }).toJSON()
        : value;
      result.push({ ...(plain as Record<string, unknown>), concept_uuid: key });
    }
    return result;
  });
}

async function getFirstEdgeUuid(page: Page): Promise<string> {
  const uuid = await page.evaluate(() => {
    // @ts-expect-error - window.ydoc is exposed by the app
    const ydoc = window.ydoc;
    if (!ydoc) return null;
    const edgesMap = ydoc.getMap('edges');
    for (const [key] of edgesMap.entries()) {
      return key;
    }
    return null;
  });
  if (!uuid) throw new Error('No edges found in Y.js document');
  return uuid;
}

async function getFirstEntityUuid(page: Page): Promise<string> {
  const uuid = await page.evaluate(() => {
    // @ts-expect-error - window.ydoc is exposed by the app
    const ydoc = window.ydoc;
    if (!ydoc) return null;
    const entityIds = ydoc.getArray('entityIds').toArray();
    if (entityIds.length === 0) return null;
    return String(entityIds[0]);
  });
  if (!uuid) throw new Error('No entities found in Y.js document');
  return uuid;
}

async function setYjsEdgeField(
  page: Page,
  edgeUuid: string,
  fieldName: string,
  value: unknown,
): Promise<void> {
  await page.evaluate(
    ({ uuid, field, val }) => {
      // @ts-expect-error - window.ydoc is exposed by the app
      const edgesMap = window.ydoc.getMap('edges');
      const existing = edgesMap.get(uuid);
      const plain = typeof existing?.toJSON === 'function' ? existing.toJSON() : existing;
      if (plain) {
        edgesMap.set(uuid, { ...plain, [field]: val });
      }
    },
    { uuid: edgeUuid, field: fieldName, val: value },
  );
}

async function setYjsEntityField(
  page: Page,
  entityUuid: string,
  fieldName: string,
  value: unknown,
): Promise<void> {
  await page.evaluate(
    ({ uuid, field, val }) => {
      // @ts-expect-error - window.ydoc is exposed by the app
      const entitiesMap = window.ydoc.getMap('entities');
      const existing = entitiesMap.get(uuid);
      const plain = typeof existing?.toJSON === 'function' ? existing.toJSON() : existing;
      if (plain) {
        entitiesMap.set(uuid, { ...plain, [field]: val });
      }
    },
    { uuid: entityUuid, field: fieldName, val: value },
  );
}

async function getYjsEdgeField(
  page: Page,
  edgeUuid: string,
  fieldName: string,
): Promise<unknown> {
  return page.evaluate(
    ({ uuid, field }) => {
      // @ts-expect-error - window.ydoc is exposed by the app
      const edgesMap = window.ydoc.getMap('edges');
      const existing = edgesMap.get(uuid);
      const plain = typeof existing?.toJSON === 'function' ? existing.toJSON() : existing;
      return plain ? (plain as Record<string, unknown>)[field] : undefined;
    },
    { uuid: edgeUuid, field: fieldName },
  );
}

async function getYjsEntityField(
  page: Page,
  entityUuid: string,
  fieldName: string,
): Promise<unknown> {
  return page.evaluate(
    ({ uuid, field }) => {
      // @ts-expect-error - window.ydoc is exposed by the app
      const entitiesMap = window.ydoc.getMap('entities');
      const existing = entitiesMap.get(uuid);
      const plain = typeof existing?.toJSON === 'function' ? existing.toJSON() : existing;
      return plain ? (plain as Record<string, unknown>)[field] : undefined;
    },
    { uuid: entityUuid, field: fieldName },
  );
}

// ── API response assertions ──────────────────────────────────────

function routeGraph(apiState: ApiTestState): StructuredGraphResponse {
  if (typeof apiState.routeResponse?.json === 'undefined') {
    throw new Error('No route graph response was captured before the migration assertion');
  }
  return apiState.routeResponse.json as StructuredGraphResponse;
}

function finalGraph(apiState: ApiTestState): StructuredGraphResponse {
  if (typeof apiState.finalGraphResponse?.json === 'undefined') {
    throw new Error('No final graph readback was captured before the migration assertion');
  }
  return apiState.finalGraphResponse.json as StructuredGraphResponse;
}

Then(
  /^every arrow in the route response has "([^"]+)" equal to false$/,
  async ({ apiState }, fieldName: string) => {
    const graph = routeGraph(apiState);
    expect(graph.arrows.length).toBeGreaterThan(0);
    for (const arrow of graph.arrows) {
      expect(arrow).toHaveProperty(fieldName);
      expect((arrow as Record<string, unknown>)[fieldName]).toBe(false);
    }
  },
);

Then(
  /^every concept in the route response has "([^"]+)" equal to false$/,
  async ({ apiState }, fieldName: string) => {
    const graph = routeGraph(apiState);
    expect(graph.concepts.length).toBeGreaterThan(0);
    for (const concept of graph.concepts) {
      expect(concept).toHaveProperty(fieldName);
      expect((concept as Record<string, unknown>)[fieldName]).toBe(false);
    }
  },
);

Then(
  /^the final graph readback contains an arrow with "([^"]+)" equal to true$/,
  async ({ apiState }, fieldName: string) => {
    const match = finalGraph(apiState).arrows.find(
      (arrow) => (arrow as Record<string, unknown>)[fieldName] === true,
    );
    expect(match).toBeDefined();
  },
);

Then(
  /^the final graph readback contains a concept with "([^"]+)" equal to true$/,
  async ({ apiState }, fieldName: string) => {
    const match = finalGraph(apiState).concepts.find(
      (concept) => (concept as Record<string, unknown>)[fieldName] === true,
    );
    expect(match).toBeDefined();
  },
);

// ── Y.js normalizer assertions ───────────────────────────────────

Then(
  'every Y.js edge has {string} equal to false',
  async ({ page, userSessions }, fieldName: string) => {
    const activePage = primarySession(userSessions)?.page ?? page;
    // Gate on edges (not entities): entities can be present before any edge.
    await waitForYjsEdges(activePage, 1, 15_000);

    const edges = await getAllYjsEdges(activePage);
    expect(edges.length).toBeGreaterThan(0);
    for (const edge of edges) {
      expect(edge).toHaveProperty(fieldName);
      expect(edge[fieldName]).toBe(false);
    }
  },
);

Then(
  'every Y.js entity has {string} equal to false',
  async ({ page, userSessions }, fieldName: string) => {
    const activePage = primarySession(userSessions)?.page ?? page;
    await waitForYjsEntities(activePage, 1, 15_000);

    const entities = await getAllYjsEntities(activePage);
    expect(entities.length).toBeGreaterThan(0);
    for (const entity of entities) {
      expect(entity).toHaveProperty(fieldName);
      expect(entity[fieldName]).toBe(false);
    }
  },
);

// ── Backward compatibility assertions ────────────────────────────

Then(
  'there are no console errors containing {string}',
  async ({ graphPage, userSessions }, substring: string) => {
    const session = primarySession(userSessions);
    const consoleErrors = session?.consoleErrors ?? graphPage.consoleErrors;
    const needle = substring.toLowerCase();
    const matching = consoleErrors.filter((message) => message.toLowerCase().includes(needle));
    expect(matching).toEqual([]);
  },
);

Then('there are no browser page errors', async ({ graphPage, userSessions }) => {
  const session = primarySession(userSessions);
  const pageErrors = session?.pageErrors ?? graphPage.pageErrors;
  expect(pageErrors).toEqual([]);
});

// ── Collaboration: set field on first edge/entity ────────────────

When(
  '{string} mutates the collaboration document by setting {string} to true on the first edge',
  async ({ userSessions }, userName: string, fieldName: string) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    // Gate on at least one edge existing before reading the first edge UUID.
    await waitForYjsEdges(session.page, 1, 15_000);

    const edgeUuid = await getFirstEdgeUuid(session.page);
    getSchemaMigrationState(userSessions).trackedEdgeUuid = edgeUuid;
    logInfo(`[Phase7] ${userName}: setting ${fieldName}=true on edge ${edgeUuid}`);

    await setYjsEdgeField(session.page, edgeUuid, fieldName, true);
  },
);

When(
  '{string} mutates the collaboration document by setting {string} to true on the first entity',
  async ({ userSessions }, userName: string, fieldName: string) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    await waitForYjsEntities(session.page, 1, 15_000);

    const entityUuid = await getFirstEntityUuid(session.page);
    getSchemaMigrationState(userSessions).trackedEntityUuid = entityUuid;
    logInfo(`[Phase7] ${userName}: setting ${fieldName}=true on entity ${entityUuid}`);

    await setYjsEntityField(session.page, entityUuid, fieldName, true);
  },
);

// ── Collaboration: verify sync on other client ───────────────────

Then(
  'within {int} seconds {string} sees {string} is true on that edge',
  async ({ userSessions }, timeoutSec: number, userName: string, fieldName: string) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    const { trackedEdgeUuid } = getSchemaMigrationState(userSessions);
    if (!trackedEdgeUuid) throw new Error('No tracked edge UUID — run the "sets ... on the first Y.js edge" step first');

    const deadline = Date.now() + timeoutSec * 1000;
    let lastValue: unknown;

    while (Date.now() < deadline) {
      lastValue = await getYjsEdgeField(session.page, trackedEdgeUuid, fieldName);
      if (lastValue === true) {
        logInfo(`[Phase7] ${userName} sees ${fieldName}=true on edge ${trackedEdgeUuid}`);
        return;
      }
      await session.page.waitForTimeout(250);
    }

    throw new Error(
      `Timeout: ${userName} did not see ${fieldName}=true on edge ${trackedEdgeUuid} within ${timeoutSec}s (last value: ${lastValue})`,
    );
  },
);

Then(
  'within {int} seconds {string} sees {string} is true on that entity',
  async ({ userSessions }, timeoutSec: number, userName: string, fieldName: string) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    const { trackedEntityUuid } = getSchemaMigrationState(userSessions);
    if (!trackedEntityUuid) throw new Error('No tracked entity UUID — run the "sets ... on the first Y.js entity" step first');

    const deadline = Date.now() + timeoutSec * 1000;
    let lastValue: unknown;

    while (Date.now() < deadline) {
      lastValue = await getYjsEntityField(session.page, trackedEntityUuid, fieldName);
      if (lastValue === true) {
        logInfo(`[Phase7] ${userName} sees ${fieldName}=true on entity ${trackedEntityUuid}`);
        return;
      }
      await session.page.waitForTimeout(250);
    }

    throw new Error(
      `Timeout: ${userName} did not see ${fieldName}=true on entity ${trackedEntityUuid} within ${timeoutSec}s (last value: ${lastValue})`,
    );
  },
);

Then(
  'the Y.js document contains at least {int} entity',
  async ({ page, userSessions }, minCount: number) => {
    // window.ydoc lives on the active user session page (created in Background),
    // not the base page fixture. Match the other Y.js steps in this file.
    const activePage = primarySession(userSessions)?.page ?? page;
    await waitForYjsEntities(activePage, minCount, 15_000);
    const count = await activePage.evaluate(() => {
      // @ts-expect-error - window.ydoc is exposed by the app
      if (!window.ydoc) return 0;
      // @ts-expect-error - accessing Y.js API
      return window.ydoc.getArray('entityIds').length;
    });
    expect(count).toBeGreaterThanOrEqual(minCount);
  },
);
