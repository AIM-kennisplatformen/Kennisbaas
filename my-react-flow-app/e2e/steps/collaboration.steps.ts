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
import {
  expectPositionChanged,
  expectPositionChangedByTitle,
  expectPositionMatchesByTitle,
  getEntityPosition,
  getYjsEntityByLabel,
  getYjsEntityPosition,
  waitForYjsConnection,
  waitForYjsEntities,
  waitForYjsEntityByLabel,
} from '../support/yjs-helpers';
import { logInfo } from '../support/logging';

// Track entity UUIDs by original title for title-change assertions
const entityUuidsByOriginalTitle = new Map<string, string>();

// Track positions before drag for each user/node combination
const positionsBeforeDrag = new Map<string, { x: number; y: number }>();

/**
 * Helper to wait for Y.js to sync across users.
 */
async function waitForSync(page: Page, timeoutMs = 2000): Promise<void> {
  const effectiveTimeout = Math.max(timeoutMs, 15000);

  await waitForYjsConnection(page, effectiveTimeout);

  // Wait for synced data to arrive after the connection is established.
  await page.waitForFunction(
    () => {
      // @ts-expect-error - window.ydoc is exposed by the app
      if (!window.ydoc) return false;
      // Check if there are entities
      // @ts-expect-error - accessing Y.js API
      return window.ydoc.getArray('entityIds').length > 0;
    },
    { timeout: effectiveTimeout }
  );
  // Small additional wait for network propagation
  await page.waitForTimeout(500);
}

// ─────────────────────────────────────────────────
// Given steps (preconditions)
// ─────────────────────────────────────────────────


Given('{string} is viewing the knowledge graph', async ({ createUserSession }, userName: string) => {
  if (positionsBeforeDrag.size > 0 || entityUuidsByOriginalTitle.size > 0) {
    positionsBeforeDrag.clear();
    entityUuidsByOriginalTitle.clear();
    logInfo('[Collaboration] Cleared per-scenario collaboration state');
  }

  // Create a user session using the fixture
  const session = await createUserSession(userName);
  logInfo(`[Collaboration] ${userName} is viewing the knowledge graph`);
  
  // Wait for Y.js to be ready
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

  await session.graphPage.clickNodeByTitle(title);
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
        const entity = entitiesMap.get(String(id));
        const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
        if (entityData) {
          entitiesMap.set(String(id), { ...entityData, birth_year: birthYear });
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
      ({ id, newLabel }) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        const entitiesMap = window.ydoc.getMap('entities');
        const entity = entitiesMap.get(String(id));
        const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
        if (entityData) {
          entitiesMap.set(String(id), { ...entityData, label: newLabel });
        }
      },
      { id: entityId, newLabel: title }
    );
  }
);

When(
  '{string} drags node {string} by {int}, {int} pixels',
  async ({ userSessions }, userName: string, title: string, deltaX: number, deltaY: number) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    await waitForYjsEntityByLabel(session.page, title, 5000);

    // Capture Y.js position BEFORE drag for verification
    const beforeEntity = await getYjsEntityByLabel(session.page, title);
    const beforePosition = getEntityPosition(beforeEntity);

    const key = `${userName}:${title}`;
    if (beforePosition) {
      positionsBeforeDrag.delete(key);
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
        const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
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
        const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
        if (!entityData) return false;
        const label = entityData.label ?? entityData.title;
        return label === title;
      },
      { id: entityId, title: expectedTitle },
      { timeout: 15000 },
    );
  }
);

Then(
  '{string} should see entity {string} position changed within {int} seconds',
  async ({ userSessions }, userName: string, entityId: string, seconds: number) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    const timeoutMs = seconds * 1000;

    // Capture current position as baseline
    const baseline = await getYjsEntityPosition(session.page, entityId);
    const baselinePos = baseline ?? { x: 0, y: 0 };

    // Wait for position to actually change from baseline
    await expectPositionChanged(session.page, entityId, baselinePos, 1, timeoutMs);
  }
);

Then(
  '{string} should see node {string} position changed within {int} seconds',
  async ({ userSessions }, userName: string, title: string, seconds: number) => {
    const observerSession = userSessions.get(userName);
    if (!observerSession) throw new Error(`User ${userName} not found`);

    // Gate on the observer being connected, then honor the stated sync bound
    // exactly (previously inflated by +8000ms, masking sync regressions).
    await waitForYjsConnection(observerSession.page, 15000);
    const timeoutMs = seconds * 1000;
    const tolerance = 5;

    // Find the most recent drag baseline for this title.
    // Prefer a remote dragger over the observer when both are available.
    let draggerName: string | undefined;
    let beforePosition: { x: number; y: number } | undefined;

    for (const [key, position] of Array.from(positionsBeforeDrag.entries()).reverse()) {
      const separatorIndex = key.indexOf(':');
      if (separatorIndex === -1) continue;

      const candidateUserName = key.slice(0, separatorIndex);
      const candidateTitle = key.slice(separatorIndex + 1);

      if (candidateTitle !== title || !userSessions.has(candidateUserName)) {
        continue;
      }

      if (!beforePosition) {
        draggerName = candidateUserName;
        beforePosition = position;
      }

      if (candidateUserName !== userName) {
        draggerName = candidateUserName;
        beforePosition = position;
        break;
      }
    }

    if (!beforePosition || !draggerName) {
      throw new Error(`No baseline position available for node "${title}". Ensure a drag action was performed before this assertion.`);
    }

    const draggerSession = userSessions.get(draggerName);
    if (!draggerSession) {
      throw new Error(`Drag source user "${draggerName}" is not available for node "${title}" assertion.`);
    }

    // Phase 1: confirm the dragger's local Y.js state persisted the drag.
    const draggerFinalPosition = await expectPositionChangedByTitle(
      draggerSession.page,
      title,
      beforePosition,
      tolerance,
      timeoutMs,
    );

    logInfo('[Collaboration] Source drag persistence confirmed', {
      observer: userName,
      dragger: draggerName,
      title,
      beforePosition,
      draggerFinalPosition,
      tolerance,
    });

    // Phase 2: confirm the observer's Y.js state converges to the dragger's persisted value.
    await expectPositionMatchesByTitle(
      observerSession.page,
      title,
      draggerFinalPosition,
      tolerance,
      timeoutMs,
    );
  }
);

Then('{string} should sync with the latest state', async ({ userSessions }, userName: string) => {
  const session = userSessions.get(userName);
  if (!session) throw new Error(`User ${userName} not found`);

  // Wait for Y.js connection to be established and synced
  await waitForYjsConnection(session.page, 15000);

  // Wait for entities to be populated after sync
  await waitForSync(session.page, 5000);

  // Verify document is consistent: entities map and entityIds array should agree
  const state = await session.page.evaluate(() => {
    // @ts-expect-error - window.ydoc is exposed by the app
    if (!window.ydoc) return { entityIdsCount: 0, entitiesMapSize: 0, providerStatus: null };
    // @ts-expect-error - accessing Y.js API
    const entityIds = window.ydoc.getArray('entityIds').toArray();
    // @ts-expect-error - accessing Y.js API
    const entitiesMap = window.ydoc.getMap('entities');
    // @ts-expect-error - provider exposed on window for diagnostics
    const provider = window.yjsProvider;
    return {
      entityIdsCount: entityIds.length,
      entitiesMapSize: entitiesMap.size,
      providerStatus: typeof provider?.status === 'string' ? provider.status : null,
      synced: provider?.synced === true,
    };
  });

  // Provider should be connected
  expect(state.providerStatus === 'connected' || state.synced).toBe(true);
  // Must have entities
  expect(state.entityIdsCount).toBeGreaterThan(0);
  expect(state.entitiesMapSize).toBeGreaterThan(0);
  // Consistency: both data structures should have entries
  expect(state.entitiesMapSize).toBeGreaterThanOrEqual(state.entityIdsCount);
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
    await waitForYjsEntityByLabel(session.page, nodeTitle, 5000);

    // Then update the entity via Y.js
    await session.page.evaluate(
      ({ label, birthYear }) => {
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
          if ((entityData as { label?: string; title?: string })?.label === label
            || (entityData as { label?: string; title?: string })?.title === label) {
            entitiesMap.set(id, { ...(entityData as object), birth_year: birthYear });
            found = true;
          }
        });
        if (!found) {
          throw new Error(`Entity with label "${label}" not found`);
        }
      },
      { label: nodeTitle, birthYear: year }
    );
  }
);

When(
  '{string} changes the title for node {string} to {string}',
  async ({ userSessions }, userName: string, currentTitle: string, newTitle: string) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    // First wait for the entity to exist in Y.js
    await waitForYjsEntityByLabel(session.page, currentTitle, 5000);

    const entity = await getYjsEntityByLabel(session.page, currentTitle);
    const entityUuid = entity?.concept_uuid;

    if (!entityUuid) {
      throw new Error(`Entity with label "${currentTitle}" not found`);
    }

    entityUuidsByOriginalTitle.set(currentTitle, entityUuid);

    // Then update the entity via Y.js
    await session.page.evaluate(
      ({ uuid, updatedLabel }) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        const entitiesMap = window.ydoc.getMap('entities');
        const entity = entitiesMap.get(uuid);
        const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
        if (!entityData) {
          throw new Error(`Entity with UUID "${uuid}" not found`);
        }

        entitiesMap.set(uuid, { ...entityData, label: updatedLabel });
      },
      { uuid: entityUuid, updatedLabel: newTitle }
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
      ({ label, year }) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        if (!window.ydoc) return false;
        // @ts-expect-error - accessing Y.js API
        const entitiesMap = window.ydoc.getMap('entities');
        for (const [, entity] of entitiesMap.entries()) {
          // Convert Y.js type to plain object if needed
          const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
          const entityLabel = entityData?.label ?? entityData?.title;
          if (entityLabel === label && entityData?.birth_year === year) {
            return true;
          }
        }
        return false;
      },
      { label: nodeTitle, year: expectedYear },
      { timeout: timeoutMs }
    );
  }
);

Then(
  '{string} should see node {string} with title {string}',
  async ({ userSessions }, userName: string, originalTitle: string, expectedTitle: string) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    const entityId = entityUuidsByOriginalTitle.get(originalTitle);

    if (entityId) {
      await session.page.waitForFunction(
        ({ id, label }) => {
          // @ts-expect-error - window.ydoc is exposed by the app
          if (!window.ydoc) return false;
          // @ts-expect-error - accessing Y.js API
          const entity = window.ydoc.getMap('entities').get(String(id));
          const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
          return entityData?.label === label || entityData?.title === label;
        },
        { id: entityId, label: expectedTitle },
        { timeout: 5000 }
      );
      return;
    }

    await session.page.waitForFunction(
      (label) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        if (!window.ydoc) return false;
        // @ts-expect-error - accessing Y.js API
        const entitiesMap = window.ydoc.getMap('entities');
        for (const [, entity] of entitiesMap.entries()) {
          const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
          if (entityData?.label === label || entityData?.title === label) {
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
  async ({ userSessions }, userName: string, originalTitle: string, expectedTitle: string, seconds: number) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    const timeoutMs = seconds * 1000;
    const entityId = entityUuidsByOriginalTitle.get(originalTitle);

    if (entityId) {
      await session.page.waitForFunction(
        ({ id, label }) => {
          // @ts-expect-error - window.ydoc is exposed by the app
          if (!window.ydoc) return false;
          // @ts-expect-error - accessing Y.js API
          const entity = window.ydoc.getMap('entities').get(String(id));
          const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
          return entityData?.label === label || entityData?.title === label;
        },
        { id: entityId, label: expectedTitle },
        { timeout: timeoutMs }
      );
      return;
    }

    await session.page.waitForFunction(
      (label) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        if (!window.ydoc) return false;
        // @ts-expect-error - accessing Y.js API
        const entitiesMap = window.ydoc.getMap('entities');
        for (const [, entity] of entitiesMap.entries()) {
          const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
          if (entityData?.label === label || entityData?.title === label) return true;
        }
        return false;
      },
      expectedTitle,
      { timeout: timeoutMs }
    );
  }
);
