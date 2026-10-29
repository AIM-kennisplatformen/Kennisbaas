# Notes — agent A (canvas core)

Scope: contract §1–§4, the host part of §5, and §6–§8. Nothing is committed.
No file I own imports `@xyflow/react`.

## Files

| File | What it is |
| --- | --- |
| `src/graph/GraphCanvas.jsx` | React shell. Contract §3 props, node hosts plus `createPortal` per node, `ConnectionLayer`, optional controls and background. Default and named export. |
| `src/graph/canvasController.js` | Imperative core. Owns one G6 `Graph`, the DOM gestures, selection, drag, delete, the viewport, measurement and the test globals. |
| `src/graph/syncGraphData.js` | Pure props → G6 diff (§4), plus the edge style mapping (`edgeStyleOf`). |
| `src/graph/viewportMath.js` | Pure React Flow maths: d3 `constrain`, `getViewportForBounds`, padding, marquee overlap, wheel pan/zoom, viewport interpolation. |
| `src/graph/graphApi.js` | §7 api. It no longer uses `this`, so it is safe to destructure. Setters never reject. `_detach(attachment)` detaches only its own attachment. |
| `src/graph/GraphApiContext.jsx` | Unchanged except for the lint disables on the hook exports. |
| `src/graph/useViewportChange.js` | Unchanged. |
| `src/graph/graphCanvas.css` | Root, host, marquee, cursor and controls styles. |
| `src/graph/index.js` | Re-exports. |
| `vitest.config.js` | `@antv/g6` added to the component project's `optimizeDeps.include`. |
| `tests/unit/syncGraphData.test.js` | 26 tests. |
| `tests/unit/graphApi.test.js` | 21 tests (api and viewport maths). |
| `tests/component/graph-canvas.browser.test.jsx` | 33 Chromium tests covering the canvas contract. **Not run by me**: Chromium cannot launch in the agent sandbox. |

## Architecture choice: DOM gestures, not G6 behaviours

The canvas uses `behaviors: []`. Every gesture is a DOM listener on the root,
plus window listeners while a gesture runs. G6 still draws, hit-tests edges
(`document.elementsFromPointSync` on the main layer) and owns the camera.
Reasons, all verified in `node_modules`:

- **`drag-element`.** G's drag-and-drop plugin starts a drag only after
  **10 px and 100 ms** (`runtime/canvas.js`); React Flow starts after 1 px.
  G6 also forwards html-node events with the `offsetX` of the innermost
  element.
- **Clicks.** G's synthetic `click` also fires after a drag; React Flow
  suppresses that click.
- **`click-select` / `brush-select`.** They own the selection state. Here the
  selection is controlled through `onNodesChange`.
- **`scroll-canvas` / `zoom-canvas`.** They do not reproduce React Flow's
  `panOnScroll` speed (0.5) or its pinch factor (×10 on macOS).

## Deviations from the contract or from React Flow (E: read these)

1. **A click on an already selected node without Shift emits nothing.**
   This matches React Flow's `handleNodeClick`. The contract says
   "select:true plus deselect others". With React Flow, clicking one card of a
   multi-selection changed nothing, and the existing tests were written against
   that.
2. **Dragging never changes the selection**, as the contract requires. React
   Flow 12.8 deselected all other nodes when you dragged an unselected node
   (`unselectNodesAndEdges` in `XYDrag.startDrag`). App's `isDragStarting`
   heuristic no longer fires; it is harmless.
3. **Pane click timing.** React Flow in selection mode deselected on
   pointerdown and fired `onSelectionStart`/`onSelectionEnd` around every left
   press, including a plain click. Now:
   - A click (no movement) deselects all nodes and edges on pointerup, then
     calls `onPaneClick(pointerupEvent)`.
   - `onSelectionStart`/`onSelectionEnd` fire only when the marquee really
     starts, on the first move.
   App's `boxSelectingRef` reset in `onPaneClick` still covers this.
4. **The marquee does not select edges.** React Flow also selected the edges of
   selected nodes. App ignored edge `select` changes, and Delete still removes
   incident edges.
5. **Edges are selectable (new behaviour).** This follows the contract:
   - Selection is internal state, drawn as a halo, and reported through
     `onEdgesChange({type:'select'})`.
   - Backspace or Delete on a selected edge calls
     `onBeforeDelete({nodes: [], edges: [edge]})`, then
     `onEdgesChange([{type:'remove'}])`.
   - App's current `onBeforeDelete` returns `true` when there are no nodes, so
     **clicking an edge and pressing Backspace deletes it without
     confirmation.** With React Flow this could not happen, because App never
     applied edge selection. Decide whether App wants that. Two options: confirm
     in `onBeforeDelete`, or pass `elementsSelectable`-style filtering.
6. **The Delete key listens on `document`, like React Flow's
   `useGlobalKeyHandler`.** It does not require focus inside the root.
   - It ignores targets that are `input`, `textarea`, `select`,
     `contenteditable` or inside `.nokey`.
   - It ignores key repeats.
   - It calls `preventDefault()` on Delete/Backspace, as React Flow did; App's
     own window listener has no `defaultPrevented` guard.
   - The coordinator suggested "only when the root has focus". That premise was
     wrong (React Flow is global), and the narrower rule would break steps where
     focus sits in the detail panel.
   - Keys: both `Delete` and `Backspace`. React Flow defaulted to `Backspace`
     only; App's own listener already handled both.
   - Order follows React Flow `deleteElements`: `onEdgesDelete` and edge
     `remove` changes first, then `onNodesDelete` and node `remove` changes,
     then `onDelete`.
7. **Context menus: `GraphCanvas` does *not* call `preventDefault()`** (the
   contract says it does). It passes the native `contextmenu` event to
   `onPaneContextMenu` / `onNodeContextMenu` / `onEdgeContextMenu`, as React
   Flow did. App's handlers already call `preventDefault()` themselves, and
   their `ctrlKey` branch deliberately does not.
8. **`onDoubleClick` fires only for a double click on empty canvas.** React
   Flow passed `onDoubleClick` to its wrapper, so it fired for every double
   click, and App filtered it with
   `target.classList.contains('react-flow__pane')`. **App must drop or replace
   that check:** `event.target` is now the `<canvas data-testid="graph-pane">`,
   so the check can be `event.target?.dataset?.testid === 'graph-pane'`, or it
   can be removed.
9. **Programmatic `setViewport`/`fitView`/`zoomTo`.**
   - `setViewport` and `fitView` are not clamped to `minZoom`/`maxZoom` or
     `translateExtent` (D's requirement and React Flow parity).
   - `zoomTo` and the zoom buttons clamp and constrain, like d3 `scaleTo`.
   - User gestures (wheel, pinch, drag-pan) clamp the zoom and apply d3's
     `constrain` to `translateExtent`.
   - The coordinator's idea of clamping after every `AFTER_TRANSFORM` would
     also clamp layout frames, so it was not done.
   - G6's `zoomRange` is still set from `minZoom`/`maxZoom`. Programmatic calls
     widen it for one synchronous call and restore it.
10. **`setViewport(v)` without a duration is synchronous.** `getViewport()`
    returns `v` exactly right afterwards. G's camera keeps its position in
    gl-matrix `Float32Array`s, so the camera itself is off by float32 rounding
    (about 3e-5 px at zoom 0.1). While the camera still holds what the last
    apply produced, the controller reports the requested numbers. Repeated reads
    are bit-identical (F's exact comparisons). With a duration it animates
    through `requestAnimationFrame` and lands exactly on `v`. Any newer viewport
    call or user gesture cancels a running animation, and the cancelled promise
    resolves.
11. **`getViewport()` = `graph.getViewportByCanvas([0, 0])` + `graph.getZoom()`**
    (or the exact requested viewport, see item 10).
    Contract §2 calls `getPosition()` "graph origin in viewport coordinates".
    In G6 5.1.1 that holds only at zoom 1: it returns
    `-getCanvasByViewport([0,0])`. Do not use `graph.getPosition()` for flow
    maths.
12. **Background.** `background` draws a DOM dot pattern behind the canvas
    that follows the viewport (React Flow `<Background />`: gap 20, colour
    `var(--graph-background-dot-color, #91919a)`). It does not use G6's
    `grid-line` plugin, for two reasons:
    - The plugin tracks transforms incrementally from event payloads, which
      programmatic camera moves do not keep consistent.
    - F needs the canvas pixels transparent.

    The editor's static dot pattern (`.react-flow__renderer` in `App.css`)
    should move to `.graph-canvas` (E).
13. **Extra props (additive, all optional):**

    | Prop | Default | Meaning |
    | --- | --- | --- |
    | `panOnDrag` | `[1]` | Buttons that pan on empty canvas. `true` means a left-drag pans; dragging a non-draggable card pans too. |
    | `zoomOnScroll` | `false` | A plain wheel zooms instead of panning. |
    | `zoomOnDoubleClick` | `false` | Double click zooms ×2, Shift+double click ×0.5. |
    | `onNodeClick`, `onEdgeClick`, `onNodeDrag`, `onEdgesDelete`, `onDelete` | — | Same as React Flow. |
    | `children` | — | Rendered inside the root. |

    **`PublicGraphView` should pass `panOnDrag zoomOnScroll zoomOnDoubleClick`**
    together with `elementsSelectable={false} nodesDraggable={false}
    nodesConnectable={false} fitView background controls`. Those were React
    Flow's defaults there; without them the public view only pans with the
    wheel, the middle button or Space.
14. **Node drag.**
    - The drag starts after more than 1 px of movement. Positions are
      `start + pointer travel / zoom`, measured from the pointerdown. React Flow
      lost the movement up to the move that crossed the threshold, so its cards
      lagged by one step; no step depends on that.
    - Any movement during a press swallows the following click, as with React
      Flow's `nodeClickDistance` 0.
    - There is **no auto-pan** when a card is dragged to the canvas edge (React
      Flow's `autoPanOnNodeDrag`). Not implemented.
    - Presses on `.nodrag` elements and on editable elements never start a drag.
15. **Measurement.**
    - The G6 node size follows the host's `offsetWidth/offsetHeight` as soon as
      it is measured, before App stores `measured`.
    - A `dimensions` change (`{width, height}`) is emitted for every size
      change, including the first measurement.
    - `updateNodeInternals(ids)` re-measures synchronously and emits only real
      changes.
16. **`api.getNodes()` during and right after a drag** overlays the dragged
    positions until App answers with a new node object for each dragged id,
    whether it accepts or restores the position. `onNodeDragStop`'s
    `getNodes().filter(n => n.selected)` therefore sees final positions before
    React re-renders. The same overlay keeps G6 from snapping cards back.
17. **Card props.** The `nodeTypes` component receives
    `{ id, type, data, selected, dragging, isConnectable }`.
    `onNodeDragStart` gets `{ ...node, dragging: true }`. `onNodeDragStop` gets
    `{ ...node, position: final, dragging: false }`.
18. **Edge styling** (edge geometry: see "Edges are React Flow beziers again"
    below).
    - Labels use the root's computed `font-family`.
    - Label padding is `[2, 4]` (React Flow `labelBgPadding`).
    - Labels have no auto-rotation and no width truncation.
    - The hit stroke is 18 px plus `lineWidth`, under F's 20 px limit.
    - `var(--…)` colours are resolved against the root. They are re-resolved
      when `<html>`'s `class`, `style` or `data-theme` changes.
    - The `App.css` rule `.edge-label-hidden .react-flow__edge-text` can no
      longer hide a label (edges are canvas). If InlineEdgeLabelInput must hide
      the label underneath it, give that edge `labelStyle.opacity: 0` and
      `labelBgStyle.fillOpacity: 0` while editing.
19. **Root.**
    - `tabIndex={0}`, so a click on a card focuses the root.
    - No `role="application"`.
    - G6's layer canvases get `tabIndex=-1`, because G6 sets `1`, which jumps
      the tab order.
    - Gesture cursors come from CSS on the root's `data-gesture` and
      `data-space-pan` attributes.
20. **`fitView` prop.** It runs once per mount, after the first draw that has
    at least one node and after that draw's hosts were measured. It uses
    padding 0.1, `minZoom` from the prop and maxZoom 1. `data-graph-ready="true"`
    is set after the first draw (and after this fit when there are nodes).
21. **`onMove(event, viewport)`.** `event` is the wheel or pointer event for
    gestures and `null` for programmatic moves. It does not fire when nothing
    changed.

## What App.jsx must call differently (mechanical list for E)

- **Provider.**
  `<ReactFlowProvider>` → `<GraphApiProvider>`.
  `useReactFlow()` → `useGraphApi()`, which has the same method names.
  `useOnViewportChange({ onChange })` → `useViewportChange(onChange)`.
- **Canvas.** `<ReactFlow …>` → `<GraphCanvas …>` with the same handler props.
  Drop these props, whose behaviour is now built in: `zoomOnDoubleClick`,
  `selectNodesOnDrag`, `selectionOnDrag`, `panOnDrag`, `panOnScroll`,
  `panActivationKeyCode`, `selectionMode`, `multiSelectionKeyCode`,
  `selectionKeyCode`, `attributionPosition`, `proOptions`.
- **`onPaneDoubleClick`.** Replace the `react-flow__pane` class check (item 8).
- **`onConnectEnd`.** It still reads `event.target.closest('.react-flow__node')`
  and `.react-flow__node` in `elementsFromPoint`. Use `[data-graph-node]`; its
  `data-id` is unchanged.
- **Edge deletion.** Decide on Backspace for a selected edge (item 5).
- **`App.css`.**
  - `.react-flow__node.selected { z-index: 1000 }` is replaced by the G6 node
    zIndex (selected 1, dragging 2), which is written to the html wrapper.
  - The cursor rules for `.react-flow__pane` now live in `graphCanvas.css`.
  - Move the dot background (item 12).
- **The `reactFlowContainerRef` parent.** It needs a size. `.graph-canvas`
  is `width: 100%; height: 100%; position: relative; overflow: hidden`.

## Tests

```bash
cd my-react-flow-app
npx vitest run --project unit tests/unit/syncGraphData.test.js tests/unit/graphApi.test.js
# 2 files, 47 tests passed
npx eslint src/graph tests/unit/syncGraphData.test.js tests/unit/graphApi.test.js \
  tests/component/graph-canvas.browser.test.jsx vitest.config.js
# clean
npx vitest run --project component tests/component/graph-canvas.browser.test.jsx
# NOT RUN: Chromium cannot start inside the agent sandbox
# (MachPortRendezvousServer: Permission denied); running outside it was refused.
```

Red runs: both unit files failed with "module not found" before the
implementation existed. The overlay case in `syncGraphData.test.js` failed red
before `positionOverrides` existed.

### Edges are React Flow beziers again (user feedback)

The contract said `sourceHandle`/`targetHandle` are ignored and edges are G6
`line`s anchored on the card boundary. That is **superseded**:

- Each edge is drawn as React Flow's default bezier. It leaves the source card
  perpendicular to the side named by `sourceHandle`, at the middle of that side,
  and enters the target perpendicular to the `targetHandle` side
  (`'target-left'` → left).
- Control points follow `getBezierPath` / `getControlWithCurvature` with
  curvature 0.25: forward half the gap, backwards `6.25·√distance`.
- An edge without handles falls back to bottom → top, as in React Flow.
- Endpoints are the side middles of the measured rectangle. React Flow put
  them at the outer edge of the handle element, a few px outside the border.

Implementation:

- **`src/graph/edgeGeometry.js`** holds the pure maths.
- **`src/graph/flowBezierEdge.js`** registers a G6 edge type, `flow-bezier`.
  It extends `BaseEdge` and computes the path from the live card rectangles
  on every redraw. G6's default `update-related-edges` transform redraws
  incident edges whenever a node moves or is resized, so curves follow drags
  and measurements with no per-frame edge-data writes. Static `controlPoints`
  on G6's `cubic` would go stale on every move.
- **Everything else comes from `BaseEdge`:** labels at the path midpoint,
  arrow markers along the end tangent, hit-testing on the curve, and the halo.
- **`graph.getEdgeData()[i].type`** is now `'flow-bezier'`. The style carries
  `sourceSide`, `targetSide` and `curvature`. A handle change from the
  projection is a style patch.
- **The `getEdgeHandles()` work in `graphProjection` is used again.**
- **Tests changed:**
  - Unit: bezier maths and the mapping.
  - Component: the exact path segments, a handle change, and drag-follow.
  - E2's `tests/component/features/node-measurement.browser.test.jsx`: the
    expected endpoints are now side middles, (180, 160) → (500, 240) and
    (240, 160) → (460, 240). They are still exact, with a comment.

### Follow-ups from the App integration (E1)

- **`api.deselectEdges()`.** It clears the canvas's internal edge selection,
  emits `onEdgesChange([{ type: 'select', id, selected: false }, …])` for the
  edges that were selected, and is a no-op while detached. App's
  `deselectAllNodes` (Escape and the context menu's "Deselect") now calls it,
  so a highlighted edge is cleared and a later Backspace no longer deletes it.
  This was the only App.jsx edit, and it was authorised by the coordinator.
- **`z-index: 0` now lives on `.graph-canvas`** in `graphCanvas.css`. That gives
  the root its own stacking context in both views. The duplicate on
  `.graph-canvas--editor` in `App.css` was removed.
- Tests: a unit test in `graphApi.test.js` and a component test (click edge →
  `deselectEdges()` → `select:false`, no halo, a second call is a no-op). The
  component file now has 34 tests.

### First external run (coordinator, outside the sandbox): 28 of 33 passed

How the 5 failures were fixed:

- **4 of them were in the test.** The browser test viewport is 333 px wide
  while the harness is 800 px. The "empty canvas" point (x = 700) lay outside
  it, so `elementFromPoint` returned `null` and the synthetic wheel and press
  went to `<body>`. The point is now (60, 480). Gestures assert they start on
  the pane (`expectPaneAt`), and `pressTargetAt` throws instead of falling
  back to `<body>`.
- **1 was float32 camera precision.** The fix is item 10.

## Open risks for integration

- **The component test has never run against real G6.** I checked every
  assumption it depends on by reading `@antv/g6` 5.1.1 and `@antv/g-lite`
  source:
  - the html node's `x + dx` / `y + dy` geometry and its DOM transform;
  - attribute identity, so re-setting `innerHTML` with the same host is a
    no-op and never blurs an input;
  - `elementsFromPointSync`;
  - `autoPreventDefault` defaults to `false`;
  - render bounds include `(lineWidth + hit width) × √2`, so the test reads the
    edge path instead.

  Expect a first-run fix round on tolerances.
- **Card DOM positions follow a G6 data change on G's next animation frame,**
  because G updates html transforms during render. Code that reads host rects
  synchronously after a model change sees the previous frame.
- **Internal G/G6 fields used:**
  - `graph.context.element.getElement(id).getShape('label')`, for
    `getEdgeLabelScreenPosition` (it falls back to render bounds);
  - `camera.landmarks`, trimmed because G6 adds a landmark per transform, which
    would otherwise grow without bound during per-frame layout viewports.
- **A G6 graph destroyed while it is still initialising** would throw into a
  dangling promise. `dispose()` therefore defers `graph.destroy()` until the
  first `render()` settles and removes the graph's private container at once.
  StrictMode remounts get a fresh container each time, because G looks up its
  HTML camera by id inside the container.
- **The Delete listener is per `GraphCanvas`, on `document`.** Two canvases on
  one page would each delete their own selection.
