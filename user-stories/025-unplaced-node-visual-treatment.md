# 025: Unplaced Node Visual Treatment

## User Story

**As a** graph editor user,
**I want** nodes created from the wiki editor to have a distinct "unplaced" visual appearance,
**so that** I can quickly identify which nodes need manual positioning on the canvas.

## Description

Nodes with `is_unplaced = true` in Y.js get special visual treatment in `CustomNode.jsx`:
- Yellowish background colour
- Elevated box-shadow (suggesting floating higher)
- Subtle wobble CSS animation

The `is_unplaced` flag is cleared when **any user** manually drags the node. The following do NOT clear the flag: panning the canvas, zooming, "Fit Map", auto-layout algorithms.

All collaborators see the same unplaced visual state because `is_unplaced` is stored in Y.js.

**Source references:**
- UX spec §15 (Unplaced Nodes)
- Technical design §9.6 (Unplaced Nodes), §9.8 (CustomNode.jsx modifications)

## Acceptance Criteria

### AC-1: Unplaced node has yellowish background

```gherkin
Given a node with is_unplaced=true in Y.js
When the node is rendered on the canvas
Then it has a yellowish/warm background colour distinct from normal nodes
```

### AC-2: Unplaced node has elevated shadow

```gherkin
Given a node with is_unplaced=true
When the node is rendered
Then it has a more prominent box-shadow than normal nodes
Suggesting it is floating above the canvas
```

### AC-3: Unplaced node has wobble animation

```gherkin
Given a node with is_unplaced=true
When the node is rendered
Then it has a subtle CSS wobble animation
That continuously plays until the node is placed
```

### AC-4: Manual drag clears unplaced flag

```gherkin
Given a node with is_unplaced=true
When any user manually drags the node to a new position
Then is_unplaced becomes false in Y.js
And the yellowish bg, elevated shadow, and wobble animation are removed
And the node appears like a normal node
```

### AC-5: Pan/zoom do NOT clear unplaced flag

```gherkin
Given a node with is_unplaced=true
When I pan the canvas
Then the node moves with the canvas but is_unplaced remains true
And the unplaced visual treatment persists
```

### AC-6: Fit Map does NOT clear unplaced flag

```gherkin
Given a node with is_unplaced=true
When I click "Fit Map"
Then the node repositions as part of the viewport change
But is_unplaced remains true
```

### AC-7: Auto-layout does NOT clear unplaced flag

```gherkin
Given a node with is_unplaced=true
When I run the auto-layout algorithm
Then the node receives a new position from the layout
But is_unplaced remains true
And the unplaced visual treatment persists
```

### AC-8: Collaborative visual sync

```gherkin
Given two clients A and B connected to the same team room
And a node is created via wiki "create new..." by client A

Then client B sees the node with unplaced visual treatment

When client B manually drags the node
Then client A sees the unplaced visual treatment disappear within 2 seconds
```

### AC-9: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **CustomNode.jsx**: Read `is_unplaced` from the entity atom. Apply conditional CSS classes:
  ```jsx
  const isUnplaced = entity?.is_unplaced === true;
  // Add to className: isUnplaced ? 'node-unplaced' : ''
  ```
- **CSS classes** (in `App.css` or a dedicated stylesheet):
  ```css
  .node-unplaced {
    background-color: #fef9c3; /* yellow-100 */
    box-shadow: 0 8px 24px rgba(0,0,0,0.15), 0 2px 8px rgba(0,0,0,0.1);
    animation: wobble 3s ease-in-out infinite;
  }
  @keyframes wobble {
    0%, 100% { transform: rotate(-0.5deg); }
    50% { transform: rotate(0.5deg); }
  }
  ```
- **Drag detection in `useGraphYjsBinding.js`**: The `updateEntityPosition` function already accepts `isManualDrag` parameter (per technical design §9.6). When `isManualDrag === true && entity.is_unplaced === true`, set `is_unplaced = false` in the Y.js write.
- **Fit Map / auto-layout**: These call `updateEntityPosition` with `isManualDrag = false` (the default), so they never clear the flag.
- **Node drag handlers**: In `App.jsx`, `onNodeDragStop` must pass `isManualDrag = true` to distinguish from programmatic position updates.

## Dependencies

- [001-schema-migrations-for-graph-editing.md](001-schema-migrations-for-graph-editing.md) — `is_unplaced` field in data model
