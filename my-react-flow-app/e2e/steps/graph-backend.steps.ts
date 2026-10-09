import { randomUUID } from 'crypto';

import { expect, Page } from '@playwright/test';

import { Given, When, Then } from '../fixtures/test';
import type { ApiTestState, CreateUserSessionOptions, UserSession } from '../fixtures/test';
import {
  apiGetConceptTypes,
  apiGetJson,
  flushKnowledgebaseDocument,
  getAuthorizedKnowledgebaseGraph,
  getInternalKnowledgebaseGraph,
  postInternalKnowledgebaseGraph,
  resolveHocuspocusServiceToken,
} from '../support/api-helpers';
import type {
  JsonApiResponse,
  StructuredGraphPayload,
} from '../support/api-helpers';
import { SEED_MIN_SYNCED_ENTITY_COUNT, SEED_PRIMARY_TITLE } from '../support/seed-data';
import {
  getYjsEntityByLabel,
  waitForYjsConnection,
  waitForYjsEntities,
  waitForYjsEntityByLabel,
} from '../support/yjs-helpers';

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';
const HOCUSPOCUS_CONTROL_URL = process.env.HOCUSPOCUS_CONTROL_URL || 'http://localhost:1235';
const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';
const MAILPIT_URL = process.env.MAILPIT_URL || 'http://localhost:8025';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type ConceptTypeResponse = {
  type_name: string;
  display?: { icon?: string; color?: string; bg_color?: string } | null;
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

type StructuredGraphResponse = StructuredGraphPayload & {
  concepts: GraphConcept[];
  arrows: GraphArrow[];
};

function resetScenarioState(apiState: ApiTestState): void {
  apiState.kbSlug = undefined;
  apiState.routeResponse = undefined;
  apiState.initialGraphResponse = undefined;
  apiState.upsertResponse = undefined;
  apiState.flushResponse = undefined;
  apiState.finalGraphResponse = undefined;
  apiState.graphDraft = undefined;
  apiState.createdConceptUuids.length = 0;
  apiState.mutatedConceptUuid = undefined;
  apiState.createdArrowUuid = undefined;
}

function captureRouteResponse<T>(apiState: ApiTestState, response: JsonApiResponse<T>): void {
  apiState.routeResponse = response as JsonApiResponse<unknown>;
}

function capturedRouteJson<T>(apiState: ApiTestState): T {
  if (typeof apiState.routeResponse?.json === 'undefined') {
    throw new Error('No route response has been captured for the current scenario');
  }
  return apiState.routeResponse.json as T;
}

function capturedGraphDraft(apiState: ApiTestState): StructuredGraphPayload {
  if (!apiState.graphDraft) {
    throw new Error('No full graph has been captured for the current scenario');
  }
  return apiState.graphDraft;
}

function primarySession(userSessions: Map<string, UserSession>): UserSession | undefined {
  return [...userSessions.entries()].find(([alias]) => alias !== 'Seeder')?.[1]
    ?? userSessions.values().next().value;
}

function activePage(userSessions: Map<string, UserSession>, fallbackPage: Page): Page {
  return primarySession(userSessions)?.page ?? fallbackPage;
}

function sessionForKnowledgebase(
  requestedKbSlug: string,
  userSessions: Map<string, UserSession>,
): UserSession | undefined {
  const exact = [...userSessions.values()].find(
    (session) => session.kbSlug === requestedKbSlug || session.logicalKbKey === requestedKbSlug,
  );
  if (exact) return exact;
  return undefined;
}

function resolveKnowledgebaseSlug(
  requestedKbSlug: string,
  userSessions: Map<string, UserSession>,
): string {
  const session = sessionForKnowledgebase(requestedKbSlug, userSessions);
  if (session) return session.kbSlug;
  throw new Error(`No provisioned knowledgebase matches logical key or slug "${requestedKbSlug}"`);
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

function graphFromFinalResponse(apiState: ApiTestState): StructuredGraphResponse {
  const graph = apiState.finalGraphResponse?.json as StructuredGraphResponse | undefined;
  if (!graph) throw new Error('No final graph readback has been captured');
  expect(Array.isArray(graph.concepts)).toBe(true);
  expect(Array.isArray(graph.arrows)).toBe(true);
  return graph;
}

function graphConceptLabels(graph: StructuredGraphResponse): string[] {
  return graph.concepts
    .map((concept) => typeof concept.label === 'string' ? concept.label : null)
    .filter((label): label is string => label !== null);
}

type CreateUserSession = (
  alias: string,
  options?: CreateUserSessionOptions,
) => Promise<UserSession>;

async function assertServiceReady(url: string, label: string): Promise<void> {
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  } catch (error) {
    throw new Error(`${label} readiness request failed: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`);
  }
  expect(response.status, `${label} readiness at ${url}`).toBe(200);
}

async function provisionSeededKnowledgebase(
  apiState: ApiTestState,
  createUserSession: CreateUserSession,
  logicalKbKey: string,
  schemaName: string,
): Promise<void> {
  const session = await createUserSession('Seeder', {
    kbKey: logicalKbKey,
    teamKey: `${logicalKbKey}-team`,
    schemaName,
  });
  await waitForYjsConnection(session.page, 15_000);
  await waitForYjsEntities(session.page, SEED_MIN_SYNCED_ENTITY_COUNT, 15_000);
  await flushKnowledgebaseDocument(
    session.page,
    HOCUSPOCUS_CONTROL_URL,
    session.kbSlug,
    resolveHocuspocusServiceToken(),
    { waitForLabel: SEED_PRIMARY_TITLE },
  );
  apiState.kbSlug = session.kbSlug;
}

async function enterKnowledgebase(
  createUserSession: CreateUserSession,
  alias: string,
  logicalKbKey: string,
): Promise<UserSession> {
  const session = await createUserSession(alias, {
    kbKey: logicalKbKey,
    teamKey: `${logicalKbKey}-team`,
  });
  await session.graphPage.waitForGraphLoaded();
  await waitForYjsConnection(session.page, 15_000);
  return session;
}

async function renameYjsEntityLabel(session: UserSession, currentLabel: string, nextLabel: string): Promise<string> {
  await waitForYjsEntityByLabel(session.page, currentLabel, 10_000);
  const entity = await getYjsEntityByLabel(session.page, currentLabel);
  if (!entity?.concept_uuid) {
    throw new Error(`Entity with label "${currentLabel}" did not expose a concept_uuid`);
  }

  await session.page.evaluate(
    ({ uuid, label }) => {
      // @ts-expect-error window.ydoc is exposed by the app for E2E inspection.
      const entitiesMap = window.ydoc.getMap('entities');
      const existing = entitiesMap.get(uuid);
      const plain = typeof existing?.toJSON === 'function' ? existing.toJSON() : existing;
      if (!plain) throw new Error(`Entity ${uuid} was not found in the collaboration document`);
      entitiesMap.set(uuid, { ...plain, label });
    },
    { uuid: entity.concept_uuid, label: nextLabel },
  );
  await waitForYjsEntityByLabel(session.page, nextLabel, 10_000);
  return String(entity.concept_uuid);
}

Given('docker-compose services are running', async ({ apiState }) => {
  resetScenarioState(apiState);
  await Promise.all([
    assertServiceReady(`${BACKEND_URL}/health`, 'Backend'),
    assertServiceReady(`${BACKEND_URL}/health/typedb`, 'TypeDB'),
    assertServiceReady(`${HOCUSPOCUS_CONTROL_URL}/health`, 'Hocuspocus'),
    assertServiceReady(`${FRONTEND_URL}/`, 'Frontend'),
    assertServiceReady(`${MAILPIT_URL}/livez`, 'MailPit'),
  ]);
});

Given(
  'a knowledgebase {string} with schema {string} and seeded graph data exists',
  async ({ apiState, createUserSession }, kbKey: string, schemaName: string) => {
    await provisionSeededKnowledgebase(apiState, createUserSession, kbKey, schemaName);
  },
);

Given(
  '{string} is viewing the knowledgebase {string} graph',
  async ({ createUserSession }, alias: string, kbKey: string) => {
    await enterKnowledgebase(createUserSession, alias, kbKey);
  },
);

Given(
  '{string} is authorized for the knowledgebase {string}',
  async ({ createUserSession }, alias: string, kbKey: string) => {
    await enterKnowledgebase(createUserSession, alias, kbKey);
  },
);

Given(
  'the user edits node {string} to {string} in the graph UI',
  async ({ userSessions }, currentLabel: string, nextLabel: string) => {
    const session = primarySession(userSessions);
    if (!session) throw new Error('No active user session is available for the UI edit');
    const node = session.graphPage.getNodeByLabel(currentLabel).first();
    await expect(node).toBeVisible();
    await node.dblclick();
    const input = session.page.locator('input[aria-label^="Rename"]').first();
    await expect(input).toBeVisible();
    await input.fill(nextLabel);
    await input.press('Enter');
    await waitForYjsEntityByLabel(session.page, nextLabel, 15_000);
  },
);

Given(
  /^the Hocuspocus service captured the full graph from GET \/internal\/knowledgebases\/([^/]+)\/graph$/,
  async ({ apiState, userSessions }, requestedKbSlug: string) => {
    const kbSlug = resolveKnowledgebaseSlug(requestedKbSlug, userSessions);
    const response = await getInternalKnowledgebaseGraph(
      BACKEND_URL,
      kbSlug,
      resolveHocuspocusServiceToken(),
    );
    apiState.initialGraphResponse = response;
    apiState.graphDraft = {
      concepts: [...response.json.concepts],
      arrows: [...response.json.arrows],
    };
  },
);

When(/^I call GET \/health$/, async ({ apiState }) => {
  captureRouteResponse(apiState, await apiGetJson<Record<string, unknown>>(`${BACKEND_URL}/health`));
});

When(/^I call GET \/schema\/concept-types for schema "([^"]+)"$/, async ({ apiState }, schemaName: string) => {
  captureRouteResponse(apiState, await apiGetConceptTypes<ConceptTypesResponse>(BACKEND_URL, schemaName));
});

When(
  /^"([^"]+)" calls GET \/knowledgebases\/([^/]+)\/graph with their account token$/,
  async ({ apiState, userSessions }, alias: string, requestedKbSlug: string) => {
    const session = userSessions.get(alias);
    if (!session) throw new Error(`No user session exists for "${alias}"`);
    if (session.logicalKbKey !== requestedKbSlug && session.kbSlug !== requestedKbSlug) {
      throw new Error(`User "${alias}" is not entered in knowledgebase "${requestedKbSlug}"`);
    }
    const kbSlug = session.kbSlug;
    captureRouteResponse(
      apiState,
      await getAuthorizedKnowledgebaseGraph(BACKEND_URL, kbSlug, session.userToken),
    );
  },
);

When(
  /^an unauthenticated client calls GET \/knowledgebases\/([^/]+)\/graph$/,
  async ({ apiState, userSessions }, requestedKbSlug: string) => {
    const kbSlug = resolveKnowledgebaseSlug(requestedKbSlug, userSessions);
    captureRouteResponse(
      apiState,
      await apiGetJson<StructuredGraphPayload>(
        `${BACKEND_URL}/knowledgebases/${encodeURIComponent(kbSlug)}/graph`,
      ),
    );
  },
);

When(
  /^the Hocuspocus service calls GET \/internal\/knowledgebases\/([^/]+)\/graph$/,
  async ({ apiState, userSessions }, requestedKbSlug: string) => {
    const kbSlug = resolveKnowledgebaseSlug(requestedKbSlug, userSessions);
    const response = await getInternalKnowledgebaseGraph(
      BACKEND_URL,
      kbSlug,
      resolveHocuspocusServiceToken(),
    );
    apiState.finalGraphResponse = response;
  },
);

When(
  'the Hocuspocus service adds a concept with type_name {string} and label {string} to the captured full graph',
  async ({ apiState }, typeName: string, label: string) => {
    const draft = capturedGraphDraft(apiState);
    const conceptUuid = randomUUID();
    draft.concepts.push({
      concept_uuid: conceptUuid,
      type_name: typeName,
      label,
      description: 'Added by structured graph API E2E test',
      position_x: 640,
      position_y: 320,
      attributes: {},
    });
    apiState.createdConceptUuids.push(conceptUuid);
  },
);

When(
  'the Hocuspocus service adds a {string} concept {string} to the captured full graph',
  async ({ apiState }, typeName: string, label: string) => {
    const draft = capturedGraphDraft(apiState);
    const conceptUuid = randomUUID();
    draft.concepts.push({
      concept_uuid: conceptUuid,
      type_name: typeName,
      label,
      description: 'Relation role inheritance regression concept',
      position_x: 0,
      position_y: 0,
      attributes: {},
    });
    apiState.createdConceptUuids.push(conceptUuid);
  },
);

When(
  'the Hocuspocus service adds an arrow between those concepts to the captured full graph',
  async ({ apiState }) => {
    const [sourceConceptUuid, targetConceptUuid] = apiState.createdConceptUuids.slice(-2);
    if (!sourceConceptUuid || !targetConceptUuid) {
      throw new Error('Two concepts must be added to the captured full graph before adding an arrow');
    }
    const arrowUuid = randomUUID();
    capturedGraphDraft(apiState).arrows.push({
      arrow_uuid: arrowUuid,
      source_concept_uuid: sourceConceptUuid,
      target_concept_uuid: targetConceptUuid,
      label_forward: 'relates to',
      label_backward: 'related from',
      description: 'Relation role inheritance regression edge',
    });
    apiState.createdArrowUuid = arrowUuid;
  },
);

When(
  /^the Hocuspocus service calls POST \/internal\/knowledgebases\/([^/]+)\/graph with the captured full graph$/,
  async ({ apiState, userSessions }, requestedKbSlug: string) => {
    const kbSlug = resolveKnowledgebaseSlug(requestedKbSlug, userSessions);
    const response = await postInternalKnowledgebaseGraph(
      BACKEND_URL,
      kbSlug,
      resolveHocuspocusServiceToken(),
      capturedGraphDraft(apiState),
    );
    apiState.upsertResponse = response as JsonApiResponse<unknown>;
  },
);

When(
  /^I call POST \/flush\/kb-([^ ]+) on Hocuspocus$/,
  async ({ apiState, page, userSessions }, requestedKbSlug: string) => {
    const kbSlug = resolveKnowledgebaseSlug(requestedKbSlug, userSessions);
    const callerPage = sessionForKnowledgebase(requestedKbSlug, userSessions)?.page
      ?? activePage(userSessions, page);
    apiState.flushResponse = await flushKnowledgebaseDocument(
      callerPage,
      HOCUSPOCUS_CONTROL_URL,
      kbSlug,
      resolveHocuspocusServiceToken(),
    );
  },
);

When(
  '{string} mutates collaboration document {string} by renaming {string} to {string}',
  async ({ apiState, userSessions }, alias: string, requestedDocument: string, currentLabel: string, nextLabel: string) => {
    const session = userSessions.get(alias);
    if (!session) throw new Error(`No user session exists for "${alias}"`);
    const logicalDocument = `kb-${session.logicalKbKey}`;
    const physicalDocument = `kb-${session.kbSlug}`;
    if (requestedDocument !== logicalDocument && requestedDocument !== physicalDocument) {
      throw new Error(`Requested document "${requestedDocument}" does not match ${logicalDocument} or ${physicalDocument}`);
    }
    apiState.mutatedConceptUuid = await renameYjsEntityLabel(session, currentLabel, nextLabel);
    apiState.kbSlug = session.kbSlug;
  },
);

When(
  'the collaboration room is unloaded and {string} reconnects in a fresh browser context',
  async ({ createUserSession, userSessions }, alias: string) => {
    const previousSession = userSessions.get(alias);
    if (!previousSession) throw new Error(`No user session exists for "${alias}"`);
    const previousContext = previousSession.context;
    const response = await previousSession.page.request.post(
      `${HOCUSPOCUS_CONTROL_URL}/unload/kb-${encodeURIComponent(previousSession.kbSlug)}`,
      { headers: { Authorization: `Bearer ${resolveHocuspocusServiceToken()}` } },
    );
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual(expect.objectContaining({ status: 'ok', unloaded: true }));

    const freshSession = await createUserSession(alias, {
      kbKey: previousSession.logicalKbKey,
      teamKey: previousSession.logicalTeamKey,
      schemaName: previousSession.schemaName,
      replaceExisting: true,
    });
    expect(freshSession.context).not.toBe(previousContext);
  },
);

Then(
  '{string} fresh client contains renamed concept {string} by the captured UUID',
  async ({ apiState, userSessions }, alias: string, expectedLabel: string) => {
    const session = userSessions.get(alias);
    if (!session) throw new Error(`No user session exists for "${alias}"`);
    if (!apiState.mutatedConceptUuid) throw new Error('No mutated concept UUID was captured');
    await waitForYjsEntityByLabel(session.page, expectedLabel, 15_000);
    const entity = await getYjsEntityByLabel(session.page, expectedLabel);
    expect(entity?.concept_uuid).toBe(apiState.mutatedConceptUuid);
    const node = session.page.locator(`[data-id="${apiState.mutatedConceptUuid}"]`);
    await expect(node).toBeVisible();
    await expect(node.getByTestId('node-title')).toHaveText(expectedLabel);
  },
);

Then(
  'the final graph readback contains renamed concept {string} by the captured UUID',
  async ({ apiState }, expectedLabel: string) => {
    if (!apiState.mutatedConceptUuid) throw new Error('No mutated concept UUID was captured');
    const concept = graphFromFinalResponse(apiState).concepts.find(
      (candidate) => candidate.concept_uuid === apiState.mutatedConceptUuid,
    );
    expect(concept?.label).toBe(expectedLabel);
  },
);

When('the page is reloaded', async ({ page, userSessions }) => {
  const targetPage = activePage(userSessions, page);
  const session = primarySession(userSessions);
  await targetPage.reload({ waitUntil: 'domcontentloaded' });
  if (session) await session.graphPage.waitForGraphLoaded();
  await waitForYjsConnection(targetPage, 15_000);
  await waitForYjsEntities(targetPage, 1, 15_000);
});

Then('the route response status is {int}', async ({ apiState }, expectedStatus: number) => {
  expect(apiState.routeResponse?.status).toBe(expectedStatus);
});

Then('the initial graph response status is {int}', async ({ apiState }, expectedStatus: number) => {
  expect(apiState.initialGraphResponse?.status).toBe(expectedStatus);
});

Then('the upsert response status is {int}', async ({ apiState }, expectedStatus: number) => {
  expect(apiState.upsertResponse?.status).toBe(expectedStatus);
});

Then('the final graph readback status is {int}', async ({ apiState }, expectedStatus: number) => {
  expect(apiState.finalGraphResponse?.status).toBe(expectedStatus);
});

Then('the flush response status is {int}', async ({ apiState }, expectedStatus: number) => {
  expect(apiState.flushResponse?.status).toBe(expectedStatus);
  const checkpoint = apiState.flushResponse?.json;
  expect(checkpoint?.accepted_sequence).toEqual(expect.any(Number));
  expect(checkpoint?.applied_sequence).toBeGreaterThanOrEqual(checkpoint?.accepted_sequence ?? Infinity);
});

Then('the response contains {string} {string}', async ({ apiState }, key: string, expectedValue: string) => {
  expect(capturedRouteJson<Record<string, unknown>>(apiState)[key]).toBe(expectedValue);
});

Then('the response contains concept types with display metadata', async ({ apiState }) => {
  const response = capturedRouteJson<ConceptTypesResponse>(apiState);
  expect(response.concept_types.length).toBeGreaterThan(0);
  for (const conceptType of response.concept_types) {
    expect(conceptType.display).toEqual(expect.objectContaining({ icon: expect.any(String), color: expect.any(String) }));
  }
});

Then('each concept type has a type_name, display icon, color, and bg_color', async ({ apiState }) => {
  for (const conceptType of capturedRouteJson<ConceptTypesResponse>(apiState).concept_types) {
    expect(conceptType.type_name).toEqual(expect.any(String));
    expect(conceptType.display?.icon).toEqual(expect.any(String));
    expect(conceptType.display?.color).toEqual(expect.any(String));
    expect(conceptType.display?.bg_color).toEqual(expect.any(String));
  }
});

Then(
  'concept type {string} should have display color {string}',
  async ({ apiState }, typeName: string, expectedColor: string) => {
    const conceptType = capturedRouteJson<ConceptTypesResponse>(apiState).concept_types
      .find((candidate) => candidate.type_name === typeName);
    expect(conceptType, `Concept type "${typeName}" was not returned`).toBeDefined();
    expect(conceptType?.display?.color).toBe(expectedColor);
  },
);

Then(/^the route response contains an? "([^"]+)" array$/, async ({ apiState }, key: string) => {
  expect(Array.isArray(capturedRouteJson<Record<string, unknown>>(apiState)[key])).toBe(true);
});

Then(
  'each concept in the route response has a concept_uuid, label, type_name, position_x, and position_y',
  async ({ apiState }) => {
    const graph = capturedRouteJson<StructuredGraphResponse>(apiState);
    expect(graph.concepts.length).toBeGreaterThan(0);
    for (const concept of graph.concepts) {
      expect(isUuid(concept.concept_uuid)).toBe(true);
      expect(concept.label).toEqual(expect.any(String));
      expect(concept.type_name).toEqual(expect.any(String));
      expect(concept.position_x).toEqual(expect.any(Number));
      expect(concept.position_y).toEqual(expect.any(Number));
    }
  },
);

Then(
  'the final graph readback contains a concept with label {string}',
  async ({ apiState }, expectedLabel: string) => {
    expect(graphConceptLabels(graphFromFinalResponse(apiState))).toContain(expectedLabel);
  },
);

Then('the final graph readback concepts include musicians, bands, songs, genres, and instruments', async ({ apiState }) => {
  const types = new Set(graphFromFinalResponse(apiState).concepts.map((concept) => concept.type_name));
  for (const requiredType of ['musician', 'band', 'song', 'genre', 'instrument']) {
    expect(types.has(requiredType), `Expected concept type "${requiredType}"`).toBe(true);
  }
});

Then('each concept in the final graph readback has a concept_uuid that is a valid UUID', async ({ apiState }) => {
  const concepts = graphFromFinalResponse(apiState).concepts;
  expect(concepts.length).toBeGreaterThan(0);
  for (const concept of concepts) expect(isUuid(concept.concept_uuid)).toBe(true);
});

Then(
  'the final graph readback arrows have arrow_uuid, source_concept_uuid, and target_concept_uuid',
  async ({ apiState }) => {
    const arrows = graphFromFinalResponse(apiState).arrows;
    expect(arrows.length).toBeGreaterThan(0);
    for (const arrow of arrows) {
      expect(isUuid(arrow.arrow_uuid)).toBe(true);
      expect(isUuid(arrow.source_concept_uuid)).toBe(true);
      expect(isUuid(arrow.target_concept_uuid)).toBe(true);
    }
  },
);

Then(
  'arrow source and target UUIDs in the final graph readback reference existing concepts',
  async ({ apiState }) => {
    const graph = graphFromFinalResponse(apiState);
    const conceptUuids = new Set(graph.concepts.map((concept) => concept.concept_uuid));
    for (const arrow of graph.arrows) {
      expect(conceptUuids.has(arrow.source_concept_uuid)).toBe(true);
      expect(conceptUuids.has(arrow.target_concept_uuid)).toBe(true);
    }
  },
);

Then('the final graph readback preserves every original concept and arrow UUID', async ({ apiState }) => {
  const initial = apiState.initialGraphResponse?.json as StructuredGraphResponse | undefined;
  if (!initial) throw new Error('No initial graph response was captured');
  const final = graphFromFinalResponse(apiState);
  const finalConceptUuids = new Set(final.concepts.map((concept) => concept.concept_uuid));
  const finalArrowUuids = new Set(final.arrows.map((arrow) => arrow.arrow_uuid));
  const initialConceptUuids = initial.concepts.map((concept) => concept.concept_uuid).sort();
  const initialArrowUuids = initial.arrows.map((arrow) => arrow.arrow_uuid).sort();
  expect(initialConceptUuids.length).toBeGreaterThan(0);
  expect(initialArrowUuids.length).toBeGreaterThan(0);
  expect(initialConceptUuids.filter((uuid) => !finalConceptUuids.has(uuid))).toEqual([]);
  expect(initialArrowUuids.filter((uuid) => !finalArrowUuids.has(uuid))).toEqual([]);
});

Then(
  'the backing database for knowledgebase {string} exists',
  async ({ userSessions, workspaceFactory, request }, requestedKbSlug: string) => {
    const kbSlug = resolveKnowledgebaseSlug(requestedKbSlug, userSessions);
    const admin = await workspaceFactory.getAdminAccount();
    const response = await request.get(
      `${BACKEND_URL}/registry/knowledgebases/test-databases/${encodeURIComponent(kbSlug)}`,
      { headers: { Authorization: `Bearer ${admin.token}` } },
    );
    expect(response.status()).toBe(200);
    const body = await response.json() as { slug: string; exists: boolean; database_name: string };
    expect(body).toEqual({
      slug: kbSlug,
      exists: true,
      database_name: expect.stringMatching(/^test_.+_kb$/),
    });
  },
);
