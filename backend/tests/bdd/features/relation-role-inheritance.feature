@api_bdd @migrated_api @integration @api @typedb
Feature: Relation role-player inheritance round-trip
  # Regression guard for relation role-player inheritance. Arrow.source/target
  # are roles declared on the ABSTRACT arrow relation, played by the ABSTRACT
  # concept and resolved to CONCRETE subtypes (musician, band, ...) at read
  # time. TypeBridge 1.x once dropped or corrupted those role players on
  # readback. These scenarios create edges across DIFFERENT concrete concept
  # subtypes via the internal full-graph API and assert both inherited role
  # players hydrate back to valid concept UUIDs that reference real concepts.

  Background:
    Given docker-compose services are running
    And a knowledgebase "test-role-inherit" with schema "music" and seeded graph data exists

  Scenario: An arrow across two distinct concrete concept subtypes hydrates both role players
    Given the Hocuspocus service captured the full graph from GET /internal/knowledgebases/test-role-inherit/graph
    And the initial graph response status is 200
    When the Hocuspocus service adds a "musician" concept "Regression Source" to the captured full graph
    And the Hocuspocus service adds a "band" concept "Regression Target" to the captured full graph
    And the Hocuspocus service adds an arrow between those concepts to the captured full graph
    And the Hocuspocus service calls POST /internal/knowledgebases/test-role-inherit/graph with the captured full graph
    Then the upsert response status is 200
    When the Hocuspocus service calls GET /internal/knowledgebases/test-role-inherit/graph
    Then the final graph readback status is 200
    And the created arrow in the final graph readback has matching source and target concept UUIDs
    And the final graph readback preserves every original concept and arrow UUID

  Scenario: The created arrow's role players reference existing concepts
    Given the Hocuspocus service captured the full graph from GET /internal/knowledgebases/test-role-inherit/graph
    And the initial graph response status is 200
    When the Hocuspocus service adds a "musician" concept "Reference Source" to the captured full graph
    And the Hocuspocus service adds a "band" concept "Reference Target" to the captured full graph
    And the Hocuspocus service adds an arrow between those concepts to the captured full graph
    And the Hocuspocus service calls POST /internal/knowledgebases/test-role-inherit/graph with the captured full graph
    Then the upsert response status is 200
    When the Hocuspocus service calls GET /internal/knowledgebases/test-role-inherit/graph
    Then the final graph readback status is 200
    And the created arrow's source and target in the final graph readback reference existing concepts
    And the final graph readback preserves every original concept and arrow UUID

  Scenario: Every arrow in a seeded graph has fully hydrated role players
    When the Hocuspocus service calls GET /internal/knowledgebases/test-role-inherit/graph
    Then the final graph readback status is 200
    And every arrow in the final graph readback references existing concepts via both role players
