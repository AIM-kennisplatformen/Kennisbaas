/**
 * Collaboration Step Definitions
 *
 * These steps handle multi-user collaboration scenarios using Playwright's
 * multi-browser context feature. Each "user" gets their own browser context
 * with isolated cookies/storage, simulating real multi-user collaboration.
 *
 * Uses the `createUserSession` and `userSessions` fixtures from test.ts
 * to create and manage isolated user sessions.
 */

import { expect, Page } from '@playwright/test';
import { Given, When, Then, type UserSession } from '../fixtures/test';
import {
  expectPositionChangedByLabel,
  expectPositionMatchesByLabel,
  getEntityPosition,
  getYjsConnectionState,
  getYjsEntityByLabel,
  getYjsEntityPosition,
  waitForYjsConnection,
  waitForYjsEntities,
  waitForYjsEntityByLabel,
} from '../support/yjs-helpers';
import { logInfo } from '../support/logging';

type SharedDocumentSize = {
  clientId: number | null;
  entityCount: number;
  entityIdCount: number;
  wikiRootName: string | null;
  wikiRootLength: number;
  entityIds: string[];
  entities: Record<string, unknown>;
  edges: Record<string, unknown>;
  wikis: Record<string, unknown>;
  wikiRoots: Record<string, string>;
};

type CollaborationState = {
  entityUuidsByOriginalLabel: Map<string, string>;
  positionsAfterDrag: Map<string, { x: number; y: number }>;
  positionsBeforeDrag: Map<string, { x: number; y: number }>;
  expectedPositionsById: Map<string, { x: number; y: number }>;
  rememberedDocumentSize: SharedDocumentSize | null;
};

const collaborationStates = new WeakMap<object, CollaborationState>();

function getCollaborationState(scenarioKey: object): CollaborationState {
  let state = collaborationStates.get(scenarioKey);
  if (!state) {
    state = {
      entityUuidsByOriginalLabel: new Map(),
      positionsAfterDrag: new Map(),
      positionsBeforeDrag: new Map(),
      expectedPositionsById: new Map(),
      rememberedDocumentSize: null,
    };
    collaborationStates.set(scenarioKey, state);
  }
  return state;
}

/**
 * Snapshot the shared graph and every wiki root, alongside the size diagnostics.
 * Equal counts alone cannot detect replaced IDs or stale content.
 */
async function readSharedDocumentSize(
  page: Page,
  preferredWikiRoot: string | null = null,
): Promise<SharedDocumentSize> {
  return await page.evaluate((rootName) => {
    // @ts-expect-error - window.ydoc is exposed by the app
    const ydoc = window.ydoc;
    if (!ydoc) throw new Error('Shared document is unavailable');
    // Roots the browser never opened arrive as generic AbstractTypes without a
    // `length` getter; their child count is still tracked in `_length`. Fail
    // loudly if a Y.js upgrade renames that, rather than reporting an empty
    // root and turning this into a confusing timeout.
    const childCount = (key: string): number => {
      const sharedType = ydoc.share.get(key);
      if (!sharedType) return 0;
      if (typeof sharedType.length === 'number') return sharedType.length;
      if (typeof sharedType._length === 'number') return sharedType._length;
      throw new Error(
        `Cannot measure shared type "${key}": neither length nor _length is a number. `
        + 'A Y.js upgrade probably renamed the internal child counter.',
      );
    };
    let wikiRootName: string | null = rootName;
    const clientId = ydoc.clientID;
    if (!wikiRootName) {
      for (const key of ydoc.share.keys()) {
        if (String(key).startsWith('wiki-root-') && childCount(String(key)) > 0) {
          wikiRootName = String(key);
          break;
        }
      }
    }
    return {
      clientId,
      entityCount: ydoc.getMap('entities').size,
      entityIdCount: ydoc.getArray('entityIds').length,
      wikiRootName,
      wikiRootLength: wikiRootName ? childCount(wikiRootName) : 0,
      entityIds: ydoc.getArray('entityIds').toArray().map(String).sort(),
      entities: Object.fromEntries([...ydoc.getMap('entities').entries()]
        .map(([id, record]) => [id, window.graphRecords.readGraphRecord(record)])),
      edges: Object.fromEntries([...ydoc.getMap('edges').entries()]
        .map(([id, record]) => [id, window.graphRecords.readGraphRecord(record)])),
      wikis: ydoc.getMap('wikis').toJSON(),
      wikiRoots: Object.fromEntries([...ydoc.share.keys()]
        .filter((key) => String(key).startsWith('wiki-root-'))
        .sort()
        .map((key) => {
          // Match the editor's root type, including roots this browser never opened.
          const root = ydoc.getXmlElement(key);
          return [String(key), root.toString()];
        })),
    };
  }, preferredWikiRoot);
}

/**
 * Helper to wait for Y.js to sync across users.
 */
async function waitForSync(page: Page, timeoutMs = 15000): Promise<void> {
  await waitForYjsConnection(page, timeoutMs);
  await page.waitForFunction(
    () => {
      // @ts-expect-error - window.ydoc is exposed by the app
      if (!window.ydoc) return false;
      // @ts-expect-error - accessing Y.js API
      return window.ydoc.getArray('entityIds').length > 0;
    },
    { timeout: timeoutMs },
  );
}

// ─────────────────────────────────────────────────
// Given steps (preconditions)
// ─────────────────────────────────────────────────


Given('{string} is viewing the knowledge graph', async ({ createUserSession, scenarioKey }, userName: string) => {
  getCollaborationState(scenarioKey);
  const session = await createUserSession(userName);
  logInfo(`[Collaboration] ${userName} is viewing the knowledge graph`);
  await waitForYjsEntities(session.page, 1, 10000);
});

Given('{string} is connected to Y.js', async ({ userSessions }, userName: string) => {
  const session = userSessions.get(userName);
  if (!session) throw new Error(`User ${userName} not found. Call "is viewing the knowledge graph" first.`);

  await waitForYjsConnection(session.page, 15000);
});

// ─────────────────────────────────────────────────
// When steps (actions)
// ─────────────────────────────────────────────────

When('{string} selects the node titled {string}', async ({ userSessions }, userName: string, title: string) => {
  const session = userSessions.get(userName);
  if (!session) throw new Error(`User ${userName} not found`);

  await session.graphPage.clickNodeByLabel(title);
});

When('{string} waits for the Y.js sync', async ({ userSessions }, userName: string) => {
  const session = userSessions.get(userName);
  if (!session) throw new Error(`User ${userName} not found`);

  await waitForSync(session.page);
});

When(
  '{string} changes the birth year for {string} to {string} through the detail panel',
  async ({ userSessions, scenarioKey }, userName: string, nodeLabel: string, year: string) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);
    await waitForYjsEntityByLabel(session.page, nodeLabel, 5000);
    const entity = await getYjsEntityByLabel(session.page, nodeLabel);
    if (!entity?.concept_uuid) throw new Error(`No exact UUID found for "${nodeLabel}"`);
    getCollaborationState(scenarioKey).entityUuidsByOriginalLabel.set(nodeLabel, entity.concept_uuid);
    await expect(session.page.getByTestId('detail-panel')).toHaveAttribute('data-node-id', entity.concept_uuid);
    const input = session.page.getByLabel(/birth year/i);
    await expect(input).toBeVisible();
    await input.fill(year);
    await input.press('Tab');
    await session.page.waitForFunction(
      ({ id, expectedYear }) => {
        const stored = window.ydoc?.getMap('entities').get(id);
        const record = window.graphRecords.readGraphRecord(stored);
        return String(record?.birth_year) === expectedYear;
      },
      { id: entity.concept_uuid, expectedYear: year },
      { timeout: 5000 },
    );
  },
);

When(
  '{string} renames node {string} to {string} through the graph UI',
  async ({ userSessions, scenarioKey }, userName: string, currentLabel: string, nextLabel: string) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);
    await waitForYjsEntityByLabel(session.page, currentLabel, 5000);
    const entity = await getYjsEntityByLabel(session.page, currentLabel);
    if (!entity?.concept_uuid) throw new Error(`Entity with label "${currentLabel}" not found`);
    getCollaborationState(scenarioKey).entityUuidsByOriginalLabel.set(currentLabel, entity.concept_uuid);

    const node = session.graphPage.getNodeByLabel(currentLabel).first();
    await expect(node).toBeVisible();
    await node.dblclick();
    const input = session.page.locator('input[aria-label^="Rename "]').first();
    await expect(input).toBeVisible();
    await input.fill(nextLabel);
    await input.press('Enter');
    await waitForYjsEntityByLabel(session.page, nextLabel, 5000);
  },
);

When(
  '{string} drags node {string} by {int}, {int} pixels',
  async ({ userSessions, scenarioKey }, userName: string, title: string, deltaX: number, deltaY: number) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);
    await waitForYjsEntityByLabel(session.page, title, 5000);
    const beforeEntity = await getYjsEntityByLabel(session.page, title);
    const beforePosition = getEntityPosition(beforeEntity);
    if (!beforePosition) throw new Error(`Node "${title}" has no position before drag`);
    const state = getCollaborationState(scenarioKey);
    state.entityUuidsByOriginalLabel.set(title, beforeEntity.concept_uuid);
    state.positionsBeforeDrag.set(beforeEntity.concept_uuid, beforePosition);
    const key = `${userName}:${title}`;

    await session.graphPage.dragNodeByLabel(title, deltaX, deltaY);
    const afterPosition = await expectPositionChangedByLabel(session.page, title, beforePosition, 5, 15000);
    state.positionsAfterDrag.set(key, afterPosition);
    state.expectedPositionsById.set(beforeEntity.concept_uuid, afterPosition);
  },
);

Given(
  '{string} remembers the size of the shared document',
  async ({ userSessions, scenarioKey }, userName: string) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    // Wait for a consistent, fully hydrated document: the connection may still be
    // settling (a server-side reset re-syncs into a fresh Y.Doc) and wiki roots
    // only arrive once the room has been loaded from TypeDB.
    let size: SharedDocumentSize | null = null;
    await expect(async () => {
      const connection = await getYjsConnectionState(session.page);
      expect(connection.connected && connection.synced, JSON.stringify(connection)).toBe(true);
      size = await readSharedDocumentSize(session.page);
      expect(size.entityCount, JSON.stringify(size)).toBeGreaterThan(0);
      expect(size.entityIdCount, JSON.stringify(size)).toBe(size.entityCount);
      expect(size.entityIds).toEqual(Object.keys(size.entities).sort());
      expect(new Set(size.entityIds).size).toBe(size.entityIds.length);
      expect(size.wikiRootName, 'expected at least one hydrated wiki root').not.toBeNull();
      expect(size.wikiRootLength).toBeGreaterThan(0);
    }).toPass({ timeout: 15000, intervals: [250, 500, 1000] });

    getCollaborationState(scenarioKey).rememberedDocumentSize = size;
    logInfo(`[Collaboration] ${userName} remembers document size ${JSON.stringify(size)}`);
  },
);

/**
 * A brand-new knowledgebase only gets its wiki articles hydrated into the room
 * on the *second* load: the seed wikis reach TypeDB after the first store. This
 * step performs that first reconnect cycle so a scenario that measures the room
 * starts from a fully loaded one, instead of hiding the warm-up in steps that
 * read as part of the behaviour under test.
 */
Given('{string} has reconnected once so the room is fully hydrated', async ({ userSessions }, userName: string) => {
  const session = userSessions.get(userName);
  if (!session) throw new Error(`User ${userName} not found`);
  await goOffline(session);
  await comeBackOnline(session);
});

When('{string} loses connection briefly', async ({ userSessions }, userName: string) => {
  const session = userSessions.get(userName);
  if (!session) throw new Error(`User ${userName} not found`);
  await goOffline(session);
});

When('{string} reconnects', async ({ userSessions }, userName: string) => {
  const session = userSessions.get(userName);
  if (!session) throw new Error(`User ${userName} not found`);
  await comeBackOnline(session);
});

async function goOffline(session: UserSession): Promise<void> {
  await session.context.setOffline(true);
  // Close the socket, not the transport: disconnect() opts out of automatic retry.
  await session.page.evaluate(() => window.yjsProvider?.configuration?.websocketProvider?.webSocket?.close(4000, 'Test network interruption'));
  await session.page.waitForFunction(
    () => window.yjsProvider?.configuration?.websocketProvider?.status === 'disconnected',
    undefined,
    { timeout: 5000 },
  );
}

async function comeBackOnline(session: UserSession): Promise<void> {
  await session.context.setOffline(false);
  await waitForYjsConnection(session.page, 15_000);
}

When('both users wait for sync', async ({ userSessions }) => {
  const entries = Array.from(userSessions.entries());
  for (const [userName, session] of entries) {
    await waitForSync(session.page);
    logInfo(`[Collaboration] ${userName} synced`);
  }
});

// ─────────────────────────────────────────────────
// Then steps (assertions)
// ─────────────────────────────────────────────────

Then(
  '{string} should see birth year {string} for entity {string} within {int} seconds',
  async ({ userSessions }, userName: string, expectedYear: string, entityId: string, seconds: number) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    // Exclude connection-setup time from the sync bound (gate on it), then honor
    // the stated bound exactly so a real sync regression is not masked by slack.
    await waitForYjsConnection(session.page, 15000);
    const timeoutMs = seconds * 1000;

    // Poll for the expected value
    await session.page.waitForFunction(
      ({ id, year }) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        if (!window.ydoc) return false;
        // @ts-expect-error - accessing Y.js API
        const entity = window.ydoc.getMap('entities').get(String(id));
        const entityData = window.graphRecords.readGraphRecord(entity);
        return entityData?.birth_year === year;
      },
      { id: entityId, year: expectedYear },
      { timeout: timeoutMs }
    );
  }
);

Then(
  '{string} should see title {string} for entity {string}',
  async ({ userSessions }, userName: string, expectedTitle: string, entityId: string) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    // Poll for the synced label rather than reading once, mirroring the
    // sibling birth-year step. A single read can race ahead of Y.js sync.
    await session.page.waitForFunction(
      ({ id, title }) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        if (!window.ydoc) return false;
        // @ts-expect-error - accessing Y.js API
        const entity = window.ydoc.getMap('entities').get(String(id));
        const entityData = window.graphRecords.readGraphRecord(entity);
        if (!entityData) return false;
        const label = entityData.label;
        return label === title;
      },
      { id: entityId, title: expectedTitle },
      { timeout: 15000 },
    );
  }
);

Then(
  '{string} should see entity {string} position changed within {int} seconds',
  async ({ userSessions, scenarioKey }, userName: string, entityId: string, seconds: number) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    const timeoutMs = seconds * 1000;

    const state = getCollaborationState(scenarioKey);
    const baseline = state.positionsBeforeDrag.get(entityId);
    const expected = state.expectedPositionsById.get(entityId);
    if (!baseline || !expected) throw new Error(`No recorded drag for entity "${entityId}"`);
    expect(Math.hypot(expected.x - baseline.x, expected.y - baseline.y)).toBeGreaterThan(1);
    await expect.poll(() => getYjsEntityPosition(session.page, entityId), { timeout: timeoutMs })
      .toEqual(expected);
  }
);

Then(
  '{string} should see node {string} position changed within {int} seconds',
  async ({ userSessions, scenarioKey }, userName: string, title: string, seconds: number) => {
    const observerSession = userSessions.get(userName);
    if (!observerSession) throw new Error(`User ${userName} not found`);
    await waitForYjsConnection(observerSession.page, 15000);

    const state = getCollaborationState(scenarioKey);
    let draggerName: string | undefined;
    let finalPosition: { x: number; y: number } | undefined;
    for (const [key, position] of Array.from(state.positionsAfterDrag.entries()).reverse()) {
      const separatorIndex = key.indexOf(':');
      if (separatorIndex === -1) continue;
      const candidateUserName = key.slice(0, separatorIndex);
      const candidateTitle = key.slice(separatorIndex + 1);
      if (candidateTitle === title && userSessions.has(candidateUserName)) {
        draggerName = candidateUserName;
        finalPosition = position;
        if (candidateUserName !== userName) break;
      }
    }
    if (!finalPosition || !draggerName) {
      throw new Error(`No committed drag position was recorded for node "${title}"`);
    }

    logInfo('[Collaboration] Waiting for observer convergence', {
      observer: userName,
      dragger: draggerName,
      title,
      finalPosition,
    });
    await expectPositionMatchesByLabel(
      observerSession.page,
      title,
      finalPosition,
      5,
      seconds * 1000,
    );
    const entityId = state.entityUuidsByOriginalLabel.get(title);
    if (!entityId) throw new Error(`No dragged UUID captured for node "${title}"`);
    const renderedNode = observerSession.graphPage.getNodeById(entityId);
    await expect(renderedNode).toHaveCount(1);
    await expect(renderedNode.getByTestId('node-title')).toHaveText(title);
    await expect.poll(() => renderedNode.evaluate((element, expected) => {
      const matrix = new DOMMatrixReadOnly(getComputedStyle(element).transform);
      return Math.abs(matrix.e - expected.x) <= 5 && Math.abs(matrix.f - expected.y) <= 5;
    }, finalPosition!), { timeout: seconds * 1000 }).toBe(true);
  }
);

Then('{string} should sync with the latest state', async ({ userSessions }, userName: string) => {
  const session = userSessions.get(userName);
  if (!session) throw new Error(`User ${userName} not found`);
  const source = [...userSessions.entries()].find(([name]) => name !== userName)?.[1];
  if (!source) throw new Error('Latest-state sync requires another shared session as its oracle');
  expect(source.kbSlug).toBe(session.kbSlug);
  await waitForSync(source.page, 15000);
  const expected = await readSharedDocumentSize(source.page);
  expect(expected.entityIds.length).toBeGreaterThan(0);
  expect(expected.entityIds).toEqual(Object.keys(expected.entities).sort());
  expect(new Set(expected.entityIds).size).toBe(expected.entityIds.length);
  await waitForYjsConnection(session.page, 15000);
  await expect(async () => {
    const actual = await readSharedDocumentSize(session.page, expected.wikiRootName);
    expect(actual.entityIds).toEqual(Object.keys(actual.entities).sort());
    expect(new Set(actual.entityIds).size).toBe(actual.entityIds.length);
    expect({ ...actual, clientId: null }).toEqual({ ...expected, clientId: null });
  }).toPass({ timeout: 5000 });
});

Then(
  '{string} should see the shared document at its remembered size within {int} seconds',
  async ({ userSessions, scenarioKey }, userName: string, seconds: number) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);
    const remembered = getCollaborationState(scenarioKey).rememberedDocumentSize;
    if (!remembered) throw new Error(`${userName} never remembered the document size`);

    // Preventive room generations keep this browser document valid while the
    // server retains the exact room document under its direct lease.
    const deadline = Date.now() + seconds * 1000;
    let latest: SharedDocumentSize | null = null;
    while (Date.now() < deadline) {
      const connection = await getYjsConnectionState(session.page);
      if (connection.connected && connection.synced) {
        latest = await readSharedDocumentSize(session.page, remembered.wikiRootName);
        if (JSON.stringify(latest.entityIds) === JSON.stringify(remembered.entityIds)
          && latest.clientId === remembered.clientId) {
          try {
            expect(latest).toEqual(remembered);
          } catch {
            await session.page.waitForTimeout(250);
            continue;
          }
          return;
        }
      }
      await session.page.waitForTimeout(250);
    }

    throw new Error(
      `${userName}'s retained document changed identity or content within ${seconds}s. `
      + `Remembered ${JSON.stringify(remembered)}, last seen ${JSON.stringify(latest)}.`,
    );
  },
);

// ─────────────────────────────────────────────────
// Title-based steps (lookup by name instead of ID)
// ─────────────────────────────────────────────────


Then(
  '{string} should see birth year {string} for node {string} within {int} seconds',
  async ({ userSessions, scenarioKey }, userName: string, expectedYear: string, nodeTitle: string, seconds: number) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);
    const entityId = getCollaborationState(scenarioKey).entityUuidsByOriginalLabel.get(nodeTitle);
    if (!entityId) throw new Error(`No edited UUID captured for node "${nodeTitle}"`);
    await session.page.waitForFunction(
      ({ id, year }) => {
        const stored = window.ydoc?.getMap('entities').get(id);
        const record = window.graphRecords.readGraphRecord(stored);
        return String(record?.birth_year) === year;
      },
      { id: entityId, year: expectedYear },
      { timeout: seconds * 1000 },
    );
    const node = session.graphPage.getNodeById(entityId);
    await expect(node).toHaveCount(1);
    await expect(node.getByTestId('node-title')).toHaveText(nodeTitle);
    await expect(session.page.getByTestId('detail-panel')).toHaveAttribute('data-node-id', entityId);
    await expect(session.page.getByLabel(/birth year/i)).toHaveValue(expectedYear);
  },
);

Then(
  '{string} should see node {string} with title {string}',
  async ({ userSessions, scenarioKey }, userName: string, originalTitle: string, expectedTitle: string) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);
    const entityId = getCollaborationState(scenarioKey).entityUuidsByOriginalLabel.get(originalTitle);
    if (!entityId) throw new Error(`No rename action recorded for node "${originalTitle}"`);
    await session.page.waitForFunction(
      ({ id, label }) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        if (!window.ydoc) return false;
        // @ts-expect-error - accessing Y.js API
        const entity = window.ydoc.getMap('entities').get(String(id));
        const entityData = window.graphRecords.readGraphRecord(entity);
        return entityData?.label === label;
      },
      { id: entityId, label: expectedTitle },
      { timeout: 5000 },
    );
    const renderedNode = session.graphPage.getNodeById(entityId);
    await expect(renderedNode).toHaveCount(1);
    await expect(renderedNode.getByTestId('node-title')).toHaveText(expectedTitle);
  }
);

Then(
  '{string} should see node {string} with title {string} within {int} seconds',
  async ({ userSessions, scenarioKey }, userName: string, originalTitle: string, expectedTitle: string, seconds: number) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);
    const entityId = getCollaborationState(scenarioKey).entityUuidsByOriginalLabel.get(originalTitle);
    if (!entityId) throw new Error(`No rename action recorded for node "${originalTitle}"`);
    await session.page.waitForFunction(
      ({ id, label }) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        if (!window.ydoc) return false;
        // @ts-expect-error - accessing Y.js API
        const entity = window.ydoc.getMap('entities').get(String(id));
        const entityData = window.graphRecords.readGraphRecord(entity);
        return entityData?.label === label;
      },
      { id: entityId, label: expectedTitle },
      { timeout: seconds * 1000 },
    );
    const renderedNode = session.graphPage.getNodeById(entityId);
    await expect(renderedNode).toHaveCount(1);
    await expect(renderedNode.getByTestId('node-title')).toHaveText(expectedTitle);
  }
);
