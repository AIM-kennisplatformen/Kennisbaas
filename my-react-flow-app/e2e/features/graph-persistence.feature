@persistence @serial
Feature: Structured Persistence

  Background:
    Given docker-compose services are running
    And a knowledgebase "test-persist" with schema "music" and seeded graph data exists
    And "Alice" is viewing the knowledgebase "test-persist" graph

  @seed
  Scenario: Seeded data appears in the graph UI
    Then "Alice" should see node "Luna Rivers" in the graph
    And "Alice" should see node "Midnight Dreams" in the graph
    And "Alice" should see node "Rock" in the graph

  @reload
  Scenario: A user's graph UI edit persists across page reload
    Given the user edits node "Luna Rivers" to "Luna Test" in the graph UI
    When the page is reloaded
    Then "Alice" should see node "Luna Test" in the graph

