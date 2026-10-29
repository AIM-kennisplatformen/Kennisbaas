# Notes — agent E1 (app integration)

Scope: `src/App.jsx`, `src/App.css`, `src/main.jsx`, `my-react-flow-app/CLAUDE.md`
(architecture sections + E2E structure line), `AGENTS.md` (frontend row + rebuild
symptom), React Flow wording in `e2e/features/zoom-bounds.feature` and
`e2e/features/selection-model-collaboration.feature`. Nothing committed.
`src/index.css` needed no change.

## What changed in App.jsx

- `ReactFlow`/`ReactFlowProvider`/`SelectionMode`/`useReactFlow` and both
  `@xyflow/react/dist/style.css` imports (App.jsx, main.jsx) are gone.
  `GraphCanvas` comes from `./graph/GraphCanvas`, which imports its own
  `graphCanvas.css`; `GraphApiProvider`/`useGraphApi` from
  `./graph/GraphApiContext`.
- `<GraphApiProvider>` replaces the provider and sits above
  `NodeMeasurementProvider` (notes-b item 3). `useGraphApi()` is destructured
  like `useReactFlow()` was, plus `getEdges` (see the delete decision).
- `<GraphCanvas>` keeps every handler prop, `nodes`, `edges`, `nodeTypes`,
  `fitView`, `minZoom`, `translateExtent`, `onMove`, and adds
  `className="graph-canvas--editor"`. Dropped: `zoomOnDoubleClick`,
  `selectNodesOnDrag`, `selectionOnDrag`, `panOnDrag`, `panOnScroll`,
  `panActivationKeyCode`, `selectionMode`, `multiSelectionKeyCode`,
  `selectionKeyCode`, `attributionPosition`, `proOptions`, and the constants
  `FLOW_PRO_OPTIONS`, `FLOW_PAN_BUTTONS`. The Miro-style comment now describes
  the built-in defaults.
- `.react-flow__node` hit-tests → `[data-graph-node]` (pointerdown tracker and
  both `onConnectEnd` checks). `data-id` is unchanged.
- Renames (internal only, no test references them): `reactFlowContainerRef` →
  `graphContainerRef`, `FLOW_NODE_TYPES` → `GRAPH_NODE_TYPES`. The container
  keeps `flex: 1; position: relative`; `.graph-canvas` fills it.
- `window.__layoutMetrics`, `__lastDragUpdate`, `__lastConnectEnd`,
  `__zoomMetrics` code is unchanged (`window.ydoc` is not set in App.jsx).
- Comments that named React Flow as the actor now name GraphCanvas.

## Decisions

1. **Backspace/Delete on a selected edge deletes it, without confirmation.**
   - `onBeforeDelete` already returns `true` when `nodes` is empty, so the
     canvas removes the edge and `onEdgesChange` persists it through
     `deleteEdge`. I verified the parity claim: the edge context menu's
     "Delete" (`handleContextDeleteEdge` → `CMD_EDGE_DELETE` →
     `ctx.yjs.deleteEdge`) has no confirmation either. The #32 dialog guards
     concepts and their wikis; a relation is cheap to recreate.
   - **Bug this would have caused, now fixed:** App's own window `keydown`
     fallback (#18 AC-2: Backspace with nothing selected deletes the CCN)
     only checked `getNodes().some(selected)`. With an edge selected and a
     concept focused, Backspace would delete the edge *and then* open "delete
     concept?" for the CCN (or delete it silently with "don't ask again").
   - Fix, two parts:
     - `onEdgesChange` mirrors `select` changes into `selectedEdgeIdsRef`
       (and drops ids on `remove`).
     - The fallback reads "is anything selected on the canvas?" in a
       **window capture-phase** listener. The canvas deletes from a
       `document` listener that runs before App's `window` bubble listener,
       and for a trusted key event the browser runs microtasks between
       listeners: by the time App's bubble listener runs, an unconfirmed
       deletion (edge-only, or nodes with "don't ask again") may already have
       removed the selection it tests. The capture snapshot is taken before
       any canvas listener. The edge count ignores ids that are no longer in
       `getEdges()` (the controller drops the selection of a remotely deleted
       edge without an `onEdgesChange`).
2. **Pane double-click check kept, fail-closed:**
   `event.target?.dataset?.testid !== 'graph-pane'` → return. GraphCanvas
   already calls `onDoubleClick` only for empty canvas with the G6 `<canvas>`
   as target (contract §3, `onRootDoubleClick`), so it is redundant today. It
   stays because the handler creates a persisted concept.
   - Side effect: React Flow called `onDoubleClick` for every double click, so
     App's handler also closed the context menu on a node double-click. It now
     runs only on empty canvas. Nothing is lost: `GraphContextMenu` closes
     itself on any outside `mousedown`/`click`.
3. **Connection cancel (notes-b item 1).** `onConnectEnd(event,
   connectionState)` returns early on `connectionState?.cancelled`, after
   resetting `connectingNodeIdRef`/`connectionMadeRef`. The return is
   **before** the `__lastConnectEnd` bookkeeping: a cancel is not a drop and an
   Escape `KeyboardEvent` has no coordinates. The e2e only reads
   `__lastConnectEnd` after a real drop (`graph-page.ts` deletes it first,
   `connectable-handles.steps.ts` polls it).
4. **App.css.**
   - Removed `.react-flow__renderer`, `.react-flow__node.selected`,
     `.react-flow` (`--xy-node-boxshadow-selected`), the `.react-flow__pane`
     cursor rules, `.react-flow__nodesselection-rect`,
     `.react-flow__edge-path`/`.react-flow__edge-text` transitions and
     `.edge-label-hidden …` (dead, notes-b item 4; no code adds the class).
   - The static dot pattern moved to `.graph-canvas--editor`, the editor's
     canvas only. The public view draws its own viewport-following dots
     through `background`. On `.graph-canvas` it would double them there.
     G6 sets no background and its canvases stay transparent, so the root's
     CSS background shows through (F's pixel check reads canvas pixels only).
   - **`z-index: 0` on `.graph-canvas--editor`.** React Flow's root had
     `zIndex: 0` inline (`wrapperStyle` in `@xyflow/react`), so nothing inside
     it could paint over App's overlays. `.graph-canvas` has no z-index, so it
     forms no stacking context. The connection preview (`z-index: 1001`) would
     then paint over DetailPanel (z-10/20), TodoDrawer and FloatingButtonBar
     (z-40/50), which come before it in the DOM.
   - The React Flow stylesheet had no rules outside `.react-flow…` (checked
     with a selector dump), so removing it affects nothing else.
5. **Feature wording.**
   - `zoom-bounds.feature` description: "the canvas's normal default of 0.5".
     Scenario renamed to "A large graph can zoom out below the default minimum
     zoom of 0.5". Same meaning; no step phrase changed.
   - `selection-model-collaboration.feature` comment: "the editor's local
     `node.selected` state".
   - `npx bddgen` exits 0.

## Docs

- `my-react-flow-app/CLAUDE.md`:
  - The architecture overview has a new "Graph canvas (`src/graph/`)"
    subsection.
  - Core Data Flow: the stale `JotaiInitializer` → `YjsInitializer` /
    `FlowContent` / `GraphCanvas`.
  - Key Patterns, Project Structure (`graph/`, `graphProjection.js`,
    `flowNodeChanges.js`) and Tech Stack (`@antv/g6 5.1`) are updated.
  - Edge routing now says honestly that `getEdgeHandles()` still runs but its
    output is ignored by the canvas.
  - The E2E `support/` line is updated. F's pointer-testing section is
    untouched.
- `AGENTS.md`:
  - The frontend row says "AntV G6 graph canvas with React DOM node cards".
  - The rebuild symptom is now "`[data-testid="graph-canvas"]` never appears or
    never reaches `data-graph-ready="true"`".

## Open items for others

- **Escape does not clear edge selection.**
  - App's Escape (`deselectAllNodes`) and the context menu's "Deselect N
    concepts" only clear `node.selected`. The edge halo lives in the
    controller, and App has no way to clear it.
  - After Escape, Backspace therefore deletes the still-haloed edge instead of
    offering to delete the focused concept (#18 AC-2's "Escape-deselect, then
    Backspace").
  - Suggested fix (agent A): an api method such as `deselectEdges()` (emitting
    `onEdgesChange` select:false), which App's `deselectAllNodes` would call.
    Alternatively, honour `edge.selected === false` from props.
- **`.graph-canvas { z-index: 0 }`** belongs in `graphCanvas.css` (agent A),
  so the public view is isolated too. I set it on the editor class only,
  because I do not own that file.
- **`getEdgeHandles()` in `graphProjection.js`** still re-picks handles on
  every geometry change and allocates new edge arrays when a pick flips. The
  canvas ignores them, so this is wasted work and a later clean-up candidate
  (its unit tests would change with it).
- **Lost visual detail.** Edge stroke and label colours used to fade over
  300 ms (CSS transitions on SVG). Canvas edges change instantly.
- **`isDragStarting` in `onNodesChange`** no longer fires (notes-a item 2).
  It is harmless and left in place.
- **No owning test for the edge-Backspace behaviour in App.** The component
  lane mounts the `GraphWorkspace` harness, not App, and I may not touch
  `tests/**` or `e2e/steps/**`. Proposed Playwright scenario (real G6 edge
  hit-testing plus persistence), for whoever owns `node-deletion.feature`:

  ```gherkin
  Scenario: Backspace on a selected relation deletes only that relation
    Given a concept is focused in the wiki panel
    When I click one of its relations on the canvas and press Backspace
    Then that relation should be removed from the shared document
    And no delete confirmation should be shown
    And the focused concept should still exist
  ```
- **Dev container.** `package.json` gained `@antv/g6`, so the `frontend` image
  must be rebuilt (`docker compose up --build -d frontend`) before any e2e run
  against the dev server. Otherwise you get exactly the AGENTS.md symptom.

## Verification

```bash
cd my-react-flow-app
npx eslint src/App.jsx src/main.jsx                       # clean (exit 0)
npx vite build --outDir <scratchpad>/dist --emptyOutDir   # ✓ built (3881 modules)
grep -rn "xyflow\|react-flow" src/App.jsx src/main.jsx src/App.css src/index.css   # empty
grep -n "react-flow\|xyflow\|ReactFlow\|useReactFlow" src/App.jsx src/main.jsx src/App.css src/index.css  # empty
npx bddgen                                                # exit 0
```

Not run: the component, e2e and docker lanes. Chromium cannot launch in the
agent sandbox. The integration has therefore not been exercised in a browser.
