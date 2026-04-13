# 013: Edge Context Menu — Edit Label

## User Story

**As a** graph editor user,
**I want** to right-click an edge and select "Edit Label" to rename the relationship,
**so that** I can correct or refine relationship names via the context menu.

## Description

Wires up the "Edit Label" action in the edge context menu. Selecting it activates the `InlineEdgeLabelInput` for that edge, entering inline edit mode with the current label text selected. This is functionally identical to double-clicking the edge label but provides a discoverable alternative via the context menu.

The label edit follows the General Editing Model and syncs to all collaborators via Y.js.

**Source references:**
- UX spec §8 (edge context menu — "Edit Label")
- UX spec §3.3 (edge labels), §1 (General Editing Model)

## Acceptance Criteria

### AC-1: Edit Label activates inline edit

```gherkin
Given an edge with label "member of" exists between two nodes
When I right-click the edge and select "Edit Label"
Then the context menu closes
And the inline edge label input appears at the edge midpoint
And "member of" is selected in the input
```

### AC-2: Editing follows General Editing Model

```gherkin
Given the inline edge label input is active via "Edit Label" context menu
When I type "plays in"
Then the label_forward updates in Y.js with each keystroke

When I press Enter
Then edit mode exits and "plays in" is the final label

When I press Escape instead
Then the label reverts to "member of"
```

### AC-3: Collaborative sync

```gherkin
Given two clients A and B connected to the same team room
When client A edits an edge label via context menu
Then client B sees the label updating in real-time within 2 seconds
```

### AC-4: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **Activation**: The context menu handler sets state indicating which edge should enter edit mode. `InlineEdgeLabelInput` (from story 008) checks this state and activates accordingly.
- **Label field**: Writes to `label_forward` by default. When `flipped_direction` is true, writes to `label_backward` instead (handled in story 015 after the direction model is in place).

## Dependencies

- [005-graph-context-menu.md](005-graph-context-menu.md) — edge context menu with "Edit Label" option
- [008-inline-edge-label-input.md](008-inline-edge-label-input.md) — inline edge label input component
