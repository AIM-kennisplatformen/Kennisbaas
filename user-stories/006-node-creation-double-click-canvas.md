# 006: Node Creation via Double-Click Canvas

## User Story

**As a** graph editor user,
**I want** to double-click on an empty area of the canvas to create a new node,
**so that** I can quickly add concepts at the position I choose.

## Description

Double-clicking empty canvas shows the Type Selector Menu (TSM) at the click position. After the user selects a type (or presses Escape to default to UFC), a new node is created at that canvas position with `label: '????'` and `type_name` set to the chosen type. The node title immediately enters inline edit mode with "????" selected, so the user can type a name.

The new node is written to Y.js via a `ydoc.transact()` call that adds both the entity data to `entitiesMap` and the ID to `entityIdsArray`. All collaborators see the new node appear in real-time.

No edge is created in this flow (per UX spec §7.4 focus rules: node-only creation focuses on node title, not edge label).

**Source references:**
- UX spec §4 (double-click canvas shortcut), §6 (TSM), §7.4 (focus rules)
- UX spec §13 ("????" placeholder)
- Technical design §7.3 (edge creation flows — specifically the node-only path)

## Acceptance Criteria

### AC-1: Double-click canvas triggers TSM

```gherkin
Given the graph canvas is displayed
When I double-click on an empty area at position x=500, y=300
Then the Type Selector Menu appears anchored near that position
And it is in creation mode (Escape selects UFC)
```

### AC-2: Type selection creates node

```gherkin
Given the TSM is open after double-clicking the canvas at position x=500, y=300
When I select type "musician"
Then a new node is created at canvas position x=500, y=300
And the node has label "????"
And the node has type_name "musician"
And the node has a new UUIDv7 as concept_uuid
```

### AC-3: Node title enters edit mode with "????" selected

```gherkin
Given a new node was just created via double-click canvas
When the node appears on the canvas
Then its title "????" is in inline edit mode
And the text "????" is fully selected
And I can immediately type to replace it
```

### AC-4: Escape in TSM creates UFC node

```gherkin
Given the TSM is open after double-clicking canvas
When I press Escape
Then the TSM closes
And a new node is created with type_name "unidentified_flying_concept"
And the node title "????" enters inline edit mode
```

### AC-5: New node appears in todo list

```gherkin
Given a new node was created with label "????"
Then the node appears in the unfinished todo list
And the reasons include "Label contains placeholder" and possibly "Type is missing or still unidentified" if UFC
```

### AC-6: Collaborative node creation

```gherkin
Given two clients A and B connected to the same team room
When client A double-clicks the canvas and creates a node of type "band"
Then client B sees the new node appear at the correct position within 2 seconds
And client B sees the node with type "band" and the correct colour
And the node title shows "????" (or whatever client A has typed so far)
```

### AC-7: No node created on double-click of occupied area

```gherkin
Given a node exists at position x=500, y=300
When I double-click on that node
Then the TSM does not appear
And the node title enters inline edit mode instead (per story 004)
```

### AC-8: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **Event handling**: Use React Flow's `onPaneClick` (or `onDoubleClick` on the pane) to detect double-click on empty canvas. Differentiate from single-click (which deselects).
- **Y.js transaction**: Use `ydoc.transact(() => { entitiesMap.set(uuid, entityData); entityIdsArray.push([uuid]); })` to atomically add the node.
- **UUIDv7**: Generate with a library like `uuidv7` or the existing UUID generation pattern in the codebase.
- **Focus management**: After node creation, dispatch `window.dispatchEvent(new CustomEvent('graph:rename-node', { detail: { nodeId } }))` — the existing `CustomNode.jsx` already listens for this event.
- **Canvas coordinates**: Convert screen coordinates to canvas coordinates using `screenToFlowPosition()` from React Flow's `useReactFlow()`.

## Dependencies

- [003-type-selector-menu.md](003-type-selector-menu.md) — TSM component for type selection
- [004-inline-node-title-editing.md](004-inline-node-title-editing.md) — inline edit mode for the new node's title
