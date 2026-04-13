# 021: Edge Label Autocomplete with Common Suggestions

## User Story

**As a** graph editor user,
**I want** to see pre-defined label suggestions when creating or editing an edge label,
**so that** I can quickly pick a common relationship name instead of typing it from scratch.

## Description

When the inline edge label input is active (during edge creation or editing), an autocomplete popover appears below it showing common label suggestions based on the source and target node types. Suggestions are pre-defined per entity type pair and include both forward and backward label variants.

Selecting a suggestion fills both `label_forward` and `label_backward` on the edge in Y.js. Typing a custom label only sets `label_forward`; `label_backward` remains empty until the user provides it via Flip Direction (story 015).

The popover is inline (not a dialog) and does not block typing. The user can ignore it and type freely.

**Source references:**
- Technical design §8.1 (Inline Edge Label Autocomplete), §8.2 (Common Relation Types)
- UX spec §3.3 (edge labels)

## Acceptance Criteria

### AC-1: Autocomplete appears during edge label editing

```gherkin
Given I am editing an edge label (via edge creation or double-click)
When the inline edge label input becomes active
Then an autocomplete popover appears below the input
```

### AC-2: Suggestions based on source/target types

```gherkin
Given I created an edge from a "musician" node to a "band" node
When the autocomplete popover appears
Then it shows common suggestions such as "member of" / "has member" and "founded" / "founded by"
```

### AC-3: Selecting fills both label fields

```gherkin
Given the autocomplete shows suggestion "member of" / "has member"
When I click on that suggestion
Then label_forward is set to "member of"
And label_backward is set to "has member"
Both are written to Y.js
And the inline edit mode exits
```

### AC-4: Keyboard navigation in autocomplete

```gherkin
Given the autocomplete popover is showing suggestions
When I press Down arrow
Then the next suggestion is highlighted
When I press Enter on a highlighted suggestion
Then that suggestion is selected
```

### AC-5: Custom label does not fill label_backward

```gherkin
Given the autocomplete is showing suggestions
When I ignore them and type "inspired" followed by Enter
Then label_forward is set to "inspired"
And label_backward remains "" (empty)
```

### AC-6: Popover dismisses gracefully

```gherkin
Given the autocomplete popover is open
When I press Escape
Then the popover closes
And the edge label Escape revert behaviour applies (per General Editing Model)

When I click away from the input
Then the popover closes
And the label keeps its current value
```

### AC-7: No suggestions for unknown type pairs

```gherkin
Given I created an edge between two "unidentified_flying_concept" nodes
When the autocomplete popover appears
Then it shows a generic message or empty state
And it does not crash
```

### AC-8: Collaborative sync of selected suggestion

```gherkin
Given two clients A and B connected to the same team room
When client A selects "member of" from autocomplete
Then client B sees label_forward "member of" on the edge within 2 seconds
```

### AC-9: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **Component**: Create `EdgeLabelAutocomplete.jsx` in `my-react-flow-app/src/components/`. Renders as a popover below `InlineEdgeLabelInput`.
- **Suggestion data**: Create `edgeLabelSuggestions.js` in `my-react-flow-app/src/utils/`. Contains a static map of `{sourceType}:{targetType}` → `[{ label_forward, label_backward }]`. Initially cover the music domain type pairs from the technical design §8.2.
- **Y.js write on select**: `edgesMap.set(edgeId, { ...existing, label_forward: selected.label_forward, label_backward: selected.label_backward })`.
- **Popover positioning**: Anchor below the `InlineEdgeLabelInput`. Use absolute positioning relative to the input. Must move with the input during pan/zoom.
- **Type-agnostic fallback**: If the source/target type pair has no pre-defined suggestions, show the "AI suggestions" section from story 022 only (once implemented). For now, show an empty state.

## Dependencies

- [008-inline-edge-label-input.md](008-inline-edge-label-input.md) — the input component that triggers autocomplete
