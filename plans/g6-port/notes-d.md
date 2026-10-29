# Agent D notes: layout and geometry

Scope: contract §8 row D. No `@xyflow/react` import is left in any file I own
(`grep -rn xyflow` over them is empty). Nothing committed.

## Files

| File | Change |
| --- | --- |
| `src/utils/flowNodeChanges.js` | New native `applyNodeChanges(changes, nodes)` (exported). `applyFlowNodeChanges` delegates to it. `applyNodeSelection` and `restoreNodePositions` are unchanged. |
| `tests/unit/flowNodeChanges.test.js` | New: 33 tests. Covers each change type at its boundaries, reference stability, unknown ids, mixed batches, `add`/`replace`, and the wrapper guarantees. Inputs are frozen, so any mutation throws. |
| `src/utils/fcoseAnimation.js` | `sameViewport` compares within ±0.5 px / ±0.001 zoom instead of exactly (see deviation 5). |
| `tests/unit/fcoseAnimation.test.js` | +4 tests: on cancel the viewport is restored when it is exactly on, or within rounding of, the last frame, and kept after a user pan or zoom. |
| `src/hooks/useFlowAnimation.js` | `useReactFlow()` is replaced by `useGraphApi()`, with stable `getViewport`/`setViewport` wrappers that call `api.getViewport()` / `api.setViewport(v, o)`. No other behaviour changed. |
| `src/utils/flowLayoutGeometry.js`, `src/utils/cytoscapeLayout.js`, `src/utils/graphGeometryIndex.js` | Comments and JSDoc only. The internal helper `reactFlowToCytoscape` is renamed to `toCytoscapeElements`; it is not exported. Exports, constants and behaviour are unchanged. |
| `src/commands/types.js` | JSDoc only. Adds the local `GraphNode` and `GraphViewport` typedefs. `FlowOperations` now documents the graph-api signatures; the property names stay the same. |
| `src/hooks/useGraphBounds.js` | No change needed. It only reads `position` and `measured`/`width`/`height` (through `graphGeometryIndex`). |

## Deviations from React Flow 12.8.5 `applyNodeChanges`

I checked against `node_modules/@xyflow/react/dist/esm/index.mjs`
(`applyChanges`/`applyChange`). Effective changes produce the same values. The
batch semantics are also the same: `remove`/`replace` discards every other
change for that id, both earlier and later ones, and the last one wins. Field
changes apply in order. Unknown ids are ignored. `add` items are inserted after
everything else, at `index` when given. `add`/`replace` items are shallow-copied.

1. **Identity is kept when nothing changes.** React Flow always returned a new
   array and copied every record that had any change, including a redundant
   `select`. The native version returns the original record when its changes
   are net-zero, and the original array when no record changed and nothing was
   added. With `setNodes` this means React bails out instead of re-rendering.
2. **A missing flag counts as `false`.** A `select:false`, `dragging:false` or
   `resizing:false` on a record without that field is a no-op, so the field
   stays absent. React Flow wrote `false`. No consumer compares these flags with
   `=== false`; I grepped `src`.
3. **`dimensions` writes a new `measured` object.** React Flow did
   `element.measured ??= {}; element.measured.width = …`, which mutated the
   `measured` object shared with the *previous* record. Nothing relies on that.
   `graphProjection` compares geometry by value, and `graphGeometryIndex` keys
   on record identity. `setAttributes` (`true | 'width' | 'height'`) and boolean
   `resizing` are supported, as in React Flow.
4. **`applyFlowNodeChanges` is now a thin wrapper.** Its documented guarantee
   was that redundant select notifications do not copy records and do not
   change the controlled array. `applyNodeChanges` now provides that for every
   batch, including structural ones (React Flow copied those records inside
   add/remove/replace batches). The name stays because `App.jsx` imports it.
5. **fcose cancel checks the viewport with a tolerance.** `cancel()` restores
   the initial viewport only if the canvas still shows the animation's last
   frame. That check used exact float equality, but contract §7 only promises
   ±0.5 px / ±0.001 zoom. I aligned it with the contract; a user pan or zoom
   moves far more than that.
6. **Default footprints are not uniform, and I left them that way.**
   `cytoscapeLayout` (layout input) and `fcoseAnimation` (invalidation key) fall
   back to **200×120**. `flowLayoutGeometry`, `graphGeometryIndex`,
   `graphProjection` and `useFlowAnimation.calculateFitViewport` fall back to
   **160×80**. The layout default is deliberately larger (see the comment in
   `cytoscapeLayout.js`). All of them read `node.measured?.width/height` first,
   so once the host reports `dimensions` the fallback never applies.

## For agent E (integration)

- **Provider.** `useFlowAnimation` now needs a `GraphApiProvider` ancestor.
  Without one it throws `useGraphApi requires a GraphApiProvider ancestor.`
  Replace `<ReactFlowProvider>` at `App.jsx` ~2727. A temporary SSR smoke test
  (deleted again) confirmed the hook renders under `GraphApiProvider` with an
  attached fake api and throws without one.
- **`tests/component/flow-animation.browser.test.jsx`** (yours to port) mounts
  `ReactFlowProvider` + `<ReactFlow>` + `useReactFlow`. Replace them with
  `GraphApiProvider` + `GraphCanvas` + `useGraphApi`. It polls
  `flow.getNodes().length` and, in the reduced-motion test, asserts that
  `flow.getViewport()` changed after `start`. Both need an **attached**
  `GraphCanvas`, because the detached api returns `[]` and the identity
  viewport.
- **`tests/unit/graphProjection.test.js` line 2** still does
  `import { applyNodeChanges } from '@xyflow/react'`. That file is in nobody's
  ownership row. Change it to
  `import { applyNodeChanges } from '../../src/utils/flowNodeChanges';`.
  I verified it with a temporary sed copy (deleted again): 32/32 green across
  both copies, so the native function passes it unchanged.
- **`App.jsx` line 344** destructures `setViewport, getViewport, getNodes,
  updateNodeInternals, screenToFlowPosition, flowToScreenPosition, fitView`.
  In the current `graphApi.js` skeleton only `getNode` uses `this`, so
  destructuring those seven is safe. Re-check against agent A's final file.
  `useCommandDispatch` passes them on as `ctx.flow`; the shape is in
  `commands/types.js`.
- **Places where App.jsx relied on `applyNodeChanges` quirks.** I read
  `onNodesChange` (~697–870) and found nothing that breaks:
  - After applying the changes, App copies every node named in a `dimensions`
    change to advance `subtitleMeasurementKey`. It keys off the incoming
    `changes`, not the result, so freshness still advances when the size did
    not change.
  - `window.__lastDragUpdate` reads `updatedNodes.find(id).position`, which
    is still correct.
  - The CCN timer and the other side effects inside the `setNodes` updater run
    before the return value matters. A same-array return only skips a render.
  - The drag/multi-select heuristics (`isDragOperation`, `deselectOthers`)
    only build the change list. They do not depend on new identities.
  - Behaviour change, and the intended one: a batch of only redundant
    notifications (G6 echoing positions, `select:false` for already-unselected
    nodes) no longer re-renders App.

## Requirements on agent A's graph api (from my consumers)

1. **`setViewport(v, { duration: 0 })` must apply synchronously.** A
   `getViewport()` right after it must return `v` within the §7 tolerance. Every
   layout frame relies on this (`useFlowAnimation` randomize/avsdf/cola and
   `fcoseAnimation`), as does `fcoseAnimation.cancel()`. React Flow did the
   same, because d3-zoom `transform` with duration 0 is synchronous. The frames
   do not await the returned promise, so it must never reject, including while
   detached or after the graph is destroyed.
2. **Programmatic `setViewport`/`fitView` must not clamp to the canvas zoom
   range or `translateExtent`.** In `@xyflow/system` 0.0.69,
   `setViewport → setTransform → d3Zoom.transform` has no constrain step; only
   gestures and `panBy` are constrained. G6 `zoomTo` clamps to `zoomRange`
   (`node_modules/@antv/g6/lib/runtime/viewport.js` ~136–139), so a
   `setZoomRange([minZoom, maxZoom])` would clamp layout frames.
   - Layout animations target `min(fitZoom, 1)` for the *post-layout* bounds.
     After a spreading fCoSE run (nodeSeparation 600, idealEdgeLength 900) that
     can fall below App's dynamic `minZoom`, which is computed from the
     *pre-layout* bounds.
   - If frames are clamped, the layout ends up only partly fitted. The cancel
     check in `fcoseAnimation` then sees a viewport that is off by more than
     the tolerance and does not restore it.
3. **`fitView` options.** `navigationCommands.js` ~107 calls
   `ctx.flow.fitView({ padding: 0.1, duration: 500, minZoom: 0 })`.
   `minZoom` **is** in the §7 signature. Its meaning must be "lower bound for
   the computed fit zoom, overriding the canvas `minZoom` prop", which again
   means no `zoomRange` clamp (point 2). The intent is documented at that call
   site (issue #99).
4. **Other `setViewport` callers with a duration.** `zoomTo100Command` passes
   `{ duration: 500 }`. App's selection auto-pan passes
   `{ duration: 500, easing: (t) => t * (2 - t) }`. Neither is my code; they are
   listed here for completeness.

## Tests run (all green)

```bash
cd my-react-flow-app
npx vitest run --project unit tests/unit/flowNodeChanges.test.js tests/unit/fcoseAnimation.test.js \
  tests/unit/graphGeometryIndex.test.js tests/unit/coreUtilities.test.js \
  tests/unit/graphProjection.test.js tests/unit/schemaSessionUtilities.test.js
# 6 files, 107 tests passed
npx eslint src/utils/flowNodeChanges.js src/utils/flowLayoutGeometry.js src/utils/cytoscapeLayout.js \
  src/utils/fcoseAnimation.js src/hooks/useFlowAnimation.js src/hooks/useGraphBounds.js \
  src/utils/graphGeometryIndex.js src/commands/types.js tests/unit/flowNodeChanges.test.js \
  tests/unit/fcoseAnimation.test.js
# clean
```

- `graphProjection.test.js` uses `applyFlowNodeChanges` from my module.
  `schemaSessionUtilities.test.js` imports `updateNodePositions` from
  `cytoscapeLayout`. I ran both because they cover my files.
- Red runs before the code changes:
  - `flowNodeChanges.test.js`: 31 of 33 failed. The 2 wrapper tests that
    already held passed.
  - `fcoseAnimation.test.js`: only the "within renderer rounding" case failed.

## Open risks

- `useFlowAnimation` has no runnable owning test in this phase, because its
  component test still mounts React Flow. Its coverage depends on agent E's
  port of `flow-animation.browser.test.jsx`.
- Behaviour from deviation 1 (fewer renders) is visible only in the component
  and e2e lanes. A test that waited for a re-render triggered by a no-op change
  would now hang. I know of none.
