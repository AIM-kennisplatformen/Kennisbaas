# 015: Flip Direction via Context Menu

## User Story

**As a** graph editor user,
**I want** to right-click an edge and select "Flip Direction" to reverse the visual arrow and switch labels,
**so that** I can express the inverse relationship without recreating the edge.

## Description

The "Flip Direction" context menu action toggles the `flipped_direction` boolean on the edge. When flipped, the arrowhead visually reverses (renders toward the source instead of the target) and the displayed label switches from `label_forward` to `label_backward` (or vice versa).

If the now-displayed label field is empty (e.g., `label_backward` was never set), the edge label enters inline edit mode so the user can provide the inverse label.

This does NOT swap `source_concept_uuid` and `target_concept_uuid`. The underlying edge direction in Y.js stays the same; only the visual direction and displayed label change.

**Source references:**
- UX spec §8.3 (Flip Direction)
- UX spec §3.4 (edge direction model)
- Technical design §8.3 (Flip Direction)

## Acceptance Criteria

### AC-1: Flip direction toggles flipped_direction

```gherkin
Given an edge from A to B with flipped_direction=false
When I right-click the edge and select "Flip Direction"
Then flipped_direction becomes true in Y.js
And the arrowhead now points toward node A
And the displayed label switches from label_forward to label_backward
```

### AC-2: Flip back to original direction

```gherkin
Given an edge with flipped_direction=true
When I select "Flip Direction" again
Then flipped_direction becomes false
And the arrowhead points toward the target again
And the displayed label switches back to label_forward
```

### AC-3: Empty label triggers edit mode

```gherkin
Given an edge with label_forward="plays" and label_backward=""
And flipped_direction is currently false
When I select "Flip Direction"
Then flipped_direction becomes true
And the arrowhead flips
And the edge label enters inline edit mode because label_backward is empty
And the input is focused for the user to type the inverse label
```

### AC-4: Source and target unchanged

```gherkin
Given an edge from node A (source) to node B (target)
When I flip direction
Then source_concept_uuid still equals A's UUID
And target_concept_uuid still equals B's UUID
Only flipped_direction changed
```

### AC-5: Collaborative sync

```gherkin
Given two clients A and B connected to the same team room
When client A flips direction on an edge
Then client B sees the arrowhead flip and label switch within 2 seconds
If client A enters edit mode for the empty inverse label, client B does NOT enter edit mode
```

### AC-6: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **Y.js write**: Toggle `flipped_direction` on the edge: `edgesMap.set(edgeId, { ...existing, flipped_direction: !existing.flipped_direction })`.
- **Edit mode trigger**: After flipping, check if the now-active label field is empty. If `flipped_direction` is now `true` and `label_backward === ''`, or if `flipped_direction` is now `false` and `label_forward === ''`, activate `InlineEdgeLabelInput`.
- **Label field targeting**: `InlineEdgeLabelInput` must write to the correct field based on `flipped_direction`. When editing a flipped edge, writes go to `label_backward`; otherwise to `label_forward`.
- **Context menu only**: Flip Direction is only available via right-click context menu on an edge, not via keyboard shortcut.

## Dependencies

- [005-graph-context-menu.md](005-graph-context-menu.md) — edge context menu with "Flip Direction" option
- [008-inline-edge-label-input.md](008-inline-edge-label-input.md) — inline edge label input for empty label case
- [014-edge-direction-model-and-rendering.md](014-edge-direction-model-and-rendering.md) — visual rendering of flipped direction
