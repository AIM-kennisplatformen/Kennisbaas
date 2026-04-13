# 019: Node Drag Locking

## User Story

**As a** collaborating graph editor user,
**I want** only one user at a time to be able to drag a given node,
**so that** simultaneous drags don't create conflicting positions.

## Description

When a user starts dragging a node, the client sets an optimistic lock via Y.js awareness (`awareness.setLocalStateField('dragging', { nodeId })`). Other clients check awareness before allowing drag on the same node. If the lock is lost (another user's drag wins by Y.js awareness consensus), the losing user's node reverts to its pre-drag position. The lock expires when the drag stops (awareness field cleared).

Dragging starts optimistically — the user sees immediate visual feedback. If the lock is subsequently lost, the node snaps back to the authoritative position from Y.js, providing clear feedback that another user took control.

**Source references:**
- UX spec §16.1 (Node Drag Locking)
- Technical design §7.10 (Collaborative Features — node drag locking)

## Acceptance Criteria

### AC-1: Drag starts optimistically

```gherkin
Given no other user is dragging node A
When I start dragging node A
Then the node moves immediately following my cursor
And my awareness state includes dragging: { nodeId: A }
```

### AC-2: Lock prevents other users from dragging

```gherkin
Given client A is dragging node X (awareness shows A dragging X)
When client B tries to start dragging node X
Then client B's drag attempt is blocked or the node does not move for client B
```

### AC-3: Lock lost reverts position

```gherkin
Given client A started dragging node X
And client B also started dragging node X at nearly the same time
When awareness consensus determines client B holds the lock
Then client A sees node X revert to its position as controlled by client B
And client A's drag operation is cancelled
```

### AC-4: Lock released on drag end

```gherkin
Given I am dragging node A and holding the lock
When I release the mouse (drag ends)
Then the final position is written to Y.js
And my awareness dragging field is cleared
And other users can now drag node A
```

### AC-5: Visual indicator of locked node

```gherkin
Given client B is dragging node X (awareness shows B dragging X)
When client A sees node X on the canvas
Then node X has a subtle visual indicator showing another user is moving it
(e.g., the other user's colour outline, or a brief cursor icon)
```

### AC-6: Lock survives short network blips

```gherkin
Given I am dragging a node and experience a brief network hiccup under 5 seconds
When the connection restores
Then my drag continues normally
And the awareness lock is still held
```

### AC-7: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **Awareness API**: Use `provider.awareness.setLocalStateField('dragging', { nodeId })` on drag start. Clear with `provider.awareness.setLocalStateField('dragging', null)` on drag end.
- **Check before drag**: In the `onNodeDragStart` handler, check `provider.awareness.getStates()` for any other user dragging the same node. If found, prevent the drag.
- **Revert mechanism**: If a remote awareness update arrives during drag showing another user holds the same node, set the local node position back to the Y.js value and cancel the drag (set dragging state to false).
- **Position writes**: During drag, write position updates to Y.js (debounced or on dragEnd). The Y.js observer in `useGraphYjsBinding` updates Jotai atoms for all clients.
- **Node visual**: Use the dragging user's collaborator colour (from awareness) to show a faint highlight or border on nodes being dragged by others.
- **`is_unplaced` clearing**: When a manual drag completes, also clear `is_unplaced` on the entity if it was true (per UX spec §15). This is wired in story 025 but the drag-end handler is the right place to set `isManualDrag = true`.

## Dependencies

None — uses existing Y.js awareness infrastructure from phases 4-5.
