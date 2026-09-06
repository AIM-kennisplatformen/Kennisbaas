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

  Scenario: Same-generation reconnect saves an offline edit only after TypeDB confirmation
    Given Alice remembers her collaboration document and room generation
    When Alice loses her network connection
    And Alice renames "Luna Rivers" to "Luna Offline Confirmed" while disconnected
    And Alice restores her network connection
    Then Alice reuses the same collaboration document and room generation
    And Alice sees the edit reported saved after TypeDB contains "Luna Offline Confirmed"

  Scenario: An evicted generation rejects the old offline document before sync
    Given "Bob" closes their browser tab
    And Alice remembers her collaboration document and room generation
    When Alice loses her network connection
    And Alice renames "Luna Rivers" to "Discarded Offline Edit" while disconnected
    And the Music collaboration room is explicitly evicted
    And Alice restores her network connection
    Then Alice receives a new collaboration document and room generation
    And the discarded offline title never reaches the current shared graph

  Scenario: Another connected user keeps the room generation active
    Given Alice remembers her collaboration document and room generation
    When Alice loses her network connection
    And Alice restores her network connection
    Then Alice reuses the same collaboration document and room generation
    And Bob remains connected to the same shared graph

  Scenario: TypeDB persistence failure never produces a saved message
    When TypeDB persistence becomes unavailable
    And Alice renames "Luna Rivers" to "Persistence Pending" while connected
    Then Hocuspocus remains available and Alice is warned that saving is not confirmed
