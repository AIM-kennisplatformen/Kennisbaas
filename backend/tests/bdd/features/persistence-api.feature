@api_bdd @migrated_api @integration @persistence
Feature: Durable graph persistence API

  Scenario: A collaboration document mutation reaches knowledgebase storage
    Given a knowledgebase "test-persist" with schema "music" and seeded graph data exists
    When the first concept label is changed to "Transport Test" and the graph is persisted
    Then a fresh backend read contains "Transport Test" under the same concept UUID

  Scenario: The seeded layout's final positions are persisted to TypeDB
    Given a knowledgebase "test-layout" with schema "music" and seeded graph data exists
    When exact seeded coordinates are persisted
    Then a fresh backend read matches every coordinate by concept UUID
