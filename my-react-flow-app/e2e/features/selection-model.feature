@graph @selection
Feature: Physical marquee and batch-drag selection behavior

  Background:
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph has loaded
    And Y.js has entities loaded

  Scenario: Dragging a selection box selects the enclosed nodes
    When I marquee-select across the canvas
    Then at least 2 nodes should be selected

  Scenario: Shrinking the selection box deselects cards as they leave it
    When I draw a selection box around one card and a nearby group
    And I shrink the box to leave only the first card inside
    Then only the card still inside the box is selected, before and after releasing the mouse

  Scenario: No bounding box remains visible after the marquee selection is made
    When I marquee-select across the canvas
    Then at least 2 nodes should be selected
    And no selection bounding box should be visible

  Scenario: Ctrl-right-click leaves the browser context menu available
    When I Ctrl-right-click an empty area of the canvas
    Then the app context menu should not appear
    And the browser context menu event should not be prevented

  Scenario: Dragging one selected node moves the whole selection (batch move)
    Given I note the position of node titled "Luna Rivers"
    And I note the position of node titled "Rock"
    When I shift-click the node titled "Luna Rivers"
    And I shift-click the node titled "Rock"
    And I drag the node titled "Luna Rivers" by 140, 0 pixels
    Then Y.js node titled "Luna Rivers" should have moved by approximately 140, 0 pixels from start
    And Y.js node titled "Rock" should have moved by approximately 140, 0 pixels from start

  Scenario: Dragging a marquee-selected node moves the whole selection (batch move)
    When I marquee-select across the canvas
    Then at least 2 nodes should be selected
    When I drag the first selected node by 120, 40 pixels
    Then the selected nodes should have moved together
