# G6 port — architecture contract

Branch `feature/g6-editor` replaces `@xyflow/react` (React Flow) with `@antv/g6` 5.1.1
as the graph renderer of `my-react-flow-app`. This document is the contract every
agent builds against. Read it completely before touching code. If you need to
deviate, write the deviation and its reason in `plans/g6-port/notes-<agent>.md`
(one file per agent, never edit another agent's notes or this contract).

## 1. The one design decision

**G6 is a renderer under the existing React-controlled graph model. Y.js stays the
truth, React state stays the model, G6 draws.**

- `App.jsx` keeps its controlled `nodes` / `edges` arrays, `onNodesChange(changes)`,
  the projection (`utils/graphProjection.js`), the CCN/selection semantics, the
  layout animation (`hooks/useFlowAnimation.js`) and every Y.js write path.
  Nothing in `src/yjs/**`, `src/hooks/useGraphYjsBinding.js`, `src/store/**`,
  `src/commands/**` (except JSDoc types), `hocuspocus-server/**` or
  `backend/**` changes.
- A new component `src/graph/GraphCanvas.jsx` accepts a React-Flow-like prop
  surface (section 3) and drives one G6 `Graph` instance: it diffs the `nodes` /
  `edges` props into G6 data calls and translates G6 events back into the
  change protocol (section 4).
- **Node cards stay React DOM.** Each G6 node is an `html` node whose
  `innerHTML` is a host `<div>` created by `GraphCanvas`; `GraphCanvas` renders
  the React card into that host with `createPortal`. One React root, all app
  contexts (Jotai store, `YjsProvider`, schema, Tooltip, Router) keep working
  inside the cards. **Do not use `@antv/g6-extension-react`** (it mounts a
  separate React root per node and loses the app's contexts; it has been
  uninstalled on purpose).
- Edges, the marquee, the viewport and hit-testing of empty canvas are G6 /
  canvas. Edges therefore have **no DOM**; tests read them from the graph
  instance (section 6).

Why this shape: the layered model logic in `App.jsx` is covered by component
tests that must keep passing; React Flow's *rendering* is the only thing being
replaced. Later, cards can move to G-primitive nodes without changing the model
— that is the "cloud and editor on one graph engine" goal from the inventory.

Coordinate vocabulary: **flow coordinates** = the model's world space, React
Flow semantics: `node.position` is the card's **top-left** corner;
`viewport = { x, y, zoom }` with `screen = flow * zoom + { x, y }` (screen is
relative to the canvas container's top-left). **G6 canvas coordinates** are the
same world space, but G6 positions a node by its **centre** (`style.x/y`).
`GraphCanvas` converts; nobody outside `src/graph/**` sees G6 coordinates.

## 2. Package facts (verified 29 Oct 2026)

- `@antv/g6` 5.1.1 (depends on `@antv/g` ^6.1.28). Installed in
  `my-react-flow-app/package.json`. `@xyflow/react` stays installed until the
  integration phase removes it.
- G6 API used (all verified in `node_modules/@antv/g6/lib`):
  - data: `setData`, `addNodeData`, `updateNodeData`, `removeNodeData`,
    `addEdgeData`, `updateEdgeData`, `removeEdgeData`, `getNodeData(id?)`,
    `getEdgeData()`, `draw()` (async, incremental), `render()` (async, full),
    `destroy()`.
  - states: `setElementState(id, states)`, `setElementState({ id: states })`,
    `getElementState(id)`, `getElementDataByState('node', 'selected')`.
  - geometry: `getElementPosition(id)`, `getElementRenderBounds(id)` (AABB with
    `min`, `max`, `center`).
  - viewport: `getZoom()`, `zoomTo(zoom, animation?, origin?)`, `zoomBy`,
    `translateTo([x, y], animation?)`, `translateBy`, `getPosition()` (graph
    origin in viewport coordinates), `fitView(options?, animation?)`,
    `fitCenter`, `setZoomRange([min, max])`, `getViewportCenter()`,
    `getCanvasCenter()`, `getSize()`, `setSize(w, h)`, `resize()`.
  - coordinate conversion: `getCanvasByClient([clientX, clientY])`,
    `getClientByCanvas`, `getCanvasByViewport`, `getViewportByCanvas`.
  - behaviours: `setBehaviors(fn)`, `updateBehavior({ key, ... })`; built-ins
    `drag-canvas`, `zoom-canvas`, `scroll-canvas`, `drag-element`,
    `click-select`, `brush-select`, each with `enable: (event) => boolean` and
    a `key`. Custom behaviours extend `BaseBehavior` and are registered with
    `register(ExtensionCategory.BEHAVIOR, name, Class)`.
  - events: `NodeEvent.CLICK/DBLCLICK/CONTEXT_MENU/DRAG_START/DRAG/DRAG_END/
    POINTER_DOWN`, `EdgeEvent.CLICK/DBLCLICK/CONTEXT_MENU`, `CanvasEvent.CLICK/
    DBLCLICK/CONTEXT_MENU/DRAG_START/DRAG/DRAG_END/POINTER_DOWN/POINTER_UP/
    WHEEL`, `GraphEvent.AFTER_TRANSFORM` (viewport changed),
    `GraphEvent.AFTER_DRAW`, `GraphEvent.AFTER_RENDER`. Event objects carry
    `target` (element with `id`), `targetType` ('node' | 'edge' | 'canvas'),
    `canvas` ({x, y} canvas coords), `client` ({x, y}), `nativeEvent`.
  - HTML node: `type: 'html'`, `style: { x, y, size: [w, h], dx, dy, innerHTML:
    string | HTMLElement }`. The HTML container's origin is its top-left at
    `(x + dx, y + dy)`; G6 treats `(x, y)` as the node centre, so use
    `dx = -w / 2`, `dy = -h / 2` and `x = position.x + w / 2`,
    `y = position.y + h / 2`. DOM events inside the HTML are forwarded into G6
    (`node:click`, `node:dragstart`, … fire for HTML nodes; `drag-element`
    moves them).
  - Edge style keys: `stroke`, `lineWidth`, `lineDash`, `endArrow`,
    `startArrow`, `endArrowType`/`startArrowType` ('triangle' …),
    `endArrowSize`, `labelText`, `labelFill`, `labelFontSize`,
    `labelOpacity`, `labelBackground` (boolean), `labelBackgroundFill`,
    `labelBackgroundOpacity`, `labelBackgroundRadius`, `labelAutoRotate`,
    `labelPlacement` ('center'), `increasedLineWidthForHitTesting`, `zIndex`,
    `pointerEvents`. Edge types: `line`, `polyline`, `quadratic`, `cubic`.
  - Node style keys that matter for `html` nodes: `size`, `dx`, `dy`,
    `innerHTML`, `zIndex`, `pointerEvents`, `ports` (array of
    `{ key, placement: 'top' | 'right' | 'bottom' | 'left' | [x, y] }`).
  - Plugins (public view only): `grid-line`, `toolbar` / own DOM buttons.
- Documentation: <https://g6.antv.antgroup.com/en/manual/getting-started/quick-start>
  (the site intermittently returns 500; the typings in `node_modules` are the
  authoritative fallback).

## 3. `GraphCanvas` prop surface (owned by agent A)

File: `src/graph/GraphCanvas.jsx`, default + named export `GraphCanvas`.
Props (React Flow names on purpose, so `App.jsx` changes stay mechanical):

| Prop | Type | Semantics |
| --- | --- | --- |
| `nodes` | `Node[]` | Controlled. `Node = { id: string, type?: string, position: {x, y} (top-left, flow coords), selected?: boolean, dragging?: boolean, measured?: {width, height}, width?, height?, data: object }`. Default size before measurement: 160 × 80. |
| `edges` | `Edge[]` | Controlled. `Edge = { id, source, target, label?, type?: 'default', style?: {stroke, strokeWidth}, labelStyle?: {fill, fontSize, fontWeight, opacity}, labelBgStyle?: {fill, fillOpacity}, markerEnd?/markerStart?: {type: 'arrowclosed', color} , sourceHandle?, targetHandle? }` (exactly what `graphProjection.projectEdges` emits today). `sourceHandle`/`targetHandle` are **ignored**: G6 anchors edges on the card's rectangle boundary. `stroke` may be a CSS custom property reference such as `var(--distant-edge-color)`; resolve it against the container's computed style before handing it to the canvas. |
| `nodeTypes` | `{ [type]: Component }` | Component receives `{ id, data, selected, dragging }` like a React Flow custom node. Default type `'default'` → a plain card. |
| `onNodesChange(changes)` | fn | Section 4. |
| `onEdgesChange(changes)` | fn | Only `{ type: 'remove', id }` (Delete key on a selected edge) and `{ type: 'select', id, selected }`. |
| `onBeforeDelete({ nodes, edges })` | async fn → `boolean \| { nodes, edges }` | Called before Delete/Backspace removes anything. `false` cancels. |
| `onNodesDelete(nodes)` | fn | After confirmation, with the removed nodes. Then `onNodesChange([{type:'remove', id}…])` and `onEdgesChange([{type:'remove', id}…])` for the removed edges (incident edges included, like React Flow). |
| `onConnect(connection)` | fn | `{ source, target, sourceHandle, targetHandle }`. From `ConnectionLayer` (section 5). |
| `onConnectStart(event, { nodeId, handleId, handleType })` | fn | Idem. |
| `onConnectEnd(event)` | fn | Idem. Fires after `onConnect` or after a drop on empty canvas; `event` is the native pointer event (has `clientX/clientY`, `target`). |
| `isValidConnection(connection)` | fn → boolean | Idem. |
| `onNodeDragStart(event, node)` / `onNodeDragStop(event, node)` | fn | `node` is the **current model node** (from the `nodes` prop, with the final `position` already applied by the position changes emitted during the drag). |
| `onDoubleClick(event)` | fn | Double click on empty canvas. `event` is the native event (`clientX/clientY`, `target` = the `<canvas>`). |
| `onNodeDoubleClick(event, node)` / `onEdgeDoubleClick(event, edge)` | fn | |
| `onPaneClick(event)` | fn | Click on empty canvas; also emits `select:false` changes for every selected node and edge first. |
| `onPaneContextMenu(event)` / `onNodeContextMenu(event, node)` / `onEdgeContextMenu(event, edge)` | fn | `event.preventDefault()` is called by `GraphCanvas`. |
| `onSelectionStart(event)` / `onSelectionEnd(event)` | fn | Marquee start/end. |
| `onMove(event, viewport)` | fn | After every viewport transform, `viewport = { x, y, zoom }` (flow semantics). |
| `fitView` | boolean | Fit once after the first draw that has ≥ 1 node (per mount), padding 0.1, max zoom 1. |
| `minZoom` / `maxZoom` | number | Default 0.5 / 2. Applied with `setZoomRange` whenever they change. |
| `translateExtent` | `[[minX, minY], [maxX, maxY]]` in flow coords | Clamp panning so the viewport never shows beyond it (React Flow semantics). Default infinite. |
| `nodesDraggable` / `nodesConnectable` / `elementsSelectable` | boolean | Default `true`. Public view passes `false`. |
| `background` | boolean | Default `false`. `true` enables the `grid-line` plugin (public view). |
| `controls` | boolean | Default `false`. `true` renders zoom-in / zoom-out / fit DOM buttons (`data-testid="graph-controls"`, buttons `graph-zoom-in`, `graph-zoom-out`, `graph-fit-view`). |
| `className` / `style` | | Forwarded to the root element. |

Interaction matrix (replaces the React Flow props `selectionOnDrag`,
`panOnDrag={[1]}`, `panOnScroll`, `panActivationKeyCode="Space"`,
`selectionMode=Partial`, `multiSelectionKeyCode="Shift"`,
`selectionKeyCode={null}`, `zoomOnDoubleClick={false}`,
`selectNodesOnDrag={false}`):

| Gesture | Result |
| --- | --- |
| Plain left-drag on empty canvas | Marquee selection. Partial mode: a node is selected when its rectangle intersects the box. While the box grows, emit `select` changes for nodes entering/leaving the box (batched per pointer move). Draw the box as a DOM `<div data-testid="selection-box">` inside the root so tests can see it. `onSelectionStart` at the first move, `onSelectionEnd` on pointer up. |
| Shift + left-drag on empty canvas | Nothing (no marquee, no pan). |
| Middle-button drag, or Space held + left-drag | Pan. |
| Wheel / trackpad scroll | Pan (`scroll-canvas`). |
| Ctrl/Cmd + wheel, pinch | Zoom around the pointer, within `[minZoom, maxZoom]`. |
| Double click on empty canvas | `onDoubleClick`; never zoom. |
| Click on node | `select: true` for the node plus `select: false` for every other selected node (unless Shift). With Shift: toggle only that node. Then nothing else — `App.jsx` decides about the CCN. |
| Click on empty canvas | `select: false` for all selected nodes and edges, then `onPaneClick`. |
| Drag a node | `onNodeDragStart`, then `position` changes (`dragging: true`) for the dragged node **and every other selected node when the dragged node is itself selected**, on each pointer move; on release a final `position` change with `dragging: false` for the same set, then `onNodeDragStop(event, node)`. Dragging never changes selection. |
| Click on edge | Edge selected (internal state + `onEdgesChange` select change), node selection cleared. |
| Delete / Backspace while focus is not in an input/textarea/contenteditable | Delete flow of section 3 (`onBeforeDelete` → `onNodesDelete` → remove changes). |
| Escape | Nothing in `GraphCanvas` (App owns it). |

## 4. Change protocol (`onNodesChange`)

`GraphCanvas` emits arrays of changes in React Flow's shape; `App.jsx` applies
them with `applyFlowNodeChanges` (agent D reimplements `applyNodeChanges`
natively in `src/utils/flowNodeChanges.js`, no `@xyflow/react` import):

- `{ type: 'position', id, position: {x, y}, dragging: boolean }`
- `{ type: 'select', id, selected: boolean }`
- `{ type: 'dimensions', id, dimensions: { width, height } }` — emitted by the
  node host's `ResizeObserver` (section 5) whenever the card's
  `offsetWidth/offsetHeight` change; React Flow stored it as
  `node.measured = { width, height }`, keep that.
- `{ type: 'remove', id }`
- `{ type: 'add', item }` and `{ type: 'replace', id, item }` are applied by
  `applyNodeChanges` but never emitted by `GraphCanvas`.

Props → G6 sync (`src/graph/syncGraphData.js`, pure, unit-tested): given the
previous and next `nodes`/`edges` arrays and the last G6 datum per id, compute
`{ addNodes, updateNodes, removeNodeIds, addEdges, updateEdges, removeEdgeIds,
stateChanges }`; `GraphCanvas` applies them and calls `draw()` once per React
commit. Rules: compare by object identity first (unchanged reference ⇒ no
work); a `position` equal to G6's current position is not an update (so echoing
back a drag never fights the drag); `selected` maps to G6 state `'selected'`;
`measured` maps to `style.size` + `dx/dy` + `x/y` recomputed. Node z-order:
selected and dragging nodes above the rest. During a G6 drag, G6 owns the
position; the adapter must not write positions for ids currently being dragged.

Measurement: the host div reports its own size; the card's CSS `scale()` for
the CCN does not change `offsetWidth`, which is the intended React Flow
behaviour (dimensions exclude transforms).

## 5. Node host, handles and connections (agent A hosts, agent B fills)

Host element per node, created once by `GraphCanvas` and reused for the node's
lifetime:

```html
<div class="graph-node" data-graph-node data-id="<node id>" data-testid="graph-node"
     data-selected="true|false" data-dragging="true|false" data-node-type="<type>">
  <!-- portal target: the nodeTypes component renders here -->
</div>
```

The G6 html node wraps this host; the wrapper must not clip (`overflow:
visible`) and must not intercept pointer events outside the card. The card's
existing DOM contract is unchanged: `data-testid="node-drag-handle"` (the card
body), `node-title`, `node-subtitle`, `node-subtitle-line`, the rename
`<input aria-label="Rename …">`, `data-unplaced`, `role="group"`.

Connection handles (agent B, in `CustomNode.jsx`, replacing React Flow's
`<Handle>`): eight small DOM dots on the card border:

```html
<div data-handle data-handle-type="source" data-handle-position="top"
     data-handleid="top" data-testid="node-source-handle-top" class="…"></div>
```

Positions `top | right | bottom | left`; source ids `top/right/bottom/left`,
target ids `target-top/…`. Keep the current Tailwind look (sky for source,
violet for target, hidden until the card is hovered via `group-hover`).
Only the two `data-testid`s that exist today (`node-source-handle-top`,
`node-source-handle-bottom`) are required; add the other six for symmetry
(`node-source-handle-right`, `node-source-handle-left`,
`node-target-handle-top` …).

`src/graph/connection/ConnectionLayer.jsx` (agent B) is rendered by
`GraphCanvas` inside the root, after the canvas:

```jsx
<ConnectionLayer
  containerRef={rootRef}          // the GraphCanvas root element
  api={api}                       // section 7
  enabled={nodesConnectable}
  onConnectStart={…} onConnect={…} onConnectEnd={…} isValidConnection={…}
/>
```

Behaviour: a delegated `pointerdown` listener on the container for
`[data-handle]` elements (capture phase, `stopPropagation` +
`preventDefault` so G6's `drag-element` never starts); then pointer capture on
`document`; a preview line from the handle to the pointer drawn in an SVG
overlay `<svg data-testid="connection-preview" class="graph-connection-preview">`
(absolutely positioned over the root, `pointer-events: none`, present only
during a drag); on `pointerup`: hit-test with `document.elementsFromPoint` for
the closest `[data-graph-node]` (or `[data-handle]` inside one) → build
`{ source, target, sourceHandle, targetHandle }` (source = the node the drag
started on, `targetHandle` = the hit handle id or `null`); if a node was hit
and `isValidConnection(connection)` is true, call `onConnect(connection)`; in
every case call `onConnectEnd(nativePointerUpEvent)` afterwards (React Flow
order: `onConnect` then `onConnectEnd`). Dragging from a **target** handle
connects in reverse (source = hit node). Touch events are out of scope.

## 6. DOM and test contract (agent F consumes, agents A/B provide)

| Was (React Flow) | Now |
| --- | --- |
| `.react-flow` | `.graph-canvas` / `[data-testid="graph-canvas"]` (the `GraphCanvas` root). `data-graph-ready="true"` once the first draw completed. |
| `.react-flow__pane` | `[data-testid="graph-pane"]` = the `<canvas>` element G6 renders into (`GraphCanvas` sets the attribute). Clicks at coordinates on it are clicks on empty canvas. |
| `.react-flow__viewport` transform | `window.__graphApi.getViewport()` → `{ x, y, zoom }` (flow semantics). No DOM transform exists. |
| `.react-flow__node`, `[data-id="…"]` | `[data-graph-node]`, `[data-graph-node][data-id="…"]` |
| `.react-flow__node.selected` | `[data-graph-node][data-selected="true"]` |
| `.react-flow__handle`, `.react-flow__handle.source/.target` | `[data-handle]`, `[data-handle][data-handle-type="source"]`, `[data-handle-position="top"]` |
| `.react-flow__edge`, edge count | no DOM; `window.__graph.getEdgeData().length` via `page.evaluate` |
| `.react-flow__edge-textwrapper` / edge label DOM | no DOM; `window.__graphApi.getEdgeLabelScreenPosition(edgeId)` |
| `.react-flow__connectionline` | `[data-testid="connection-preview"]` |
| `.react-flow__selection` (marquee) | `[data-testid="selection-box"]` |
| `.react-flow__nodesselection` (group rectangle around a multi-selection) | does not exist any more. Steps that clicked its gap must click empty canvas next to the selected nodes instead. |
| `.react-flow__controls`, `.react-flow__background` | `[data-testid="graph-controls"]`, G6 grid plugin (no stable DOM) |
| `window.ydoc`, `window.__lastDragUpdate`, `window.__lastConnectEnd`, `window.__layoutMetrics`, `window.__zoomMetrics` | unchanged (App owns them) |
| — | `window.__graph` = the G6 `Graph` of the most recently mounted `GraphCanvas`; `window.__graphApi` = its api object (section 7). Cleared on unmount. |

Dragging nodes in Playwright keeps working through `page.mouse` with steps (the
existing `dragNode` helper); G6 listens to pointer events on the DOM card.

## 7. Graph API (`useGraphApi`) — replaces `useReactFlow`

Files: `src/graph/GraphApiContext.jsx` (provider + hooks; skeleton already in
place, agent A completes `src/graph/graphApi.js`). `GraphApiProvider` wraps the
room the way `ReactFlowProvider` did, so components above and beside
`GraphCanvas` (e.g. `useFlowAnimation`, `InlineEdgeLabelInput`, the command
layer) can call the api; `GraphCanvas` attaches the live G6 instance to it on
mount and detaches on unmount. Before attach, getters return identity values
and setters are no-ops that return resolved promises.

```ts
interface GraphApi {
  getViewport(): { x: number; y: number; zoom: number };
  setViewport(viewport, options?: { duration?: number; easing?: (t: number) => number }): Promise<void>;
  fitView(options?: { padding?: number; duration?: number; minZoom?: number; maxZoom?: number; nodes?: {id}[] }): Promise<void>;
  zoomTo(zoom: number, options?: { duration?: number }): Promise<void>;
  screenToFlowPosition(point: { x: number; y: number }): { x: number; y: number }; // client coords in
  flowToScreenPosition(point): { x: number; y: number };                           // client coords out
  getNodes(): Node[];                      // the current `nodes` prop (model, not G6)
  getNode(id): Node | undefined;
  getEdges(): Edge[];
  updateNodeInternals(ids: string | string[]): void; // re-measure hosts, emit dimensions changes if changed
  getEdgeLabelScreenPosition(edgeId): { x: number; y: number } | null; // client coords of the label centre (or edge midpoint)
  onViewportChange(listener: (viewport) => void): () => void; // unsubscribe
  getGraph(): import('@antv/g6').Graph | null;
  isAttached(): boolean;
}
```

`src/graph/useViewportChange.js` exports `useViewportChange(callback)` (the
`useOnViewportChange({ onChange })` replacement).

`setViewport` with a duration animates zoom and translation together and ends
exactly on the requested viewport (±0.5 px, ±0.001 zoom). `fitView` honours
`padding` as a fraction of the content box like React Flow and `maxZoom`
default 1 (React Flow's fit never zooms past 1 in this app because the layout
code passes `maxZoom`/computes it that way — keep 1).

## 8. Ownership map

| Agent | Owns (create/modify) | Must not touch |
| --- | --- | --- |
| **A — canvas core** | `src/graph/GraphCanvas.jsx`, `src/graph/graphApi.js`, `src/graph/GraphApiContext.jsx` (complete the skeleton), `src/graph/useViewportChange.js`, `src/graph/syncGraphData.js`, `src/graph/behaviors/*` , `src/graph/graphCanvas.css` (if needed), `tests/unit/syncGraphData.test.js`, `tests/unit/graphApi.test.js`, `tests/component/graph-canvas.browser.test.jsx` (+ a Gherkin feature if business-readable), `vitest.config.js` (`optimizeDeps.include` for `@antv/g6`) | everything else |
| **B — cards & connections** | `src/components/CustomNode.jsx`, `src/contexts/NodeMeasurementContext.jsx`, `src/utils/nodeMeasurementQueue.js` (if needed), `src/graph/connection/**`, `src/components/InlineEdgeLabelInput.jsx`, `src/public/PublicConceptNode.jsx`, `tests/unit/nodeMeasurementQueue.test.js`, `tests/unit/connectionLayer.test.js`, `tests/component/connection-layer.browser.test.jsx` | `GraphCanvas.jsx`, `App.jsx`, e2e |
| **D — layout & geometry** | `src/utils/flowNodeChanges.js`, `src/utils/flowLayoutGeometry.js`, `src/utils/cytoscapeLayout.js`, `src/utils/fcoseAnimation.js`, `src/hooks/useFlowAnimation.js`, `src/hooks/useGraphBounds.js`, `src/utils/graphGeometryIndex.js`, `src/commands/types.js` (JSDoc only), `tests/unit/flowNodeChanges.test.js`, `tests/unit/fcoseAnimation.test.js`, `tests/unit/graphGeometryIndex.test.js`, `tests/unit/coreUtilities.test.js` (if it covers these) | `App.jsx`, component tests that mount React Flow (phase 2) |
| **F — e2e infrastructure** | `e2e/support/graph-helpers.ts` (replaces `react-flow-helpers.ts`; delete the old file), `e2e/fixtures/graph-page.ts`, every `e2e/steps/*.steps.ts`, `e2e/README.md`, `tests/unit/reactFlowViewport.test.js` → `tests/unit/graphViewport.test.js`, `my-react-flow-app/CLAUDE.md` section "Critical: React Flow Drag Testing" | `src/**` |
| **E (phase 2) — integration** | `src/App.jsx`, `src/main.jsx`, `src/public/PublicGraphView.jsx`, `tests/component/renderers/render-graph-workspace.jsx`, the component tests that import `@xyflow/react`, `package.json` (remove `@xyflow/react`), `my-react-flow-app/CLAUDE.md`, `AGENTS.md` | — |

Shared rules:

- Test-first at the lowest proving layer (see `my-react-flow-app/CLAUDE.md`).
  Unit for pure code, Vitest component (Chromium) for DOM/G6 behaviour,
  Playwright only for cross-service behaviour. Business-readable behaviour is
  Gherkin.
- Run only your own test files: `npx vitest run --project unit <file>` /
  `npx vitest run --project component <file>`. Never run whole lanes or e2e.
- `npx eslint <your files>` must be clean for the files you touched.
- Do not commit. Do not edit this contract. Write deviations and open questions
  in `plans/g6-port/notes-<letter>.md`.
- Keep existing `data-testid`s. Keep comments that explain *why*.
- `@xyflow/react` imports must be gone from every file you own when you finish.
