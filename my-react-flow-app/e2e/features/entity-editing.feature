@graph
Feature: Y.js entity storage

  As a user of the knowledge graph
  I want to verify that entities are properly stored in Y.js
  So that collaborative editing will work correctly

  Background:
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph has loaded

  @smoke
  Scenario: Y.js entities map contains data
    Then Y.js entities map should not be empty

  Scenario: Entity has expected properties
    Then Y.js should have node titled "Luna Rivers"
    And Y.js node titled "Luna Rivers" should have type "musician"
