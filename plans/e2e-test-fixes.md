# E2E Test Fixes Plan

## Overview

This document outlines fixes for tests that may pass while the underlying functionality is broken. Each fix ensures tests actually validate the behavior they claim to test.

---

## Fix 1: Console Error Detection (Critical)

### Problem
`common.steps.ts:70-74` has a placeholder that always passes:
```typescript
Then('I should not see any console errors', async ({ page }) => {
  expect(true).toBe(true);  // Always passes!
});
```

### Solution
Set up console message collection in the fixture and validate in the step.

**File: `e2e/fixtures/test.ts`** - Add console tracking to graphPage fixture:
```typescript
graphPage: async ({ page }, use) => {
  const consoleErrors: string[] = [];
  
  // Collect console errors
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  
  const graphPage = new GraphPage(page);
  // Attach errors array to graphPage for access in steps
  (graphPage as any).consoleErrors = consoleErrors;
  
  await use(graphPage);
},
```

**File: `e2e/steps/common.steps.ts`** - Fix the step:
```typescript
Then('I should not see any console errors', async ({ graphPage }) => {
  const errors = (graphPage as any).consoleErrors as string[];
  // Filter out known acceptable errors if needed
  const significantErrors = errors.filter(e => !e.includes('ResizeObserver'));
  expect(significantErrors).toHaveLength(0);
});
```

---

## Fix 2: Detail Panel Content Verification (Critical)

### Problem
`graph-rendering.feature:25-29` only checks panel visibility, not content change.

### Solution
Add step to verify panel shows correct entity.

**File: `e2e/features/graph-rendering.feature`** - Update scenario:
```gherkin
Scenario: Clicking another node switches detail panel
  When I click on the node titled "Luna Rivers"
  Then the detail panel should be visible
  And the detail panel should show "Luna Rivers"
  When I click on the node titled "Max Thunder"
  Then the detail panel should be visible
  And the detail panel should show "Max Thunder"
```

**File: `e2e/steps/graph.steps.ts`** - Add new step:
```typescript
Then('the detail panel should show {string}', async ({ graphPage }, expectedTitle: string) => {
  await graphPage.waitForDetailPanel();
  
  // Wait for the panel to contain the expected title
  const panelTitle = graphPage.page.locator('[data-testid="detail-panel"] h1, [data-testid="detail-panel"] h2, [data-testid="detail-panel"] [data-testid="entity-title"]');
  await expect(panelTitle).toContainText(expectedTitle);
});
```

**File: `e2e/fixtures/graph-page.ts`** - Add helper if needed:
```typescript
/**
 * Get the title displayed in the detail panel.
 */
async getDetailPanelTitle(): Promise<string | null> {
  const titleLocator = this.detailPanel.locator('h1, h2, [data-testid="entity-title"]').first();
  if (await titleLocator.isVisible()) {
    return await titleLocator.textContent();
  }
  return null;
}
```

---

## Fix 3: Multiple Drags Cumulative Verification (Critical)

### Problem
`node-dragging.feature:22-27` only captures position once, so second drag failure goes undetected.

### Solution
Capture position before EACH drag and verify cumulative movement.

**File: `e2e/features/node-dragging.feature`** - Rewrite scenario:
```gherkin
Scenario: Multiple drags update positions cumulatively
  Given I note the position of node titled "Luna Rivers"
  When I drag the node titled "Luna Rivers" by 50, 0 pixels
  And I wait for the graph to stabilize
  Then Y.js node titled "Luna Rivers" should have moved by approximately 50, 0 pixels
  When I drag the node titled "Luna Rivers" by 50, 0 pixels
  And I wait for the graph to stabilize
  Then Y.js node titled "Luna Rivers" should have moved by approximately 100, 0 pixels from start
```

**File: `e2e/steps/graph.steps.ts`** - Add new steps:
```typescript
// Store for tracking accumulated expected movement
const startPositionsByTitle = new Map<string, { x: number; y: number }>();

Given('I note the position of node titled {string}', async ({ graphPage, page }, title: string) => {
  await page.waitForFunction(
    (nodeTitle) => {
      if (!window.ydoc) return false;
      const entitiesMap = window.ydoc.getMap('entities');
      for (const [, entity] of entitiesMap.entries()) {
        const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
        if (entityData?.title === nodeTitle) {
          const pos = entityData?.position;
          return pos && typeof pos.x === 'number' && typeof pos.y === 'number';
        }
      }
      return false;
    },
    title,
    { timeout: 5000 }
  );
  
  const entity = await getYjsEntityByTitle(page, title);
  if (!entity?.position) {
    throw new Error(`Entity with title "${title}" not found or has no position`);
  }
  startPositionsByTitle.set(title, { x: entity.position.x, y: entity.position.y });
});

Then(
  'Y.js node titled {string} should have moved by approximately {int}, {int} pixels',
  async ({ page }, title: string, expectedDeltaX: number, expectedDeltaY: number) => {
    const startPos = initialPositionsByTitle.get(title);
    if (!startPos) {
      throw new Error(`No initial position recorded for "${title}". Use "I note the position" first.`);
    }
    
    const entity = await getYjsEntityByTitle(page, title);
    expect(entity?.position).toBeDefined();
    
    const actualDeltaX = entity!.position!.x - startPos.x;
    const actualDeltaY = entity!.position!.y - startPos.y;
    const tolerance = 20; // Allow some tolerance for React Flow adjustments
    
    expect(Math.abs(actualDeltaX - expectedDeltaX)).toBeLessThan(tolerance);
    expect(Math.abs(actualDeltaY - expectedDeltaY)).toBeLessThan(tolerance);
  }
);

Then(
  'Y.js node titled {string} should have moved by approximately {int}, {int} pixels from start',
  async ({ page }, title: string, expectedDeltaX: number, expectedDeltaY: number) => {
    const startPos = startPositionsByTitle.get(title);
    if (!startPos) {
      throw new Error(`No start position recorded for "${title}". Use "I note the position" first.`);
    }
    
    const entity = await getYjsEntityByTitle(page, title);
    expect(entity?.position).toBeDefined();
    
    const actualDeltaX = entity!.position!.x - startPos.x;
    const actualDeltaY = entity!.position!.y - startPos.y;
    const tolerance = 20;
    
    expect(Math.abs(actualDeltaX - expectedDeltaX)).toBeLessThan(tolerance);
    expect(Math.abs(actualDeltaY - expectedDeltaY)).toBeLessThan(tolerance);
  }
);
```

---

## Fix 4: Title Change Verification Uses Original Title (Moderate)

### Problem
`collaboration.steps.ts:440-466` ignores the `originalTitle` parameter.

### Solution
Find entity by ID that HAD the original title, then verify it now has new title.

**File: `e2e/steps/collaboration.steps.ts`** - Fix the step:
```typescript
// Track entity IDs by their original titles (before changes)
const entityIdsByOriginalTitle = new Map<string, string>();

// In the "changes the title" step, record the entity ID:
When(
  '{string} changes the title for node {string} to {string}',
  async ({ userSessions }, userName: string, currentTitle: string, newTitle: string) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    await waitForYjsEntityByTitle(session.page, currentTitle, 5000);
    
    // Find and record the entity ID before changing
    const entityId = await session.page.evaluate(
      (oldTitle) => {
        const entitiesMap = window.ydoc.getMap('entities');
        for (const [id, entity] of entitiesMap.entries()) {
          const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
          if (entityData?.title === oldTitle) {
            return id;
          }
        }
        return null;
      },
      currentTitle
    );
    
    if (entityId) {
      entityIdsByOriginalTitle.set(currentTitle, entityId);
    }

    // Then update the entity
    await session.page.evaluate(
      ({ oldTitle, updatedTitle }) => {
        const entitiesMap = window.ydoc.getMap('entities');
        entitiesMap.forEach((entity, id) => {
          const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
          if (entityData?.title === oldTitle) {
            entitiesMap.set(id, { ...entityData, title: updatedTitle });
          }
        });
      },
      { oldTitle: currentTitle, updatedTitle: newTitle }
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
      // Verify the specific entity that had originalTitle now has expectedTitle
      await session.page.waitForFunction(
        ({ id, title }) => {
          if (!window.ydoc) return false;
          const entity = window.ydoc.getMap('entities').get(id);
          const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
          return entityData?.title === title;
        },
        { id: entityId, title: expectedTitle },
        { timeout: 5000 }
      );
    } else {
      // Fallback: verify any entity with the expected title exists
      // This is less strict but handles cases where ID wasn't tracked
      await session.page.waitForFunction(
        (title) => {
          if (!window.ydoc) return false;
          const entitiesMap = window.ydoc.getMap('entities');
          for (const [, entity] of entitiesMap.entries()) {
            const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
            if (entityData?.title === title) return true;
          }
          return false;
        },
        expectedTitle,
        { timeout: 5000 }
      );
    }
  }
);
```

---

## Fix 5: Position Change Verification Tracks Actual Delta (Moderate)

### Problem
`collaboration.steps.ts:277-300` only checks position ≠ (0,0), not actual change from drag.

### Solution
Store position BEFORE the drag action and compare.

**File: `e2e/steps/collaboration.steps.ts`** - Add position tracking:
```typescript
// Track positions before drag for each user/node combination
const positionsBeforeDrag = new Map<string, { x: number; y: number }>();

When(
  '{string} drags node {string} by {int}, {int} pixels',
  async ({ userSessions }, userName: string, title: string, deltaX: number, deltaY: number) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    // Store position BEFORE dragging
    const beforePosition = await session.page.evaluate((nodeTitle) => {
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

    // Perform the drag...
    const node = session.page.locator('.react-flow__node').filter({ hasText: title });
    const box = await node.boundingBox();
    if (!box) throw new Error(`Could not get bounding box for node "${title}"`);

    const startX = box.x + box.width / 2;
    const startY = box.y + box.height / 2;

    await session.page.mouse.move(startX, startY);
    await session.page.mouse.down();
    await session.page.mouse.move(startX + deltaX, startY + deltaY, { steps: 10 });
    await session.page.mouse.up();
  }
);

Then(
  '{string} should see node {string} position changed within {int} seconds',
  async ({ userSessions }, userName: string, title: string, seconds: number) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    // Get the position before drag (from the user who dragged)
    // We need to find who dragged - check all users
    let beforePosition: { x: number; y: number } | undefined;
    for (const [key, pos] of positionsBeforeDrag.entries()) {
      if (key.endsWith(`:${title}`)) {
        beforePosition = pos;
        break;
      }
    }

    const timeoutMs = seconds * 1000;

    await session.page.waitForFunction(
      ({ nodeTitle, before }) => {
        if (!window.ydoc) return false;
        const entitiesMap = window.ydoc.getMap('entities');
        for (const [, entity] of entitiesMap.entries()) {
          const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
          if (entityData?.title === nodeTitle) {
            const pos = entityData?.position;
            if (pos && typeof pos.x === 'number' && typeof pos.y === 'number') {
              // If we have before position, verify actual movement
              if (before) {
                const moved = Math.abs(pos.x - before.x) > 5 || Math.abs(pos.y - before.y) > 5;
                return moved;
              }
              // Fallback: just verify position exists and is non-zero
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
```

---

## Fix 6: Reconnection Sync Verification (Moderate)

### Problem
`collaboration.steps.ts:304-318` only checks entities exist, not that they match server state.

### Solution
Before disconnection, make a change. After reconnection, verify the change persists OR have another user make a change during offline and verify it synced.

**File: `e2e/features/collaboration.feature`** - Update scenario:
```gherkin
Scenario: User reconnects after disconnection
  Given "Alice" is connected to Y.js
  And "Bob" is viewing the knowledge graph
  When "Alice" loses connection briefly
  And "Bob" changes the title for node "Luna Rivers" to "Luna Reconnect Test"
  And "Bob" waits for the Y.js sync
  And "Alice" reconnects
  Then "Alice" should see node "Luna Rivers" with title "Luna Reconnect Test" within 5 seconds
```

**File: `e2e/steps/collaboration.steps.ts`** - Update step to be more specific:
```typescript
Then(
  '{string} should see node {string} with title {string} within {int} seconds',
  async ({ userSessions }, userName: string, originalTitle: string, expectedTitle: string, seconds: number) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    const timeoutMs = seconds * 1000;
    
    await session.page.waitForFunction(
      (title) => {
        if (!window.ydoc) return false;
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
```

---

## Fix 7: Hocuspocus Server Health Check (Moderate)

### Problem
`collaboration.steps.ts:42-46` doesn't actually check if server is running.

### Solution
Add actual WebSocket connection check.

**File: `e2e/steps/collaboration.steps.ts`** - Fix the step:
```typescript
Given('the Hocuspocus server is running', async ({ page }) => {
  const serverUrl = 'ws://localhost:1234';
  
  const isRunning = await page.evaluate(async (url) => {
    return new Promise<boolean>((resolve) => {
      const ws = new WebSocket(url);
      const timeout = setTimeout(() => {
        ws.close();
        resolve(false);
      }, 3000);
      
      ws.onopen = () => {
        clearTimeout(timeout);
        ws.close();
        resolve(true);
      };
      
      ws.onerror = () => {
        clearTimeout(timeout);
        resolve(false);
      };
    });
  }, serverUrl);
  
  if (!isRunning) {
    throw new Error(`Hocuspocus server is not running at ${serverUrl}. Start it with: cd hocuspocus-server && npm run dev`);
  }
  
  console.log(`[Collaboration] Verified Hocuspocus server is running at ${serverUrl}`);
});
```

---

## Fix 8: Module-Level State Cleanup (Minor)

### Problem
Maps in `graph.steps.ts:5-7` persist between tests.

### Solution
Use Playwright test fixtures to scope state per test, or clear at test boundaries.

**Option A: Use BeforeEach hook (simpler)**

**File: `e2e/steps/graph.steps.ts`** - Add cleanup:
```typescript
import { Before } from '../fixtures/test';

// Clear state before each scenario
Before(async () => {
  initialPositionsById.clear();
  initialPositionsByTitle.clear();
  entityIdByTitle.clear();
});
```

**Option B: Move to fixture (cleaner)**

**File: `e2e/fixtures/test.ts`** - Add state tracking fixture:
```typescript
export const test = base.extend<{
  graphPage: GraphPage;
  userSessions: Map<string, UserSession>;
  createUserSession: (userName: string, teamSlug?: string) => Promise<UserSession>;
  positionTracker: {
    initialById: Map<string, { x: number; y: number }>;
    initialByTitle: Map<string, { x: number; y: number }>;
    entityIdByTitle: Map<string, string>;
  };
}>({
  // ... existing fixtures ...
  
  positionTracker: async ({}, use) => {
    // Fresh maps for each test
    const tracker = {
      initialById: new Map<string, { x: number; y: number }>(),
      initialByTitle: new Map<string, { x: number; y: number }>(),
      entityIdByTitle: new Map<string, string>(),
    };
    await use(tracker);
    // Automatic cleanup when test ends
  },
});
```

Then update `graph.steps.ts` to use `{ positionTracker }` from fixtures.

---

## Fix 9: Team Isolation Verification (Minor)

### Problem
`collaboration.steps.ts:320-332` has weak conditional check and hardcoded values.

### Solution
Make the check mandatory and parameterized.

**File: `e2e/steps/collaboration.steps.ts`** - Fix the step:
```typescript
// Track the change that should NOT propagate
const isolatedChanges = new Map<string, { entityId: string; title: string }>();

// When making a change for isolation testing, record it:
When(
  '{string} changes the title for node {string} to {string}',
  async ({ userSessions }, userName: string, currentTitle: string, newTitle: string) => {
    // ... existing code ...
    
    // Record for isolation testing
    if (newTitle.includes('Only')) { // Or check if scenario is @isolation
      isolatedChanges.set(userName, { entityId: entityId!, title: newTitle });
    }
  }
);

Then(
  '{string} should not see the change in team {string}',
  async ({ userSessions }, userName: string, teamSlug: string) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    // Get the change we're verifying didn't propagate
    // Find who made the isolated change
    for (const [changerName, change] of isolatedChanges.entries()) {
      if (changerName !== userName) {
        // Verify this user does NOT have the change
        const hasChange = await session.page.evaluate(
          (searchTitle) => {
            if (!window.ydoc) return false;
            const entitiesMap = window.ydoc.getMap('entities');
            for (const [, entity] of entitiesMap.entries()) {
              const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
              if (entityData?.title === searchTitle) return true;
            }
            return false;
          },
          change.title
        );
        
        expect(hasChange).toBe(false);
        return;
      }
    }
    
    throw new Error('No isolated change found to verify. Make sure a change was made before this step.');
  }
);
```

---

## Fix 10: Y.js Connection State Check (Minor)

### Problem
`common.steps.ts:52-58` only checks `window.ydoc` exists.

### Solution
Add step variant that also checks provider connection.

**File: `e2e/steps/common.steps.ts`** - Add better verification:
```typescript
Then('Y.js should be initialized', async ({ page }) => {
  const state = await page.evaluate(() => {
    if (typeof window.ydoc === 'undefined') {
      return { ready: false, reason: 'ydoc undefined' };
    }
    
    // Check if we have any data (at minimum, entities map should exist)
    const entitiesMap = window.ydoc.getMap('entities');
    const hasEntitiesMap = entitiesMap !== undefined;
    
    return { 
      ready: hasEntitiesMap,
      reason: hasEntitiesMap ? 'ok' : 'entities map missing'
    };
  });
  
  expect(state.ready).toBe(true);
});

Then('Y.js should be connected to the server', async ({ page }) => {
  const isConnected = await page.evaluate(() => {
    // Check for HocuspocusProvider connection
    // The app should expose connection state on window
    if (typeof window.yjsProvider !== 'undefined') {
      return window.yjsProvider.synced === true;
    }
    
    // Fallback: check if we have synced entities
    if (typeof window.ydoc !== 'undefined') {
      const entityIds = window.ydoc.getArray('entityIds');
      return entityIds.length > 0;
    }
    
    return false;
  });
  
  expect(isConnected).toBe(true);
});
```

**Note:** For this to work fully, the app should expose `window.yjsProvider` for test inspection. Add to `src/yjs/ydoc.js`:
```javascript
// Expose provider for testing
if (typeof window !== 'undefined') {
  window.yjsProvider = provider;
}
```

---

## Implementation Priority

| Priority | Fix | Impact | Effort |
|----------|-----|--------|--------|
| 1 | Fix 2: Detail panel content | Critical - False positives | Low |
| 2 | Fix 3: Multiple drags cumulative | Critical - False positives | Medium |
| 3 | Fix 1: Console errors | Critical - No-op test | Low |
| 4 | Fix 5: Position change tracking | Moderate - Weak assertion | Medium |
| 5 | Fix 4: Title change verification | Moderate - Wrong parameter used | Medium |
| 6 | Fix 7: Server health check | Moderate - Silent failures | Low |
| 7 | Fix 6: Reconnection sync | Moderate - Weak assertion | Medium |
| 8 | Fix 8: State cleanup | Minor - Cross-test issues | Low |
| 9 | Fix 9: Team isolation | Minor - Skipped test | Low |
| 10 | Fix 10: Connection state | Minor - Incomplete check | Low |

---

## Files to Modify

1. `my-react-flow-app/e2e/steps/common.steps.ts` - Fixes 1, 10
2. `my-react-flow-app/e2e/steps/graph.steps.ts` - Fixes 2, 3, 8
3. `my-react-flow-app/e2e/steps/collaboration.steps.ts` - Fixes 4, 5, 6, 7, 9
4. `my-react-flow-app/e2e/features/graph-rendering.feature` - Fix 2
5. `my-react-flow-app/e2e/features/node-dragging.feature` - Fix 3
6. `my-react-flow-app/e2e/features/collaboration.feature` - Fix 6
7. `my-react-flow-app/e2e/fixtures/test.ts` - Fixes 1, 8 (optional)
8. `my-react-flow-app/src/yjs/ydoc.js` - Fix 10 (optional provider exposure)
