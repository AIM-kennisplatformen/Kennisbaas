# 009: Edge Creation by Dropping on Existing Node

## User Story

**As a** graph editor user,
**I want** to drag from a node handle and drop on another node to create an edge between them,
**so that** I can define relationships between existing concepts on my graph.

## Description

When the user drags from a source handle on node A and drops on node B (or its target handle), a new edge is created between them with `label_forward: '????'`, `label_backward: ''`, and `flipped_direction: false`. The edge label immediately enters inline edit mode with "????" selected so the user can type the relationship name.

This flow enforces two constraints (UX spec §3.5): no self-edges (source === target is rejected) and no duplicate edges (if an edge already exists between the pair in either direction, the creation is silently rejected).

The new edge is written to Y.js `edgesMap` and syncs to all collaborators. If two users simultaneously create the same edge, the concurrent edge dedup mechanism (story 020) resolves the conflict.

**Source references:**
- UX spec §7.2 (drop on existing node), §3.5 (constraints)
- UX spec §7.4 (focus rules — edge only: focus on edge label)
- Technical design §7.3 (edge creation flows), §7.9 (constraints)

## Acceptance Criteria

### AC-1: Drag-to-node creates edge

```gherkin
Given node A and node B exist on the canvas with no edge between them
When I drag from a source handle on node A and drop on node B
Then a new edge is created from A to B
And the edge has label_forward "????"
And the edge has label_backward ""
And the edge has flipped_direction false
And the edge has a new UUIDv7 as arrow_uuid
```

### AC-2: Edge label enters inline edit mode

```gherkin
Given a new edge was just created by dropping on an existing node
Then the edge label "????" enters inline edit mode at the edge midpoint
And "????" is fully selected
And I can type to replace it
```

### AC-3: Self-edge prevented

```gherkin
Given node A is on the canvas
When I drag from a source handle on node A and drop on node A itself
Then no edge is created
And no error message is shown
```

### AC-4: Duplicate edge prevented

```gherkin
Given an edge already exists from node A to node B
When I drag from a source handle on node A and drop on node B
Then no new edge is created

Given an edge already exists from node B to node A
When I drag from a source handle on node A and drop on node B
Then no new edge is created
```

### AC-5: Edge written to Y.js atomically

```gherkin
Given I create an edge by dropping on an existing node
When the edge is committed
Then edgesMap in Y.js contains the new edge with all required fields
And the edge is persisted to TypeDB on the next Hocuspocus save cycle
```

### AC-6: Collaborative sync

```gherkin
Given two clients A and B connected to the same team room
When client A creates an edge by dragging from node X to node Y
Then client B sees the new edge appear between X and Y within 2 seconds
And the edge shows "????" label (or whatever client A has typed)
```

### AC-7: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **React Flow callbacks**: Use `onConnect({ source, target, sourceHandle, targetHandle })` to detect completed connections. Check constraints before creating the edge.
- **Constraint check**: Scan `edgesMap` values for any edge where `(source_concept_uuid === A && target_concept_uuid === B) || (source_concept_uuid === B && target_concept_uuid === A)`. Also reject `source === target`.
- **Y.js write**: `edgesMap.set(arrowUuid, { arrow_uuid, source_concept_uuid, target_concept_uuid, label_forward: '????', label_backward: '', flipped_direction: false })`.
- **Focus on edge label**: After creating the edge, activate `InlineEdgeLabelInput` for the new edge. Use a state variable or event to trigger the component.
- **UUIDv7**: Same generation approach as node creation.

## Dependencies

- [002-connectable-node-handles.md](002-connectable-node-handles.md) — handles that support drag-to-connect
- [008-inline-edge-label-input.md](008-inline-edge-label-input.md) — inline edge label editing component
