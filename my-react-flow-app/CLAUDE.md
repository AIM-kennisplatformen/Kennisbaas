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

This is a **Knowledge Graph editor** that uses TypeDB as a backend. The graph is drawn by **AntV G6** (`src/graph/`), layouts are computed by headless Cytoscape.js, and React state stays the model: G6 renders `App.jsx`'s controlled `nodes`/`edges` and never owns them. Y.js is the shared truth underneath.

### Graph canvas (`src/graph/`)

Contract: [`plans/g6-port-contract.md`](../plans/g6-port-contract.md).

- **`GraphCanvas.jsx`** takes React Flow-style props (`nodes`, `edges`, `nodeTypes`, `onNodesChange`, `onConnect`, `onBeforeDelete`, `onMove`, `minZoom`, `translateExtent`, …) and drives one G6 `Graph`. It emits React Flow-shaped change arrays (`position`, `select`, `dimensions`, `remove`), which `utils/flowNodeChanges.js` applies.
- **Node cards stay React DOM.** Each G6 `html` node hosts a `<div data-graph-node data-id>`; the card is rendered into it with `createPortal`, so cards keep every app context (Jotai, Y.js, Router). Do not use `@antv/g6-extension-react`: it mounts a separate React root per node.
- **Edges, edge labels and the viewport are canvas**, with no DOM. Gestures (marquee, pan, zoom, drag, Delete) are DOM listeners in `canvasController.js`; G6 behaviours are off.
- **`useGraphApi()`** (`graphApi.js`, `GraphApiContext.jsx`) gives the viewport and coordinate helpers (`getViewport`, `setViewport`, `fitView`, `screenToFlowPosition`, `getNodes`, `updateNodeInternals`, …). `GraphApiProvider` wraps each room above `NodeMeasurementProvider`.
- **Coordinates:** `node.position` is the card's top-left in flow coordinates, and `screen = flow * zoom + {x, y}`. G6 positions nodes by their centre; only `src/graph/` converts.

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

1. **YjsInitializer** (App.jsx) - Connects the Y.js room and binds it to the Jotai atoms (`useGraphYjsBinding`)
2. **FlowContent** (App.jsx) - Projects entities into controlled `nodes`/`edges`, owns selection and the CCN, applies canvas changes and writes them back to Y.js
3. **GraphCanvas** (`src/graph/`) - Renders `nodes`/`edges` with G6 and reports gestures as change arrays
4. **useFlowAnimation** hook - Handles animated layout transitions via requestAnimationFrame
5. **Cytoscape (headless)** - Computes layouts without DOM rendering; positions are fed into `nodes`

### Key Patterns

- **Headless Layout Computation:** Cytoscape.js runs in `utils/cytoscapeLayout.js` purely for position math. G6 renders.
- **Graph projection:** `utils/graphProjection.js` owns one cache per canvas/document. Unchanged nodes and data retain their references. Source-coordinate changes update only their records, preserving unrelated local drags, measured dimensions and subtitle freshness.
- **Topology and geometry:** Distances depend on membership, endpoints and the CCN, not coordinates. Geometry-only updates choose handles only for incident edges; unchanged handles retain the rendered-edge array. `useGraphBounds` maintains exact measured extrema and selection count with `graphGeometryIndex`, rather than scanning every footprint during pointer movement.
- **Card subscriptions:** CustomNode reads its entity atom and `useEntityFieldMutation`, not the broad collaboration context. Supply both contexts through `YjsProvider`. Save receipts and awareness must not rerender every card; editing/grace or identity changes still replace the guarded mutation operation. DetailPanel retains entity/wiki-link subscriptions but does not receive new props for unrelated local movement.
- **Offscreen dimensions:** Keep viewport culling disabled until offscreen subtitle edits can refresh dimensions, handles and freshness without mounting the card. Stored measurements alone became stale in the Phase 3 trial.
- **Animation System:** `useFlowAnimation.js` interpolates positions with cubic ease-out, terminates at <0.5px movement for snap effect.
- **Node Scaling:** CSS transforms (`scale(1.3)`) on the CCN's card body, NOT dimension changes. The measured size (`offsetWidth`/`offsetHeight`) excludes the transform.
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
├── graph/
│   ├── GraphCanvas.jsx           # G6 canvas with React Flow-style props; cards via createPortal
│   ├── canvasController.js       # Gestures, selection, drag, delete, viewport, measurement
│   ├── syncGraphData.js          # Pure props → G6 data diff and edge styling
│   ├── graphApi.js               # useGraphApi() object (viewport, coordinates, model access)
│   ├── GraphApiContext.jsx       # GraphApiProvider / useGraphApi
│   └── connection/               # Drag-from-handle edge creation (ConnectionLayer)
├── components/
│   ├── CustomNode.jsx            # Scalable node card with connection handles (subscribes to own entity)
│   ├── DetailPanel.jsx           # Slide-out wiki viewer (subscribes to selected entity)
│   ├── MarkdownEditor.jsx        # Lexical editor with WikiLink support
│   ├── TodoDrawer.jsx            # Incomplete nodes tracker
│   └── ui/                       # shadcn/ui components (Radix-based)
├── hooks/
│   ├── useFlowAnimation.js       # Animation loop & layout transitions
│   └── useUnfinishedNodes.js     # Uses unfinishedNodesAtom
├── utils/
│   ├── graphProjection.js        # Entities/relations → controlled nodes/edges
│   ├── flowNodeChanges.js        # Applies the canvas's change arrays to nodes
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
- **@antv/g6 5.1** (graph canvas; node cards stay React DOM)
- **Cytoscape.js 3.33** (headless) + fcose/cola/avsdf extensions
- **Lexical 0.45** (rich text editor; collaborative wiki via experimental Yjs Collab V2 API, kept in lockstep with `hocuspocus-server`)
- **Tailwind CSS 4.1** (via Vite plugin)
- **Radix UI** (via shadcn/ui components)
- **TypeDB Driver HTTP 3.5**

## Path Alias

`@/` resolves to `src/` (configured in `vite.config.js`)

## Important Implementation Details

- **Edge routing:** G6 draws straight edges anchored on each card's rectangle boundary. `getEdgeHandles()` in `utils/graphProjection.js` still chooses `sourceHandle`/`targetHandle` per edge (and re-chooses them for incident edges on geometry changes), but the canvas ignores both fields (`src/graph/syncGraphData.js`), so that work is now unused. The handles on the cards only start drag-to-connect.
- **Viewport calculation:** `calculateViewportForSelection()` computes bounding box of selected node + neighbors for auto-panning

---

## Mandatory: Test-first at the lowest proving layer

Write the failing executable contract before production code. Choose the lowest
layer that proves the observable behavior; an E2E test is not the default.

1. Write or update the owning test and run it red.
2. Implement the minimum production change.
3. Run the owning lane green.
4. Refactor without weakening the assertion.

Each behavior has exactly one owning runner:

| Contract | Owner | Format |
| --- | --- | --- |
| Technical unit, boundary matrix, pure transformation | pytest or Vitest `unit` | Native test |
| Business-readable backend/API behavior | pytest-bdd | Executable Gherkin |
| Business-readable deterministic browser/component behavior | Vitest `component` | Executable Gherkin |
| Cross-service transport, persistence, or multi-client behavior | Playwright | Executable Gherkin |

Gherkin is mandatory for business-readable behavior at every layer. Native
pytest/Vitest owns technical units and data matrices. Do not copy a scenario
between runners during migration: land and pass the new owner, then delete the
old owner in the same change.

### Test commands

```bash
npm run test:unit       # Node Vitest project
npm run test:component  # Chromium Vitest Browser Mode project
npm run test:e2e        # Full-stack Playwright BDD
```

### E2E test structure

```text
e2e/
├── features/      # Gherkin owned by Playwright
├── steps/         # Playwright-BDD bindings
├── fixtures/      # Custom fixtures and GraphPage
├── support/       # Y.js, API, and graph canvas helpers
└── .features-gen/ # Generated and ignored
```

Tests must fail closed: assert authoritative state, exact stable identities, and
real user-visible actions. A wait that times out is a failure; do not swallow it
or accept stale local state.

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

### Critical: graph canvas (G6) pointer testing

The graph is drawn by AntV G6 (`src/graph/GraphCanvas.jsx`). Node cards are
DOM (`[data-graph-node][data-id="…"]`). Edges, edge labels and the viewport
live on a `<canvas>` and have **no DOM**. Tests read them from two globals that
`GraphCanvas` exposes:

- `window.__graphApi`: `getViewport()`, `getNode(id)`,
  `screenToFlowPosition()`, `getEdgeLabelScreenPosition(edgeId)`.
- `window.__graph`: the G6 instance; `getEdgeData()` for rendered edges.

Use the helpers in `e2e/support/graph-helpers.ts` instead of calling the
globals directly. See `e2e/README.md` for the selector table.

Do not use Playwright's `dragTo()` on the graph. G6's drag behaviours are driven
by `pointermove` events, and `dragTo()` sends a single move to the target's
centre. Use the `GraphPage` methods, which drive `page.mouse` with steps:

```typescript
// ✅ Correct - page.mouse with intermediate steps
await graphPage.dragNode(nodeLocator, 100, 50);
await graphPage.clickEmptyCanvas();          // avoids cards, edges and labels

// ❌ Wrong - one pointermove to the target's centre, not an offset drag
await nodeLocator.dragTo(targetLocator);
// ❌ Wrong - a raw coordinate may land on an edge drawn on the canvas
await page.mouse.click(x, y);
```

A plain left-drag on empty canvas draws a selection marquee. Pan with a
middle-button drag or the wheel, and zoom with Ctrl + wheel.
