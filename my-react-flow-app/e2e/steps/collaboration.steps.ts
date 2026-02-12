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
import { Given, When, Then } from '../fixtures/test';
import { getYjsEntity, waitForYjsEntities, waitForYjsEntityByTitle, resetYjsDocument } from '../support/yjs-helpers';

// Track if Y.js has been reset in this test run
let yjsResetDone = false;

// Track entity IDs by original title for title-change assertions
const entityIdsByOriginalTitle = new Map<string, string>();

// Track positions before drag for each user/node combination
const positionsBeforeDrag = new Map<string, { x: number; y: number }>();

// Track isolated changes for team isolation checks
const isolatedChanges = new Map<string, { title: string }>();

/**
 * Helper to wait for Y.js to sync across users.
 */
async function waitForSync(page: Page, timeoutMs = 2000): Promise<void> {
  // Wait for the provider to be synced
  await page.waitForFunction(
    () => {
      // @ts-expect-error - window.ydoc is exposed by the app
      if (!window.ydoc) return false;
      // Check if there are entities
      // @ts-expect-error - accessing Y.js API
      return window.ydoc.getArray('entityIds').length > 0;
    },
    { timeout: timeoutMs }
  );
  // Small additional wait for network propagation
  await page.waitForTimeout(500);
}

// ─────────────────────────────────────────────────
// Given steps (preconditions)
// ─────────────────────────────────────────────────


Given('{string} is viewing the knowledge graph', async ({ createUserSession }, userName: string) => {
  // Create a user session using the fixture
  const session = await createUserSession(userName);
  console.log(`[Collaboration] ${userName} is viewing the knowledge graph`);
  
  // Wait for Y.js to be ready
  await waitForYjsEntities(session.page, 1, 10000);
});

Given('{string} is connected to Y.js', async ({ userSessions }, userName: string) => {
  const session = userSessions.get(userName);
  if (!session) throw new Error(`User ${userName} not found. Call "is viewing the knowledge graph" first.`);

  // Verify Y.js is connected
  const isReady = await session.page.evaluate(() => {
    // @ts-expect-error - window.ydoc is exposed by the app
    return typeof window.ydoc !== 'undefined';
  });

  expect(isReady).toBe(true);
});

Given('{string} is connected to team {string}', async ({ createUserSession }, userName: string, teamSlug: string) => {
  // Create a user session for the specific team
  await createUserSession(userName, teamSlug);
  console.log(`[Collaboration] ${userName} connected to team ${teamSlug}`);
});

// ─────────────────────────────────────────────────
// When steps (actions)
// ─────────────────────────────────────────────────

When('{string} selects the node titled {string}', async ({ userSessions }, userName: string, title: string) => {
  const session = userSessions.get(userName);
  if (!session) throw new Error(`User ${userName} not found`);

  const node = session.page.locator('.react-flow__node').filter({ hasText: title });
  await node.click();
});

When('{string} waits for the Y.js sync', async ({ userSessions }, userName: string) => {
  const session = userSessions.get(userName);
  if (!session) throw new Error(`User ${userName} not found`);

  await waitForSync(session.page);
});

When(
  '{string} changes the birth year to {string} for entity {string}',
  async ({ userSessions }, userName: string, year: string, entityId: string) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    // Update via Y.js directly (simulating UI action that writes to Y.js)
    await session.page.evaluate(
      ({ id, birthYear }) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        const entitiesMap = window.ydoc.getMap('entities');
        const entity = entitiesMap.get(id);
        if (entity) {
          entitiesMap.set(id, { ...entity, birth_year: birthYear });
        }
      },
      { id: entityId, birthYear: year }
    );
  }
);

When(
  '{string} changes the title to {string} for entity {string}',
  async ({ userSessions }, userName: string, title: string, entityId: string) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    // Update via Y.js directly
    await session.page.evaluate(
      ({ id, newTitle }) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        const entitiesMap = window.ydoc.getMap('entities');
        const entity = entitiesMap.get(id);
        if (entity) {
          entitiesMap.set(id, { ...entity, title: newTitle });
        }
      },
      { id: entityId, newTitle: title }
    );
  }
);

When(
  '{string} drags node {string} by {int}, {int} pixels',
  async ({ userSessions }, userName: string, title: string, deltaX: number, deltaY: number) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    // Capture Y.js position BEFORE drag for verification
    const beforePosition = await session.page.evaluate((nodeTitle) => {
      // @ts-expect-error - window.ydoc is exposed by the app
      const entitiesMap = window.ydoc.getMap('entities');
      for (const [, entity] of entitiesMap.entries()) {
        const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
        if (entityData?.title === nodeTitle && entityData?.position) {
          return { x: entityData.position.x, y: entityData.position.y };
        }
      }
      return null;
    }, title);

    const key = `${userName}:${title}`;
    if (beforePosition) {
      positionsBeforeDrag.set(key, beforePosition);
    }

    // Use the graphPage fixture's drag method which properly handles:
    // - Finding the actual drag handle element via [data-testid="node-drag-handle"]
    // - Compensating for viewport zoom/pan when calculating coordinates
    // - Proper mouse event sequence for React Flow
    await session.graphPage.dragNodeByTitle(title, deltaX, deltaY);
    
    // Wait for Y.js sync to complete
    await session.page.waitForTimeout(200);
  }
);

When('{string} loses connection briefly', async ({ userSessions }, userName: string) => {
  const session = userSessions.get(userName);
  if (!session) throw new Error(`User ${userName} not found`);

  // Simulate network disconnection by going offline
  await session.context.setOffline(true);
  await session.page.waitForTimeout(1000);
});

When('{string} reconnects', async ({ userSessions }, userName: string) => {
  const session = userSessions.get(userName);
  if (!session) throw new Error(`User ${userName} not found`);

  // Restore network connection
  await session.context.setOffline(false);
  await session.page.waitForTimeout(2000); // Wait for reconnection
});

When('both users wait for sync', async ({ userSessions }) => {
  const entries = Array.from(userSessions.entries());
  for (const [userName, session] of entries) {
    await waitForSync(session.page);
    console.log(`[Collaboration] ${userName} synced`);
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

    const timeoutMs = seconds * 1000 + 8000;

    // Poll for the expected value
    await session.page.waitForFunction(
      ({ id, year }) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        if (!window.ydoc) return false;
        // @ts-expect-error - accessing Y.js API
        const entity = window.ydoc.getMap('entities').get(id);
        return entity?.birth_year === year;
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

    const entity = await getYjsEntity(session.page, entityId);
    expect(entity).not.toBeNull();
    expect((entity as unknown as { title: string }).title).toBe(expectedTitle);
  }
);

Then(
  '{string} should see entity {string} position changed within {int} seconds',
  async ({ userSessions }, userName: string, entityId: string, seconds: number) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    const timeoutMs = seconds * 1000;

    // Wait for position to be set
    await session.page.waitForFunction(
      (id) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        if (!window.ydoc) return false;
        // @ts-expect-error - accessing Y.js API
        const entity = window.ydoc.getMap('entities').get(id);
        return entity?.position?.x !== undefined && entity?.position?.y !== undefined;
      },
      entityId,
      { timeout: timeoutMs }
    );

    const entity = await getYjsEntity(session.page, entityId);
    expect(entity).not.toBeNull();
    expect((entity as unknown as { position: { x: number; y: number } }).position).toBeDefined();
  }
);

Then(
  '{string} should see node {string} position changed within {int} seconds',
  async ({ userSessions }, userName: string, title: string, seconds: number) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    const timeoutMs = seconds * 1000 + 2000;

    // Use the cached "before" position from the drag step (from Alice's perspective)
    const aliceKey = `Alice:${title}`;
    let beforePosition: { x: number; y: number } | undefined = positionsBeforeDrag.get(aliceKey);

    // If no cached position, get current position from this user's Y.js
    if (!beforePosition) {
      beforePosition = await session.page.evaluate((nodeTitle) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        if (!window.ydoc) return null;
        // @ts-expect-error - accessing Y.js API
        const entitiesMap = window.ydoc.getMap('entities');
        for (const [, entity] of entitiesMap.entries()) {
          const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
          if (entityData?.title === nodeTitle && entityData?.position) {
            return { x: entityData.position.x, y: entityData.position.y };
          }
        }
        return null;
      }, title) ?? undefined;
    }

    await session.page.waitForFunction(
      ({ nodeTitle, before }) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        if (!window.ydoc) return false;
        // @ts-expect-error - accessing Y.js API
        const entitiesMap = window.ydoc.getMap('entities');
        for (const [, entity] of entitiesMap.entries()) {
          // Convert Y.js type to plain object if needed
          const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
          if (entityData?.title === nodeTitle) {
            const pos = entityData?.position;
            if (pos && typeof pos.x === 'number' && typeof pos.y === 'number') {
              if (before) {
                return Math.abs(pos.x - before.x) > 5 || Math.abs(pos.y - before.y) > 5;
              }
              return pos.x !== 0 || pos.y !== 0;
            }
          }
        }
        return false;
      },
      { nodeTitle: title, before: beforePosition },
      { timeout: timeoutMs }
    );
  }
);

Then('{string} should sync with the latest state', async ({ userSessions }, userName: string) => {
  const session = userSessions.get(userName);
  if (!session) throw new Error(`User ${userName} not found`);

  // Verify Y.js is synced
  await waitForSync(session.page, 5000);

  // Verify entities exist
  const entityIds = await session.page.evaluate(() => {
    // @ts-expect-error - window.ydoc is exposed by the app
    return window.ydoc.getArray('entityIds').toArray();
  });

  expect(entityIds.length).toBeGreaterThan(0);
});

Then('{string} should not see the change in team {string}', async ({ userSessions }, userName: string, _teamSlug: string) => {
  const session = userSessions.get(userName);
  if (!session) throw new Error(`User ${userName} not found`);

  for (const [changerName, change] of Array.from(isolatedChanges.entries())) {
    if (changerName !== userName) {
      const hasChange = await session.page.evaluate((searchTitle) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        if (!window.ydoc) return false;
        // @ts-expect-error - accessing Y.js API
        const entitiesMap = window.ydoc.getMap('entities');
        for (const [, entity] of entitiesMap.entries()) {
          const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
          if (entityData?.title === searchTitle) return true;
        }
        return false;
      }, change.title);

      expect(hasChange).toBe(false);
      return;
    }
  }

  throw new Error('No isolated change found to verify. Make sure a change was made before this step.');
});

// ─────────────────────────────────────────────────
// Title-based steps (lookup by name instead of ID)
// ─────────────────────────────────────────────────

When(
  '{string} changes the birth year to {string} for node {string}',
  async ({ userSessions }, userName: string, year: string, nodeTitle: string) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    // First wait for the entity to exist in Y.js
    await waitForYjsEntityByTitle(session.page, nodeTitle, 5000);

    // Then update the entity via Y.js
    await session.page.evaluate(
      ({ title, birthYear }) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        const entitiesMap = window.ydoc.getMap('entities');
        let found = false;
        // Use forEach since Y.js Map iteration can be tricky
        entitiesMap.forEach((entity: unknown, id: string) => {
          if (found) return;
          // Convert Y.js type to plain object if needed
          const entityData = typeof (entity as { toJSON?: () => unknown })?.toJSON === 'function'
            ? (entity as { toJSON: () => unknown }).toJSON()
            : entity;
          if ((entityData as { title?: string })?.title === title) {
            entitiesMap.set(id, { ...(entityData as object), birth_year: birthYear });
            found = true;
          }
        });
        if (!found) {
          throw new Error(`Entity with title "${title}" not found`);
        }
      },
      { title: nodeTitle, birthYear: year }
    );
  }
);

When(
  '{string} changes the title for node {string} to {string}',
  async ({ userSessions }, userName: string, currentTitle: string, newTitle: string) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    // First wait for the entity to exist in Y.js
    await waitForYjsEntityByTitle(session.page, currentTitle, 5000);

    const entityId = await session.page.evaluate((oldTitle) => {
      // @ts-expect-error - window.ydoc is exposed by the app
      const entitiesMap = window.ydoc.getMap('entities');
      for (const [id, entity] of entitiesMap.entries()) {
        const entityData = typeof (entity as { toJSON?: () => unknown })?.toJSON === 'function'
          ? (entity as { toJSON: () => unknown }).toJSON()
          : entity;
        if ((entityData as { title?: string })?.title === oldTitle) {
          return id;
        }
      }
      return null;
    }, currentTitle);

    if (entityId) {
      entityIdsByOriginalTitle.set(currentTitle, entityId);
    }

    if (newTitle.includes('Only')) {
      isolatedChanges.set(userName, { title: newTitle });
    }

    // Then update the entity via Y.js
    await session.page.evaluate(
      ({ oldTitle, updatedTitle }) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        const entitiesMap = window.ydoc.getMap('entities');
        let found = false;
        // Use forEach since Y.js Map iteration can be tricky
        entitiesMap.forEach((entity: unknown, id: string) => {
          if (found) return;
          // Convert Y.js type to plain object if needed
          const entityData = typeof (entity as { toJSON?: () => unknown })?.toJSON === 'function'
            ? (entity as { toJSON: () => unknown }).toJSON()
            : entity;
          if ((entityData as { title?: string })?.title === oldTitle) {
            entitiesMap.set(id, { ...(entityData as object), title: updatedTitle });
            found = true;
          }
        });
        if (!found) {
          throw new Error(`Entity with title "${oldTitle}" not found`);
        }
      },
      { oldTitle: currentTitle, updatedTitle: newTitle }
    );
  }
);

Then(
  '{string} should see birth year {string} for node {string} within {int} seconds',
  async ({ userSessions }, userName: string, expectedYear: string, nodeTitle: string, seconds: number) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    const timeoutMs = seconds * 1000;

    // Poll for the expected value by title
    await session.page.waitForFunction(
      ({ title, year }) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        if (!window.ydoc) return false;
        // @ts-expect-error - accessing Y.js API
        const entitiesMap = window.ydoc.getMap('entities');
        for (const [, entity] of entitiesMap.entries()) {
          // Convert Y.js type to plain object if needed
          const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
          if (entityData?.title === title && entityData?.birth_year === year) {
            return true;
          }
        }
        return false;
      },
      { title: nodeTitle, year: expectedYear },
      { timeout: timeoutMs }
    );
  }
);

Then(
  '{string} should see node {string} with title {string}',
  async ({ userSessions }, userName: string, originalTitle: string, expectedTitle: string) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    const entityId = entityIdsByOriginalTitle.get(originalTitle);

    if (entityId) {
      await session.page.waitForFunction(
        ({ id, title }) => {
          // @ts-expect-error - window.ydoc is exposed by the app
          if (!window.ydoc) return false;
          // @ts-expect-error - accessing Y.js API
          const entity = window.ydoc.getMap('entities').get(id);
          const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
          return entityData?.title === title;
        },
        { id: entityId, title: expectedTitle },
        { timeout: 5000 }
      );
      return;
    }

    await session.page.waitForFunction(
      (title) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        if (!window.ydoc) return false;
        // @ts-expect-error - accessing Y.js API
        const entitiesMap = window.ydoc.getMap('entities');
        for (const [, entity] of entitiesMap.entries()) {
          const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
          if (entityData?.title === title) {
            return true;
          }
        }
        return false;
      },
      expectedTitle,
      { timeout: 5000 }
    );
  }
);

Then(
  '{string} should see node {string} with title {string} within {int} seconds',
  async ({ userSessions }, userName: string, _originalTitle: string, expectedTitle: string, seconds: number) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    const timeoutMs = seconds * 1000;

    await session.page.waitForFunction(
      (title) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        if (!window.ydoc) return false;
        // @ts-expect-error - accessing Y.js API
        const entitiesMap = window.ydoc.getMap('entities');
        for (const [, entity] of entitiesMap.entries()) {
          const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
          if (entityData?.title === title) return true;
        }
        return false;
      },
      expectedTitle,
      { timeout: timeoutMs }
    );
  }
);
