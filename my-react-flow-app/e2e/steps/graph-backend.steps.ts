import { expect, type APIResponse, type Page } from '@playwright/test';

import { Given, When, Then, test } from '../fixtures/test';
import type { ApiTestState, UserSession } from '../fixtures/test';
import {
  flushKnowledgebaseDocument,
  getInternalKnowledgebaseGraph,
  resolveHocuspocusServiceToken,
} from '../support/api-helpers';
import type { StructuredGraphPayload } from '../support/api-helpers';
import { SEED_MIN_SYNCED_ENTITY_COUNT, SEED_PRIMARY_TITLE } from '../support/seed-data';
import {
  getYjsEntityByLabel,
  waitForYjsConnection,
  waitForYjsEdges,
  waitForYjsEntities,
  waitForYjsEntityByLabel,
} from '../support/yjs-helpers';
import { ROOM_UNLOAD_REQUEST_TIMEOUT_MS } from '../../../hocuspocus-server/src/room-registry.js';

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';
const HOCUSPOCUS_CONTROL_URL = process.env.HOCUSPOCUS_CONTROL_URL || 'http://localhost:1235';
const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';
const MAILPIT_URL = process.env.MAILPIT_URL || 'http://localhost:8025';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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
function primarySession(userSessions: Map<string, UserSession>): UserSession {
  const session = [...userSessions.entries()].find(([alias]) => alias !== 'Seeder')?.[1]
    ?? userSessions.values().next().value;
  if (!session) throw new Error('No provisioned browser session exists for this scenario');
  return session;
}

function sessionForKnowledgebase(requested: string, userSessions: Map<string, UserSession>): UserSession {
  const session = [...userSessions.values()].find(
    (candidate) => candidate.kbSlug === requested || candidate.logicalKbKey === requested,
  );
  if (!session) throw new Error(`No provisioned knowledgebase matches logical key or slug "${requested}"`);
  return session;
}

function graphFromFinalResponse(apiState: ApiTestState): StructuredGraphResponse {
  expect(apiState.finalGraphResponse?.status).toBe(200);
  const graph = apiState.finalGraphResponse?.json as StructuredGraphResponse | undefined;
  if (!graph) throw new Error('No final graph readback has been captured');
  expect(Array.isArray(graph.concepts)).toBe(true);
  expect(Array.isArray(graph.arrows)).toBe(true);
  return graph;
}

async function documentGraph(page: Page): Promise<StructuredGraphPayload> {
  return await page.evaluate(() => {
    // @ts-expect-error window.ydoc is exposed by the app for E2E inspection.
    const doc = window.ydoc;
    if (!doc) throw new Error('No actual collaboration document is available');
    return {
      concepts: [...doc.getMap('entities').values()].map((record) => window.graphRecords.readGraphRecord(record)),
      arrows: [...doc.getMap('edges').values()].map((record) => window.graphRecords.readGraphRecord(record)),
    };
  });
}

async function flushSession(apiState: ApiTestState, session: UserSession): Promise<void> {
  apiState.kbSlug = session.kbSlug;
  apiState.graphDraft = await documentGraph(session.page);
  apiState.flushResponse = await flushKnowledgebaseDocument(
    session.page, HOCUSPOCUS_CONTROL_URL, session.kbSlug, resolveHocuspocusServiceToken(),
  );
}

async function readSessionGraph(apiState: ApiTestState, session: UserSession): Promise<StructuredGraphResponse> {
  apiState.finalGraphResponse = await getInternalKnowledgebaseGraph(
    BACKEND_URL, session.kbSlug, resolveHocuspocusServiceToken(),
  );
  return graphFromFinalResponse(apiState);
}

async function assertServiceReady(url: string, label: string): Promise<void> {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  expect(response.status, `${label} readiness at ${url}`).toBe(200);
}

Given('docker-compose services are running', async ({ apiState }) => {
  apiState.kbSlug = undefined;
  apiState.flushResponse = undefined;
  apiState.finalGraphResponse = undefined;
  apiState.graphDraft = undefined;
  apiState.mutatedConceptUuid = undefined;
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
    const session = await createUserSession('Seeder', {
      kbKey, teamKey: `${kbKey}-team`, schemaName,
    });
    await waitForYjsConnection(session.page, 15_000);
    await waitForYjsEntities(session.page, SEED_MIN_SYNCED_ENTITY_COUNT, 15_000);
    await waitForYjsEdges(session.page, 1, 15_000);
    await flushKnowledgebaseDocument(
      session.page, HOCUSPOCUS_CONTROL_URL, session.kbSlug, resolveHocuspocusServiceToken(),
      { waitForLabel: SEED_PRIMARY_TITLE },
    );
    apiState.kbSlug = session.kbSlug;
  },
);

Given(
  '{string} is viewing the knowledgebase {string} graph',
  async ({ createUserSession }, alias: string, kbKey: string) => {
    const session = await createUserSession(alias, { kbKey, teamKey: `${kbKey}-team` });
    await session.graphPage.waitForGraphLoaded();
    await waitForYjsConnection(session.page, 15_000);
    await waitForYjsEntities(session.page, SEED_MIN_SYNCED_ENTITY_COUNT, 15_000);
  },
);

Given(
  'the user edits node {string} to {string} in the graph UI',
  async ({ userSessions }, currentLabel: string, nextLabel: string) => {
    const session = primarySession(userSessions);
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

When(
  /^I call POST \/flush\/kb-([^ ]+) on Hocuspocus$/,
  async ({ apiState, userSessions }, requestedKbSlug: string) => {
    await flushSession(apiState, sessionForKnowledgebase(requestedKbSlug, userSessions));
  },
);

When(
  /^the Hocuspocus service calls GET \/internal\/knowledgebases\/([^/]+)\/graph$/,
  async ({ apiState, userSessions }, requestedKbSlug: string) => {
    await readSessionGraph(apiState, sessionForKnowledgebase(requestedKbSlug, userSessions));
  },
);

When(
  'the first concept label is changed to {string} and the graph is persisted',
  async ({ apiState, userSessions }, label: string) => {
    const session = primarySession(userSessions);
    const graph = await documentGraph(session.page);
    const firstConcept = graph.concepts[0];
    if (!firstConcept || typeof firstConcept.concept_uuid !== 'string') {
      throw new Error('The actual collaboration document contains no identified concept');
    }
    apiState.mutatedConceptUuid = firstConcept.concept_uuid;
    await session.page.evaluate(({ uuid, nextLabel }) => {
      // @ts-expect-error window.ydoc is exposed by the app for E2E inspection.
      const doc = window.ydoc;
      if (!doc) throw new Error('No current collaboration document exists');
      const entities = doc.getMap('entities');
      const value = entities.get(uuid);
      if (!value) throw new Error(`Concept ${uuid} is absent from the document`);
      doc.transact(() => {
        if (!window.graphRecords.setGraphField(value, 'label', nextLabel, window.graphSchema)) {
          throw new Error(`Could not update label on concept ${uuid}`);
        }
      });
    }, { uuid: firstConcept.concept_uuid, nextLabel: label });
    await waitForYjsEntityByLabel(session.page, label, 10_000);
    await flushSession(apiState, session);
  },
);

Then(
  'a fresh backend read contains {string} under the same concept UUID',
  async ({ apiState, userSessions }, label: string) => {
    if (!apiState.mutatedConceptUuid) throw new Error('No changed concept UUID was captured');
    const graph = await readSessionGraph(apiState, primarySession(userSessions));
    const concept = graph.concepts.find((item) => item.concept_uuid === apiState.mutatedConceptUuid);
    expect(concept?.label).toBe(label);
  },
);

When('exact seeded coordinates are persisted', async ({ apiState, userSessions }) => {
  const session = primarySession(userSessions);
  const draft = await documentGraph(session.page);
  const concepts = [...draft.concepts].sort((left, right) => String(left.concept_uuid).localeCompare(String(right.concept_uuid)));
  expect(concepts.length).toBeGreaterThan(0);
  const positioned = concepts.map((concept, index) => {
    if (typeof concept.concept_uuid !== 'string' || !UUID_PATTERN.test(concept.concept_uuid)) {
      throw new Error('The actual seed contains a concept without a valid UUID');
    }
    return { ...concept, concept_uuid: concept.concept_uuid, position_x: (index + 1) * 11, position_y: (index + 1) * 17 };
  });
  await session.page.evaluate((coordinates) => {
    // @ts-expect-error window.ydoc is exposed by the app for E2E inspection.
    const doc = window.ydoc;
    if (!doc) throw new Error('No actual collaboration document exists');
    const entities = doc.getMap('entities');
    doc.transact(() => {
      for (const { concept_uuid: uuid, position_x, position_y } of coordinates) {
        const value = entities.get(uuid);
        const entity = window.graphRecords.readGraphRecord(value);
        if (!entity || entity.concept_uuid !== uuid) throw new Error(`Malformed seeded concept ${uuid}`);
        if (!window.graphRecords.setGraphPosition(value, { x: position_x, y: position_y })) {
          throw new Error(`Could not position seeded concept ${uuid}`);
        }
      }
    });
  }, positioned);
  await flushSession(apiState, session);
  apiState.graphDraft = { concepts: positioned, arrows: draft.arrows };
});

Then('a fresh backend read matches every coordinate by concept UUID', async ({ apiState, userSessions }) => {
  if (!apiState.graphDraft) throw new Error('No expected collaboration coordinates were captured');
  const expected = Object.fromEntries(apiState.graphDraft.concepts.map((concept) => [
    String(concept.concept_uuid), [concept.position_x, concept.position_y],
  ]));
  expect(Object.keys(expected).length).toBeGreaterThan(0);
  const graph = await readSessionGraph(apiState, primarySession(userSessions));
  const actual = Object.fromEntries(graph.concepts.map((concept) => [
    concept.concept_uuid, [concept.position_x, concept.position_y],
  ]));
  expect(actual).toEqual(expected);
});

When(
  'the collaboration room is unloaded and {string} reconnects in a fresh browser context',
  async ({ createUserSession, request, userSessions }, alias: string) => {
    test.setTimeout(test.info().timeout + ROOM_UNLOAD_REQUEST_TIMEOUT_MS);
    const previous = userSessions.get(alias);
    if (!previous) throw new Error(`No user session exists for "${alias}"`);
    const previousContext = previous.context;
    const kbSlug = previous.kbSlug;
    const entryOptions = {
      kbKey: previous.logicalKbKey, teamKey: previous.logicalTeamKey,
      schemaName: previous.schemaName, replaceExisting: true,
    };
    for (const [roomAlias, session] of userSessions) {
      if (session.kbSlug !== kbSlug) continue;
      await session.context.close();
      if (session.browser) await session.browser.close();
      userSessions.delete(roomAlias);
    }

    // Context closure retires transports, but the server's disconnect/protected
    // operations can still settle. Use the existing bounded unload polling
    // pattern, restricted to the documented ordinary-room refusal.
    const deadline = Date.now() + ROOM_UNLOAD_REQUEST_TIMEOUT_MS;
    let response: APIResponse | undefined;
    let responseBody: unknown;
    do {
      response = await request.post(
        `${HOCUSPOCUS_CONTROL_URL}/unload/kb-${encodeURIComponent(kbSlug)}`,
        {
          headers: { Authorization: `Bearer ${resolveHocuspocusServiceToken()}` },
          timeout: Math.max(1, deadline - Date.now()),
        },
      );
      responseBody = await response.json();
      const pendingRetirement = response.status() === 503
        && responseBody !== null && typeof responseBody === 'object'
        && 'errorCode' in responseBody && responseBody.errorCode === 'ROOM_ACTIVE_OR_UNCONFIRMED';
      if (!pendingRetirement) break;
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, Math.min(100, Math.max(0, deadline - Date.now())));
      await promise;
    } while (Date.now() < deadline);
    expect(response.status(), `Actual room unload response: ${JSON.stringify(responseBody)}`).toBe(200);
    expect(responseBody).toEqual(expect.objectContaining({
      status: 'ok', unloaded: true, documentName: `kb-${kbSlug}`,
    }));
    const fresh = await createUserSession(alias, entryOptions);
    expect(fresh.context).not.toBe(previousContext);
  },
);

Then(
  '{string} fresh client contains renamed concept {string} by the captured UUID',
  async ({ apiState, userSessions }, alias: string, expectedLabel: string) => {
    const session = userSessions.get(alias);
    if (!session) throw new Error(`No user session exists for "${alias}"`);
    if (!apiState.mutatedConceptUuid) throw new Error('No changed concept UUID was captured');
    await waitForYjsEntityByLabel(session.page, expectedLabel, 15_000);
    const entity = await getYjsEntityByLabel(session.page, expectedLabel);
    expect(entity?.concept_uuid).toBe(apiState.mutatedConceptUuid);
    const node = session.page.locator(`[data-id="${apiState.mutatedConceptUuid}"]`);
    await expect(node).toBeVisible();
    await expect(node.getByTestId('node-title')).toHaveText(expectedLabel);
  },
);

When('the page is reloaded', async ({ userSessions }) => {
  const session = primarySession(userSessions);
  await session.page.reload({ waitUntil: 'domcontentloaded' });
  await session.graphPage.waitForGraphLoaded();
  await waitForYjsConnection(session.page, 15_000);
  await waitForYjsEntities(session.page, 1, 15_000);
});

Then('the flush response status is {int}', async ({ apiState }, expectedStatus: number) => {
  expect(apiState.flushResponse?.status).toBe(expectedStatus);
  const checkpoint = apiState.flushResponse?.json;
  expect(checkpoint?.accepted_sequence).toEqual(expect.any(Number));
  expect(checkpoint?.applied_sequence).toBeGreaterThanOrEqual(checkpoint?.accepted_sequence ?? Infinity);
});

Then('the final graph readback status is {int}', async ({ apiState }, expectedStatus: number) => {
  expect(apiState.finalGraphResponse?.status).toBe(expectedStatus);
});

Then('the final graph readback concepts include musicians, bands, songs, genres, and instruments', async ({ apiState }) => {
  const types = new Set(graphFromFinalResponse(apiState).concepts.map((concept) => concept.type_name));
  for (const typeName of ['musician', 'band', 'song', 'genre', 'instrument']) {
    expect(types.has(typeName), `Expected concept type "${typeName}"`).toBe(true);
  }
});

Then('each concept in the final graph readback has a concept_uuid that is a valid UUID', async ({ apiState }) => {
  const concepts = graphFromFinalResponse(apiState).concepts;
  expect(concepts.length).toBeGreaterThan(0);
  for (const concept of concepts) expect(UUID_PATTERN.test(concept.concept_uuid)).toBe(true);
});

Then('the final graph readback arrows have arrow_uuid, source_concept_uuid, and target_concept_uuid', async ({ apiState }) => {
  const arrows = graphFromFinalResponse(apiState).arrows;
  expect(arrows.length).toBeGreaterThan(0);
  for (const arrow of arrows) {
    expect(UUID_PATTERN.test(arrow.arrow_uuid)).toBe(true);
    expect(UUID_PATTERN.test(arrow.source_concept_uuid)).toBe(true);
    expect(UUID_PATTERN.test(arrow.target_concept_uuid)).toBe(true);
  }
});

Then('arrow source and target UUIDs in the final graph readback reference existing concepts', async ({ apiState }) => {
  const graph = graphFromFinalResponse(apiState);
  const conceptUuids = new Set(graph.concepts.map((concept) => concept.concept_uuid));
  expect(graph.arrows.length).toBeGreaterThan(0);
  for (const arrow of graph.arrows) {
    expect(conceptUuids.has(arrow.source_concept_uuid)).toBe(true);
    expect(conceptUuids.has(arrow.target_concept_uuid)).toBe(true);
  }
  const expectedArrows = apiState.graphDraft?.arrows;
  if (!expectedArrows?.length) throw new Error('No actual document arrows were captured before flush');
  const actualRoles = Object.fromEntries(graph.arrows.map((arrow) => [
    arrow.arrow_uuid, [arrow.source_concept_uuid, arrow.target_concept_uuid],
  ]));
  const expectedRoles = Object.fromEntries(expectedArrows.map((arrow) => [
    String(arrow.arrow_uuid), [arrow.source_concept_uuid, arrow.target_concept_uuid],
  ]));
  expect(actualRoles).toEqual(expectedRoles);
});

Then(
  'the backing database for knowledgebase {string} exists',
  async ({ userSessions, workspaceFactory, request }, requestedKbSlug: string) => {
    const { kbSlug } = sessionForKnowledgebase(requestedKbSlug, userSessions);
    const admin = await workspaceFactory.getAdminAccount();
    const response = await request.get(
      `${BACKEND_URL}/registry/knowledgebases/test-databases/${encodeURIComponent(kbSlug)}`,
      { headers: { Authorization: `Bearer ${admin.token}` } },
    );
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({
      slug: kbSlug, exists: true, database_name: expect.stringMatching(/^test_.+_kb$/),
    });
  },
);
