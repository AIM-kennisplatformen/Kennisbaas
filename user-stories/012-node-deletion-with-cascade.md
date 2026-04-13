# 012: Node Deletion with Cascade

## User Story

**As a** graph editor user,
**I want** to delete a node and have all its connected edges automatically removed,
**so that** the graph stays consistent without orphaned edges.

## Description

Node deletion is triggered via the "Delete Node" context menu option or by pressing Delete/Backspace when nodes are selected (the keyboard shortcut is wired in story 018). Deletion requires no confirmation dialog.

The cascade behaviour (UX spec §8.4):
1. All edges connected to the deleted node are removed from `edgesMap`.
2. Wiki links in other nodes' wiki text that reference the deleted node become "broken" (handled visually in story 027).
3. The deleted node is removed from the unfinished todo list.
4. If the deleted node is the CCN, the editor panel closes and CCN is cleared.

The entire cascade executes within a single Y.js transaction so all collaborators receive the deletion atomically.

**Source references:**
- UX spec §8.4 (Delete Node cascade)
- Technical design §7.11 (useGraphYjsBinding.js modifications)
- Execution plan §Phase 7 tasks (node deletion cascade)

## Acceptance Criteria

### AC-1: Delete node via context menu

```gherkin
Given a node "Miles Davis" exists on the canvas
When I right-click the node and select "Delete Node"
Then the node disappears from the canvas
And the node is removed from entitiesMap in Y.js
And the node ID is removed from entityIdsArray in Y.js
```

### AC-2: Connected edges cascade-deleted

```gherkin
Given node A has edges to nodes B and C
When I delete node A
Then the edge A→B and edge A→C are both removed from edgesMap in Y.js
And the edges disappear from the canvas
```

### AC-3: No confirmation dialog

```gherkin
Given a node exists on the canvas
When I trigger "Delete Node"
Then the deletion happens immediately without a confirmation dialog
```

### AC-4: CCN panel closes on deletion

```gherkin
Given node A is the currently central node (CCN) with the editor panel open
When I delete node A
Then the editor panel closes
And no node is selected as CCN
```

### AC-5: Node removed from todo list

```gherkin
Given node A with label "????" appears in the unfinished todo list
When I delete node A
Then node A no longer appears in the todo list
```

### AC-6: Atomic Y.js transaction

```gherkin
Given node A has edges to nodes B and C
When I delete node A
Then the node removal and all edge removals occur in a single Y.js transaction
And remote clients receive them as one atomic update
```

### AC-7: Collaborative sync

```gherkin
Given two clients A and B connected to the same team room
When client A deletes a node with two connected edges
Then client B sees the node and both edges disappear within 2 seconds
And client B's todo list updates accordingly
```

### AC-8: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **Y.js transaction**: Implement `deleteEntity(entityId)` in `useGraphYjsBinding.js` that wraps everything in `ydoc.transact(() => { ... })`:
  1. Find all edges where `source_concept_uuid === entityId || target_concept_uuid === entityId`.
  2. Delete each from `edgesMap`.
  3. Delete entity from `entitiesMap`.
  4. Remove ID from `entityIdsArray` (find index, delete 1).
- **CCN handling**: In `App.jsx`, if the deleted node is the current `selectedNode`, set `selectedNode` to `null` and close the panel.
- **Todo list**: The `useUnfinishedNodes` hook / `isNodeUnfinished` utility already filters by the entity list, so removing the entity from the atom family automatically removes it from the todo list.
- **Wiki link breakage**: This story establishes the data-layer deletion. The visual "broken link" rendering is handled by story 027. At this point, the wiki text retains the `[[link]]` markup, but the target entity no longer exists in `entitiesMap`.

## Dependencies

- [005-graph-context-menu.md](005-graph-context-menu.md) — "Delete Node" option in node context menu
