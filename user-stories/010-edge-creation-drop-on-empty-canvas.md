# 010: Edge Creation by Dropping on Empty Canvas

## User Story

**As a** graph editor user,
**I want** to drag from a node handle and drop on empty canvas to simultaneously create a new node and edge,
**so that** I can quickly expand my graph by defining a related concept and its relationship in one fluid gesture.

## Description

When the user drags from a source handle and drops on empty canvas, the Type Selector Menu (TSM) appears at the drop position. After the user selects a type, a new node is created at the drop position with `label: '????'` and `type_name` set to the selected type. An edge is created from the source node to the new node with `label_forward: '????'`.

Focus follows the compound creation rule (UX spec §7.4): focus goes to the **edge label** first (in inline edit mode, "????" selected). During this state only, pressing **Tab** moves focus to the **node title** (also in edit mode, "????" selected).

Both the new node and edge are written atomically to Y.js in a single transaction, ensuring all collaborators see them appear together.

**Source references:**
- UX spec §7.3 (drop on empty canvas), §7.4 (focus rules for compound creation)
- UX spec §6 (TSM)
- Technical design §7.3 (edge creation flows)

## Acceptance Criteria

### AC-1: Drop on empty canvas shows TSM

```gherkin
Given I am dragging an edge from node A's source handle
When I drop on empty canvas at position x=600, y=400
Then the TSM appears anchored near that position in creation mode
```

### AC-2: Type selection creates node and edge

```gherkin
Given the TSM appeared after dropping on empty canvas from node A
When I select type "instrument"
Then a new node is created at canvas position x=600, y=400 with type "instrument" and label "????"
And a new edge is created from node A to the new node with label_forward "????"
And both are written atomically to Y.js
```

### AC-3: Focus goes to edge label first

```gherkin
Given a new node and edge were just created via drop-on-empty-canvas
Then the edge label "????" enters inline edit mode
And "????" is fully selected
And I can type to replace the edge label
```

### AC-4: Tab moves focus from edge label to node title

```gherkin
Given I am editing the new edge label after a drop-on-empty-canvas creation
When I press Tab
Then the edge label edit mode exits keeping the current value
And the new node title "????" enters inline edit mode
And "????" is fully selected
```

### AC-5: Escape in TSM creates UFC node and edge

```gherkin
Given the TSM appeared after dropping on empty canvas from node A
When I press Escape
Then a UFC node is created at the drop position
And an edge is created from node A to the new UFC node
And focus goes to the edge label in edit mode
```

### AC-6: Duplicate edge constraint respected

```gherkin
Given node A already has an edge to node B
When I drag from node A's handle and try to drop on node B
Then no new edge or node is created (this is the drop-on-existing-node path, not drop-on-empty-canvas)

Given I drag from node A's handle and create a new node C via drop-on-empty-canvas
Then the edge A→C is the only edge between them
```

### AC-7: Collaborative sync

```gherkin
Given two clients A and B connected to the same team room
When client A creates a node + edge via drop-on-empty-canvas
Then client B sees both the new node and new edge appear atomically within 2 seconds
And the node has the correct type, position, and colour
```

### AC-8: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **React Flow callback**: Use `onConnectEnd` which fires when an edge drag ends without connecting to a target. Check if the drop was on empty canvas (no target node) and get the drop position.
- **Y.js atomic transaction**: `ydoc.transact(() => { entitiesMap.set(nodeUuid, nodeData); entityIdsArray.push([nodeUuid]); edgesMap.set(edgeUuid, edgeData); })`.
- **Tab focus chain**: Implement a temporary focus chain state that tracks "next focus target" when Tab is pressed in the edge label input. This state is ephemeral and only active during the compound creation flow.
- **Canvas position**: Convert the drop screen coordinates to canvas coordinates with `screenToFlowPosition()`.
- **Handles on new node**: The new node needs to exist in the flow before the edge can be rendered. Since the Y.js transaction creates both atomically, React Flow should render both on the next frame.

## Dependencies

- [002-connectable-node-handles.md](002-connectable-node-handles.md) — handle drag initiation
- [003-type-selector-menu.md](003-type-selector-menu.md) — TSM for type selection
- [004-inline-node-title-editing.md](004-inline-node-title-editing.md) — inline title editing for the new node
- [008-inline-edge-label-input.md](008-inline-edge-label-input.md) — inline edge label editing
- [009-edge-creation-drop-on-existing-node.md](009-edge-creation-drop-on-existing-node.md) — shared edge creation logic and constraint checks
