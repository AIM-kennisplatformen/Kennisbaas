@graph
Feature: Node Dragging

  As a user of the knowledge graph
  I want to drag nodes to rearrange the layout
  So that I can organize the graph for better visualization

  Background:
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph has loaded
    And Y.js has entities loaded

  @critical
  Scenario: Drag node updates Y.js position
    When I drag the node titled "Luna Rivers" by 100, 50 pixels
    And I wait for the graph to stabilize
    Then Y.js node titled "Luna Rivers" should have position updated

  Scenario: Drag node maintains visibility
    When I drag the node titled "Luna Rivers" by 200, 100 pixels
    Then the node titled "Luna Rivers" should be visible

Scenario: Multiple drags update positions cumulatively
  Given I note the position of node titled "Luna Rivers"
  When I drag the node titled "Luna Rivers" by 50, 0 pixels
  And I wait for the graph to stabilize
  Then Y.js node titled "Luna Rivers" should have moved by approximately 50, 0 pixels
  When I drag the node titled "Luna Rivers" by 50, 0 pixels
  And I wait for the graph to stabilize
  Then Y.js node titled "Luna Rivers" should have moved by approximately 100, 0 pixels from start
