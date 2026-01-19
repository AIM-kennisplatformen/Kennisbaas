import { Page, expect } from '@playwright/test';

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
  id: number;
  title: string;
  type: string;
  position?: { x: number; y: number };
  [key: string]: unknown;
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
 * Get all entity IDs from Y.js.
 */
export async function getYjsEntityIds(page: Page): Promise<number[]> {
  return await page.evaluate(() => {
    // @ts-expect-error - window.ydoc is exposed by src/yjs/ydoc.js
    if (!window.ydoc) {
      return [];
    }
    // @ts-expect-error - accessing Y.js API
    return window.ydoc.getArray('entityIds').toArray();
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
  return entity?.position ?? null;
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

/**
 * Wait for Y.js to be initialized.
 */
export async function waitForYjs(page: Page, timeout = 10000): Promise<void> {
  await page.waitForFunction(
    () => {
      // @ts-expect-error - window.ydoc is exposed by src/yjs/ydoc.js
      return typeof window.ydoc !== 'undefined';
    },
    { timeout }
  );
}

/**
 * Wait for Y.js to have entities loaded.
 */
export async function waitForYjsEntities(page: Page, minCount = 1, timeout = 10000): Promise<void> {
  await page.waitForFunction(
    (min) => {
      // @ts-expect-error - window.ydoc is exposed by src/yjs/ydoc.js
      if (typeof window.ydoc === 'undefined') return false;
      // @ts-expect-error - accessing Y.js API
      const ids = window.ydoc.getArray('entityIds').toArray();
      return ids.length >= min;
    },
    minCount,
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
  tolerance = 1
): Promise<void> {
  const newPosition = await getYjsEntityPosition(page, entityId);

  expect(newPosition).not.toBeNull();

  const hasMoved =
    Math.abs(newPosition!.x - originalPosition.x) > tolerance ||
    Math.abs(newPosition!.y - originalPosition.y) > tolerance;

  expect(hasMoved).toBe(true);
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
