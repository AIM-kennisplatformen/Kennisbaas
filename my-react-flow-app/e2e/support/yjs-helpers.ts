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
   * Get an entity from Y.js by title.
   */
  export async function getYjsEntityByTitle(page: Page, title: string): Promise<YjsEntity | null> {
    return await page.evaluate((searchTitle) => {
      // @ts-expect-error - window.ydoc is exposed by src/yjs/ydoc.js
      if (!window.ydoc) {
        return null;
      }
      // @ts-expect-error - accessing Y.js API
      const entitiesMap = window.ydoc.getMap('entities');
      for (const [, entity] of entitiesMap.entries()) {
        const entityData = typeof entity.toJSON === 'function' ? entity.toJSON() : entity;
        if (entityData?.title === searchTitle) {
          return entityData;
        }
      }
      return null;
    }, title);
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
 * Checks that both the entityIds array AND entities MAP have data.
 */
export async function waitForYjsEntities(page: Page, minCount = 1, timeout = 10000): Promise<void> {
  await page.waitForFunction(
    (min) => {
      // @ts-expect-error - window.ydoc is exposed by src/yjs/ydoc.js
      if (typeof window.ydoc === 'undefined') return false;
      // @ts-expect-error - accessing Y.js API
      const ids = window.ydoc.getArray('entityIds').toArray();
      if (ids.length < min) return false;
      
      // Also verify that entities MAP has data (not just IDs synced)
      // @ts-expect-error - accessing Y.js API
      const entitiesMap = window.ydoc.getMap('entities');
      // Y.js Map size property gives the number of entries
      return entitiesMap.size >= min;
    },
    minCount,
    { timeout }
  );
}

/**
 * Wait for a specific entity by title to exist in Y.js.
 * This ensures the entity data is fully synced before trying to access it.
 */
export async function waitForYjsEntityByTitle(page: Page, title: string, timeout = 10000): Promise<void> {
  await page.waitForFunction(
    (searchTitle) => {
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
        if ((entityData as { title?: string })?.title === searchTitle) {
          found = true;
        }
      });
      return found;
    },
    title,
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
  timeout = 2000
): Promise<void> {
  await page.waitForFunction(
    (id) => {
      // @ts-expect-error - window.ydoc is exposed by src/yjs/ydoc.js
      if (!window.ydoc) return false;
      // @ts-expect-error - accessing Y.js API
      const entity = window.ydoc.getMap('entities').get(String(id));
      const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
      const pos = entityData?.position;
      return pos && typeof pos.x === 'number' && typeof pos.y === 'number';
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
      const pos = entityData?.position;
      if (!pos || typeof pos.x !== 'number' || typeof pos.y !== 'number') return false;
      return Math.abs(pos.x - original.x) > delta || Math.abs(pos.y - original.y) > delta;
    },
    { id: entityId, original: originalPosition, delta: tolerance },
    { timeout }
  );

  const newPosition = await getYjsEntityPosition(page, entityId);
  expect(newPosition).not.toBeNull();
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
    
    // Clear all entities from the map
    entitiesMap.forEach((_entity: unknown, id: string) => {
      entitiesMap.delete(id);
    });
    
    // Clear the entityIds array
    while (entityIds.length > 0) {
      entityIds.delete(0, 1);
    }
    
    console.log('[Test] Y.js document cleared');
  });
  
  // Reload the page to rehydrate with fresh seed data
  await page.reload();
  
  // Wait for the graph to be ready with fresh data
  await page.locator('.react-flow__node').first().waitFor({ state: 'visible', timeout: 15000 });
  
  // Wait for Y.js to be synced with fresh entities
  await waitForYjsEntities(page, 1, 15000);
}
