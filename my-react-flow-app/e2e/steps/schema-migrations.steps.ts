/**
 * Schema Migrations Step Definitions — Schema Migrations for Graph Editing
 *
 * Tests that flipped_direction (on Arrow) and is_unplaced (on Concept)
 * are present with correct defaults across all layers:
 *   TypeDB → TypeBridge → Y.js → API serialisation
 *
 * Reuses existing backend/team-isolation steps for:
 *   - docker-compose services are running
 *   - "{user}" is viewing team "{team}" knowledge graph
 *   - I call GET /teams/{team}/graph
 *   - I wait for the persistence debounce
 *   - the response status is {int}
 */

import { expect, Page } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import type { UserSession } from '../fixtures/test';
import {
  waitForYjsConnection,
  waitForYjsEdges,
  waitForYjsEntities,
} from '../support/yjs-helpers';
import { apiGetJson } from '../support/api-helpers';
import type { JsonApiResponse } from '../support/api-helpers';
import { logInfo } from '../support/logging';

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';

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

// ── Helpers ──────────────────────────────────────────────────────

async function fetchGraphForTeam(teamSlug: string): Promise<StructuredGraphResponse> {
  const url = `${BACKEND_URL}/teams/${encodeURIComponent(teamSlug)}/graph`;
  const resp = await apiGetJson<StructuredGraphResponse>(url);
  return resp.json;
}

function getActiveTeamSlug(userSessions: Map<string, UserSession>): string {
  const session = userSessions.values().next().value;
  if (!session?.teamSlug) {
    throw new Error('No active team slug available');
  }
  return session.teamSlug;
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

Then(
  'every arrow in the response has {string} equal to false',
  async ({ userSessions }, fieldName: string) => {
    const teamSlug = getActiveTeamSlug(userSessions);
    // Always refetch fresh: a cached response could mask a regression introduced
    // by a later mutation step in the same scenario.
    const graph = await fetchGraphForTeam(teamSlug);

    expect(graph.arrows.length).toBeGreaterThan(0);
    for (const arrow of graph.arrows) {
      // Distinguish "missing field" from "present and false": assert presence
      // first, then the value.
      expect(arrow).toHaveProperty(fieldName);
      expect((arrow as Record<string, unknown>)[fieldName]).toBe(false);
    }
  },
);

Then(
  'every concept in the response has {string} equal to false',
  async ({ userSessions }, fieldName: string) => {
    const teamSlug = getActiveTeamSlug(userSessions);
    const graph = await fetchGraphForTeam(teamSlug);

    expect(graph.concepts.length).toBeGreaterThan(0);
    for (const concept of graph.concepts) {
      expect(concept).toHaveProperty(fieldName);
      expect((concept as Record<string, unknown>)[fieldName]).toBe(false);
    }
  },
);

Then(
  'the backend response contains an arrow with {string} equal to true',
  async ({ userSessions }, fieldName: string) => {
    const teamSlug = getActiveTeamSlug(userSessions);
    const graph = await fetchGraphForTeam(teamSlug);

    const match = graph.arrows.find(
      (a) => (a as Record<string, unknown>)[fieldName] === true,
    );
    expect(match).toBeDefined();
  },
);

Then(
  'the backend response contains a concept with {string} equal to true',
  async ({ userSessions }, fieldName: string) => {
    const teamSlug = getActiveTeamSlug(userSessions);
    const graph = await fetchGraphForTeam(teamSlug);

    const match = graph.concepts.find(
      (c) => (c as Record<string, unknown>)[fieldName] === true,
    );
    expect(match).toBeDefined();
  },
);

// ── Y.js normalizer assertions ───────────────────────────────────

Then(
  'every Y.js edge has {string} equal to false',
  async ({ page, userSessions }, fieldName: string) => {
    const activePage = userSessions.values().next().value?.page ?? page;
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
    const activePage = userSessions.values().next().value?.page ?? page;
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
    // The active scenario drives an isolated user session page (see Background's
    // "is viewing team" step). Prefer that session's captured console errors;
    // fall back to the base graphPage fixture when no session exists.
    const session = userSessions.values().next().value;
    const consoleErrors =
      session?.consoleErrors ??
      (graphPage as unknown as { consoleErrors: string[] }).consoleErrors ??
      [];
    const needle = substring.toLowerCase();
    const matching = consoleErrors.filter((msg: string) =>
      msg.toLowerCase().includes(needle),
    );
    expect(matching).toEqual([]);
  },
);

// ── Collaboration: set field on first edge/entity ────────────────

When(
  '{string} sets {string} to true on the first Y.js edge',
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
  '{string} sets {string} to true on the first Y.js entity',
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
    const activePage = userSessions.values().next().value?.page ?? page;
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
