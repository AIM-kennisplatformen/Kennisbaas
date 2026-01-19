Feature: Node Dragging

  As a user of the knowledge graph
  I want to drag nodes to rearrange the layout
  So that I can organize the graph for better visualization

  Background:
    Given I am on the knowledge graph
    And the graph has loaded
    And Y.js has entities loaded

  @critical
  Scenario: Drag node updates Y.js position
    When I drag the node titled "Luna Rivers" by 100, 50 pixels
    And I wait for the graph to stabilize
    Then Y.js entity "1" should have position updated

  Scenario: Drag node maintains visibility
    When I drag the node titled "Luna Rivers" by 200, 100 pixels
    Then the node titled "Luna Rivers" should be visible

  Scenario: Multiple drags update positions correctly
    When I drag the node titled "Luna Rivers" by 50, 0 pixels
    And I wait for the graph to stabilize
    When I drag the node titled "Luna Rivers" by 50, 0 pixels
    And I wait for the graph to stabilize
    Then Y.js entity "1" should have position updated
