Feature: Entity Editing

  As a user of the knowledge graph
  I want to verify that entities are properly stored in Y.js
  So that collaborative editing will work correctly

  Background:
    Given I am on the knowledge graph
    And the graph has loaded

  @smoke
  Scenario: Y.js entities map contains data
    Then Y.js entities map should not be empty

  Scenario: Entity has expected properties
    Then Y.js should have entity "1"
    And Y.js entity "1" should have type "musician"
    And Y.js entity "1" should have title "Luna Rivers"
