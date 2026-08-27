@connectable-handles
Feature: Connectable Node Handles

  As a graph editor user
  I want connectable handles to appear on nodes when I hover over them
  So that I can initiate edge creation by dragging from a handle to another node or empty canvas

  Background:
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph has loaded
    And Y.js has entities loaded

  # AC-1: Handles appear on hover
  @critical
  Scenario: Handles become visible when hovering a node
    Given there is a node on the canvas
    When I hover over the first node
    Then I should see source handles at the four cardinal positions
    And I should see target handles at the four cardinal positions
    And the handles should be styled as small coloured circles

  # AC-2: Handles hidden when not hovering
  Scenario: Handles are hidden when the mouse is not over a node
    Given there is a node on the canvas
    When I move the mouse away from all nodes
    Then all handles on the first node should be invisible

  # AC-3: Drag from handle initiates edge creation
  @critical
  Scenario: Dragging from a source handle initiates edge creation
    Given there are at least two nodes on the canvas
    When I hover over the first node
    And I start dragging from a source handle on the first node
    Then an edge creation preview line should be visible
    And the first node should not have moved from its original position

  # AC-4: Drop on target handle completes connection
  @critical
  Scenario: Dropping on a target handle creates an edge
    Given there are at least two nodes on the canvas
    And I note the edge count
    When I drag from a source handle on the first node to a target handle on the second node
    And I wait for the graph to stabilize
    Then a new edge should exist between the first and second node
    And the edge count should have increased by 1

  # AC-5: Drop on empty canvas records the drop position
  Scenario: Dropping on empty canvas records the drop position
    Given there is a node on the canvas
    When I drag from a source handle on the first node to an empty canvas area
    Then the empty-canvas drop position should be recorded

  # AC-6: Self-connection prevented
  Scenario: Self-connection is prevented
    Given there is a node on the canvas
    And I note the edge count
    When I drag from a source handle on the first node to a target handle on the same node
    And I wait for the graph to stabilize
    Then no new edge should have been created
    And the edge count should not have changed

  # AC-7: Collaborative edge visibility
  @collaboration
  Scenario: Remote client sees a new edge after handle drag-and-drop
    Given two clients are connected to the same shared knowledgebase
    And client A sees at least two nodes on the canvas
    When client A drags from a source handle to a target handle on a different node
    And I wait for 2 seconds
    Then client B should see the new edge on the canvas
