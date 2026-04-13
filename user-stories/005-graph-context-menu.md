# 005: Graph Context Menu Infrastructure

## User Story

**As a** graph editor user,
**I want** a right-click context menu that shows different options depending on whether I clicked on the canvas, a node, or an edge,
**so that** I can access relevant actions for each element type.

## Description

This story implements the core context menu infrastructure using Radix UI's context menu primitive (already available as `my-react-flow-app/src/components/ui/context-menu.jsx`). The menu must detect the right-click target (canvas, node, or edge) and display the appropriate set of options.

Options per target:
- **Canvas (empty area)**: "Add Node", "Fit Map", "Zoom to 100%"
- **Node**: "Edit Title", "Change Type", "Delete Node"
- **Edge**: "Edit Label", "Flip Direction", "Delete Edge"

This story wires up the menu structure and the non-destructive canvas actions (Fit Map, Zoom to 100%). The destructive actions (Delete Node, Delete Edge) and the creation/editing actions are implemented in dedicated stories that depend on this one.

All context menu actions that modify state write to Y.js, so changes are seen by all collaborators.

**Source references:**
- UX spec §8 (Context Menu), §8.6 (Fit Map), §8.7 (Zoom to 100%)
- Technical design §7.2 (Context Menu)

## Acceptance Criteria

### AC-1: Right-click on canvas shows canvas options

```gherkin
Given the graph canvas is displayed
When I right-click on an empty area of the canvas
Then a context menu appears with options "Add Node", "Fit Map", "Zoom to 100%"
And no other options are shown
```

### AC-2: Right-click on node shows node options

```gherkin
Given a node exists on the canvas
When I right-click on the node
Then a context menu appears with options "Edit Title", "Change Type", "Delete Node"
And no canvas or edge options are shown
```

### AC-3: Right-click on edge shows edge options

```gherkin
Given an edge exists between two nodes
When I right-click on the edge or its label
Then a context menu appears with options "Edit Label", "Flip Direction", "Delete Edge"
And no canvas or node options are shown
```

### AC-4: Fit Map action

```gherkin
Given the graph has multiple nodes some of which are off-screen
When I right-click the canvas and select "Fit Map"
Then the viewport animates smoothly to show all nodes with appropriate padding
```

### AC-5: Zoom to 100% action

```gherkin
Given the graph is zoomed in at 200% with the CCN visible
When I right-click the canvas and select "Zoom to 100%"
Then the zoom level animates smoothly to 1:1 (100%)
And the viewport centres on the CCN

Given no node is currently the CCN
When I select "Zoom to 100%"
Then the zoom resets to 1:1 centred on the current viewport centre
```

### AC-6: Context menu target detection accuracy

```gherkin
Given overlapping nodes and edges on the canvas
When I right-click precisely on a node
Then the node context menu appears, not the edge or canvas menu

When I right-click on the edge path between two nodes
Then the edge context menu appears
```

### AC-7: Menu options are stubs for unimplemented actions

```gherkin
Given the context menu is showing node options
When I click "Edit Title"
Then the action handler fires (implemented in story 011)
And the menu closes

Given the context menu is showing canvas options
When I click "Add Node"
Then the action handler fires (implemented in story 007)
And the menu closes
```

### AC-8: Context menu visible to local user only

```gherkin
Given two clients A and B connected to the same team room
When client A right-clicks on a node to open the context menu
Then client B does not see the context menu
But any resulting state changes from menu actions sync to client B via Y.js
```

### AC-9: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **Component**: Create `GraphContextMenu.jsx` in `my-react-flow-app/src/components/`. Wrap the `<ReactFlow>` component with `ContextMenu.Root` from the existing shadcn context-menu primitive.
- **Target detection**: React Flow provides `onNodeContextMenu`, `onEdgeContextMenu`, and `onPaneContextMenu` callbacks. Use these to determine the target and store it in state, then render the appropriate menu content.
- **Fit Map**: Already partially implemented in `FloatingButtonBar.jsx`. Reuse the same `fitView({ padding: 0.1, duration: 500 })` call.
- **Zoom to 100%**: Use React Flow's `setViewport` to animate to `{ zoom: 1, x: ..., y: ... }` centred on the CCN node position. Use `useReactFlow()` hook.
- **Action stubs**: For "Add Node", "Edit Title", "Change Type", "Delete Node", "Edit Label", "Flip Direction", "Delete Edge" — wire up callback props or event dispatch that later stories will implement. The menu itself just needs to close and forward the target info.
- **Coordinate passthrough**: For "Add Node", store the right-click canvas position so the TSM (story 007) can use it as the anchor point and the new node position.

## Dependencies

None — uses existing shadcn context-menu UI primitive.
