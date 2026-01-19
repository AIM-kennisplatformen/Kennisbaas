# Continuation Prompt: Phase 1 Implementation + E2E Testing Setup

## Project Context

This is a **React Flow-based Knowledge Graph application** with collaborative 
 features being implemented in phases. The app uses:
- **Jotai** for state management (fine-grained `entityAtomFamily` atoms)
- **Y.js** for CRDT-based real-time sync (added in Phase 0)
- **Lexical** for rich text wiki editing
- **@xyflow/react** (React Flow) for graph visualization

## What Was Completed: Phase 0 (Local Y.js Integration)

Phase 0 established the Y.js ↔ Jotai binding architecture **without any server**. Key files created:

| File | Purpose |
|------|---------|
| `src/yjs/ydoc.js` | Y.Doc singleton with `entitiesMap`, `entityIdsArray`, `edgesMap` |
| `src/contexts/YjsContext.js` | React context + `useYjs()` hook for child components |
| `src/hooks/useGraphYjsBinding.js` | Bidirectional sync between Y.js and Jotai atoms |
| `src/main.jsx` | Exports `jotaiStore` for Y.js observer access outside React |

**Data flow established:**
```
User Edit → useYjs().updateEntityField() → Y.js entitiesMap.set()
         → Y.js observer fires → jotaiStore.set(entityAtomFamily(id))
         → React re-renders
```

### Phase 0 Test Results

| Test | Status | Method |
|------|--------|--------|
| App starts, graph renders | ✅ | Playwright navigation |
| Edit entity field syncs to Y.js | ✅ | Playwright: fill input, evaluate `window.ydoc` |
| Console inspection (`window.ydoc`) | ✅ | Playwright evaluate |
| Drag node position syncs to Y.js | ⚠️ | **Required workaround** (see below) |

---

## Problem: Testing Drag-and-Drop with React Flow

### The Issue

Playwright's `dragTo()` method uses **synthetic DOM events** (`mousedown`, `mousemove`, `mouseup`). React Flow's internal drag system doesn't recognize these as real drags, so **`onNodeDragStop` never fires**.

```javascript
// This moves the node visually but doesn't trigger React Flow's callback
await page.getByTestId('rf__node-1').dragTo(page.getByTestId('rf__node-2'));
// Result: Node moves on screen, but onNodeDragStop is NOT called
```

The Y.js binding code is correct—we verified this by calling the position update directly via browser console, which worked. The problem is purely with Playwright's event simulation.

### Recommended Solution: Low-Level Mouse API

Use Playwright's `page.mouse` API with the `steps` parameter to generate intermediate `mousemove` events that React Flow can track:

```javascript
// Realistic drag simulation that triggers React Flow callbacks
const node = page.locator('[data-testid="rf__node-1"]');
const box = await node.boundingBox();

await page.mouse.move(box.x + box.width/2, box.y + box.height/2);
await page.mouse.down();
await page.mouse.move(box.x + 200, box.y + 100, { steps: 10 }); // Gradual movement
await page.mouse.up();
```

The `steps: 10` parameter is key—it dispatches multiple `mousemove` events over the path, which React Flow's drag tracking requires.

---

## Plan: BDD-Style E2E Testing with playwright-bdd

### Why playwright-bdd?

1. **Pure Gherkin feature files** — No JavaScript in `.feature` files (unlike CodeceptJS)
2. **Native Playwright execution** — Compiles Gherkin to Playwright tests, retaining all runner features:
   - Parallel execution & sharding
   - Trace viewer, screenshots, video
   - Multiple browser contexts (for collaborative testing)
3. **Clean separation** — Business scenarios in Gherkin, automation logic in TypeScript step definitions

### Proposed Test Structure

```
e2e/
├── features/
│   ├── collaboration.feature    # Multi-user scenarios
│   ├── graph-editing.feature    # Node/edge CRUD
│   └── wiki-editing.feature     # Lexical editor tests
├── steps/
│   ├── collaboration.steps.ts
│   ├── graph.steps.ts
│   └── common.steps.ts          # Shared Given steps
├── fixtures/
│   └── test.ts                  # Custom Playwright fixtures
└── playwright.config.ts
```

### Example Feature File

```gherkin
# e2e/features/collaboration.feature
Feature: Real-time Collaboration

  Background:
    Given "Alice" is connected to the "alpha" team room
    And "Bob" is connected to the "alpha" team room

  Scenario: Entity edits sync between users
    When "Alice" selects the node "Luna Rivers"
    And "Alice" changes the birth year to "1985"
    Then "Bob" should see birth year "1985" for "Luna Rivers" within 2 seconds

  Scenario: Node drag position syncs between users
    When "Alice" drags node "Luna Rivers" by 200 pixels right
    Then "Bob" should see "Luna Rivers" at the new position within 2 seconds
```

### Example Step Definition

```typescript
// e2e/steps/collaboration.steps.ts
import { createBdd } from 'playwright-bdd';
import { test } from '../fixtures/test';

const { Given, When, Then } = createBdd(test);

// Uses Playwright's multi-context for true concurrent sessions
Given('"{string}" is connected to the "{string}" team room', async ({ browser }, userName, teamSlug) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`/team/${teamSlug}`);
  await page.waitForFunction(() => window.ydoc?.getMap('entities').size > 0);
  // Store page in test context for later steps
});

When('"{string}" drags node "{string}" by {int} pixels right', async ({ pages }, user, nodeName, pixels) => {
  const page = pages[user];
  const node = page.locator(`[data-testid="rf__node-${nodeName}"]`);
  const box = await node.boundingBox();

  // Low-level mouse API for React Flow compatibility
  await page.mouse.move(box.x + box.width/2, box.y + box.height/2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width/2 + pixels, box.y + box.height/2, { steps: 10 });
  await page.mouse.up();
});
```

---

## Next Steps for This Session

1. **Implement Phase 1**: Add Hocuspocus server for WebSocket-based Y.js sync
2. **Set up playwright-bdd**: Install and configure for the project
3. **Write E2E tests**: Cover collaboration scenarios with multi-browser contexts
4. **Verify drag-and-drop**: Confirm `page.mouse` approach works with React Flow

## Key Files to Reference

- Implementation plan: `plans/collaborative-editing-implementation-plan-v2.md`
- Y.js singleton: `src/yjs/ydoc.js`
- Y.js binding hook: `src/hooks/useGraphYjsBinding.js`
- Main app: `src/App.jsx` (see `YjsInitializer` component)
- Jotai atoms: `src/store/knowledgeGraphAtoms.js`
