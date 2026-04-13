# 004: Inline Node Title Editing on Canvas

## User Story

**As a** graph editor user,
**I want** to double-click a node title on the canvas to edit it inline,
**so that** I can rename nodes directly without opening a dialog or panel.

## Description

Double-clicking on a node's title text converts it into an inline text input. Editing follows the General Editing Model (UX spec §1): changes persist to Y.js immediately as the user types, Enter/Tab keep the value, Escape reverts to the value at focus time, and click-away keeps the value. The inline input must not trigger node dragging or canvas panning.

The existing `CustomNode.jsx` already has basic inline editing via `startEditing()`, `commitEdit()`, and `cancelEdit()`. This story refines the behaviour to match the UX spec precisely — especially the "immediate Y.js write as you type" requirement (currently, the commit only writes on Enter). It also ensures the editing interaction syncs collaboratively: all remote users see key-by-key updates to the title.

The concept title in the editor panel (`DetailPanel.jsx`) is also editable and must stay in sync: editing on the canvas updates the panel, and vice versa.

**Source references:**
- UX spec §1 (General Editing Model), §3.1 (node titles), §3.2 (node sizing)
- UX spec §4 (double-click node title shortcut)
- Technical design §7.4 (keyboard shortcuts)

## Acceptance Criteria

### AC-1: Double-click activates inline edit mode

```gherkin
Given a node with title "Miles Davis" on the canvas
When I double-click on the node's title text
Then the title becomes an editable text input
And the current title text is selected
And the node does not move or trigger CCN selection
```

### AC-2: Immediate Y.js persistence while typing

```gherkin
Given I am in inline edit mode on a node title
When I type "John Coltrane"
Then each keystroke updates the entity label in Y.js immediately
And remote collaborators see "J", "Jo", "Joh" ... "John Coltrane" progressively
```

### AC-3: Enter keeps value and exits edit mode

```gherkin
Given I am editing a node title inline and have typed "New Title"
When I press Enter
Then edit mode exits
And the node displays "New Title"
And Y.js already contains "New Title"
```

### AC-4: Tab keeps value and returns focus to canvas

```gherkin
Given I am editing a node title inline
When I press Tab
Then edit mode exits
And the current value is kept
And keyboard focus returns to the canvas
```

### AC-5: Escape reverts to pre-edit value

```gherkin
Given a node with title "Original Title"
And I double-click to enter edit mode and type "Changed"
When I press Escape
Then the title reverts to "Original Title" in both the UI and Y.js
And edit mode exits
```

### AC-6: Click-away keeps value

```gherkin
Given I am editing a node title inline and have typed "Partial Edit"
When I click on the canvas background
Then edit mode exits
And the node displays "Partial Edit"
```

### AC-7: No accidental node drag during editing

```gherkin
Given I am in inline edit mode on a node title
When I click and drag within the text input to select text
Then the node does not move
And the canvas does not pan
```

### AC-8: Title truncation and tooltip

```gherkin
Given a node with a title longer than two lines at the fixed node width
When the node is not in edit mode
Then the title is truncated with an ellipsis
And hovering shows a tooltip with the full title
```

### AC-9: Canvas-panel bidirectional sync

```gherkin
Given the DetailPanel is open for a node
When I edit the node title on the canvas inline
Then the concept title in the DetailPanel updates in real-time

Given I edit the concept title in the DetailPanel
Then the node title on the canvas updates in real-time
```

### AC-10: Collaborative real-time sync

```gherkin
Given two clients A and B connected to the same team room
When client A double-clicks a node title and types "Jazz Legend"
Then client B sees the title updating character-by-character within 2 seconds
```

### AC-11: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **Current state**: `CustomNode.jsx` has `startEditing`, `commitEdit`, `cancelEdit` functions and a `handleKeyDown` handler. The current `commitEdit` writes to Y.js only on explicit commit (Enter). This must change to write on every keystroke for the "immediate persistence" model.
- **Immediate Y.js writes**: Replace the `editValue` local state approach with direct Y.js writes on each `onChange` event. Store the "value at focus time" in a ref for Escape revert.
- **Escape revert**: On Escape, write the stored original value back to Y.js. This is a deliberate overwrite — even if a remote user changed the value in the meantime (per UX spec §1).
- **`stopPropagation`**: The input element must call `e.stopPropagation()` on mouse events to prevent node drag and `e.stopPropagation()` on key events to prevent React Flow keyboard shortcuts.
- **Tooltip**: Use shadcn `Tooltip` component for the truncated title hover.

## Dependencies

None — builds on existing `CustomNode.jsx` inline editing infrastructure.
