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

  @backend
  Scenario: A collaboration document mutation reaches knowledgebase storage
    When "Alice" mutates collaboration document "kb-test-persist" by renaming "Luna Rivers" to "Transport Test"
    And I call POST /flush/kb-test-persist on Hocuspocus
    And the Hocuspocus service calls GET /internal/knowledgebases/test-persist/graph
    Then the preceding captured response status is 200
    And the preceding captured response contains a concept with label "Transport Test"
