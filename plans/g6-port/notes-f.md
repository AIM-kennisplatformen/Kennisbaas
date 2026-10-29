# Notes — agent F (e2e infrastructure)

Scope: the Playwright suite no longer references React Flow DOM and compiles
against contract §6/§7. Nothing ran against a live stack. Verification was
static only (see the end of this file).

## What changed

- `e2e/support/react-flow-helpers.ts` is replaced by `e2e/support/graph-helpers.ts`:
  - **Selectors.** Every §6 selector is an exported constant (`GRAPH_CANVAS`,
    `GRAPH_CANVAS_READY`, `GRAPH_PANE`, `GRAPH_NODE`, `SELECTED_GRAPH_NODE`,
    `SOURCE_HANDLE`/`TARGET_HANDLE`, `CONNECTION_PREVIEW`, `SELECTION_BOX`,
    `GRAPH_CONTROLS`). Steps and `GraphPage` import these instead of writing
    literals.
  - **Typed globals.** `declare global { interface Window { __graph; __graphApi } }`
    types the two globals once, with minimal structural interfaces (no
    `@antv/g6` import in the test harness).
  - **Viewport readers.** `getViewport`, `waitForStableViewport` and
    `waitForAnimationComplete` read `window.__graphApi.getViewport()` and fail
    closed: a missing or detached api throws, it never returns identity.
  - **Edge readers.** `getRenderedEdges`, `getRenderedEdgeCount` and
    `renderedEdgeExists` read `window.__graph.getEdgeData()`.
    `getEdgeLabelScreenPosition`, `clickEdgeLabel` and `doubleClickEdgeLabel`
    click at `getEdgeLabelScreenPosition`. No step clicks an edge label today.
  - **Empty canvas.** `findEmptyCanvasPoint` and `isPaneAt` find a point that
    is truly empty (see below).
  - **Gestures.** `zoomViewport` (Ctrl + wheel), `panViewport` (middle-button
    drag) and `getNodeFlowPosition`.
  - **Pure helpers.** `parseViewport`, `viewportsEqual` and
    `fractionGridPoints`, unit-tested in `tests/unit/graphViewport.test.js`.
    That file replaces `tests/unit/reactFlowViewport.test.js`, which is
    deleted.
- `e2e/fixtures/graph-page.ts`: every method that touched React Flow DOM now
  uses §6/§7:
  - `getNodePosition` converts the host's on-screen top-left corner with
    `__graphApi.screenToFlowPosition`.
  - `spreadTwoNodesForDrag` places nodes through `screenToFlowPosition`.
  - Every blank-canvas action goes through `findEmptyCanvasPoint`.
- The step files were updated: graph, selection-model, node-deletion, common,
  authentication, identity-switcher, management-tabs, back-navigation,
  graph-subsets, knowledgebase-switching, public-site, title-editing,
  layout-controls, wiki-collaboration, zoom-bounds and connectable-handles, plus
  `support/auth-helpers.ts`. No step phrase changed. `bddgen` passes.
- Docs: `e2e/README.md` has a new section, "Graph canvas (AntV G6)", and
  `my-react-flow-app/CLAUDE.md` § "Critical: graph canvas (G6) pointer
  testing" replaces "Critical: React Flow Drag Testing".

### Why empty-canvas clicks inspect pixels

React Flow drew edges as SVG, so `elementFromPoint` returned the edge, and the
old "is this the pane?" scan skipped edges for free. G6 draws edges and their
labels on the `<canvas>`, so `elementFromPoint` returns the canvas for both an
edge and empty space. A blank-canvas click can therefore land on an edge and
become an edge click: the edge is selected, `onPaneClick` does not fire, and
the CCN does not clear.

`findEmptyCanvasPoint` accepts a candidate only when two conditions hold:

1. The point (and, optionally, its four neighbours at `margin`) hits
   `[data-testid="graph-pane"]`.
2. Every pane pixel in a ±12 px square around it has alpha 0, so no stroke,
   arrow, label or halo is drawn there.

I checked this in a scratch Chromium page (not the stack). It rejects points
on a stroked line and 8 px from it, rejects points under a DOM card, and
accepts clear points.

## What agents A, B and E must provide for these selectors to work

Items 1–5 go beyond the letter of the contract or pin down an ambiguity in it:

1. **`data-testid="graph-pane"` must be on G6's main-layer canvas.** With
   G6's default `enableMultiLayer: true` there are four `<canvas>` elements
   (background, main, label, transient). Only `main` receives pointer events;
   the others get `pointer-events: none` (`@antv/g6/lib/runtime/canvas.js`,
   `configCanvasDom`). Tag it with
   `graph.getCanvas().getLayer('main').getContextService().getDomElement()`.
2. **The main-layer canvas must stay readable and transparent where nothing
   is drawn.**
   - Use the default `g-canvas` 2D renderer, not WebGL or SVG.
   - Do not draw cross-origin images (they taint the canvas).
   - Do not put a background fill on the main layer. Keep multi-layer on, or,
     if you turn it off, do not set G6's `background` option; use CSS on the
     root instead.
   - Keep edges and labels on the main layer; G6 does this by default.
   - Keep `increasedLineWidthForHitTesting` at or below 20, so an edge's hit
     area stays inside the 12 px clearance.

   Otherwise `findEmptyCanvasPoint` throws ("no 2D context") or never finds a
   point, and every blank-canvas step fails closed.
3. **Node hosts must take pointer events.** G's HTML layer wrapper and camera
   (`$cameraContainer` and `$camera` in `@antv/g-lite`) are
   `pointer-events: none`, and the property is inherited. The html node
   element, or at least `[data-graph-node]` and the card, must compute
   `pointer-events: auto`. Playwright's `click()` actionability check,
   `reachablePointerPosition` (selection-model) and the ConnectionLayer's
   `elementsFromPoint` all depend on it.
4. **`data-selected` is always present, as `"true"` or `"false"`.** The
   not-selected assertions now expect `data-selected="false"`; the old check
   was "class does not contain `selected`".
5. **`data-graph-ready="true"` is required by `waitForGraphLoaded`**, by
   "the graph should become usable" (authentication) and by "the graph is
   visible" (identity-switcher). It must be set again after a remount, such as
   a knowledgebase switch or reload.
6. **Model measurements.** `__graphApi.getNode(id).measured.height` must be
   populated, with dimensions changes applied as `node.measured` (§4). The
   layout-controls steps "notes the rendered geometry" and "remeasured around
   its subtitle lines" read it.
7. **Marquee.** `[data-testid="selection-box"]` must be visible (non-zero size,
   `visibility: visible`) after the first ~half of the marquee drag (10
   pointer moves, a few hundred px), and hidden or removed after pointer up.
   `dragSelectionBox` now asserts it mid-drag.
8. **Connection preview.** `[data-testid="connection-preview"]` must contain an
   SVG `path`, `line` or `polyline` with non-zero length, a visible stroke and
   no hidden ancestor while the handle drag is active.
9. **Edge identities.** `window.__graph.getEdgeData()` items must carry
   `source` and `target` equal to the model's node ids (concept UUIDs, the same
   values as the hosts' `data-id`). Connectable-handles "client B should see the
   new edge on the canvas" reads them.
10. **Conversion input.** `__graphApi.screenToFlowPosition` takes client
    coordinates (§7), and its result must equal the model's `node.position`
    for the host's top-left corner. `spreadTwoNodesForDrag` writes Y.js
    positions with it.
11. **Connection end event.** `__lastConnectEnd` keeps App's shape
    (`{ x: clientX, y: clientY, at }`). ConnectionLayer must pass the native
    `pointerup` event; the step compares x and y with the integer drop point
    exactly.
12. **Gestures used by steps.**
    - Middle-button drag pans: `revealStableSelectionTarget` in
      selection-model.
    - A plain wheel pans and Ctrl + wheel zooms within the dynamic `minZoom`:
      zoom-bounds.
    - A plain left-drag on empty canvas draws the marquee.
13. **Public site.** The editor and `PublicGraphView` share the
    `data-testid="graph-canvas"` root. "the graph should be rendered from the
    collaborative document" asserts `graph-canvas` is visible and
    `public-graph-view` is absent. The visitor scenario clicks
    `public-concept-<uuid>` inside `PublicConceptNode`. With
    `elementsSelectable` and `nodesDraggable` set to `false`, the DOM click must
    still reach the card's own handler (agents B and E). No step asserts
    `graph-controls` today.

## Assertions changed or weakened

None was silently weakened. Every change in substance:

| Scenario / step | Before | Now | Effect |
| --- | --- | --- | --- |
| "No bounding box remains visible after the marquee selection is made" → `no selection bounding box should be visible` | `.react-flow__nodesselection-rect` hidden (passed vacuously when absent) | the DOM marquee was visible mid-drag (`dragSelectionBox`) and `[data-testid="selection-box"]` is hidden after release | A group rectangle *drawn on the canvas* would go undetected, because canvas shapes have no DOM. GraphCanvas draws none (§6). Agent A's component tests own that guarantee. The marquee is now observed positively. |
| `I click empty space inside the selection box` (`clickSelectionOverlayGap`) | click a pane point inside the union of the `.selected` rects (the overlay was already hidden after a marquee) | click an empty-canvas point inside the union of `[data-selected="true"]` host rects | Intent preserved. **No feature uses this step today.** |
| `client B should see the new edge on the canvas` | an edge DOM element with `aria-label="Edge from A to B"` | `window.__graph.getEdgeData()` holds an A–B edge (either direction) | Weaker in one respect: it proves G6 holds the edge, not that pixels were painted. An edge that is present but hidden or zero-opacity would pass. Edges have no DOM, so there is no closer signal short of pixel sampling. |
| `the viewport should not have changed` | CSS transform strings equal; a missing viewport gave `null === null` and passed | `getViewport()` deep-equal, exact; throws when detached | Stricter. |
| `every node card should have at least N flow units of clearance` | zoom fell back to 1 when the transform was missing | returns -1 (poll fails) while the api is detached | Stricter. |
| `… remeasured around its subtitle lines` | host height, card height, handle offsets | the same, plus `measured.height` in the model must grow | Stricter; it covers the new ResizeObserver → dimensions path. |
| Blank-canvas actions (`clickEmptyCanvas`, `contextClickEmptyCanvas`, `doubleClickCanvasAt`, marquee start, handle drop) | pane hit test via DOM | pane hit test plus transparent-pixel check | Preserves the old "not on an edge" property that SVG edges gave for free. |
| `graph should become usable`, `graph is visible`, `waitForGraphLoaded` | `.react-flow` and a node exist | `data-graph-ready="true"` and a `[data-graph-node]` exist | Stricter readiness. |
| Selected / not selected | `.selected` class present / absent | `data-selected="true"` / `"false"` | Stricter: the attribute must exist. |
| `getNodePosition` (connectable-handles "first node should not have moved") | the node's CSS translate (flow coordinates) | the host's on-screen top-left corner → `screenToFlowPosition` | Same semantics. A constant conversion offset cancels in the before/after comparison. |

## Left for agent E or the user

- **Feature text still names React Flow; I did not change it.** The rule was
  to change features only where a step names React Flow, and none does.
  - `e2e/features/zoom-bounds.feature`: the description (line 10, "React
    Flow's normal default of 0.5") and a scenario title (line 24, "… below
    React Flow's default minimum of 0.5").
  - `e2e/features/selection-model-collaboration.feature`: comment on line 9.

  Renaming the scenario changes its generated test title and report history.
  Decide this in phase 2.
- **Other sections of `my-react-flow-app/CLAUDE.md` still describe React
  Flow:** the architecture section and the E2E structure line
  "support/ # Y.js, API, and React Flow helpers". Agent E owns those.
- **`grep -rn "react-flow\|xyflow" e2e` still matches two lines in
  `e2e/README.md`** (24 and 318). Both are the package directory name
  `my-react-flow-app`.
- **`tests/unit/graphProjection.test.js` still imports `@xyflow/react`.** It is
  not mine.
- **No phrase-level step changes.** Where a step uses `graphPage`, it still
  does. I added no fixture to the identity-switcher step that must not use
  `graphPage`.

## Open risks

- **Untested against the real canvas.** Everything here is static or checked
  in a scratch page. The first phase-2 run validates items 1–3 above. If
  `findEmptyCanvasPoint` throws "Cannot hit-test the graph canvas", look at
  item 1 or 2 first.
- **Clearance at high zoom.** The 12 px clearance assumes G6's edge hit area
  is at most about 24 px wide. Labels are caught by the alpha check at any
  zoom, because their background is opaque.
- **`window.__graph` is the most recently mounted GraphCanvas.** If phase 2
  ever mounts a second canvas next to the editor, such as a preview, edge
  reads target the wrong graph.
- **Exact viewport comparison** in `waitForViewportStable` and
  `the viewport should not have changed` assumes `getViewport()` returns
  bit-identical numbers while nothing moves. That is true when the values are
  read straight from the G6 camera. A conversion that adds float noise per
  call would make these flaky. Keep `getViewport()` free of per-call
  arithmetic drift.

## Verification (static, 29 Oct 2026)

- `npx bddgen`: exit 0. No missing or duplicate step phrases.
- TypeScript: the project has no `tsconfig` and Playwright does not
  type-check. I used a scratch strict tsconfig over `e2e/**/*.ts`:
  `tsc -p <scratch>/tsconfig.e2e.json`. Its 129 lines of errors are identical
  before and after this change, and none is in new code. They are
  pre-existing `window.ydoc`/`yjsProvider` typings, `Promise.withResolvers`
  lib errors and implicit-any errors.
- `npx eslint e2e tests/unit/graphViewport.test.js`: 108 `no-empty-pattern`
  errors, all in the 36 generated `e2e/.features-gen/**` specs (playwright-bdd
  boilerplate, 3 per feature; known per `AGENTS.md`). The ESLint config only
  covers `*.js`/`*.jsx`, so the `.ts` files are not linted.
  `npx eslint tests/unit/graphViewport.test.js` is clean.
- `npx vitest run --project unit tests/unit/graphViewport.test.js`: 14/14
  passed.
- `grep -rn "react-flow\|xyflow" e2e tests/unit/graphViewport.test.js`
  (excluding the generated specs): only the two README lines that name the
  directory `my-react-flow-app`.
