@phase2 @persistence @e2e @serial
Feature: Structured Persistence

  Background:
    Given docker-compose services are running
    And "Alice" is viewing team "test-persist" knowledge graph

  @seed
  Scenario: Seeded data appears in the graph UI
    Then the Y.js document contains at least 30 entities
    And the Y.js entities use UUID-based concept_uuid identifiers
    And each Y.js entity has a label and type_name field

  @reload
  Scenario: Edits persist across page reload
    Given the user edits the label of node "Luna Rivers" to "Luna Test"
    When the page is reloaded
    Then the Y.js document contains an entity labeled "Luna Test"

  @backend
  Scenario: Structured data reaches the backend
    When I wait for the persistence debounce
    And I call GET /teams/test-persist/graph
    Then the response status is 200
    And the backend response contains concept with label "Luna Rivers"
