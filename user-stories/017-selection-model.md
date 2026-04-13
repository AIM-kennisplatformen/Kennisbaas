# 017: Selection Model

## User Story

**As a** graph editor user,
**I want** to select multiple nodes using Shift-drag (selection box) or Shift-click, and perform batch operations on them,
**so that** I can efficiently manipulate groups of nodes together.

## Description

This story implements the multi-selection model (UX spec §14):

- **Shift-drag** on empty canvas draws a selection box. All nodes overlapping the box become "selected" but none of them become the CCN.
- **Shift-click** on a node adds it to the selection set without making it the CCN. If the selection set was empty, the CCN and the Shift-clicked node form the initial set.
- **Batch move**: Dragging one selected node moves all selected nodes.
- **Batch delete**: Delete/Backspace removes all selected nodes and their attached edges (cascade per story 012).
- **Deselect**: Click a node (sets CCN), click canvas background, or press Escape.
- **Edges cannot be selected** — they are interacted with only via right-click or double-click (§14.3).

Selection is a local UI concern. Each user has their own independent selection set — it does not sync to other collaborators. However, the resulting mutations (batch delete, batch move) do sync via Y.js.

**Source references:**
- UX spec §14 (Selection), §14.1 (selection box), §14.2 (Shift-click), §14.3 (edges and selection)
- Technical design §7.6 (Selection Model)

## Acceptance Criteria

### AC-1: Shift-drag creates selection box

```gherkin
Given the graph canvas has multiple nodes
When I hold Shift and drag on an empty area of the canvas
Then a selection box rectangle appears following my drag
And all nodes that overlap the selection box become selected (highlighted)
And no node becomes the CCN
```

### AC-2: Shift-click adds to selection

```gherkin
Given node A is the CCN
When I Shift-click node B
Then nodes A and B are both selected
And neither A nor B changes CCN status (A remains CCN)
```

### AC-3: Shift-click with empty selection

```gherkin
Given node A is the CCN and no selection set exists
When I Shift-click node B
Then nodes A and B form the selection set
And multi-select visual indicators appear on both
```

### AC-4: Batch move

```gherkin
Given nodes A, B, and C are selected
When I drag node A by 100px to the right
Then nodes B and C also move 100px to the right
And all three positions update in Y.js
```

### AC-5: Batch delete

```gherkin
Given nodes A, B, and C are selected
And node A has edges to D and E
When I press Delete or Backspace
Then nodes A, B, and C are deleted from Y.js
And the edges A→D and A→E are cascade-deleted
And nodes D and E remain on the canvas
```

### AC-6: Deselect on click node

```gherkin
Given nodes A and B are selected
When I click on node C (without Shift)
Then all previous selections are cleared
And node C becomes the CCN
```

### AC-7: Deselect on click canvas

```gherkin
Given nodes A and B are selected
When I click on the canvas background
Then all selections are cleared
```

### AC-8: Deselect on Escape

```gherkin
Given nodes A and B are selected and no edit mode is active
When I press Escape
Then all selections are cleared
```

### AC-9: Edges cannot be selected

```gherkin
Given an edge exists between nodes A and B
When I Shift-click on the edge
Then the edge is not added to any selection set
And the selection state is unchanged
```

### AC-10: Selection is local only

```gherkin
Given two clients A and B connected to the same team room
When client A selects nodes X, Y, Z
Then client B does not see any selection highlights on X, Y, Z
But when client A batch-deletes the selection, client B sees the deletions
```

### AC-11: Collaborative batch move sync

```gherkin
Given client A selects and drags three nodes to new positions
Then client B sees all three nodes move to their new positions within 2 seconds
```

### AC-12: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **React Flow selection**: React Flow has built-in `selectionOnDrag` and `selectionMode` props. Configure `selectionOnDrag={true}` only when Shift is held. Use `panOnDrag` with modifier key detection.
- **Shift detection**: Listen for keyboard events to track whether Shift is held. Set `selectionOnDrag` and `selectionKeyCode` on the `<ReactFlow>` component accordingly. The default `selectionKeyCode="Shift"` may work out of the box.
- **Batch move**: React Flow's `onNodesChange` handles multi-select drag natively when nodes are marked as selected. Ensure position changes write to Y.js via `updateEntityPosition` for each moved node.
- **Batch delete**: Collects all selected node IDs, then calls `deleteEntity()` for each in a single Y.js transaction.
- **Visual treatment**: Selected nodes should have a distinct visual indicator (e.g., selection ring or highlight) separate from the CCN visual treatment.

## Dependencies

None — uses React Flow's built-in selection mechanisms.
