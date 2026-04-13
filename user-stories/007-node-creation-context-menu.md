# 007: Node Creation via Context Menu

## User Story

**As a** graph editor user,
**I want** to right-click on the canvas and select "Add Node" to create a new node,
**so that** I have an alternative discoverable way to add concepts at a specific position.

## Description

When the user right-clicks on an empty area of the canvas and selects "Add Node" from the context menu, the Type Selector Menu (TSM) appears at the click position. After type selection, a new node is created at the right-click position with `label: '????'` and focus goes to the node title in inline edit mode. This is functionally identical to the double-click-canvas flow (story 006) but triggered via the context menu (story 005).

No edge is created in this flow.

**Source references:**
- UX spec §8.1 (Add Node)
- UX spec §6 (TSM), §7.4 (focus rules)
- Technical design §7.2 (Context Menu)

## Acceptance Criteria

### AC-1: Add Node option triggers TSM

```gherkin
Given I right-clicked on empty canvas at position x=400, y=250
And the canvas context menu is showing
When I click "Add Node"
Then the context menu closes
And the TSM appears anchored near position x=400, y=250
```

### AC-2: Type selection creates node at right-click position

```gherkin
Given the TSM opened via "Add Node" context menu at canvas position x=400, y=250
When I select type "song"
Then a new node is created at canvas position x=400, y=250
And the node has label "????" and type_name "song"
And the node title enters inline edit mode with "????" selected
```

### AC-3: Escape in TSM creates UFC node

```gherkin
Given the TSM opened via "Add Node" context menu
When I press Escape
Then a UFC node is created at the right-click position
And the node title "????" enters inline edit mode
```

### AC-4: Collaborative sync

```gherkin
Given two clients A and B connected to the same team room
When client A creates a node via "Add Node" context menu
Then client B sees the new node appear at the correct position within 2 seconds
With the correct type and colour
```

### AC-5: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **Reuses**: The "Add Node" action handler in `GraphContextMenu.jsx` calls the same node-creation logic as the double-click-canvas handler from story 006.
- **Position passthrough**: The context menu must store the right-click canvas position (converted via `screenToFlowPosition()`) and pass it to the TSM and subsequently to the node creation function.
- **Focus**: Same as story 006 — dispatch `graph:rename-node` event to trigger inline edit mode.

## Dependencies

- [003-type-selector-menu.md](003-type-selector-menu.md) — TSM component
- [004-inline-node-title-editing.md](004-inline-node-title-editing.md) — inline edit mode
- [005-graph-context-menu.md](005-graph-context-menu.md) — context menu with "Add Node" option
