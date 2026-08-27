@selection @collaboration @serial @multi-user
Feature: Selection model collaboration

  As a team member
  I want my multi-selection to stay private while its batch mutations sync
  So that collaborators are never disturbed by my selection but always see my edits

  # Kennisbaas #17 AC-14 (selection is local only) and AC-15 (collaborative batch
  # move sync). Selection lives in React Flow's local `node.selected` state and is
  # never written to Y.js; the resulting mutations (batch move/delete) do sync.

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
  Scenario: Selection is local and never shown to collaborators
    When "Alice" shift-selects the node titled "Luna Rivers"
    And "Alice" shift-selects the node titled "Rock"
    Then "Alice" should see 2 selected nodes
    And "Bob" should see no selected nodes

  @critical @sync
  Scenario: A collaborator sees a batch move of every selected node
    When "Alice" shift-selects the node titled "Luna Rivers"
    And "Alice" shift-selects the node titled "Rock"
    And "Alice" batch-drags the selection via node "Luna Rivers" by 160, 0 pixels
    Then "Bob" should see node "Luna Rivers" has moved
    And "Bob" should see node "Rock" has moved
