@collaboration @serial
Feature: Real-time Collaboration

  As a knowledgebase collaborator
  I want to see changes from other users in real-time
  So that distinct signed-in users share one knowledgebase graph

  Background:
    Given the users registry has been reset to the bootstrap admin
    And a registered user "alice@example.com" named "Alice" with password "alice-pass-123"
    And a registered user "bob@example.com" named "Bob" with password "bob-pass-123"
    And a knowledgebase named "Music" with schema "music" exists
    And a team named "Curators" exists
    And "alice@example.com" belongs to the team "Curators"
    And "bob@example.com" belongs to the team "Curators"
    And the team "Curators" has been assigned to the knowledgebase "Music"
    And "Alice" is signed in as "alice@example.com" and viewing knowledgebase "Music" as team "Curators"
    And "Bob" is signed in as "bob@example.com" and viewing knowledgebase "Music" as team "Curators"

  @critical @sync @multi-user
  Scenario: Entity edits sync between users
    When "Alice" selects the node titled "Luna Rivers"
    And "Bob" selects the node titled "Luna Rivers"
    And "Alice" changes the birth year for "Luna Rivers" to "1985" through the detail panel
    Then "Bob" should see birth year "1985" for node "Luna Rivers" within 2 seconds

  @critical @sync @multi-user
  Scenario: Node drag position syncs between users
    When "Alice" drags node "Luna Rivers" by 200, 100 pixels
    Then "Bob" should see node "Luna Rivers" position changed within 2 seconds

  @sync @multi-user
  Scenario: Multiple edits sync correctly
    When "Alice" renames node "Luna Rivers" to "Luna Updated" through the graph UI
    And "Bob" renames node "Max Thunder" to "Max Updated" through the graph UI
    Then "Alice" should see node "Max Thunder" with title "Max Updated"
    And "Bob" should see node "Luna Rivers" with title "Luna Updated"

  @connection @multi-user
  Scenario: User reconnects after disconnection
    Given "Alice" is connected to Y.js room "kb-music"
    When "Alice" loses connection briefly
    And "Bob" renames node "Luna Rivers" to "Luna Reconnect Test" through the graph UI
    And "Alice" reconnects
    Then "Alice" should see node "Luna Rivers" with title "Luna Reconnect Test" within 5 seconds

  @connection @multi-user
  Scenario: The last user reconnects after the room was unloaded without duplicating the graph
    # With nobody else connected the server unloads the room on disconnect and reloads it
    # from TypeDB with fresh Y.js ids. The browser still holds the old document; syncing
    # it back used to double every entity and wiki article and persist the doubled text.
    # A brand-new knowledgebase gets its wiki articles hydrated into the room on the
    # second load, so the first reconnect cycle only serves to produce a fully loaded room.
    Given "Bob" closes their browser tab
    And "Alice" is connected to Y.js room "kb-music"
    And "Alice" loses connection briefly
    And "Alice" reconnects
    And "Alice" remembers the size of the shared document
    When "Alice" loses connection briefly
    And "Alice" reconnects
    Then "Alice" should see the shared document at its remembered size within 15 seconds
    And "Alice" should see node "Luna Rivers" in the graph within 5 seconds
