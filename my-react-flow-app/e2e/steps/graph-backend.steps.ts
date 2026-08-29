import { randomUUID } from 'crypto';

import { expect, Page } from '@playwright/test';

import { Given, When, Then } from '../fixtures/test';
import type { UserSession } from '../fixtures/test';
import {
  apiGetConceptTypes,
  apiGetJson,
  apiGetStructuredGraph,
  apiPostStructuredGraph,
} from '../support/api-helpers';
import type { StructuredGraphPayload } from '../support/api-helpers';
import { composePs, composeStart } from '../support/docker-helpers';
import { logInfo } from '../support/logging';
import { SEED_MIN_SYNCED_ENTITY_COUNT, SEED_PRIMARY_TITLE } from '../support/seed-data';
import {
  getYjsEntityByLabel,
  waitForYjsConnection,
  waitForYjsEntities,
  waitForYjsEntityByLabel,
} from '../support/yjs-helpers';
import type { YjsEntity } from '../support/yjs-helpers';

const DOCKER_COMPOSE_CWD = '..';
const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';
const HOCUSPOCUS_HEALTH_URL = 'http://localhost:1235';
const EXPECTED_COMPOSE_SERVICES = ['typedb', 'backend', 'hocuspocus', 'frontend'] as const;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type ApiState = {
  teamSlug?: string;
  responseStatus?: number;
  responseBody?: Buffer;
  responseHeaders?: Record<string, string>;
  error?: string;
};

type ConceptTypeResponse = {
  type_name: string;
  display?: {
    icon?: string;
    color?: string;
    bg_color?: string;
  } | null;
  attributes?: Array<Record<string, unknown>>;
};

type ConceptTypesResponse = {
  concept_types: ConceptTypeResponse[];
  arrow_types: Array<Record<string, unknown>>;
  base_attributes: Array<Record<string, unknown>>;
};

type GraphConcept = Record<string, unknown> & {
  concept_uuid: string;
  label: string;
  type_name: string;
  position_x: number;
  position_y: number;
};

type GraphArrow = Record<string, unknown> & {
  arrow_uuid: string;
  source_concept_uuid: string;
  target_concept_uuid: string;
};

type StructuredGraphResponse = {
  concepts: GraphConcept[];
  arrows: GraphArrow[];
};

let lastJsonResponse: unknown;

function resetScenarioState(apiState: ApiState): void {
  apiState.teamSlug = undefined;
  apiState.responseStatus = undefined;
  apiState.responseBody = undefined;
  apiState.responseHeaders = undefined;
  apiState.error = undefined;
  lastJsonResponse = undefined;
}

function getMissingComposeServices(output: string): string[] {
  return EXPECTED_COMPOSE_SERVICES.filter((serviceName) => !output.includes(serviceName));
}

function assertComposeServicesRunning(): void {
  let output = composePs(DOCKER_COMPOSE_CWD);
  const missingServices = getMissingComposeServices(output);

  if (missingServices.length > 0) {
    logInfo(
      `[phase2][diag] Missing docker-compose services detected: ${missingServices.join(', ')}. Restoring them now.`,
    );
    composeStart([...missingServices], DOCKER_COMPOSE_CWD);
    output = composePs(DOCKER_COMPOSE_CWD);
  }

  expect(getMissingComposeServices(output)).toEqual([]);
}

function resolveTeamSlug(requestedTeamSlug: string, effectiveTeamSlug?: string): string {
  if (!effectiveTeamSlug) {
    return requestedTeamSlug;
  }

  if (
    effectiveTeamSlug === requestedTeamSlug
    || effectiveTeamSlug.startsWith(`${requestedTeamSlug}-`)
  ) {
    return effectiveTeamSlug;
  }

  return requestedTeamSlug;
}

function getActiveSession(userSessions: Map<string, UserSession>): UserSession {
  const activeSession = userSessions.values().next().value;
  if (!activeSession) {
    throw new Error('No active user session is available for this step');
  }
  return activeSession;
}

function getActivePage(userSessions: Map<string, UserSession>, fallbackPage: Page): Page {
  return userSessions.values().next().value?.page ?? fallbackPage;
}

function getActiveTeamSlug(apiState: ApiState, userSessions: Map<string, UserSession>): string {
  const activeSession = userSessions.values().next().value;
  if (activeSession?.teamSlug) {
    return activeSession.teamSlug;
  }
  if (apiState.teamSlug) {
    return apiState.teamSlug;
  }
  throw new Error('No active team slug is available for this step');
}

function storeJsonResponse<T>(
  apiState: ApiState,
  response: {
    status: number;
    headers: Record<string, string>;
    body: Buffer;
    json: T;
  },
): void {
  apiState.responseStatus = response.status;
  apiState.responseHeaders = response.headers;
  apiState.responseBody = response.body;
  apiState.error = undefined;
  lastJsonResponse = response.json;
}

function getJsonResponse<T>(): T {
  if (typeof lastJsonResponse === 'undefined') {
    throw new Error('No JSON response has been captured for the current scenario');
  }
  return lastJsonResponse as T;
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

function getGraphConceptLabels(graph: StructuredGraphResponse): string[] {
  return graph.concepts
    .map((concept) => {
      if (typeof concept.label === 'string') {
        return concept.label;
      }
      return null;
    })
    .filter((label): label is string => Boolean(label));
}

function assertConceptShape(concept: GraphConcept): void {
  expect(isUuid(concept.concept_uuid)).toBe(true);
  expect(typeof concept.label).toBe('string');
  expect(concept.label.length).toBeGreaterThan(0);
  expect(typeof concept.type_name).toBe('string');
  expect(concept.type_name.length).toBeGreaterThan(0);
  expect(typeof concept.position_x).toBe('number');
  expect(typeof concept.position_y).toBe('number');
}

function assertArrowShape(arrow: GraphArrow): void {
  expect(isUuid(arrow.arrow_uuid)).toBe(true);
  expect(isUuid(arrow.source_concept_uuid)).toBe(true);
  expect(isUuid(arrow.target_concept_uuid)).toBe(true);
}

async function waitForPersistenceFlush(teamSlug: string, timeoutMs = 10_000, intervalMs = 500): Promise<void> {
  const docName = `team-${teamSlug}`;
  const flushUrl = `${HOCUSPOCUS_HEALTH_URL}/flush/${encodeURIComponent(docName)}`;
  const start = Date.now();
  let lastError = 'unknown error';

  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(flushUrl, { method: 'POST' });
      if (response.ok) {
        const body = await response.json();
        logInfo(
          `[phase2][diag] Flush OK for ${docName}: ${body.entities} entities, ${body.entityIds} ids, ${body.bytes} bytes`,
        );
        return;
      }
      lastError = `HTTP ${response.status}: ${await response.text().catch(() => '')}`;
    } catch (error) {
      lastError = (error as Error).message;
    }

    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  throw new Error(`Persistence flush failed for ${docName}: ${lastError}`);
}

async function waitForStructuredGraphPersistence(
  teamSlug: string,
  options: { expectedLabel?: string; minConceptCount?: number } = {},
): Promise<void> {
  const { expectedLabel, minConceptCount = 1 } = options;

  await waitForPersistenceFlush(teamSlug);

  await expect.poll(
    async () => {
      try {
        const response = await apiGetStructuredGraph(BACKEND_URL, teamSlug);
        const labels = getGraphConceptLabels(response.json as StructuredGraphResponse);
        return response.status === 200
          && response.json.concepts.length >= minConceptCount
          && (!expectedLabel || labels.includes(expectedLabel));
      } catch {
        return false;
      }
    },
    {
      timeout: 10_000,
      intervals: [250, 500, 1000, 2000],
    },
  ).toBe(true);
}

async function getYjsEntities(page: Page): Promise<Array<Partial<YjsEntity>>> {
  return await page.evaluate(() => {
    // @ts-expect-error - window.ydoc is exposed by the app
    if (!window.ydoc) return [];

    // @ts-expect-error - accessing Y.js API
    const entitiesMap = window.ydoc.getMap('entities');
    const entities: Array<Record<string, unknown>> = [];

    for (const [, entity] of entitiesMap.entries()) {
      entities.push(typeof entity?.toJSON === 'function' ? entity.toJSON() : entity);
    }

    return entities;
  });
}

async function renameYjsEntityLabel(
  session: UserSession,
  currentLabel: string,
  nextLabel: string,
): Promise<void> {
  await waitForYjsEntityByLabel(session.page, currentLabel, 10_000);

  const entity = await getYjsEntityByLabel(session.page, currentLabel);
  const conceptUuid = entity?.concept_uuid;

  if (!conceptUuid) {
    throw new Error(`Entity with label "${currentLabel}" did not expose a concept_uuid`);
  }

  await session.page.evaluate(
    ({ uuid, label }) => {
      // @ts-expect-error - window.ydoc is exposed by the app
      const entitiesMap = window.ydoc.getMap('entities');
      const entity = entitiesMap.get(uuid);
      const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;

      if (!entityData) {
        throw new Error(`Entity with concept_uuid "${uuid}" not found`);
      }

      entitiesMap.set(uuid, { ...entityData, label });
    },
    { uuid: conceptUuid, label: nextLabel },
  );

  await waitForYjsEntityByLabel(session.page, nextLabel, 10_000);
}

Given('docker-compose services are running', async ({ apiState }) => {
  resetScenarioState(apiState as ApiState);
  assertComposeServicesRunning();
});

Given('a team {string} exists with seeded data', async ({ apiState, createUserSession }, teamSlug: string) => {
  const session = await createUserSession('Seeder', teamSlug);
  await waitForYjsConnection(session.page, 15_000);
  await waitForYjsEntities(session.page, SEED_MIN_SYNCED_ENTITY_COUNT, 15_000);
  await waitForStructuredGraphPersistence(session.teamSlug, {
    minConceptCount: SEED_MIN_SYNCED_ENTITY_COUNT,
    expectedLabel: SEED_PRIMARY_TITLE,
  });
  apiState.teamSlug = session.teamSlug;
});

Given(
  'the user edits the label of node {string} to {string}',
  async ({ userSessions }, currentLabel: string, nextLabel: string) => {
    const session = getActiveSession(userSessions);
    await renameYjsEntityLabel(session, currentLabel, nextLabel);
  },
);

When(/^I call GET \/health$/, async ({ apiState }) => {
  const response = await apiGetJson<Record<string, unknown>>(`${BACKEND_URL}/health`);
  storeJsonResponse(apiState as ApiState, response);
});

When(/^I call GET \/schema\/concept-types for schema "([^"]+)"$/, async ({ apiState }, schemaName: string) => {
  const response = await apiGetConceptTypes<ConceptTypesResponse>(BACKEND_URL, schemaName);
  storeJsonResponse(apiState as ApiState, response);
});

When(/^I call GET \/teams\/([^/]+)\/graph$/, async ({ apiState, userSessions }, requestedTeamSlug: string) => {
  // Prefer an explicitly-tracked slug, otherwise fall back to the active
  // session's slug (which carries the per-scenario UUID suffix). The bare
  // feature slug (e.g. "test-persist") never matches a real team.
  const activeSessionSlug = userSessions.values().next().value?.teamSlug;
  const resolvedTeamSlug = resolveTeamSlug(requestedTeamSlug, apiState.teamSlug ?? activeSessionSlug);
  apiState.teamSlug = resolvedTeamSlug;
  const response = await apiGetStructuredGraph(BACKEND_URL, resolvedTeamSlug);
  storeJsonResponse(apiState as ApiState, response);
});

When(
  'I upsert a concept with type_name {string} and label {string}',
  async ({ apiState, userSessions }, typeName: string, label: string) => {
    const teamSlug = getActiveTeamSlug(apiState as ApiState, userSessions);
    const current = await apiGetStructuredGraph(BACKEND_URL, teamSlug);

    const newConcept: GraphConcept = {
      concept_uuid: randomUUID(),
      type_name: typeName,
      label,
      description: 'Added by structured graph API E2E test',
      position_x: 640,
      position_y: 320,
      attributes: {},
    };

    const payload: StructuredGraphPayload = {
      concepts: [...current.json.concepts, newConcept],
      arrows: current.json.arrows,
    };

    const response = await apiPostStructuredGraph(BACKEND_URL, teamSlug, payload);
    storeJsonResponse(apiState as ApiState, response);
  },
);

When('I wait for the persistence debounce', async ({ apiState, userSessions }) => {
  const teamSlug = getActiveTeamSlug(apiState as ApiState, userSessions);
  await waitForStructuredGraphPersistence(teamSlug, { minConceptCount: 1 });
});

When('I wait for persistence', async ({ apiState, userSessions }) => {
  const teamSlug = getActiveTeamSlug(apiState as ApiState, userSessions);
  await waitForStructuredGraphPersistence(teamSlug, { minConceptCount: 1 });
});

When('the page is reloaded', async ({ page, userSessions }) => {
  const activePage = getActivePage(userSessions, page);
  const activeSession = userSessions.values().next().value;

  await activePage.reload({ waitUntil: 'domcontentloaded' });
  if (activeSession) {
    await activeSession.graphPage.waitForGraphLoaded();
  }
  await waitForYjsConnection(activePage, 15_000);
  await waitForYjsEntities(activePage, 1, 15_000);
});

Then('the response status is {int}', async ({ apiState }, statusCode: number) => {
  expect(apiState.responseStatus).toBe(statusCode);
  expect(apiState.error).toBeUndefined();
});

Then('the response contains {string} {string}', async ({}, key: string, expectedValue: string) => {
  const response = getJsonResponse<Record<string, unknown>>();
  expect(response[key]).toBe(expectedValue);
});

Then('the response contains concept types with display metadata', async () => {
  const response = getJsonResponse<ConceptTypesResponse>();
  expect(Array.isArray(response.concept_types)).toBe(true);
  expect(response.concept_types.length).toBeGreaterThan(0);
  // Assert the display object actually carries renderable metadata (icon +
  // color), not merely that some truthy `display` value exists.
  for (const conceptType of response.concept_types) {
    expect(conceptType.display).toEqual(
      expect.objectContaining({
        icon: expect.any(String),
        color: expect.any(String),
      }),
    );
  }
});

Then('each concept type has a type_name, display icon, color, and bg_color', async () => {
  const response = getJsonResponse<ConceptTypesResponse>();

  for (const conceptType of response.concept_types) {
    expect(typeof conceptType.type_name).toBe('string');
    expect(conceptType.type_name.length).toBeGreaterThan(0);
    expect(typeof conceptType.display?.icon).toBe('string');
    expect(typeof conceptType.display?.color).toBe('string');
    expect(typeof conceptType.display?.bg_color).toBe('string');
  }
});

Then(
  'concept type {string} should have display color {string}',
  async ({}, typeName: string, expectedColor: string) => {
    const response = getJsonResponse<ConceptTypesResponse>();
    const conceptType = response.concept_types.find((type) => type.type_name === typeName);

    expect(conceptType, `Concept type "${typeName}" was not returned`).toBeDefined();
    expect(conceptType?.display?.color).toBe(expectedColor);
  },
);

Then('the response contains a {string} array', async ({}, key: string) => {
  const response = getJsonResponse<Record<string, unknown>>();
  expect(Array.isArray(response[key])).toBe(true);
});

Then('each concept has a concept_uuid, label, type_name, position_x, and position_y', async () => {
  const response = getJsonResponse<StructuredGraphResponse>();
  expect(response.concepts.length).toBeGreaterThan(0);
  response.concepts.forEach(assertConceptShape);
});

Then('the response contains a concept with label {string}', async ({}, expectedLabel: string) => {
  const response = getJsonResponse<StructuredGraphResponse>();
  expect(getGraphConceptLabels(response)).toContain(expectedLabel);
});

Then('the backend response contains concept with label {string}', async ({}, expectedLabel: string) => {
  const response = getJsonResponse<StructuredGraphResponse>();
  expect(getGraphConceptLabels(response)).toContain(expectedLabel);
});

Then('the response concepts include musicians, bands, songs, genres, and instruments', async () => {
  const response = getJsonResponse<StructuredGraphResponse>();
  const conceptTypes = new Set(response.concepts.map((concept) => concept.type_name));

  expect(conceptTypes.has('musician')).toBe(true);
  expect(conceptTypes.has('band')).toBe(true);
  expect(conceptTypes.has('song')).toBe(true);
  expect(conceptTypes.has('genre')).toBe(true);
  expect(conceptTypes.has('instrument')).toBe(true);
});

Then('each concept has a concept_uuid that is a valid UUID', async () => {
  const response = getJsonResponse<StructuredGraphResponse>();
  expect(response.concepts.length).toBeGreaterThan(0);
  response.concepts.forEach((concept) => {
    expect(isUuid(concept.concept_uuid)).toBe(true);
  });
});

Then('the response arrows have arrow_uuid, source_concept_uuid, and target_concept_uuid', async () => {
  const response = getJsonResponse<StructuredGraphResponse>();
  expect(response.arrows.length).toBeGreaterThan(0);
  response.arrows.forEach(assertArrowShape);
});

Then('arrow source and target UUIDs reference existing concepts', async () => {
  const response = getJsonResponse<StructuredGraphResponse>();
  const conceptUuids = new Set(response.concepts.map((concept) => concept.concept_uuid));

  for (const arrow of response.arrows) {
    expect(conceptUuids.has(arrow.source_concept_uuid)).toBe(true);
    expect(conceptUuids.has(arrow.target_concept_uuid)).toBe(true);
  }
});

Then('the Y.js document contains at least {int} entities', async ({ page, userSessions }, minimumCount: number) => {
  const activePage = getActivePage(userSessions, page);
  await waitForYjsEntities(activePage, minimumCount, 15_000);
  const entities = await getYjsEntities(activePage);
  expect(entities.length).toBeGreaterThanOrEqual(minimumCount);
});

Then('the Y.js entities use UUID-based concept_uuid identifiers', async ({ page, userSessions }) => {
  const activePage = getActivePage(userSessions, page);
  const entities = await getYjsEntities(activePage);

  expect(entities.length).toBeGreaterThan(0);
  entities.forEach((entity) => {
    expect(isUuid(entity.concept_uuid)).toBe(true);
  });
});

Then('each Y.js entity has a label and type_name field', async ({ page, userSessions }) => {
  const activePage = getActivePage(userSessions, page);
  const entities = await getYjsEntities(activePage);

  expect(entities.length).toBeGreaterThan(0);
  entities.forEach((entity) => {
    expect(typeof entity.label).toBe('string');
    expect((entity.label ?? '').length).toBeGreaterThan(0);
    expect(typeof entity.type_name).toBe('string');
    expect((entity.type_name ?? '').length).toBeGreaterThan(0);
  });
});

Then('the Y.js document contains an entity labeled {string}', async ({ page, userSessions }, label: string) => {
  const activePage = getActivePage(userSessions, page);
  await waitForYjsEntityByLabel(activePage, label, 15_000);
  const entity = await getYjsEntityByLabel(activePage, label);

  expect(entity).not.toBeNull();
  expect(entity?.label).toBe(label);
  expect(isUuid(entity?.concept_uuid)).toBe(true);
});
