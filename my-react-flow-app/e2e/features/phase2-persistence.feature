@phase2 @persistence @e2e @serial
Feature: Phase 2 Persistence (E2E)

  As a collaborative editor
  I want Y.js state persisted via FastAPI + TypeDB
  So that data survives container restarts

  Background:
    Given docker-compose services are running
    And "Alice" is viewing the knowledge graph

  @p2-3 @restart
  Scenario: Create entity and restart all containers
    When I create a Y.js entity titled "Phase2 Persisted Node"
    And "Alice" waits for the Y.js sync
    And I restart all docker-compose services
    Then "Alice" should sync with the latest state
    And Y.js should contain node titled "Phase2 Persisted Node" after reload

  @p2-5 @restart
  Scenario: Modify entity and restart Hocuspocus only
    When I rename the Y.js entity titled "Luna Rivers" to "Luna Persisted"
    And "Alice" waits for the Y.js sync
    And I restart the hocuspocus service
    Then "Alice" should sync with the latest state
    And Y.js should contain node titled "Luna Persisted" after reload

  @p2-4 @sync
  Scenario: Two clients sync via Hocuspocus
    Given "Bob" is viewing the knowledge graph
    When "Alice" changes the title for node "Luna Rivers" to "Luna Phase2 Sync"
    And "Alice" waits for the Y.js sync
    Then "Bob" should see node "Luna Rivers" with title "Luna Phase2 Sync" within 5 seconds

  @negative @persistence
  Scenario: Restart all containers should not preserve unsaved local-only changes
    When I stop the hocuspocus service
    And I create a Y.js entity titled "Local Only Entity"
    And I restart all docker-compose services
    Then "Alice" should sync with the latest state
    And Y.js should not contain node titled "Local Only Entity" after reload
