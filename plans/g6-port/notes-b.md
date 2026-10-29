# Agent B — cards & connections: notes for the integrator (E) and agent A

Scope delivered: `src/components/CustomNode.jsx`, `src/contexts/NodeMeasurementContext.jsx`,
`src/utils/nodeMeasurementQueue.js` (comment only), `src/graph/connection/ConnectionLayer.jsx`,
`src/graph/connection/connectionController.js`, `src/components/InlineEdgeLabelInput.jsx`,
`src/public/PublicConceptNode.jsx`, `tests/unit/connectionLayer.test.js`,
`tests/component/connection-layer.browser.test.jsx`. No `@xyflow/react` import remains in these files.

## Must-do for the integrator (App.jsx)

1. **`onConnectEnd` must honour the cancel flag.** The layer calls
   `onConnectEnd(event, connectionState)`; `connectionState =
   { cancelled, isValid, connection, fromNodeId, fromHandleId, fromHandleType, toNodeId, toHandleId }`.
   On Escape / `pointercancel` it is `onConnectEnd(keydownOrPointercancelEvent, { cancelled: true, … })`.
   A `KeyboardEvent` has no `clientX/clientY`, so today's App code would read `(0, 0)`, find no node
   and **create a UFC node at the top-left**. Add at the top of App's `onConnectEnd`, after the
   `__lastConnectEnd` bookkeeping or before it:
   ```js
   if (connectionState?.cancelled) { connectingNodeIdRef.current = null; connectionMadeRef.current = false; return; }
   ```
2. Switch the hit-test in `onConnectEnd` from `.react-flow__node` to `[data-graph-node]` (both the
   `event.target.closest(...)` and the `elementsFromPoint` fallback); `data-id` stays the node id.
   `event` is the native `pointerup` (no pointer capture, so `event.target` is the element under the
   pointer and `clientX/clientY` are the drop position; `window.__lastConnectEnd` keeps working).
3. Replace `<ReactFlowProvider>` with `<GraphApiProvider>` around `<NodeMeasurementProvider>`.
   `NodeMeasurementProvider` now **throws** without a `GraphApiProvider` ancestor unless it is given
   an explicit `refresh` prop (fail closed, like `useUpdateNodeInternals` did without its provider).
   Until phase 2, the component tests that wrap it in `ReactFlowProvider` only
   (`node-measurement.browser.test.jsx`, `graph-mutation-context.browser.test.jsx`,
   `renderers/render-graph-workspace.jsx`) fail on that throw; they import `@xyflow/react` and are
   rewritten in phase 2 anyway.
4. `App.css` `.edge-label-hidden …` rules are dead: `InlineEdgeLabelInput` no longer hides the edge's
   own label (edges have no DOM). The input's 96 %-opaque background covers the label instead. If the
   label shows through visibly, GraphCanvas would need a way to hide one edge label (e.g. a G6 state);
   that is not in the contract, so I did not add it.

## Deviations from the contract (and why)

- **Drag threshold of 1 px** (React Flow's default `connectionDragThreshold`). `onConnectStart`
  fires on the first move further than 1 px from the press, not on `pointerdown`; a press-release
  without movement fires no callbacks at all (React Flow behaved the same). The press is still claimed
  (`stopPropagation` + `preventDefault`) on `pointerdown`, so it never becomes a node drag.
- **Escape cancel** (requested in the brief, not in the contract): during an active drag the layer
  owns Escape — it listens on `window` in the capture phase, calls `preventDefault` +
  `stopPropagation` (App's window-level Escape handler does not also fire) and reports
  `onConnectEnd(event, { cancelled: true })`. A later `pointerup` is ignored. Before the threshold,
  Escape just drops the pending press and is left to App.
- **Unmount / `enabled → false` mid-drag** drops the gesture silently (no `onConnectEnd`): there is
  no drop position to report and App's fallback would otherwise create a node.
- **`onConnectEnd` gets a second argument** (`connectionState`, above). React Flow passed its own
  final connection state there; App ignores it today.
- **Source handles are stacked above target handles** at each border position (`z-20` over `z-10`;
  React Flow painted the target on top through DOM order). Reason: the contract's reverse rule for
  target-handle drags would otherwise flip every new edge. Under React Flow a press landed on the
  target handle, React Flow's strict mode rejected the target→target drop, and App's `onConnectEnd`
  fallback created *start → drop*. Now the press lands on the source handle and `onConnect` creates
  the same *start → drop* edge directly. Visual effect: the hovered dot glows sky (source) instead
  of violet; both dots are still drawn at each position.
- **Drop handle preference**: where a source and a target handle of the hit node are both under the
  pointer, the opposite type of the dragged handle is used as `targetHandle` (React Flow's
  `getClosestHandle` rule). A drop on the card body gives `targetHandle: null`. The topmost
  `[data-graph-node]` in `document.elementsFromPoint` wins, ignoring elements outside the container;
  like App's fallback, overlays above the canvas (panels) do not block the hit-test.
- **Preview line** is a straight `<path>` (`M x1 y1 L x2 y2`), stroke `#b1b1b7` (override with
  `--graph-connection-preview-color`), width 1.5, `z-index: 1001` like React Flow's connection line.
  React Flow drew a bezier by default. Its start is re-read from the handle on every move and on
  `api.onViewportChange` (wheel pan during a drag).

## Facts agent A / E rely on

- The SVG overlay is `position: absolute; left: 0; top: 0; width/height: 100%` — the GraphCanvas
  root must be a positioned element (`position: relative`).
- The layer attaches its `pointerdown` capture listener in an Effect on `containerRef.current`; the
  root element must exist when `ConnectionLayer` mounts (it is a child of the root, so it does).
- After a connection drag the browser fires a native `click` on the common ancestor of the start
  handle and the drop element (the G6 HTML overlay or the root). React Flow ignored pane clicks whose
  target was not the pane; GraphCanvas should only treat clicks that G6 reports on the canvas as pane
  clicks, not native clicks on the root/overlay.
- `preventDefault` on the handle `pointerdown` suppresses the compatibility `mousedown`, so
  document-level `mousedown` click-outside listeners (CustomNode rename, InlineEdgeLabelInput) do not
  close an open editor when a connection drag starts. Acceptable; noted in case a test expects it.
- CustomNode handles and the rename input stop `pointerdown`/`mousedown` (input also `mouseup` and
  `click`) with **native** listeners on the element itself: G6's HTML node forwards events from its
  container with native listeners, which run before React's delegated handlers. The React
  `onMouseDown`/`onClick`… props on the rename input were removed because they could no longer fire.
- The card's outer wrapper is the handles' containing block, so the node host must size to the card
  (shrink-to-fit / `width: max-content`), not stretch to a fixed G6 node size, or the handles leave
  the card border. The CCN `scale()` stays on the inner card body, as before.
- `NodeMeasurementProvider` keeps one queue per provider and reads the current refresh at flush time
  (`api.updateNodeInternals(ids)`); semantics of `nodeMeasurementQueue` are unchanged: one refresh per
  frame batch, completion one frame later. For `node-measurement.feature` to stay satisfiable,
  `updateNodeInternals` must re-measure and emit `dimensions` changes synchronously (or at least
  within that frame), so the completion sees current geometry.
- `InlineEdgeLabelInput` uses `api.getEdgeLabelScreenPosition(edgeId)` (client coords) and falls back
  to the midpoint of the two cards' centres (measured size, else 160 × 80) through
  `api.flowToScreenPosition`. The overlay stays `position: fixed`. On Tab without a compound target it
  focuses `[data-testid="graph-pane"]` (fallback `[data-testid="graph-canvas"]`); that is a no-op
  unless GraphCanvas makes one focusable, exactly as React Flow's pane was.
- `PublicConceptNode` has no handles any more; the button and its `data-testid` are unchanged. The
  `nodrag nopan` classes on it and `nodrag nopan nowheel` on the rename input are inert leftovers,
  kept in case GraphCanvas wants to honour the same opt-out classes.

## Verification

- `npx vitest run --project unit tests/unit/connectionLayer.test.js` — 24 passed.
- `npx vitest run --project unit tests/unit/nodeMeasurementQueue.test.js` — 7 passed.
- `npx eslint` on every touched file — clean (two pre-existing `react-refresh/only-export-components`
  errors fixed with justified disables; one pre-existing `exhaustive-deps` warning fixed).
- `npx vitest run --project component tests/component/connection-layer.browser.test.jsx` — **not run
  by agent B**: Chromium cannot launch inside the agent sandbox (`bootstrap_check_in … Permission
  denied`), and running it unsandboxed was not permitted. It must be run once before integration.
