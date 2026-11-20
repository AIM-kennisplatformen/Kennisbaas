import { Page, expect } from '@playwright/test';
import type * as GraphRecords from '../../src/yjs/graphRecords.js';

import { logInfo } from './logging';

declare global {
  interface Window {
    graphRecords: typeof GraphRecords;
    graphSchema: Parameters<typeof GraphRecords.createEntityRecord>[1];
  }
}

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
 * Flat entity snapshot read from a nested Y.js record.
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
  entitiesMapSize: number;
  sampleLabels: string[];
}

export interface AwarenessUser {
  clientId: number;
  name: string;
  color: string | null;
}

type YjsPosition = { x: number; y: number };


export function getEntityLabel(entity: Partial<YjsEntity>): string | null {
  if (typeof entity.label === 'string' && entity.label.length > 0) {
    return entity.label;
  }

  return null;
}

export function getEntityPosition(entity: Partial<YjsEntity> | null | undefined): YjsPosition | null {
  if (!entity) {
    return null;
  }

  if (typeof entity.position_x === 'number' && typeof entity.position_y === 'number') {
    return { x: entity.position_x, y: entity.position_y };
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
    return window.graphRecords.readGraphRecord(entity);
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
      const entityData = window.graphRecords.readGraphRecord(entity);
      if (entityData?.label === searchLabel) {
        return entityData;
      }
    }
    return null;
  }, label);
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
    return [...window.ydoc.getMap('entities').keys()].map((id: unknown) => String(id));
  });
}

/**
 * Get all edge (arrow) IDs from Y.js.
 */
export async function getYjsEdgeIds(page: Page): Promise<string[]> {
  return await page.evaluate(() => {
    // @ts-expect-error - window.ydoc is exposed by src/yjs/ydoc.js
    return [...(window.ydoc?.getMap('edges').keys() ?? [])].map((id: unknown) => String(id));
  });
}

/** UUIDs of every arrow in the page's live Y.Doc that starts or ends at the concept. */
export async function getYjsArrowIdsOfConcept(page: Page, conceptId: string): Promise<string[]> {
  return await page.evaluate((id) => {
    // @ts-expect-error - window.ydoc is exposed by src/yjs/ydoc.js
    const edges = window.ydoc?.getMap('edges');
    if (!edges) return [];
    const arrows = Array.from(edges.values() as Iterable<unknown>, (record) => window.graphRecords.readGraphRecord(record));
    return arrows
      .filter((arrow) => arrow.source_concept_uuid === id || arrow.target_concept_uuid === id)
      .map((arrow) => String(arrow.arrow_uuid));
  }, conceptId);
}

/** The given arrow UUIDs that exist in the page's live Y.Doc. */
export async function filterExistingYjsArrowIds(page: Page, ids: string[]): Promise<string[]> {
  return await page.evaluate((arrowIds) => {
    // @ts-expect-error - window.ydoc is exposed by src/yjs/ydoc.js
    const edges = window.ydoc?.getMap('edges');
    return edges ? arrowIds.filter((id) => edges.has(id)) : [];
  }, ids);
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
    const status = typeof provider?.configuration?.websocketProvider?.status === 'string'
      ? provider.configuration.websocketProvider.status
      : null;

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
    const status = typeof provider?.configuration?.websocketProvider?.status === 'string'
      ? provider.configuration.websocketProvider.status
      : null;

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
        entitiesMapSize: 0,
        sampleLabels: [],
      };
    }

    // @ts-expect-error - accessing Y.js API
    const entitiesMap = window.ydoc.getMap('entities');
    const sampleLabels: string[] = [];

    entitiesMap.forEach((entity: unknown) => {
      if (sampleLabels.length >= 5) return;

      const entityData = window.graphRecords.readGraphRecord(entity);

      const label = typeof (entityData as { label?: unknown })?.label === 'string'
        ? (entityData as { label: string }).label
        : null;

      if (label) {
        sampleLabels.push(label);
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
      entitiesMapSize: entitiesMap.size,
      sampleLabels,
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
          : null;
        if (
          !userRecord
          || typeof clientId !== 'number'
          || typeof userRecord.name !== 'string'
          || userRecord.name.length === 0
        ) {
          return null;
        }

        return {
          clientId,
          name: userRecord.name,
          color: typeof userRecord.color === 'string' ? userRecord.color : null,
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
  const sampleLabels = snapshot.sampleLabels.length > 0 ? snapshot.sampleLabels.join(', ') : '<none>';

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
    `entitiesMapSize=${snapshot.entitiesMapSize}`,
    `sampleLabels=${sampleLabels}`,
  ].join(' | ');
}

export function isYjsConnectionReady(
  state: Pick<YjsConnectionState, 'providerPresent' | 'status' | 'synced'>,
): boolean {
  return state.providerPresent && state.status === 'connected' && state.synced === true;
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
    expect(snapshot.errorKind, message).toBeNull();
    expect(isYjsConnectionReady(snapshot), message).toBe(true);

    if (minEntities > 0) {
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
    expect(state.errorKind, message).toBeNull();
    expect(isYjsConnectionReady(state), message).toBe(true);
  }).toPass({
    timeout,
    intervals: [250, 500, 1000, 2000],
  });

  return await getYjsConnectionState(page);
}

export async function waitForYjsReconnect(
  page: Page,
  reconnect: () => Promise<void>,
  timeout = 15000,
): Promise<YjsConnectionState> {
  const offlineState = await getYjsConnectionState(page);
  const message = JSON.stringify(offlineState);
  expect(offlineState.providerPresent, message).toBe(true);
  expect(offlineState.status, message).not.toBe('connected');

  await reconnect();
  return await waitForYjsConnection(page, timeout);
}

/**
 * Wait for Y.js to be initialized and, when available, connected.
 */
export async function waitForYjs(page: Page, timeout = 10000): Promise<YjsReadinessSnapshot> {
  return await waitForYjsReady(page, { timeout });
}

/**
 * Wait for Y.js to have entities loaded.
 * Checks that the entities MAP has data.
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
        const entityData = window.graphRecords.readGraphRecord(entity);
        if ((entityData as { label?: string })?.label === searchLabel) {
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
      const entityData = window.graphRecords.readGraphRecord(entity);
      const posX = entityData?.position_x;
      const posY = entityData?.position_y;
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
      const entityData = window.graphRecords.readGraphRecord(entity);
      const posX = entityData?.position_x;
      const posY = entityData?.position_y;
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

export async function expectPositionChangedByLabel(
  page: Page,
  label: string,
  originalPosition: { x: number; y: number },
  tolerance = 1,
  timeout = 10000,
): Promise<{ x: number; y: number }> {
  logInfo('[Test] Waiting for Y.js position change by label', {
    label,
    originalPosition,
    tolerance,
    timeout,
  });

  await waitForYjsEntityByLabel(page, label, timeout);

  await page.waitForFunction(
    ({ searchLabel, original, delta }) => {
      // @ts-expect-error - window.ydoc is exposed by src/yjs/ydoc.js
      if (!window.ydoc) return false;
      // @ts-expect-error - accessing Y.js API
      const entitiesMap = window.ydoc.getMap('entities');
      for (const [, entity] of entitiesMap.entries()) {
        const entityData = window.graphRecords.readGraphRecord(entity);
        if (entityData?.label !== searchLabel) continue;

        const posX = entityData?.position_x;
        const posY = entityData?.position_y;
        if (typeof posX !== 'number' || typeof posY !== 'number') return false;

        return Math.abs(posX - original.x) > delta || Math.abs(posY - original.y) > delta;
      }

      return false;
    },
    { searchLabel: label, original: originalPosition, delta: tolerance },
    { timeout },
  );

  const newPosition = await getYjsEntityPositionByLabel(page, label);
  expect(newPosition).not.toBeNull();

  logInfo('[Test] Y.js position change by label observed', {
    label,
    originalPosition,
    newPosition,
  });

  return newPosition!;
}

export async function expectPositionMatchesByLabel(
  page: Page,
  label: string,
  targetPosition: { x: number; y: number },
  tolerance = 5,
  timeout = 10000,
): Promise<{ x: number; y: number }> {
  logInfo('[Test] Waiting for Y.js position match by label', {
    label,
    targetPosition,
    tolerance,
    timeout,
  });

  await waitForYjsEntityByLabel(page, label, timeout);

  await page.waitForFunction(
    ({ searchLabel, target, delta }) => {
      // @ts-expect-error - window.ydoc is exposed by src/yjs/ydoc.js
      if (!window.ydoc) return false;
      // @ts-expect-error - accessing Y.js API
      const entitiesMap = window.ydoc.getMap('entities');
      for (const [, entity] of entitiesMap.entries()) {
        const entityData = window.graphRecords.readGraphRecord(entity);
        if (entityData?.label !== searchLabel) continue;

        const posX = entityData?.position_x;
        const posY = entityData?.position_y;
        if (typeof posX !== 'number' || typeof posY !== 'number') return false;

        return Math.abs(posX - target.x) <= delta && Math.abs(posY - target.y) <= delta;
      }

      return false;
    },
    { searchLabel: label, target: targetPosition, delta: tolerance },
    { timeout },
  );

  const matchedPosition = await getYjsEntityPositionByLabel(page, label);
  expect(matchedPosition).not.toBeNull();

  logInfo('[Test] Y.js position match by label observed', {
    label,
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
