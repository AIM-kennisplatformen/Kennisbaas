# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Build & Development Commands

```bash
npm run dev      # Start dev server (http://localhost:5173)
npm run build    # Production build
npm run preview  # Preview production build
npm run lint     # ESLint check
```

**Prerequisites:** Node.js >= 20.19.0

## Architecture Overview

This is a **React Flow-based Knowledge Graph visualization app** that uses TypeDB as a backend. The architecture separates visualization (React Flow) from layout computation (headless Cytoscape.js).

### State Management (Jotai)

Entity state is managed via Jotai atoms in `src/store/knowledgeGraphAtoms.js`:

- **`entityAtomFamily(id)`** - Per-entity atoms for fine-grained updates. Editing entity #5 only re-renders components subscribed to that entity.
- **`entityIdsAtom`** - Array of IDs, only changes when entities are added/removed
- **`allEntitiesAtom`** - Derived atom reconstructing full array (use sparingly)
- **`unfinishedNodesAtom`** - Derived atom with validation issues for TodoDrawer

**Entity updates:**
```javascript
const [entity, setEntity] = useAtom(entityAtomFamily(parseInt(nodeId)));
setEntity(prev => ({ ...prev, fieldName: newValue }));
```

### Core Data Flow

1. **JotaiInitializer** (App.jsx) - Hydrates atoms on app load
2. **App.jsx** - Orchestrates graph state (nodes/edges), selection, and React Flow integration
3. **useFlowAnimation** hook - Handles animated layout transitions via requestAnimationFrame
4. **Cytoscape (headless)** - Computes layouts without DOM rendering, positions fed to React Flow

### Key Patterns

- **Headless Layout Computation:** Cytoscape.js runs in `utils/cytoscapeLayout.js` purely for position math. React Flow handles all DOM rendering.
- **Fine-grained Reactivity:** CustomNode subscribes to its own entity atom, DetailPanel to the selected entity. No global re-renders on single entity updates.
- **Animation System:** `useFlowAnimation.js` interpolates positions with cubic ease-out, terminates at <0.5px movement for snap effect.
- **Node Scaling:** CSS transforms (`scale(1.3)`) for selected nodes, NOT dimension changes. Maintains handle accuracy.
- **Wiki Links:** `MarkdownEditor.jsx` (Lexical) parses `[[WikiLinks]]` which trigger graph selection in App.jsx.
- **Distance Highlighting:** BFS algorithm (`graphTraversal.js`) calculates degrees of separation for visual styling.

### Layout Algorithms

Available in `utils/cytoscapeLayout.js`:
- **fCoSE** (default) - Force-directed with collision detection
- **Cola** - Constraint-based force simulation
- **AVSDF** - Circular arrangement

## Project Structure

```
src/
├── App.jsx                       # Main orchestrator
├── database.js                   # TypeDB HTTP driver singleton
├── store/
│   └── knowledgeGraphAtoms.js    # Jotai atoms for entity state
├── components/
│   ├── CustomNode.jsx            # Scalable node with drag handles (subscribes to own entity)
│   ├── DetailPanel.jsx           # Slide-out wiki viewer (subscribes to selected entity)
│   ├── MarkdownEditor.jsx        # Lexical editor with WikiLink support
│   ├── TodoDrawer.jsx            # Incomplete nodes tracker
│   └── ui/                       # shadcn/ui components (Radix-based)
├── hooks/
│   ├── useFlowAnimation.js       # Animation loop & layout transitions
│   └── useUnfinishedNodes.js     # Uses unfinishedNodesAtom
├── utils/
│   ├── cytoscapeLayout.js        # Layout algorithm adapters
│   ├── graphTraversal.js         # BFS for node distance calculation
│   ├── entitySchema.js           # Entity type definitions
│   └── nodeValidation.js         # Required field validation
├── nodes/
│   └── WikiLinkNode.js           # Lexical custom node
├── plugins/
│   └── WikiLinkColorPlugin.js    # Lexical plugin
└── transformers/
    └── WikiLinkTransformer.js    # Lexical markdown transformer
```

## Tech Stack

- **React 19.1** + **Vite 7.1**
- **Jotai** (state management with fine-grained reactivity)
- **@xyflow/react 12.8** (React Flow)
- **Cytoscape.js 3.33** (headless) + fcose/cola/avsdf extensions
- **Lexical 0.45** (rich text editor; collaborative wiki via experimental Yjs Collab V2 API, kept in lockstep with `hocuspocus-server`)
- **Tailwind CSS 4.1** (via Vite plugin)
- **Radix UI** (via shadcn/ui components)
- **TypeDB Driver HTTP 3.5**

## Path Alias

`@/` resolves to `src/` (configured in `vite.config.js`)

## Important Implementation Details

- **Edge routing:** `getEdgeHandles()` in App.jsx calculates optimal handle pairs based on shortest distance between scaled node boundaries
- **Viewport calculation:** `calculateViewportForSelection()` computes bounding box of selected node + neighbors for auto-panning

---

## ⚠️ MANDATORY: Test-First Development (BDD-E2E)

> **THIS IS NON-NEGOTIABLE.** Before writing ANY feature code, you MUST first write a failing BDD E2E test that describes the expected behavior. No exceptions. No "I'll add tests later." Tests come FIRST.

### The Iron Rule

```
1. Write the Gherkin scenario (feature file)
2. Write step definitions (if new steps needed)
3. Run test → Watch it FAIL (red)
4. Write the minimum code to make it pass (green)
5. Refactor if needed
6. Commit
```

**Violating this rule produces technical debt that compounds exponentially. The test suite is the specification. The specification comes before the implementation.**

### E2E Test Commands

```bash
npm run test:e2e          # Run all BDD tests (headless)
npm run test:e2e:headed   # Run with visible browser (debugging)
npm run test:e2e:demo     # Run with 500ms slow-mo for demos
npm run test:e2e:ui       # Playwright UI mode (interactive)
npm run test:e2e:debug    # Step-through debugger
npm run test:e2e:smoke    # Run only @smoke-tagged scenarios
```

### E2E Test Structure

```
e2e/
├── features/              # Gherkin .feature files (scenarios)
│   ├── graph-rendering.feature
│   ├── node-dragging.feature
│   └── entity-editing.feature
├── steps/                 # Step definitions (Given/When/Then)
│   ├── common.steps.ts    # Navigation, loading states
│   ├── graph.steps.ts     # React Flow interactions
│   └── entity.steps.ts    # Y.js state assertions
├── fixtures/              # Playwright fixtures
│   ├── test.ts            # Custom test with createBdd()
│   └── graph-page.ts      # Page object (dragNode, getYjsEntity)
├── support/               # Utilities
│   ├── yjs-helpers.ts     # Y.js state verification
│   └── react-flow-helpers.ts
└── .features-gen/         # Auto-generated (gitignored)
```

### Writing a New Feature Test

1. **Create/extend a `.feature` file:**
```gherkin
# e2e/features/my-feature.feature
Feature: My New Feature

  Scenario: User can do the thing
    Given I am on the knowledge graph
    And the graph has loaded
    When I perform the action
    Then I should see the expected result
```

2. **Add step definitions if needed** in `e2e/steps/`:
```typescript
// e2e/steps/my-feature.steps.ts
import { Given, When, Then } from '../fixtures/test';

When('I perform the action', async ({ graphPage }) => {
  await graphPage.page.click('[data-testid="action-button"]');
});

Then('I should see the expected result', async ({ graphPage }) => {
  await expect(graphPage.page.locator('.result')).toBeVisible();
});
```

3. **Run tests:**
```bash
npm run test:e2e:headed  # Watch it fail, then implement
```

### Debugging Protocol: The 4-Strike Rule

When tests fail, you MUST continue debugging until:
- ✅ **All E2E tests pass**, OR
- ❌ **4 consecutive test runs have failed**

If 4 runs fail, you MUST stop and produce a **Bug Report** with:

```markdown
## Bug Report: [Test Name]

### Failing Test
- Feature: `e2e/features/xxx.feature`
- Scenario: "Scenario name here"
- Failing step: `Then I should see...`

### Error Message
<paste exact error>

### Attempted Fixes (4 runs)
1. **Run 1:** Tried X → Result: still failed because Y
2. **Run 2:** Tried A → Result: different error B
3. **Run 3:** Tried C → Result: partial progress, now fails at D
4. **Run 4:** Tried E → Result: same as run 3

### Findings
- The component does X when it should do Y
- State updates correctly but DOM doesn't reflect it
- Timing issue suspected: element appears after assertion

### Hypotheses
1. Race condition between Y.js sync and React render
2. Missing `await` on async operation in step definition
3. Selector is too brittle, element structure changed

### Recommended Next Steps
- Add explicit wait for Y.js sync before assertion
- Investigate React Flow's internal update cycle
```

**Do NOT silently give up on failing tests. Document everything.**

### Y.js State Verification

Tests can directly inspect Y.js state via `window.ydoc`:

```typescript
// In step definition
const entity = await graphPage.getYjsEntity('1');
expect(entity.title).toBe('Expected Title');

// Or use helpers
import { expectPositionChanged } from '../support/yjs-helpers';
await expectPositionChanged(page, entityId, originalPosition);
```

### Critical: React Flow Drag Testing

Standard Playwright `dragTo()` does NOT work with React Flow. Use the custom `dragNode()` method which uses `page.mouse` API:

```typescript
// ✅ Correct - uses page.mouse with steps
await graphPage.dragNode(nodeLocator, 100, 50);

// ❌ Wrong - won't trigger onNodeDragStop
await nodeLocator.dragTo(targetLocator);
```
