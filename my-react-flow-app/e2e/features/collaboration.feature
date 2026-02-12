@collaboration @serial
Feature: Real-time Collaboration

  As a team member
  I want to see changes from other users in real-time
  So that we can collaborate on the knowledge graph together

  Background:
    Given "Alice" is viewing the knowledge graph
    And "Bob" is viewing the knowledge graph

  @critical @sync
  Scenario: Entity edits sync between users
    When "Alice" selects the node titled "Luna Rivers"
    And "Alice" waits for the Y.js sync
    And "Alice" changes the birth year to "1985" for node "Luna Rivers"
    Then "Bob" should see birth year "1985" for node "Luna Rivers" within 2 seconds

  @critical @sync
  Scenario: Node drag position syncs between users
    When "Alice" drags node "Luna Rivers" by 200, 100 pixels
    And "Alice" waits for the Y.js sync
    Then "Bob" should see node "Luna Rivers" position changed within 2 seconds

  @sync
  Scenario: Multiple edits sync correctly
    When "Alice" changes the title for node "Luna Rivers" to "Luna Updated"
    And "Alice" waits for the Y.js sync
    And "Bob" changes the title for node "Max Thunder" to "Max Updated"
    And both users wait for sync
    Then "Alice" should see node "Max Thunder" with title "Max Updated"
    And "Bob" should see node "Luna Rivers" with title "Luna Updated"

  @connection
Scenario: User reconnects after disconnection
  Given "Alice" is connected to Y.js
  And "Bob" is viewing the knowledge graph
  When "Alice" loses connection briefly
  And "Bob" changes the title for node "Luna Rivers" to "Luna Reconnect Test"
  And "Bob" waits for the Y.js sync
  And "Alice" reconnects
  Then "Alice" should see node "Luna Rivers" with title "Luna Reconnect Test" within 5 seconds

  @isolation @skip @phase2
  Scenario: Different teams have isolated data
    # This scenario requires Phase 2 team-specific document routing
    # Currently all users connect to the same 'team-default' document
    Given "Alice" is connected to team "alpha"
    And "Charlie" is connected to team "beta"
    When "Alice" changes the title for node "Luna Rivers" to "Alpha Only"
    Then "Charlie" should not see the change in team "beta"
