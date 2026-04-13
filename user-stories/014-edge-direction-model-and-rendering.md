# 014: Edge Direction Model and Rendering

## User Story

**As a** graph editor user,
**I want** edges to visually show their direction via an arrowhead and support a flipped display mode,
**so that** I can represent relationships that read naturally in both directions (e.g., "plays" vs "played by").

## Description

This story implements the visual rendering of the edge direction model. Each edge has a `flipped_direction` boolean (added in story 001). When `false` (default), the arrowhead points from source to target and the edge displays `label_forward`. When `true`, the arrowhead points from target to source and the edge displays `label_backward`.

This story does NOT implement the "Flip Direction" user action (that is story 015). It establishes the rendering logic so that when `flipped_direction` changes in Y.js, the edge visual updates correctly — including for remote collaborators.

**Source references:**
- UX spec §3.4 (edge direction)
- Technical design §8 (Edge Direction Model)
- Execution plan §Phase 8 (edge rendering in App.jsx)

## Acceptance Criteria

### AC-1: Default direction rendering

```gherkin
Given an edge from node A to node B with flipped_direction=false and label_forward="plays"
When the edge is rendered on the canvas
Then the arrowhead points toward node B (the target)
And the edge label displays "plays"
```

### AC-2: Flipped direction rendering

```gherkin
Given an edge from node A to node B with flipped_direction=true and label_backward="played by"
When the edge is rendered on the canvas
Then the arrowhead points toward node A (the source)
And the edge label displays "played by"
```

### AC-3: Empty label_backward shows placeholder

```gherkin
Given an edge with flipped_direction=true and label_backward=""
When the edge is rendered
Then the edge label area shows empty or a minimal indicator
```

### AC-4: Direction responds to Y.js changes

```gherkin
Given an edge is currently rendered with flipped_direction=false
When flipped_direction is set to true in Y.js (by any client)
Then the arrowhead visually flips to point toward the source
And the displayed label switches from label_forward to label_backward
```

### AC-5: Collaborative sync of direction

```gherkin
Given two clients A and B connected to the same team room
When client A's Y.js sets flipped_direction to true on an edge
Then client B sees the arrowhead flip and label change within 2 seconds
```

### AC-6: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **Edge rendering in `App.jsx`**: Modify the `edges` useMemo to compute `displayLabel` and marker positions:
  ```javascript
  const displayLabel = edge.flipped_direction ? edge.label_backward : edge.label_forward;
  const markerEnd = edge.flipped_direction ? undefined : { type: MarkerType.ArrowClosed, ... };
  const markerStart = edge.flipped_direction ? { type: MarkerType.ArrowClosed, ... } : undefined;
  ```
- **React Flow marker config**: Use `markerStart` and `markerEnd` props on edge objects. When `flipped_direction` is true, swap: set `markerStart` instead of `markerEnd`.
- **No data model changes**: The `flipped_direction` field is already added to Y.js and TypeDB in story 001. This story is purely about rendering.
- **Edge label click target**: The `InlineEdgeLabelInput` (story 008) must know whether to edit `label_forward` or `label_backward` based on `flipped_direction`. Wire this logic here so it reads the correct field.

## Dependencies

- [001-schema-migrations-for-graph-editing.md](001-schema-migrations-for-graph-editing.md) — `flipped_direction` field in data model
