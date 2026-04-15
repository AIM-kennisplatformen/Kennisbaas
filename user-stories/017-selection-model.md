# 017: Selection Model

## User Story

**As a** graph editor user,
**I want** to multi-select nodes via Shift-click and Shift-drag for batch operations, independently of which node is the CCN,
**so that** I can efficiently manipulate groups of nodes without interfering with the wiki editor panel or viewport behaviour.

## Description

Selection and CCN (Current Context Node) are entirely independent concepts:

1. **CCN** — the single node whose wiki editor is open in the DetailPanel. Set by clicking a node. Triggers viewport animation, distance-based styling, and detail panel appearance.
2. **Selection** — the set of nodes chosen for batch operations (move, delete). Managed exclusively via Shift-click and Shift-drag.

A node can be both CCN and selected simultaneously. The CCN visual treatment takes precedence over the selection highlight when both apply.

### Interaction model

| Action | Effect on CCN | Effect on selection set |
|---|---|---|
| Click a node | Becomes CCN; opens wiki editor; viewport animates | No change |
| Shift-click a node | No change | Toggles that node in/out of the set |
| Shift-drag on canvas | No change | All nodes inside the box are **added** to the set |
| Shift-click on canvas | No change | Selection set is emptied |
| Right-click canvas with N selected | No change | Shows "Deselect N concepts" menu item |
| Press Escape (no edit mode active) | No change | Selection set is emptied |

Key rules:
- Clicking a node (without Shift) does NOT affect the selection set — it only sets the CCN.
- Selection is purely local UI state — it does not sync to collaborators. The resulting mutations (batch delete, batch move) do sync via Y.js.
- Edges cannot be selected — they are interacted with only via right-click or double-click.
- There is no single-selection enforcement in `onNodesChange`. React Flow's native multi-selection is not suppressed.

**Source references:**
- UX spec §14 (Selection), §14.1 (selection box), §14.2 (Shift-click), §14.3 (edges and selection)
- Technical design §7.6 (Selection Model)

## Acceptance Criteria

### AC-1: Click sets CCN, does not affect selection

```gherkin
Given nodes A and B are selected
When I click node C (without Shift)
Then node C becomes the CCN
And the DetailPanel opens for node C
And the viewport animates to center on C
And nodes A and B remain selected
```

### AC-2: Shift-click toggles selection, does not affect CCN

```gherkin
Given node A is the CCN
When I Shift-click node B
Then node B is added to the selection set
And node A remains the CCN
And the DetailPanel stays open for node A
And the viewport does not animate
```

### AC-3: Shift-click removes from selection

```gherkin
Given nodes B and C are selected
When I Shift-click node B
Then node B is removed from the selection set
And node C remains selected
```

### AC-4: Shift-drag adds to selection, never toggles

```gherkin
Given node A is already selected
When I hold Shift and drag a selection box that covers nodes A, B, and C
Then nodes A, B, and C are all selected
And no node is toggled out of the selection
And no node becomes CCN
And the viewport does not animate
```

### AC-5: Shift-click on canvas clears selection

```gherkin
Given nodes A, B, and C are selected
When I Shift-click on the canvas background
Then the selection set is emptied
And the CCN (if any) is unchanged
```

### AC-6: Context menu shows deselect item when selection exists

```gherkin
Given 3 nodes are selected
When I right-click on the canvas background
Then the context menu includes an item "Deselect 3 concepts"
And I click that item
Then the selection set is emptied
```

### AC-7: Context menu hides deselect item when no selection

```gherkin
Given no nodes are selected
When I right-click on the canvas background
Then the context menu does not include a "Deselect" item
```

### AC-8: No single-selection enforcement

```gherkin
Given the onNodesChange handler in App.jsx
Then there is no logic that deselects other nodes when a single node is clicked
And React Flow's native multi-selection is not suppressed
```

### AC-9: Batch move

```gherkin
Given nodes A, B, and C are selected
When I drag node A by 100px to the right
Then nodes B and C also move 100px to the right
And all three positions sync to Y.js
```

### AC-10: Batch delete

```gherkin
Given nodes A, B, and C are selected
And node A has edges to D and E
When I press Delete or Backspace
Then nodes A, B, and C are deleted from Y.js
And the edges A→D and A→E are cascade-deleted
And nodes D and E remain on the canvas
And if any deleted node was the CCN, the DetailPanel closes
```

### AC-11: Escape clears selection

```gherkin
Given nodes A and B are selected and no edit mode is active
When I press Escape
Then the selection set is emptied
And the CCN (if any) is unchanged
```

### AC-12: Visual treatment distinction

```gherkin
Given node A is the CCN and node B is selected (not CCN)
Then node A displays CCN styling (warm background, scale 1.2, entity-color shadow)
And node B displays selection styling (blue background, scale 1.05, blue shadow)
And the two visual treatments are clearly distinguishable
```

### AC-13: Edges cannot be selected

```gherkin
Given an edge exists between nodes A and B
When I Shift-click on the edge
Then the edge is not added to the selection set
```

### AC-14: Selection is local only

```gherkin
Given two clients A and B connected to the same team room
When client A selects nodes X, Y, Z
Then client B does not see any selection highlights on X, Y, Z
But when client A batch-deletes the selection, client B sees the deletions
```

### AC-15: Collaborative batch move sync

```gherkin
Given client A selects and drags three nodes to new positions
Then client B sees all three nodes move to their new positions within 2 seconds
```

## Technical Notes

### Files to modify

- **`App.jsx`** — `onNodesChange` callback:
  - Remove the single-selection enforcement block entirely (the `deselectOthers` logic).
  - Decouple CCN activation from React Flow `selected` state: clicking a node calls `setSelectedNode()` (CCN) but does NOT touch `node.selected` (the React Flow selection flag).
  - Shift-click and Shift-drag should only manipulate `node.selected` through React Flow's native mechanism, never triggering `setSelectedNode`.
  - Add Shift-click-on-canvas detection to clear all `node.selected` flags.

- **`App.jsx`** — `onPaneContextMenu` / `GraphContextMenu`:
  - Pass the count of selected nodes to the context menu.
  - Add a `onDeselectAll` callback.
  - Conditionally render "Deselect N concepts" item.

- **`GraphContextMenu.jsx`**:
  - Accept `selectedCount` and `onDeselectAll` props.
  - Add the deselect menu item to `canvasItems` when `selectedCount > 0`.

- **`CustomNode.jsx`**:
  - No changes needed — `isFlowSelected` (`selected && !isCCN`) already provides the correct visual distinction.

### React Flow configuration

The `<ReactFlow>` component currently has `selectNodesOnDrag={false}`. This should remain, since regular click-drag should move nodes, not select them. React Flow's built-in `selectionKeyCode="Shift"` (the default) handles Shift-drag selection boxes natively.

### Relationship to CCN

The `selectedNode` state variable continues to track the CCN. It is set by:
- Single click on a node
- Wiki link navigation
- TodoDrawer item click

It is cleared by:
- Click on canvas background
- Deleting the CCN node
- Fit Map action

The React Flow `node.selected` flag is an entirely separate concern managed by React Flow's own selection system, only activated through Shift interactions.

### Batch operations

- **Batch move**: React Flow's `onNodesChange` handles multi-select drag natively when nodes are marked as selected. Ensure position changes write to Y.js via `updateEntityPosition` for each moved node.
- **Batch delete**: Collect all selected node IDs, then call `deleteEntity()` for each in a single Y.js transaction.

## Dependencies

- Story 012 (Node Deletion with Cascade) — batch delete reuses cascade logic

**Note:** Story 018 (Keyboard Shortcuts and Escape) wires the Escape key and Delete key for this selection model. Story 018 depends on this story, not the other way around.
