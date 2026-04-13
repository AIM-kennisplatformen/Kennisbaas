# 002: Connectable Node Handles

## User Story

**As a** graph editor user,
**I want** connectable handles to appear on nodes when I hover over them,
**so that** I can initiate edge creation by dragging from a handle to another node or empty canvas.

## Description

Nodes in the graph must expose draggable connection handles that fade in on hover. These handles are the sole mechanism for initiating edge creation (no toolbar buttons). The handles must be styled as small circles positioned at the four cardinal positions (top, right, bottom, left) of each node. Source handles (for outgoing edges) and target handles (for incoming edges) are distinguished visually.

The existing `CustomNode.jsx` already has `Handle` components with hover-based opacity. This story ensures handles are fully connectable — meaning React Flow's `onConnect` / `onConnectEnd` callbacks fire correctly — and that the drag interaction does not accidentally move the node or pan the canvas.

When a remote collaborator is in the process of creating an edge (dragging from a handle), other clients should see the connection being established via Y.js once the edge is committed. The intermediate drag state is local-only; only the resulting edge syncs.

**Source references:**
- UX spec §7.1 (connectable handles)
- Technical design §7.3 (edge creation flows)
- Execution plan §Phase 7 task list

## Acceptance Criteria

### AC-1: Handles appear on hover

```gherkin
Given a node on the canvas
When I hover my mouse over the node
Then four source handles and four target handles fade in at the cardinal positions
And they are styled as small coloured circles
```

### AC-2: Handles hidden when not hovering

```gherkin
Given a node on the canvas
When my mouse is not over the node
Then all handles are invisible (opacity 0)
```

### AC-3: Drag from handle initiates edge creation

```gherkin
Given I hover over a node and see a source handle
When I mousedown on a source handle and drag
Then an edge creation preview line follows my cursor
And the node does not move
And the canvas does not pan
```

### AC-4: Drop on target handle completes connection

```gherkin
Given I am dragging an edge from a source handle on node A
When I drop on a target handle of node B
Then the onConnect callback fires with source=A and target=B
```

### AC-5: Drop on empty canvas triggers onConnectEnd

```gherkin
Given I am dragging an edge from a source handle
When I drop on an empty area of the canvas
Then the onConnectEnd callback fires with the drop position coordinates
```

### AC-6: Self-connection prevented

```gherkin
Given I am dragging an edge from a handle on node A
When I drop on another handle of the same node A
Then no edge is created
And the constraint from UX spec §3.5 is enforced
```

### AC-7: Collaborative edge visibility

```gherkin
Given two clients A and B are connected to the same team room
When client A completes an edge creation via handle drag-and-drop
Then client B sees the new edge appear on the canvas within 2 seconds
```

### AC-8: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **Existing implementation**: `CustomNode.jsx` already renders 8 handles (4 source, 4 target) with `group-hover` opacity transitions. Verify that `isConnectable` is not set to `false` anywhere that would prevent dragging.
- **React Flow callbacks**: Wire `onConnect` and `onConnectEnd` on the `<ReactFlow>` component in `App.jsx`. These callbacks orchestrate the edge creation flows described in stories 009 and 010.
- **Drag isolation**: Handles use `e.stopPropagation()` internally in React Flow to prevent node drag. Verify this works correctly — if not, add explicit `nodeDrag` prevention during handle interaction.
- **No Y.js writes during drag**: The edge preview line is React Flow's built-in visual. Y.js is only written to when the edge is actually created (in stories 009/010).

## Dependencies

None — handles already partially exist in `CustomNode.jsx`. This story ensures they are fully functional for edge creation.
