@graph
Feature: Knowledge Graph Rendering

  As a user of the knowledge graph application
  I want to see the graph rendered correctly
  So that I can explore and navigate the knowledge entities

  Background:
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph has loaded

  @smoke
  Scenario: Graph canvas is visible
    Then I should see the graph canvas
    And I should see at least 5 nodes


  Scenario: Clicking a node opens detail panel
    When I click on the node titled "Luna Rivers"
    Then the detail panel should be visible

Scenario: Clicking another node switches detail panel
  When I click on the node titled "Luna Rivers"
  Then the detail panel should be visible
  And the detail panel should show "Luna Rivers"
  When I click on the node titled "Max Thunder"
  Then the detail panel should be visible
  And the detail panel should show "Max Thunder"
