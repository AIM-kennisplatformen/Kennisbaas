# 011: Node Context Menu — Edit Title and Change Type

## User Story

**As a** graph editor user,
**I want** to right-click a node and select "Edit Title" or "Change Type" from the context menu,
**so that** I can rename nodes or reclassify them to a different concept type.

## Description

This story wires up two node context menu actions:

1. **Edit Title** — enters inline edit mode on the node title, identical to double-clicking it. This is a convenience shortcut for discoverability.
2. **Change Type** — opens the TSM in `change-type` mode, anchored to the node. The user selects a new type, which immediately updates `type_name`, the visual colour, and schema-driven attributes. Escape or click-away cancels without making any change (unlike creation mode where Escape selects UFC).

Both operations write to Y.js and sync to all collaborators.

**Source references:**
- UX spec §8 (node context menu), §8.2 (Change Type)
- UX spec §6 (TSM — change-type mode)
- Technical design §7.2 (Context Menu)

## Acceptance Criteria

### AC-1: Edit Title enters inline edit mode

```gherkin
Given I right-click on a node with title "Miles Davis"
And the node context menu is showing
When I click "Edit Title"
Then the context menu closes
And the node title enters inline edit mode with "Miles Davis" selected
```

### AC-2: Change Type opens TSM in change-type mode

```gherkin
Given I right-click on a node of type "musician"
And the node context menu is showing
When I click "Change Type"
Then the context menu closes
And the TSM appears anchored to the node in change-type mode
```

### AC-3: Type selection updates node type

```gherkin
Given the TSM is open in change-type mode for a node currently typed "musician"
When I select type "band"
Then the node's type_name changes to "band" in Y.js
And the node's visual colour updates immediately to the "band" colour
And schema-driven attributes for "band" become available
```

### AC-4: Escape cancels type change

```gherkin
Given the TSM is open in change-type mode for a node of type "musician"
When I press Escape
Then the TSM closes
And the node remains type "musician"
And no Y.js write occurs
```

### AC-5: Click-away cancels type change

```gherkin
Given the TSM is open in change-type mode
When I click outside the TSM popover
Then the TSM closes
And the node type is unchanged
```

### AC-6: Attributes preserved across type change

```gherkin
Given a node of type "musician" with attribute instrument="guitar"
When I change its type to "band" and then change it back to "musician"
Then the instrument attribute is still "guitar"
```

### AC-7: Collaborative sync of type change

```gherkin
Given two clients A and B connected to the same team room
When client A changes a node's type from "musician" to "band"
Then client B sees the node's colour and type label update within 2 seconds
```

### AC-8: Collaborative sync of title edit

```gherkin
Given two clients A and B connected to the same team room
When client A edits a node title via "Edit Title" context menu
Then client B sees the title updating character-by-character within 2 seconds
```

### AC-9: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **Edit Title**: The context menu action dispatches `window.dispatchEvent(new CustomEvent('graph:rename-node', { detail: { nodeId } }))`. `CustomNode.jsx` already listens for this event and calls `startEditing()`.
- **Change Type**: Write the new `type_name` to Y.js via `entitiesMap.set(nodeId, { ...existing, type_name: newType })`. Preserve all existing attributes in the spread so nothing is lost.
- **Attribute handling**: Attributes specific to the old type may not exist in the new type's schema. They should be preserved in the Y.js data but hidden from the UI form when irrelevant to the current type. If the user switches back, they reappear.
- **TSM anchor**: For change-type mode, anchor the TSM to the node's screen position (convert via `flowToScreenPosition`).

## Dependencies

- [003-type-selector-menu.md](003-type-selector-menu.md) — TSM in change-type mode
- [004-inline-node-title-editing.md](004-inline-node-title-editing.md) — inline title editing
- [005-graph-context-menu.md](005-graph-context-menu.md) — node context menu infrastructure
