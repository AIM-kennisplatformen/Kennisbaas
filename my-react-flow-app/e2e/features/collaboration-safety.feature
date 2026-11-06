@collaboration-safety @serial
Feature: Preventive collaboration safety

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

  Scenario: Concurrent attribute and movement edits on the same concept survive acceptance and reload
    Given Alice and Bob share the saved concept "Luna Rivers" before concurrent editing
    When Alice edits its birth year while isolated and Bob moves the same concept
    Then neither client has received the other client's concurrent field edit
    When Alice reconnects the original collaboration document within offline grace
    Then both clients preserve the attribute and complete position after acceptance, application, and reload

  Scenario: Same-generation reconnect durably accepts an offline edit before database application
    Given Alice remembers her collaboration document and room generation
    And "Alice" and "Bob" have opened the wiki for node "Luna Rivers"
    When Alice loses her network connection
    And Alice renames "Luna Rivers" to "Luna Offline Confirmed" while disconnected
    And "Alice" appends "Phase 5 offline wiki survives." to the wiki editor
    And "Alice" blurs the wiki editor
    And Alice restores her network connection
    Then Alice reuses the same collaboration document and room generation
    And Alice retains her collaboration provider during ordinary transport recovery
    And Alice sees durable acceptance followed by TypeDB application of "Luna Offline Confirmed"
    And "Bob" should see "Phase 5 offline wiki survives." in the wiki editor within 3 seconds
    And the offline wiki text "Phase 5 offline wiki survives." is stored with concept "Luna Offline Confirmed"

  Scenario: Rejected collaboration credentials return to a usable knowledgebase chooser
    When Alice's collaboration credential is rejected during route renewal
    Then Alice returns to the knowledgebase chooser without a wait modal
    When Alice restores her collaboration credential and reopens Music
    Then Alice can edit the recovered Music graph

  Scenario: An evicted generation rejects the old offline document before sync
    Given "Bob" closes their browser tab
    And Alice remembers her collaboration document and room generation
    And the saved Music graph contains the complete original concept "Luna Rivers"
    When Alice loses her network connection
    And Alice renames "Luna Rivers" to "Discarded Offline Edit" while disconnected
    And the Music collaboration room is explicitly evicted
    And a fresh client opens the current Music collaboration generation
    And Alice restores her network connection
    Then the old offline document is rejected with "ROOM_GENERATION_CHANGED" before it can sync
    And Alice receives a new collaboration document and room generation
    And the discarded offline title never reaches the current shared graph

  Scenario: Another connected user keeps the room generation active
    Given Alice remembers her collaboration document and room generation
    When Alice loses her network connection
    And Alice restores her network connection
    Then Alice reuses the same collaboration document and room generation
    And Alice retains her collaboration provider during ordinary transport recovery
    And Bob remains connected to the same shared graph

  Scenario: TypeDB failure delays projection without blocking durable acceptance
    When TypeDB persistence becomes unavailable
    And Alice renames "Luna Rivers" to "Persistence Pending" while connected
    Then Hocuspocus remains available and Alice sees accepted changes with pending database application

  Scenario: Durably accepted graph and wiki edits survive Hocuspocus container replacement before projection
    Given Alice has opened the wiki before the database outage
    When TypeDB persistence becomes unavailable
    And Alice changes a concept title, position, and wiki before requesting durable acceptance
    And Hocuspocus is killed immediately after the journal receipt and its container is replaced
    And TypeDB is restored and Alice reloads the recovered collaboration room
    Then Alice sees the exact accepted graph, wiki, and position values
    And TypeDB eventually applies the accepted checkpoint and exact values
