import { Page, expect } from '@playwright/test';

import { logInfo } from './logging';

/**
 * Y.js State Verification Helpers
 *
 * These utilities help verify that Y.js state is correctly synchronized
 * with the UI. They access the `window.ydoc` exposed by the app.
 *
 * In Phase 0 (local-only), Y.js runs without network sync.
 * In later phases with HocuspocusProvider, these helpers will still work
 * as they only inspect the local Y.Doc state.
 */

/**
 * Entity structure as stored in Y.js
 */
export interface YjsEntity {
  concept_uuid: string;
  label: string;
  type_name: string;
  description?: string;
  position_x: number;
  position_y: number;
  [key: string]: unknown;
}

export interface YjsEdge {
  arrow_uuid: string;
  type_name: string;
  source_concept_uuid: string;
  target_concept_uuid: string;
  label_forward?: string;
  label_backward?: string;
  description?: string;
  [key: string]: unknown;
}

export interface YjsConnectionState {
  ydocPresent: boolean;
  providerPresent: boolean;
  status: string | null;
  synced: boolean;
  connected: boolean;
  roomName: string | null;
  startupState: string | null;
  loadState: string | null;
  errorKind: string | null;
}

export interface YjsReadinessSnapshot extends YjsConnectionState {
  hasEntitiesMap: boolean;
  entityIdsCount: number;
  entitiesMapSize: number;
  sampleTitles: string[];
}

export interface AwarenessUser {
  clientId: number | string;
  name: string;
  color: string | null;
}

type YjsPosition = { x: number; y: number };

type LegacyPositionEntity = {
  position?: { x?: unknown; y?: unknown };
};

function toPlainYjsValue<T>(value: T): T {
  if (typeof (value as { toJSON?: () => T } | null | undefined)?.toJSON === 'function') {
    return (value as { toJSON: () => T }).toJSON();
  }

  return value;
}

export function getEntityLabel(entity: Partial<YjsEntity> & { title?: unknown }): string | null {
  if (typeof entity.label === 'string' && entity.label.length > 0) {
    return entity.label;
  }

  if (typeof entity.title === 'string' && entity.title.length > 0) {
    return entity.title;
  }

  return null;
}

export function getEntityPosition(entity: (Partial<YjsEntity> & LegacyPositionEntity) | null | undefined): YjsPosition | null {
  if (!entity) {
    return null;
  }

  if (typeof entity.position_x === 'number' && typeof entity.position_y === 'number') {
    return { x: entity.position_x, y: entity.position_y };
  }

  const legacyPosition = entity.position;
  if (typeof legacyPosition?.x === 'number' && typeof legacyPosition?.y === 'number') {
    return { x: legacyPosition.x, y: legacyPosition.y };
  }

  return null;
}

/**
 * Get an entity from Y.js by ID.
 */
export async function getYjsEntity(page: Page, entityId: string | number): Promise<YjsEntity | null> {
  return await page.evaluate((id) => {
    // @ts-expect-error - window.ydoc is exposed by src/yjs/ydoc.js
    if (!window.ydoc) {
      return null;
    }
    // @ts-expect-error - accessing Y.js API
    const entity = window.ydoc.getMap('entities').get(String(id));
    if (!entity) return null;
    return typeof entity.toJSON === 'function' ? entity.toJSON() : entity;
  }, String(entityId));
}

/**
 * Get an entity from Y.js by label.
 */
export async function getYjsEntityByLabel(page: Page, label: string): Promise<YjsEntity | null> {
  return await page.evaluate((searchLabel) => {
    // @ts-expect-error - window.ydoc is exposed by src/yjs/ydoc.js
    if (!window.ydoc) {
      return null;
    }
    // @ts-expect-error - accessing Y.js API
    const entitiesMap = window.ydoc.getMap('entities');
    for (const [, entity] of entitiesMap.entries()) {
      const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
      if (entityData?.label === searchLabel || entityData?.title === searchLabel) {
        return entityData;
      }
    }
    return null;
  }, label);
}

/**
 * Backward-compatible alias that now matches against the schema-aligned label field.
 */
export async function getYjsEntityByTitle(page: Page, title: string): Promise<YjsEntity | null> {
  return await getYjsEntityByLabel(page, title);
}

/**
 * Get all entity IDs from Y.js.
 */
export async function getYjsEntityIds(page: Page): Promise<string[]> {
  return await page.evaluate(() => {
    // @ts-expect-error - window.ydoc is exposed by src/yjs/ydoc.js
    if (!window.ydoc) {
      return [];
    }
    // @ts-expect-error - accessing Y.js API
    return window.ydoc.getArray('entityIds').toArray().map((id: unknown) => String(id));
  });
}

/**
 * Get an entity's position from Y.js.
 */
export async function getYjsEntityPosition(
  page: Page,
  entityId: string | number
): Promise<{ x: number; y: number } | null> {
  const entity = await getYjsEntity(page, entityId);
  return getEntityPosition(entity);
}

export async function getYjsEntityPositionByTitle(
  page: Page,
  title: string,
): Promise<{ x: number; y: number } | null> {
  const entity = await getYjsEntityByTitle(page, title);
  return getEntityPosition(entity);
}

export async function getYjsEntityPositionByLabel(
  page: Page,
  label: string,
): Promise<{ x: number; y: number } | null> {
  const entity = await getYjsEntityByLabel(page, label);
  return getEntityPosition(entity);
}

/**
 * Check if Y.js document is initialized.
 */
export async function isYjsReady(page: Page): Promise<boolean> {
  return await page.evaluate(() => {
    // @ts-expect-error - window.ydoc is exposed by src/yjs/ydoc.js
    return typeof window.ydoc !== 'undefined';
  });
}

export async function getYjsConnectionState(page: Page): Promise<YjsConnectionState> {
  return await page.evaluate(() => {
    // @ts-expect-error - provider exposed on window for diagnostics
    const provider = window.yjsProvider ?? null;
    // @ts-expect-error - startup state exposed on window for diagnostics
    const startup = window.yjsStartup ?? null;
    const status = typeof provider?.status === 'string' ? provider.status : null;

    return {
      // @ts-expect-error - window.ydoc is exposed by the app
      ydocPresent: typeof window.ydoc !== 'undefined' && window.ydoc !== null,
      providerPresent: provider !== null,
      status,
      synced: provider?.synced === true,
      connected: status === 'connected',
      roomName: provider?.configuration?.name ?? provider?.documentName ?? null,
      startupState: startup?.startupState ?? null,
      loadState: startup?.loadState ?? null,
      errorKind: startup?.errorKind ?? null,
    };
  });
}

export async function getYjsReadinessSnapshot(page: Page): Promise<YjsReadinessSnapshot> {
  return await page.evaluate(() => {
    // @ts-expect-error - provider exposed on window for diagnostics
    const provider = window.yjsProvider ?? null;
    // @ts-expect-error - startup state exposed on window for diagnostics
    const startup = window.yjsStartup ?? null;
    const status = typeof provider?.status === 'string' ? provider.status : null;

    // @ts-expect-error - window.ydoc is exposed by the app
    const ydocPresent = typeof window.ydoc !== 'undefined' && window.ydoc !== null;

    if (!ydocPresent) {
      return {
        ydocPresent: false,
        providerPresent: provider !== null,
        status,
        synced: provider?.synced === true,
        connected: status === 'connected',
        roomName: provider?.configuration?.name ?? provider?.documentName ?? null,
        startupState: startup?.startupState ?? null,
        loadState: startup?.loadState ?? null,
        errorKind: startup?.errorKind ?? null,
        hasEntitiesMap: false,
        entityIdsCount: 0,
        entitiesMapSize: 0,
        sampleTitles: [],
      };
    }

    // @ts-expect-error - accessing Y.js API
    const entityIds = window.ydoc.getArray('entityIds').toArray();
    // @ts-expect-error - accessing Y.js API
    const entitiesMap = window.ydoc.getMap('entities');
    const sampleTitles: string[] = [];

    entitiesMap.forEach((entity: unknown) => {
      if (sampleTitles.length >= 5) return;

      const entityData = typeof (entity as { toJSON?: () => unknown })?.toJSON === 'function'
        ? (entity as { toJSON: () => unknown }).toJSON()
        : entity;

      const label = typeof (entityData as { label?: unknown })?.label === 'string'
        ? (entityData as { label: string }).label
        : typeof (entityData as { title?: unknown })?.title === 'string'
          ? (entityData as { title: string }).title
          : null;

      if (label) {
        sampleTitles.push(label);
      }
    });

    return {
      ydocPresent: true,
      providerPresent: provider !== null,
      status,
      synced: provider?.synced === true,
      connected: status === 'connected',
      roomName: provider?.configuration?.name ?? provider?.documentName ?? null,
      startupState: startup?.startupState ?? null,
      loadState: startup?.loadState ?? null,
      errorKind: startup?.errorKind ?? null,
      hasEntitiesMap: true,
      entityIdsCount: entityIds.length,
      entitiesMapSize: entitiesMap.size,
      sampleTitles,
    };
  });
}

export async function getAwarenessUsers(page: Page): Promise<AwarenessUser[]> {
  return await page.evaluate(() => {
    // @ts-expect-error - provider exposed on window for diagnostics
    const provider = window.yjsProvider ?? null;
    const awareness = provider?.awareness ?? null;
    const states = typeof awareness?.getStates === 'function' ? awareness.getStates() : null;

    if (!states || typeof states.entries !== 'function') {
      return [];
    }

    const awarenessUsers = Array.from(states.entries())
      .map(([clientId, state]) => {
        const stateData = typeof (state as { toJSON?: () => unknown })?.toJSON === 'function'
          ? (state as { toJSON: () => unknown }).toJSON()
          : state;

        const stateRecord = stateData && typeof stateData === 'object'
          ? (stateData as Record<string, unknown>)
          : {};

        const userRecord = stateRecord.user && typeof stateRecord.user === 'object'
          ? (stateRecord.user as Record<string, unknown>)
          : {};

        const name = typeof userRecord.name === 'string'
          ? userRecord.name
          : typeof userRecord.username === 'string'
            ? userRecord.username
            : typeof stateRecord.name === 'string'
              ? stateRecord.name
              : typeof stateRecord.username === 'string'
                ? stateRecord.username
                : null;

        if (!name) {
          return null;
        }

        const color = typeof userRecord.color === 'string'
          ? userRecord.color
          : typeof stateRecord.color === 'string'
            ? stateRecord.color
            : null;

        return {
          clientId: typeof clientId === 'number' || typeof clientId === 'string' ? clientId : String(clientId),
          name,
          color,
        };
      })

      .filter((user): user is AwarenessUser => user !== null);

    return awarenessUsers;
  });
}

export async function getAwarenessUserCount(page: Page): Promise<number> {
  const users = await getAwarenessUsers(page);
  return users.length;
}

export async function waitForAwarenessUser(
  page: Page,
  username: string,
  timeout = 15000,
): Promise<AwarenessUser> {
  await expect.poll(
    async () => {
      const users = await getAwarenessUsers(page);
      return users.some((user) => user.name === username);
    },
    {
      timeout,
      intervals: [250, 500, 1000, 2000],
    }
  ).toBe(true);

  const users = await getAwarenessUsers(page);
  const awarenessUser = users.find((user) => user.name === username);

  expect(awarenessUser).toBeDefined();
  return awarenessUser!;
}

export async function waitForAwarenessUserCount(
  page: Page,
  count: number,
  timeout = 15000,
): Promise<number> {
  await expect.poll(
    async () => await getAwarenessUserCount(page),
    {
      timeout,
      intervals: [250, 500, 1000, 2000],
    }
  ).toBe(count);

  return await getAwarenessUserCount(page);
}

export function formatYjsReadinessSnapshot(snapshot: YjsReadinessSnapshot): string {
  const sampleTitles = snapshot.sampleTitles.length > 0 ? snapshot.sampleTitles.join(', ') : '<none>';

  return [
    'Y.js readiness snapshot',
    `ydocPresent=${snapshot.ydocPresent}`,
    `providerPresent=${snapshot.providerPresent}`,
    `status=${snapshot.status ?? '<null>'}`,
    `synced=${snapshot.synced}`,
    `connected=${snapshot.connected}`,
    `roomName=${snapshot.roomName ?? '<null>'}`,
    `startupState=${snapshot.startupState ?? '<null>'}`,
    `loadState=${snapshot.loadState ?? '<null>'}`,
    `errorKind=${snapshot.errorKind ?? '<null>'}`,
    `hasEntitiesMap=${snapshot.hasEntitiesMap}`,
    `entityIdsCount=${snapshot.entityIdsCount}`,
    `entitiesMapSize=${snapshot.entitiesMapSize}`,
    `sampleTitles=${sampleTitles}`,
  ].join(' | ');
}

export async function waitForYjsReady(
  page: Page,
  options: { timeout?: number; minEntities?: number } = {},
): Promise<YjsReadinessSnapshot> {
  const { timeout = 10000, minEntities = 0 } = options;

  await expect(async () => {
    const snapshot = await getYjsReadinessSnapshot(page);
    const message = formatYjsReadinessSnapshot(snapshot);

    expect(snapshot.ydocPresent, message).toBe(true);
    expect(snapshot.hasEntitiesMap, message).toBe(true);

    if (snapshot.providerPresent) {
      expect(snapshot.errorKind, message).toBeNull();
      expect(snapshot.connected || snapshot.synced, message).toBe(true);
    }

    if (minEntities > 0) {
      expect(snapshot.entityIdsCount, message).toBeGreaterThanOrEqual(minEntities);
      expect(snapshot.entitiesMapSize, message).toBeGreaterThanOrEqual(minEntities);
    }
  }).toPass({
    timeout,
    intervals: [250, 500, 1000, 2000],
  });

  return await getYjsReadinessSnapshot(page);
}

export async function waitForYjsConnection(page: Page, timeout = 15000): Promise<YjsConnectionState> {
  await expect(async () => {
    const state = await getYjsConnectionState(page);
    const message = JSON.stringify(state);

    expect(state.ydocPresent, message).toBe(true);
    expect(state.providerPresent, message).toBe(true);
    expect(state.errorKind, message).toBeNull();
    expect(state.connected || state.synced, message).toBe(true);
  }).toPass({
    timeout,
    intervals: [250, 500, 1000, 2000],
  });

  return await getYjsConnectionState(page);
}

/**
 * Wait for Y.js to be initialized and, when available, connected.
 */
export async function waitForYjs(page: Page, timeout = 10000): Promise<YjsReadinessSnapshot> {
  return await waitForYjsReady(page, { timeout });
}

/**
 * Wait for Y.js to have entities loaded.
 * Checks that both the entityIds array AND entities MAP have data.
 */
export async function waitForYjsEntities(
  page: Page,
  minCount = 1,
  timeout = 10000,
): Promise<YjsReadinessSnapshot> {
  return await waitForYjsReady(page, { timeout, minEntities: minCount });
}

/**
 * Wait until at least `minCount` edges exist in the Y.js `edges` map.
 *
 * Edge-oriented assertions should gate on this rather than `waitForYjsEntities`,
 * because entities can be present (and synced) before any edge has arrived.
 */
export async function waitForYjsEdges(page: Page, minCount = 1, timeout = 10000): Promise<void> {
  await page.waitForFunction(
    (min) => {
      // @ts-expect-error - window.ydoc is exposed by src/yjs/ydoc.js
      if (typeof window.ydoc === 'undefined') return false;
      // @ts-expect-error - accessing Y.js API
      const edgesMap = window.ydoc.getMap('edges');
      return edgesMap.size >= min;
    },
    minCount,
    { timeout },
  );
}

/**
 * Wait for a specific entity by label to exist in Y.js.
 * This ensures the entity data is fully synced before trying to access it.
 */
export async function waitForYjsEntityByLabel(page: Page, label: string, timeout = 10000): Promise<void> {
  await page.waitForFunction(
    (searchLabel) => {
      // @ts-expect-error - window.ydoc is exposed by src/yjs/ydoc.js
      if (typeof window.ydoc === 'undefined') return false;
      // @ts-expect-error - accessing Y.js API
      const entitiesMap = window.ydoc.getMap('entities');
      let found = false;
      entitiesMap.forEach((entity: unknown) => {
        if (found) return;
        const entityData = typeof (entity as { toJSON?: () => unknown })?.toJSON === 'function'
          ? (entity as { toJSON: () => unknown }).toJSON()
          : entity;
        if ((entityData as { label?: string; title?: string })?.label === searchLabel
          || (entityData as { label?: string; title?: string })?.title === searchLabel) {
          found = true;
        }
      });
      return found;
    },
    label,
    { timeout }
  );
}

/**
 * Backward-compatible alias that now waits against the schema-aligned label field.
 */
export async function waitForYjsEntityByTitle(page: Page, title: string, timeout = 10000): Promise<void> {
  await waitForYjsEntityByLabel(page, title, timeout);
}

/**
 * Assert that an entity's position has changed.
 *
 * This is useful for verifying that a drag operation was properly
 * synced to Y.js.
 */
export async function expectPositionChanged(
  page: Page,
  entityId: string | number,
  originalPosition: { x: number; y: number },
  tolerance = 1,
  timeout = 10000
): Promise<void> {
  logInfo('[Test] Waiting for Y.js position change', {
    entityId: String(entityId),
    originalPosition,
    tolerance,
    timeout,
  });

  await page.waitForFunction(
    (id) => {
      // @ts-expect-error - window.ydoc is exposed by src/yjs/ydoc.js
      if (!window.ydoc) return false;
      // @ts-expect-error - accessing Y.js API
      const entity = window.ydoc.getMap('entities').get(String(id));
      const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
      const posX = typeof entityData?.position_x === 'number' ? entityData.position_x : entityData?.position?.x;
      const posY = typeof entityData?.position_y === 'number' ? entityData.position_y : entityData?.position?.y;
      return typeof posX === 'number' && typeof posY === 'number';
    },
    entityId,
    { timeout }
  );

  await page.waitForFunction(
    ({ id, original, delta }) => {
      // @ts-expect-error - window.ydoc is exposed by src/yjs/ydoc.js
      if (!window.ydoc) return false;
      // @ts-expect-error - accessing Y.js API
      const entity = window.ydoc.getMap('entities').get(String(id));
      const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
      const posX = typeof entityData?.position_x === 'number' ? entityData.position_x : entityData?.position?.x;
      const posY = typeof entityData?.position_y === 'number' ? entityData.position_y : entityData?.position?.y;
      if (typeof posX !== 'number' || typeof posY !== 'number') return false;
      return Math.abs(posX - original.x) > delta || Math.abs(posY - original.y) > delta;
    },
    { id: entityId, original: originalPosition, delta: tolerance },
    { timeout }
  );

  const newPosition = await getYjsEntityPosition(page, entityId);
  expect(newPosition).not.toBeNull();

  logInfo('[Test] Y.js position change observed', {
    entityId: String(entityId),
    originalPosition,
    newPosition,
  });
}

export async function expectPositionChangedByTitle(
  page: Page,
  title: string,
  originalPosition: { x: number; y: number },
  tolerance = 1,
  timeout = 10000,
): Promise<{ x: number; y: number }> {
  logInfo('[Test] Waiting for Y.js position change by title', {
    title,
    originalPosition,
    tolerance,
    timeout,
  });

  await waitForYjsEntityByTitle(page, title, timeout);

  await page.waitForFunction(
    ({ searchTitle, original, delta }) => {
      // @ts-expect-error - window.ydoc is exposed by src/yjs/ydoc.js
      if (!window.ydoc) return false;
      // @ts-expect-error - accessing Y.js API
      const entitiesMap = window.ydoc.getMap('entities');
      for (const [, entity] of entitiesMap.entries()) {
        const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
        if (entityData?.label !== searchTitle && entityData?.title !== searchTitle) continue;

        const posX = typeof entityData?.position_x === 'number' ? entityData.position_x : entityData?.position?.x;
        const posY = typeof entityData?.position_y === 'number' ? entityData.position_y : entityData?.position?.y;
        if (typeof posX !== 'number' || typeof posY !== 'number') return false;

        return Math.abs(posX - original.x) > delta || Math.abs(posY - original.y) > delta;
      }

      return false;
    },
    { searchTitle: title, original: originalPosition, delta: tolerance },
    { timeout }
  );

  const newPosition = await getYjsEntityPositionByTitle(page, title);
  expect(newPosition).not.toBeNull();

  logInfo('[Test] Y.js position change by title observed', {
    title,
    originalPosition,
    newPosition,
  });

  return newPosition!;
}

export async function expectPositionMatchesByTitle(
  page: Page,
  title: string,
  targetPosition: { x: number; y: number },
  tolerance = 5,
  timeout = 10000,
): Promise<{ x: number; y: number }> {
  logInfo('[Test] Waiting for Y.js position match by title', {
    title,
    targetPosition,
    tolerance,
    timeout,
  });

  await waitForYjsEntityByTitle(page, title, timeout);

  await page.waitForFunction(
    ({ searchTitle, target, delta }) => {
      // @ts-expect-error - window.ydoc is exposed by src/yjs/ydoc.js
      if (!window.ydoc) return false;
      // @ts-expect-error - accessing Y.js API
      const entitiesMap = window.ydoc.getMap('entities');
      for (const [, entity] of entitiesMap.entries()) {
        const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
        if (entityData?.label !== searchTitle && entityData?.title !== searchTitle) continue;

        const posX = typeof entityData?.position_x === 'number' ? entityData.position_x : entityData?.position?.x;
        const posY = typeof entityData?.position_y === 'number' ? entityData.position_y : entityData?.position?.y;
        if (typeof posX !== 'number' || typeof posY !== 'number') return false;

        return Math.abs(posX - target.x) <= delta && Math.abs(posY - target.y) <= delta;
      }

      return false;
    },
    { searchTitle: title, target: targetPosition, delta: tolerance },
    { timeout }
  );

  const matchedPosition = await getYjsEntityPositionByTitle(page, title);
  expect(matchedPosition).not.toBeNull();

  logInfo('[Test] Y.js position match by title observed', {
    title,
    targetPosition,
    matchedPosition,
  });

  return matchedPosition!;
}

/**
 * Assert that an entity exists in Y.js with expected properties.
 */
export async function expectEntityExists(
  page: Page,
  entityId: string | number,
  expectedProps?: Partial<YjsEntity>
): Promise<void> {
  const entity = await getYjsEntity(page, entityId);

  expect(entity).not.toBeNull();

  if (expectedProps) {
    for (const [key, value] of Object.entries(expectedProps)) {
      expect(entity![key]).toEqual(value);
    }
  }
}

/**
 * Reset the Y.js document to its initial state.
 * This clears all entities and reloads the page to get fresh seed data.
 *
 * CRITICAL: This must be called at the start of collaboration tests
 * to ensure a clean state. The Hocuspocus server maintains data
 * across test runs, which can cause tests to fail if previous tests
 * modified entity titles or positions.
 */
export async function resetYjsDocument(page: Page): Promise<void> {
  // Clear all Y.js entities
  await page.evaluate(() => {
    // @ts-expect-error - window.ydoc is exposed by src/yjs/ydoc.js
    if (!window.ydoc) return;
    
    // @ts-expect-error - accessing Y.js API
    const entitiesMap = window.ydoc.getMap('entities');
    // @ts-expect-error - accessing Y.js API
    const entityIds = window.ydoc.getArray('entityIds');
    // @ts-expect-error - accessing Y.js API
    const edgesMap = window.ydoc.getMap('edges');
    
    // Clear all entities from the map
    entitiesMap.forEach((_entity: unknown, id: string) => {
      entitiesMap.delete(id);
    });
    
    // Clear the entityIds array
    while (entityIds.length > 0) {
      entityIds.delete(0, 1);
    }

    // Clear all edges from the map
    edgesMap.forEach((_edge: unknown, id: string) => {
      edgesMap.delete(id);
    });
  });

  // Log on the Node side: `logInfo` is a test-runner import and is NOT defined
  // inside the browser `page.evaluate` context (calling it there throws a
  // ReferenceError).
  logInfo('[Test] Y.js document cleared');

  // Reload the page to rehydrate with fresh seed data
  await page.reload();
  
  // Wait for the graph to be ready with fresh data
  await page.locator('.react-flow__node').first().waitFor({ state: 'visible', timeout: 15000 });
  
  // Wait for Y.js to be synced with fresh entities
  await waitForYjsEntities(page, 1, 15000);
}
