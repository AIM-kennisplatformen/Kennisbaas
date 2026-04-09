@phase2 @typedb @api @serial
Feature: TypeDB Structured Storage

  Background:
    Given docker-compose services are running
    And "Alice" is viewing team "test-typedb" knowledge graph

  @concepts
  Scenario: Backend stores structured concepts in TypeDB
    When I wait for persistence
    And I call GET /teams/test-typedb/graph
    Then the response status is 200
    And the response concepts include musicians, bands, songs, genres, and instruments
    And each concept has a concept_uuid that is a valid UUID

  @arrows
  Scenario: Backend stores arrows in TypeDB
    When I wait for persistence
    And I call GET /teams/test-typedb/graph
    Then the response status is 200
    And the response arrows have arrow_uuid, source_concept_uuid, and target_concept_uuid
    And arrow source and target UUIDs reference existing concepts
