@schema-migrations @serial
Feature: Schema Migrations for Graph Editing

  Story 001: flipped_direction on Arrow and is_unplaced on Concept
  Both fields default to false and flow through all four layers:
  TypeDB schema → TypeBridge model → Y.js document maps → API serialisation.

  Background:
    Given docker-compose services are running
    And a knowledgebase "test-schema-mig" with schema "music" and seeded graph data exists
    And "Alice" is viewing the knowledgebase "test-schema-mig" graph

  # ── AC-1 & AC-2: Backend API returns new fields with defaults ──

  @api @defaults
  Scenario: Backend graph response includes flipped_direction on arrows
    When "Alice" calls GET /knowledgebases/test-schema-mig/graph with their account token
    Then the preceding captured response status is 200
    And every arrow in the preceding captured response has "flipped_direction" equal to false

  @api @defaults
  Scenario: Backend graph response includes is_unplaced on concepts
    When "Alice" calls GET /knowledgebases/test-schema-mig/graph with their account token
    Then the preceding captured response status is 200
    And every concept in the preceding captured response has "is_unplaced" equal to false

  # ── AC-4 & AC-5: Y.js normalizers apply defaults ──

  @yjs @normalizers
  Scenario: Y.js edge records include flipped_direction defaulting to false
    Then every Y.js edge has "flipped_direction" equal to false

  @yjs @normalizers
  Scenario: Y.js entity records include is_unplaced defaulting to false
    Then every Y.js entity has "is_unplaced" equal to false

  # ── AC-6: Backward compatibility ──

  @backward-compat
  Scenario: Existing data loads without errors after migration
    Then there are no console errors containing "flipped_direction"
    And there are no console errors containing "is_unplaced"
    And the Y.js document contains at least 1 entity

  # ── AC-7: Collaborative sync of new fields ──

  @collaboration @sync @multi-user
  Scenario: flipped_direction syncs between two clients
    Given "Bob" is viewing the knowledgebase "test-schema-mig" graph
    When "Alice" mutates the collaboration document by setting "flipped_direction" to true on the first edge
    Then within 5 seconds "Bob" sees "flipped_direction" is true on that edge

  @collaboration @sync @multi-user
  Scenario: is_unplaced syncs between two clients
    Given "Bob" is viewing the knowledgebase "test-schema-mig" graph
    When "Alice" mutates the collaboration document by setting "is_unplaced" to true on the first entity
    Then within 5 seconds "Bob" sees "is_unplaced" is true on that entity

  # ── AC-3: Round-trip persistence of new fields ──

  @api @persistence
  Scenario: flipped_direction persists through full graph upsert cycle
    When "Alice" mutates the collaboration document by setting "flipped_direction" to true on the first edge
    And I call POST /flush/kb-test-schema-mig on Hocuspocus
    And the Hocuspocus service calls GET /internal/knowledgebases/test-schema-mig/graph
    Then the preceding captured response status is 200
    And the preceding captured response contains an arrow with "flipped_direction" equal to true

  @api @persistence
  Scenario: is_unplaced persists through full graph upsert cycle
    When "Alice" mutates the collaboration document by setting "is_unplaced" to true on the first entity
    And I call POST /flush/kb-test-schema-mig on Hocuspocus
    And the Hocuspocus service calls GET /internal/knowledgebases/test-schema-mig/graph
    Then the preceding captured response status is 200
    And the preceding captured response contains a concept with "is_unplaced" equal to true
