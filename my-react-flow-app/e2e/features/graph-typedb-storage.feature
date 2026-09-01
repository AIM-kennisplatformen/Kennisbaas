@typedb @api @serial
Feature: TypeDB Structured Storage

  Background:
    Given docker-compose services are running
    And a knowledgebase "test-typedb" with schema "music" and seeded graph data exists
    And "Alice" is viewing the knowledgebase "test-typedb" graph

  @concepts
  Scenario: Backend stores structured concepts in TypeDB
    When I call POST /flush/kb-test-typedb on Hocuspocus
    And the Hocuspocus service calls GET /internal/knowledgebases/test-typedb/graph
    Then the preceding captured response status is 200
    And the preceding captured response concepts include musicians, bands, songs, genres, and instruments
    And each concept in the preceding captured response has a concept_uuid that is a valid UUID
    And the backing database for knowledgebase "test-typedb" exists

  @arrows
  Scenario: Backend stores arrows in TypeDB
    When I call POST /flush/kb-test-typedb on Hocuspocus
    And the Hocuspocus service calls GET /internal/knowledgebases/test-typedb/graph
    Then the preceding captured response status is 200
    And the preceding captured response arrows have arrow_uuid, source_concept_uuid, and target_concept_uuid
    And arrow source and target UUIDs in the preceding captured response reference existing concepts
