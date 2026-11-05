@clipboard @collaboration @serial @multi-user @persistence
Feature: Copy, cut and paste persist and reach collaborators

  As a team member
  I want cut-and-paste to put a concept back exactly as it was, and pasted copies to be saved
  So that moving or duplicating knowledge never loses relations, wiki text or identity

  # Cross-service contract: Y.js transaction → Hocuspocus acceptance → TypeDB,
  # including deleting a concept and re-inserting it under the same UUID in a
  # later batch. Clipboard behaviour itself is owned by the component feature
  # tests/component/features/graph-clipboard.feature.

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

  @critical
  Scenario: A cut concept comes back with its identity and pasted copies keep their wiki links
    Given Alice remembers a saved concept whose wiki links to another concept
    When Alice cuts the remembered concept with the keyboard and the deletion is saved
    And Alice pastes with the keyboard over the canvas and the change is saved
    Then TypeDB holds the remembered concept under its original UUID with its relations and wiki links
    When Alice copies the remembered concept together with the concept it links to and pastes them over the canvas
    Then Bob sees both pasted copies, titled like the originals plus the copy suffix
    And after the change is saved, TypeDB holds the copy's wiki with its link pointing at the copied concept
