@schema-migrations @serial
Feature: Collaborative schema-field synchronization

  Background:
    Given docker-compose services are running
    And a knowledgebase "test-schema-mig" with schema "music" and seeded graph data exists
    And "Alice" is viewing the knowledgebase "test-schema-mig" graph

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
