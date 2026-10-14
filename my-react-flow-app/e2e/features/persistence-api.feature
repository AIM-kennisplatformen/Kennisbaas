@integration @typedb @persistence
Feature: Durable graph persistence API

  Background:
    Given docker-compose services are running

  Scenario: A collaboration document mutation reaches knowledgebase storage
    Given a knowledgebase "test-persist" with schema "music" and seeded graph data exists
    And "Alice" is viewing the knowledgebase "test-persist" graph
    When the first concept label is changed to "Transport Test" and the graph is persisted
    Then the flush response status is 200
    And a fresh backend read contains "Transport Test" under the same concept UUID
    When the collaboration room is unloaded and "Alice" reconnects in a fresh browser context
    Then "Alice" fresh client contains renamed concept "Transport Test" by the captured UUID

  Scenario: The seeded layout's final positions are persisted to TypeDB
    Given a knowledgebase "test-layout" with schema "music" and seeded graph data exists
    And "Alice" is viewing the knowledgebase "test-layout" graph
    When exact seeded coordinates are persisted
    Then the flush response status is 200
    And a fresh backend read matches every coordinate by concept UUID
