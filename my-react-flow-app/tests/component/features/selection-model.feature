@component @selection
Feature: Deterministic graph selection model

  Scenario: Double-clicking one of several selected nodes renames only that node and clears the selection
    Then double-clicking selected UUID "entity-a" opens only its rename input and clears all selected IDs

  Scenario: Double-clicking a node renames it in place without opening its wiki
    Then double-clicking UUID "entity-a" opens its inline rename input without changing the focused UUID

  Scenario: Shift-click adds a node to the selection without changing the focused wiki
    Then shift-clicking UUID "entity-b" selects only it while UUID "entity-a" remains focused

  Scenario: Shift-click again removes a node from the selection
    Then two shift-clicks on UUID "entity-b" leave no selected IDs

  Scenario: Double-clicking a marquee-selected node renames it and clears the selection
    Then a preselected pair clears when UUID "entity-a" is double-clicked

  Scenario: Clicking empty canvas clears the selection
    Then clicking the real pane clears the exact selected UUID set

  Scenario: Clicking empty space inside the selection box clears the selection
    Then clicking pane space inside selected bounds clears the exact selected UUID set

  Scenario: Escape clears the selection
    Then Escape clears the exact selected UUID set

  Scenario: Canvas context menu offers to deselect when nodes are selected
    Then the real canvas context menu offers Deselect for the exact selection count

  Scenario: Canvas context menu hides the deselect item when nothing is selected
    Then the real canvas context menu has no Deselect action without selected IDs

  Scenario: Deleting with several nodes selected removes them all (batch delete)
    Then Delete removes exactly the two selected UUIDs from Y.js and the graph canvas
