@graph @selection
Feature: Selection model (multi-select with Miro-style interaction)

  As a graph editor user
  I want to multi-select nodes the way I would in Miro (drag a box, shift-click,
  batch move/delete) while keeping the focused wiki (CCN) a separate concept
  So that I can efficiently manipulate groups of nodes without losing my place

  # Implements Kennisbaas #17 (Selection Model) with the Miro-style interaction
  # the team asked for: a plain drag on the canvas draws a selection box (instead
  # of panning), panning happens via space/middle-mouse/trackpad, and Shift is
  # the add/remove modifier. A plain click still focuses a node's wiki (CCN).

  Background:
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph has loaded
    And Y.js has entities loaded

  # The "standard" behaviour the team called out explicitly: with several nodes
  # selected, double-clicking one of them must rename only that node and drop the
  # multi-selection.
  @critical
  Scenario: Double-clicking one of several selected nodes renames only that node and clears the selection
    When I shift-click the node titled "Luna Rivers"
    And I shift-click the node titled "Midnight Dreams"
    And I shift-click the node titled "Rock"
    Then 3 nodes should be selected
    When I double-click the node titled "Midnight Dreams"
    Then the node titled "Midnight Dreams" should be in rename mode
    And no nodes should be selected
    When I rename the focused node to "Midnight Edited"
    Then the graph should contain node "Midnight Edited"
    And the graph should contain node "Luna Rivers"
    And the graph should contain node "Rock"

  # #17 follow-up: a double-click is a rename gesture, not a navigation. It must
  # enter inline edit in place WITHOUT opening the node's wiki or moving the
  # camera (a single click is what focuses the wiki / CCN).
  @critical
  Scenario: Double-clicking a node renames it in place without opening its wiki
    When I double-click the node titled "Luna Rivers"
    Then the node titled "Luna Rivers" should be in rename mode
    And no node is the current central node

  # AC-2: Shift-click toggles selection, does not affect the focused wiki (CCN).
  Scenario: Shift-click adds a node to the selection without changing the focused wiki
    When I click on the node titled "Luna Rivers"
    Then node "Luna Rivers" is the current central node
    When I shift-click the node titled "Rock"
    Then the node titled "Rock" should be selected
    And node "Luna Rivers" is the current central node

  # AC-3: Shift-click again removes a node from the selection.
  Scenario: Shift-click again removes a node from the selection
    When I shift-click the node titled "Luna Rivers"
    And I shift-click the node titled "Rock"
    Then 2 nodes should be selected
    When I shift-click the node titled "Luna Rivers"
    Then the node titled "Luna Rivers" should not be selected
    And the node titled "Rock" should be selected

  # AC-4 (Miro variant): a plain drag on the canvas draws a selection box.
  Scenario: Dragging a selection box selects the enclosed nodes
    When I marquee-select across the canvas
    Then at least 2 nodes should be selected

  # Follow-up on #17: the marquee rectangle is only visible WHILE dragging.
  # Once the selection is made, no bounding box lingers over the selected
  # nodes — the blue per-node highlight alone marks the selection (Miro-style).
  Scenario: No bounding box remains visible after the marquee selection is made
    When I marquee-select across the canvas
    Then at least 2 nodes should be selected
    And no selection bounding box should be visible

  # #17 regression: the "double-click renames + clears selection" gesture must
  # work after a MARQUEE selection too, not just shift-click. (React Flow's
  # NodesSelection overlay used to swallow this double-click; it is hidden now,
  # so the gesture reaches the node directly.)
  @critical
  Scenario: Double-clicking a marquee-selected node renames it and clears the selection
    When I marquee-select across the canvas
    Then at least 2 nodes should be selected
    When I double-click the first selected node
    Then a node should be in rename mode
    And no nodes should be selected

  # AC-5 (Miro variant): a plain click on empty canvas clears the selection.
  Scenario: Clicking empty canvas clears the selection
    When I shift-click the node titled "Luna Rivers"
    And I shift-click the node titled "Rock"
    Then 2 nodes should be selected
    When I click an empty area of the canvas
    Then no nodes should be selected

  # AC-5 (Miro variant): clicking empty space INSIDE the selection's bounds
  # (between the selected nodes) — but not on a node — must also clear the
  # selection, just like clicking bare canvas (#17).
  Scenario: Clicking empty space inside the selection box clears the selection
    When I marquee-select across the canvas
    Then at least 2 nodes should be selected
    When I click empty space inside the selection box
    Then no nodes should be selected

  # AC-11: Escape clears the selection.
  Scenario: Escape clears the selection
    When I shift-click the node titled "Luna Rivers"
    And I shift-click the node titled "Rock"
    Then 2 nodes should be selected
    When I press the Escape key
    Then no nodes should be selected

  # AC-6: the canvas context menu offers "Deselect N concepts" when a selection exists.
  Scenario: Canvas context menu offers to deselect when nodes are selected
    When I shift-click the node titled "Luna Rivers"
    And I shift-click the node titled "Rock"
    And I open the canvas context menu
    Then the context menu offers to deselect 2 concepts
    When I deselect all from the context menu
    Then no nodes should be selected

  # AC-7: no deselect item when nothing is selected.
  Scenario: Canvas context menu hides the deselect item when nothing is selected
    When I open the canvas context menu
    Then the context menu does not offer to deselect

  Scenario: Ctrl-right-click leaves the browser context menu available
    When I Ctrl-right-click an empty area of the canvas
    Then the app context menu should not appear
    And the browser context menu event should not be prevented

  # AC-9: dragging one selected node moves the whole selection.
  Scenario: Dragging one selected node moves the whole selection (batch move)
    Given I note the position of node titled "Luna Rivers"
    And I note the position of node titled "Rock"
    When I shift-click the node titled "Luna Rivers"
    And I shift-click the node titled "Rock"
    And I drag the node titled "Luna Rivers" by 140, 0 pixels
    Then Y.js node titled "Luna Rivers" should have moved by approximately 140, 0 pixels from start
    And Y.js node titled "Rock" should have moved by approximately 140, 0 pixels from start

  # AC-9 (marquee variant): after a marquee, dragging ONE selected node moves the
  # whole group and persists — there is no bounding-box drag handle anymore (the
  # overlay is hidden once the selection is made), the nodes themselves are the
  # drag handles.
  Scenario: Dragging a marquee-selected node moves the whole selection (batch move)
    When I marquee-select across the canvas
    Then at least 2 nodes should be selected
    When I drag the first selected node by 120, 40 pixels
    Then the selected nodes should have moved together

  # AC-10: pressing Backspace with several nodes selected deletes them all.
  @critical
  Scenario: Deleting with several nodes selected removes them all (batch delete)
    When I shift-click the node titled "Luna Rivers"
    And I shift-click the node titled "Midnight Dreams"
    And I press Backspace and confirm the deletion
    Then the graph should not contain node "Luna Rivers"
    And the graph should not contain node "Midnight Dreams"
    And the graph should contain node "Rock"
