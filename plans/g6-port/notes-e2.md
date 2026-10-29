# Notes — agent E2 (public view and component tests)

Scope: `src/public/PublicGraphView.jsx`, the component-test renderer
`tests/component/renderers/render-graph-workspace.jsx`, every component test
that mounted React Flow or read its DOM, and the `@xyflow/react` import in
`tests/unit/graphProjection.test.js`. Nothing is committed. No file in
`tests/` or `src/public/` imports `@xyflow/react` or reads `.react-flow*` /
`rf__*` DOM any more (`grep -rn "xyflow\|react-flow\|rf__" tests src/public`
is empty).

## Files

| File | Change |
| --- | --- |
| `src/public/PublicGraphView.jsx` | `ReactFlowProvider`/`ReactFlow`/`Background`/`Controls` → `GraphApiProvider` + `GraphCanvas` with `nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} panOnDrag zoomOnScroll zoomOnDoubleClick fitView background controls` (notes-a item 13). `key={projectionKey}` and every `data-testid` kept; node type stays `publicConcept`, `data.onOpen` and `data.conceptUuid` are still passed. The React Flow CSS import is gone. |
| `tests/component/graph-dom.js` (new) | Shared DOM helpers for component tests: `graphNode(id)` (a lazy locator for `[data-graph-node][data-id]`, registered with `locators.extend`), `graphCanvas()`, `graphPane()`, `selectedGraphNodeIds()`, `renderedGraphEdges()`. |
| `tests/component/renderers/render-graph-workspace.jsx` | `GraphApiProvider` + `GraphCanvas`; props (the workspace's public API) unchanged. See "Renderer" below. |
| `tests/component/flow-animation.browser.test.jsx` | `GraphApiProvider` + attached `GraphCanvas` + `useGraphApi` (notes-d). No expectation changed. |
| `tests/component/graph-mutation-context.browser.test.jsx` | Real `GraphCanvas`; node position read from the canvas. |
| `tests/component/graph-workspace.browser.test.jsx` | Node and edge locators. |
| `tests/component/features/node-measurement.browser.test.jsx` | Rewritten for card-boundary edges (below). `.feature` unchanged. |
| `tests/component/features/public-graph-view.browser.test.jsx` | Edges from the G6 graph; the fit check is polled. |
| `tests/component/features/selection-model.{feature,browser.test.jsx}` | One step reworded (it named React Flow); locators, pane clicks and keyboard focus ported. |
| `tests/component/features/title-editing.browser.test.jsx` | Pane, viewport and node placement read through the contract. |
| `tests/component/features/wiki-broken-links.browser.test.jsx` | Edge delete and edge count through the canvas. |
| `tests/component/features/node-deletion.browser.test.jsx`, `keyboard-shortcuts.browser.test.jsx`, `collaboration-safety.browser.test.jsx`, `wiki-link-uuid.browser.test.jsx` | Broke through the renderer (`rf__node-*` locators, focusable node wrappers); ported. |
| `tests/unit/graphProjection.test.js` | `applyNodeChanges` now comes from `src/utils/flowNodeChanges`. |

## Renderer (`render-graph-workspace.jsx`)

- **Keyboard.** React Flow forwarded `onKeyDown` from its focusable node and
  edge wrappers. `GraphCanvas` forwards no DOM props, so the old `onKeyDown`
  moved to a wrapper `div` around the canvas. The canvas root (`tabIndex=0`)
  is the graph's focusable element; key presses from it, from the `<canvas>`
  (focused by a click on it) and from cards bubble to that wrapper.
- **Edge selection replaces edge focus.** The old handler deleted the edge
  under `event.target.closest('.react-flow__edge')`. Edges cannot take focus
  now, so the handler deletes the edge marked `selected` (set by a click on the
  drawn edge through `onEdgeClick`/`onEdgesChange`).
- **One delete path.** `onEdgesDelete` was replaced by
  `onBeforeDelete={async () => false}`. `GraphCanvas` handles Delete *and*
  Backspace on the document; for selected nodes it would call `onEdgesDelete`
  for their incident edges before the harness's confirmation dialog is
  answered. React Flow did the same on Backspace (its default delete key); the
  harness tests never relied on it, and declining it leaves the harness's own
  `onKeyDown` as the only path.
- **`applyEdgeChanges` is native** and keyed by `arrow_uuid`. React Flow's
  version matched by `id`, which the stored relation records lack, so it never
  changed anything: an edge stayed `selected` until the next edge click. Now a
  node or pane click clears it, as the canvas emits `select:false`.
- **No `onNodesChange`**, as before: selection is the harness's own
  (`onNodeClick`/`onPaneClick`), and wiring the canvas's `select` changes in
  would double-toggle Shift-clicks. `dimensions` changes are not needed: the
  canvas sizes nodes from their hosts. `applyNodeChanges` is therefore not used
  here (the brief suggested it; the harness never had node changes).
- `<Background />` → `background`; `fitView` kept.

## Expectation changes (and why)

| Test | Before | Now | Why |
| --- | --- | --- | --- |
| selection-model, last scenario | step "… from Y.js and React Flow" | "… from Y.js and the graph canvas" (feature + test) | The step named React Flow. |
| node-deletion, keyboard-shortcuts, selection-model (Escape, Delete), collaboration-safety | focus the node wrapper, assert it has focus | focus the canvas root (`graph-canvas`), assert it has focus; node-deletion and keyboard-shortcuts also assert first that the targeted UUID is the focused concept (its panel is open) | Node hosts are not focusable; the root is. The harness always deleted `selectedIds` or the focused concept (`selectedId`), never "the DOM-focused node", so the extra precondition makes that explicit. |
| selection-model, collaboration-safety | `.react-flow__node.selected` / `classList.contains('selected')` | `[data-graph-node][data-selected="true"]` | Contract §6. Stricter: the attribute must exist. |
| selection-model `clickPane` | click `rf__wrapper` at (250, 620) | click `graph-pane` at (250, 620) after asserting `elementFromPoint` is the pane | The wrapper has no canvas equivalent; the pane click is the real action. |
| "Clicking empty space inside the selection box" | click `.react-flow__pane` between the selected cards | click `graph-pane` there | Contract §6: there is no `.react-flow__nodesselection`; clicking empty canvas next to the selected nodes is the intended replacement. Feature text unchanged. |
| graph-workspace, public-graph-view | `rf__edge-*` present / `.react-flow__edge` ids | `window.__graph.getEdgeData()` equals the exact `{ id, source, target }` list (polled) | Edges have no DOM. Stricter: endpoints are asserted. Weaker in one respect (as in notes-f): it proves G6 holds the edge, not that pixels were painted. |
| wiki-broken-links "focused-edge Delete action" | focus the edge's SVG `<g>`, press Delete | assert the edge is rendered; click the drawn edge at `api.getEdgeLabelScreenPosition` (its midpoint; no label) after asserting no card covers it; press Delete; assert it left the canvas and Y.js | Edges cannot take focus; a click selects one. Step text unchanged although it says "focused-edge". Y.js check added. |
| wiki-broken-links "exactly one rendered edge" | 1 `.react-flow__edge` | the canvas holds exactly one edge, entity-a → entity-b (polled) | Same reason; stricter. |
| title-editing "drag across the rename input" | viewport CSS transform string, node CSS transform string | `api.getViewport()` deep-equal; `api.getNodes()` position (it overlays a dragged position, notes-a 16); the top-left G6 draws the node at (`style.x/y` minus half `style.size`); and the host's on-screen top-left must settle (polled, ±1 px) on `flowToScreenPosition` of the Y.js position, before and after. Baselines: shown and drawn positions equal the Y.js position | No DOM transforms exist. The first version compared raw host rects taken right after the rename input opened; round 1 failed with a 16.5 px difference (see finding 6). All sources are now unscaled and frame-independent; a real drag still moves the drawn position and the api overlay, and the host never settles on the stored position. |
| title-editing "click the real canvas" | `.react-flow__pane` is an `HTMLElement` | `graph-pane` is an `HTMLCanvasElement` | Contract §6. |
| graph-mutation-context "Move card" | node wrapper style `translate(140px, 80px)` | the host's on-screen top-left, converted with `screenToFlowPosition`, equals (140, 80) (polled); baseline (0, 0) asserted before the move | No node transform in the DOM; G updates html positions on its next frame (notes-a, open risks). |
| public-graph-view "replaces the old one atomically" | bounds checked once after the card is visible | bounds polled until the card lies inside the view | React Flow hid nodes until its first fit; the canvas shows the card first and fits in the same draw, and card DOM follows the camera one frame later. Still fail-closed. |
| node-measurement | handles moved inside a fixed card (`left: 10% → 80%`); edge path endpoints read from SVG; completion read handle bounds from the React Flow store | the cards are resized (a 200 → 320, b 200 → 120 px wide) so their border-centred handles relocate; edge endpoints read from G6's drawn line (rounded): (260,160)→(420,240) becomes (295,160)→(405,240); completions report the canvas's handle centre (`size[0] / 2`): 100, then 160 / 60 exactly | The canvas anchors edges on the card rectangle (contract §1/§5), so a handle moving inside an unchanged card no longer moves anything. A resize is the geometry change that does. Feature text unchanged. |
| node-measurement, mount-time completions | had to report the fresh handle (20) | may report `null` (no canvas yet) or the fresh value (100), never anything else | See finding 1 below. Every completion after the relocation must be exact. |

notes-a deviations 1–4 needed no expectation change in these files: the
harness ignores the canvas's `select` changes (1), no ported test drags (2),
pane-click assertions run after the click has completed (3), and no ported
test uses the marquee (4).

## Findings for A / B / E1

1. **Measurement requests made before `GraphCanvas` attaches complete
   unmeasured** (A/B). `api.updateNodeInternals` is a no-op while detached, and
   `graph.render()` is asynchronous, so a card's mount-time
   `requestMeasurement` completes one frame later with no canvas geometry.
   React Flow's store answered synchronously. In App this only marks a
   subtitle measurement fresh early; the auto-layout gate also waits for
   `node.measured`, which arrives with the first `dimensions` changes after
   attach, so I found no visible defect. A fix would be for the queue (or
   `updateNodeInternals`) to defer completion until the canvas is attached and
   the host measured. The node-measurement test tolerates `null` for those
   completions only.
2. **Hosts share `data-testid="graph-node"`** (contract §6), so component tests
   need a per-id locator. `tests/component/graph-dom.js` registers
   `getByGraphNodeId` with vitest's `locators.extend`
   (`css=[data-graph-node][data-id="…"]`). Import it before `render()` so the
   method is also on `screen`.
3. **`GraphCanvas` forwards no DOM event props** (`onKeyDown` etc.). The
   harness wraps it; App does not need it (it listens on `window`).
4. **Public view (E1, F):** `onNodeClick={NOOP}` and `edgesFocusable={false}`
   were dropped. React Flow needed a click handler so that non-selectable,
   non-draggable nodes kept pointer events; hosts always take pointer events
   now, and edges have no focus. The concept button's `nodrag` class is what
   keeps a press on it from panning (`panOnDrag` is on), so it must stay.
5. `window.__graph` is the most recently mounted canvas; every component test
   here mounts one canvas at a time.
6. **A resized card may sit 16.5 px off for a frame** (A, unverified). In
   round 1, title-editing read the host's `getBoundingClientRect()` right after
   the rename input appeared: left 9 px, and 25.5 px after the text drag, with
   an unchanged model position. The coordinator attributed it to the CCN
   card's `scale(1.2)`. The host itself is not scaled, though; the scale sits
   on the card body inside it. Another explanation: G's HTML renderer writes an
   attribute change of `x` (the node's `dx`) to `style.left` immediately, but
   the wrapper's `transform` (the node centre) on its next render
   (`@antv/g-lite` `HTMLRenderingPlugin.updateAttribute` vs `setTransform`). A
   card that grows by 33 px would then show 16.5 px to the left for one frame.
   The test no longer depends on this, but the card may visibly jump by half
   its width change when it resizes.

## Verification (static only; Chromium cannot launch in the agent sandbox)

```bash
cd my-react-flow-app
npx vitest run --project unit tests/unit/graphProjection.test.js   # 16/16 passed
npx eslint src/public/PublicGraphView.jsx tests/component/graph-dom.js \
  tests/component/renderers/render-graph-workspace.jsx <every test file below>  # clean
# Bundle check of each file (resolves every import and named export; vitest,
# vitest-browser-react, @amiceli and msw external):
npx esbuild <file> --bundle --format=esm --platform=browser --jsx=automatic \
  --loader:.jsx=jsx --loader:.js=jsx --loader:.css=empty --loader:.svg=empty \
  --alias:@=./src --external:vitest --external:'vitest/*' --external:'@vitest/*' \
  --external:vitest-browser-react --external:'vitest-browser-react/*' \
  --external:'@amiceli/*' --external:msw --external:'msw/*' --outfile=/dev/null
```

Component test files (round 1, run by the coordinator: 16 of 17 files and 324
tests passed; title-editing failed once on the host-rect comparison, fixed as
described above):

```text
tests/component/flow-animation.browser.test.jsx
tests/component/graph-mutation-context.browser.test.jsx
tests/component/graph-workspace.browser.test.jsx
tests/component/features/node-measurement.browser.test.jsx
tests/component/features/public-graph-view.browser.test.jsx
tests/component/features/selection-model.browser.test.jsx
tests/component/features/title-editing.browser.test.jsx
tests/component/features/wiki-broken-links.browser.test.jsx
tests/component/features/node-deletion.browser.test.jsx
tests/component/features/keyboard-shortcuts.browser.test.jsx
tests/component/features/collaboration-safety.browser.test.jsx
tests/component/features/wiki-link-uuid.browser.test.jsx
# unchanged, but they render the ported workspace:
tests/component/features/wiki-formatting-shortcuts.browser.test.jsx
tests/component/features/wiki-link-autocomplete.browser.test.jsx
tests/component/features/wiki-external-link.browser.test.jsx
tests/component/features/wiki-unmentioned.browser.test.jsx
tests/component/features/wiki-floating-toolbar.browser.test.jsx
```

## Open risks for the first run

- **Exact pixel values.** node-measurement expects G6's line end points
  rounded to whole pixels (round 1: passed).
- **Immediate selection reads.** selection-model reads `data-selected` right
  after a click resolves, as before. That relies on React flushing the
  discrete-event update (pointerup/click listeners) before the click command
  returns. If it flakes, poll instead; polling for the exact set stays
  fail-closed.
- **The edge click** in wiki-broken-links lands on the line's midpoint. The
  canvas's hit width is 18 px plus the line width, so it should hit even with
  sub-pixel rounding.
