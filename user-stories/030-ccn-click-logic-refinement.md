# 030: CCN Click Logic Refinement

## User Story

**As a** graph editor user,
**I want** only a deliberate single-click to make a node the Currently Central Node (CCN),
**so that** double-clicks, Shift-clicks, and other interactions do not accidentally change my focus context.

## Description

This story refines the CCN selection logic so that a node becomes CCN **only** on a plain single-click (no modifier keys, no double-click). The following interactions must NOT set the CCN:

- Double-clicking the title (starts inline edit)
- Clicking on UI affordances (buttons, icons on hover)
- Shift-clicking (adds to selection set instead)
- Selection via selection box (Shift-drag)

Additionally, the CCN visual treatment (already partially implemented) must be verified:
- CCN node: `scale(1.1)`, warm background `#ebe4da`, type-coloured box-shadow.
- Neighbour nodes (distance 1): slight de-emphasis.
- Distant nodes (distance > 1): 30% opacity (increasing to full on hover).

CCN state is local per user — each collaborator has their own independent CCN. However, the CCN determines which wiki is shown in the editor panel, and wiki edits sync via Y.js.

**Source references:**
- UX spec §5 (Currently Central Node), §5.1 (how a node becomes CCN), §5.2 (visual treatment)
- Technical design §7.5 (CCN)

## Acceptance Criteria

### AC-1: Single-click sets CCN

```gherkin
Given nodes A, B, and C exist on the canvas
When I single-click on node B (no modifier keys)
Then node B becomes the CCN
And the editor panel opens showing node B's details
```

### AC-2: Double-click does NOT set CCN

```gherkin
Given node A is the CCN
When I double-click on node B's title
Then node B's title enters inline edit mode
But the CCN remains node A
And the editor panel still shows node A
```

### AC-3: Shift-click does NOT set CCN

```gherkin
Given node A is the CCN
When I Shift-click on node B
Then node B is added to the selection set
But the CCN remains node A
```

### AC-4: Selection box does NOT set CCN

```gherkin
Given node A is the CCN
When I Shift-drag a selection box over nodes B and C
Then nodes B and C become selected
But the CCN remains node A
```

### AC-5: CCN visual treatment applied

```gherkin
Given node A is the CCN
Then node A has scale(1.1), warm background (#ebe4da), and type-coloured box-shadow
And neighbour nodes (1 edge away) are slightly de-emphasised
And distant nodes (>1 edge) are at 30% opacity
```

### AC-6: Distant node hover restores opacity

```gherkin
Given node D is distant (>1 edge from CCN) and at 30% opacity
When I hover over node D
Then node D temporarily shows at full opacity
When I move the mouse away
Then node D returns to 30% opacity
```

### AC-7: Click canvas background clears CCN

```gherkin
Given node A is the CCN
When I click on the canvas background
Then no node is CCN
And the editor panel closes
```

### AC-8: CCN is per-user (not collaborative)

```gherkin
Given two clients A and B connected to the same team room
When client A clicks node X to set it as CCN
And client B clicks node Y to set it as CCN
Then client A's CCN is X and client B's CCN is Y independently
And each client's editor panel shows the appropriate node
```

### AC-9: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **Click vs double-click**: Use a click delay or React Flow's built-in `onNodeClick` (single-click) vs `onNodeDoubleClick` distinction. Ensure `onNodeClick` does not fire on the first click of a double-click sequence. A common approach: use a timeout (~250ms) on single-click, cancelled if a double-click follows.
- **Shift detection**: In `onNodeClick`, check `event.shiftKey`. If true, add to selection (story 017) instead of setting CCN.
- **Existing implementation**: `App.jsx` likely already has `onNodeClick` setting `selectedNode`. Verify the guards against double-click and Shift-click are in place.
- **Distance calculation**: `calculateNodeDistances` in `my-react-flow-app/src/utils/graphTraversal.js` already computes BFS distances. Verify it's called when CCN changes and the `distance` data is passed to `CustomNode`.
- **Opacity handling**: `CustomNode.jsx` already applies opacity based on `data.distance`. Verify the 30% opacity for distant nodes and hover restore.

## Dependencies

None — refines existing CCN behaviour from the base application.
