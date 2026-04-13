# 008: Inline Edge Label Input Component

## User Story

**As a** graph editor user,
**I want** to edit edge labels inline at the edge midpoint on the canvas,
**so that** I can name relationships directly on the graph without opening a dialog.

## Description

This story creates the `InlineEdgeLabelInput` component — a text input that appears at the midpoint of an edge, positioned in screen space so it tracks correctly with canvas pan and zoom. The input follows the General Editing Model (UX spec §1): immediate Y.js writes as the user types, Enter/Tab keep the value, Escape reverts, click-away keeps.

The component is activated by double-clicking an existing edge label, or programmatically when a new edge is created with "????" label (stories 009/010). When activated, the entire "????" text is selected so the user can type to replace it.

Edge label changes sync to all collaborators in real-time through Y.js.

**Source references:**
- UX spec §1 (General Editing Model), §3.3 (edge labels)
- UX spec §4 (double-click edge label shortcut)
- Technical design §7.1 (InlineEdgeLabelInput.jsx)

## Acceptance Criteria

### AC-1: Double-click edge label activates edit mode

```gherkin
Given an edge exists between two nodes with label "plays"
When I double-click on the edge label text
Then an inline text input appears at the edge midpoint
And the current text "plays" is selected
```

### AC-2: Input tracks with pan and zoom

```gherkin
Given the inline edge label input is active
When I pan or zoom the canvas using another input device or trackpad gesture
Then the input repositions to stay at the edge midpoint in screen space
```

### AC-3: Immediate Y.js persistence while typing

```gherkin
Given I am editing an edge label inline
When I type "performed"
Then each keystroke updates the edge label_forward in Y.js immediately
And remote collaborators see the label updating progressively
```

### AC-4: Enter keeps value and exits

```gherkin
Given I am editing an edge label inline and have typed "member of"
When I press Enter
Then edit mode exits
And the edge displays label "member of"
```

### AC-5: Tab keeps value and returns focus to canvas

```gherkin
Given I am editing an edge label inline
When I press Tab
Then edit mode exits
And the current value is kept
And keyboard focus returns to the canvas
```

### AC-6: Escape reverts to pre-edit value

```gherkin
Given an edge with label "original label"
And I double-click to enter edit mode and type "changed"
When I press Escape
Then the label reverts to "original label" in both UI and Y.js
And edit mode exits
```

### AC-7: Click-away keeps value

```gherkin
Given I am editing an edge label inline
When I click on the canvas background or a node
Then edit mode exits
And the current value is retained
```

### AC-8: No canvas pan during editing

```gherkin
Given the inline edge label input is active
When I click and drag within the text input to select text
Then the canvas does not pan
And no nodes move
```

### AC-9: Programmatic activation with selection

```gherkin
Given a new edge was just created with label "????"
When the inline edge label input is activated programmatically
Then the input appears at the edge midpoint
And "????" is fully selected
And the user can type to replace it immediately
```

### AC-10: Collaborative real-time sync

```gherkin
Given two clients A and B connected to the same team room
When client A double-clicks an edge label and types "inspired by"
Then client B sees the edge label updating character-by-character within 2 seconds
```

### AC-11: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **Component**: Create `InlineEdgeLabelInput.jsx` in `my-react-flow-app/src/components/`.
- **Positioning**: Use React Flow's `useReactFlow()` to get `flowToScreenPosition()` for converting the edge midpoint to screen coordinates. Recompute on viewport change via `onViewportChange` or a `useEffect` that tracks viewport.
- **Edge midpoint calculation**: Given source and target node positions, compute midpoint. For bezier edges, approximate with the control point midpoint.
- **Writes to Y.js**: On `onChange`, write to `edgesMap.get(edgeId)` → update the `label_forward` field (or `label_backward` when the edge is flipped — handled in story 015).
- **Activation**: Expose a way to programmatically open the input for a given edge ID. Stories 009/010 use this after edge creation. Story 013 uses this from the context menu "Edit Label" action.
- **Z-index**: The input must render above nodes and edges. Use React Flow's custom edge label mechanism or a portal overlaid on the canvas.

## Dependencies

None — standalone component, though it will be used by stories 009, 010, 013, and 015.
