# 018: Keyboard Shortcuts and Escape Behaviour

## User Story

**As a** graph editor user,
**I want** keyboard shortcuts for common actions and context-dependent Escape behaviour,
**so that** I can work efficiently without relying solely on the mouse.

## Description

This story consolidates all keyboard shortcut wiring and the context-dependent Escape behaviour defined in UX spec §4. Many of the underlying actions are already implemented by prior stories — this story wires the keyboard triggers.

**Keyboard shortcuts:**
- **Delete / Backspace**: Delete selected node(s) and their attached edges (cascade per story 012). If no selection, deletes the CCN.
- **Double-click canvas**: Already handled by story 006.
- **Double-click node title**: Already handled by story 004.
- **Double-click edge label**: Already handled by story 008.

**Escape behaviour (§4.1):**
| Context | Escape action |
|---------|---------------|
| Node title in edit mode (on canvas) | Revert to pre-edit value; exit edit mode |
| Edge label in edit mode | Revert to pre-edit value; exit edit mode |
| Wiki text editor (in editor panel) | Commit current content and close editor panel |
| Concept title (in editor panel) | Revert to pre-edit value and close editor panel |
| Selected nodes (no edit active) | Deselect all nodes |

Keyboard events are local to each user and do not sync to collaborators, but the resulting mutations (deletes, title reverts) do sync via Y.js.

**Source references:**
- UX spec §4 (keyboard shortcuts), §4.1 (Escape behaviour)
- Technical design §7.4 (keyboard shortcuts)

## Acceptance Criteria

### AC-1: Delete key deletes selected nodes

```gherkin
Given nodes A and B are selected
When I press Delete or Backspace
Then both nodes and their connected edges are deleted via the cascade mechanism
And the deletions sync to collaborators via Y.js
```

### AC-2: Delete key deletes CCN when no selection

```gherkin
Given node A is the CCN and no multi-selection is active
When I press Delete or Backspace
Then node A and its connected edges are deleted
And the editor panel closes
```

### AC-3: Delete key does nothing during edit mode

```gherkin
Given I am editing a node title inline
When I press Delete
Then the character at cursor position is deleted in the text input
And no node is deleted
```

### AC-4: Escape in node title edit mode reverts

```gherkin
Given I am editing a node title with original value "Original"
And I have typed "Changed"
When I press Escape
Then the title reverts to "Original" in Y.js and the UI
And edit mode exits
```

### AC-5: Escape in edge label edit mode reverts

```gherkin
Given I am editing an edge label with original value "plays"
And I have typed "sings"
When I press Escape
Then the label reverts to "plays" in Y.js and the UI
And edit mode exits
```

### AC-6: Escape in wiki editor commits and closes panel

```gherkin
Given the editor panel is open and I am editing wiki text
When I press Escape
Then the current wiki content is committed (already persisted via Y.js)
And the editor panel closes
```

### AC-7: Escape in concept title in panel reverts and closes

```gherkin
Given the editor panel is open and I am editing the concept title field
And the original title was "Miles Davis" and I typed "John"
When I press Escape
Then the concept title reverts to "Miles Davis" in Y.js
And the editor panel closes
```

### AC-8: Escape with selected nodes deselects

```gherkin
Given nodes A and B are selected and no edit mode is active
When I press Escape
Then all nodes are deselected
And no node is deleted
```

### AC-9: Collaborative sync of keyboard-triggered mutations

```gherkin
Given two clients A and B connected to the same team room
When client A presses Delete to remove selected nodes
Then client B sees the nodes disappear within 2 seconds
```

### AC-10: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **Key event handling**: Add a global `keydown` handler in `App.jsx` (or the `FlowContent` component). Use `e.key === 'Delete' || e.key === 'Backspace'` for deletion. Check `e.key === 'Escape'` for Escape.
- **Context detection for Escape**: Maintain a "focus context" state that tracks what is currently being edited. Priority order: inline title edit > inline edge label edit > wiki editor > concept title in panel > node selection > nothing.
- **Prevent conflicts**: Don't call `e.preventDefault()` for Delete/Backspace when focus is inside a text input or textarea. Check `document.activeElement` tag.
- **Panel close**: Call `onClose()` on the `DetailPanel` when Escape is pressed in wiki/concept-title contexts.
- **Wiki editor Escape**: The wiki editor (Lexical) may already capture Escape. Ensure the Lexical editor dispatches a custom event or calls a callback when Escape is pressed, which the parent component uses to close the panel.

## Dependencies

- [004-inline-node-title-editing.md](004-inline-node-title-editing.md) — Escape revert for node titles
- [008-inline-edge-label-input.md](008-inline-edge-label-input.md) — Escape revert for edge labels
- [012-node-deletion-with-cascade.md](012-node-deletion-with-cascade.md) — deletion cascade logic
- [017-selection-model.md](017-selection-model.md) — selection set for batch delete and Escape deselect
