@node-deletion
Feature: Node deletion via Backspace/Delete

  As a graph editor user
  I want deleting a node to be confirmed and to actually stick
  So that I never lose work to an accidental key press and deletions survive a refresh

  Background:
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph has loaded
    And Y.js has entities loaded

  # Issue #35: Backspace/Delete removals only mutated local React state and were
  # never written to Y.js, so the node reappeared after a refresh.
  @critical
  Scenario: Deleting a node with Backspace persists across a refresh
    When I select the node titled "Luna Rivers"
    And I press Backspace and confirm the deletion
    Then the graph should not contain node "Luna Rivers"
    When I wait for 2 seconds
    And I reload the page
    Then the graph should not contain node "Luna Rivers"

  # Issue #32: deleting the currently central node must close its wiki/detail
  # panel and clear the node route (it used to stay open on a deleted node).
  Scenario: Deleting the focused node closes its wiki panel
    When I focus the node titled "Luna Rivers"
    And I press Backspace and confirm the deletion
    Then no node is the current central node
    And the graph should not contain node "Luna Rivers"

  # Issue #32: a confirmation now guards the deletion; cancelling keeps the node.
  Scenario: Cancelling the confirmation keeps the node
    When I select the node titled "Luna Rivers"
    And I press Backspace and cancel the deletion
    Then the graph should contain node "Luna Rivers"

  # Regression (H1): React Flow still processes Backspace while a dialog button
  # is focused, so a second press must not open a second dialog or re-target;
  # the deletion must remain a single, correct removal.
  Scenario: A second Backspace while confirming does not open a second dialog
    When I select the node titled "Luna Rivers"
    And I press Backspace twice and confirm the deletion
    Then the graph should not contain node "Luna Rivers"

  # Power users can opt out of the confirmation via a "don't ask again" checkbox.
  # Once enabled (and confirmed once), Backspace/Delete deletes immediately with
  # no dialog for the rest of the session.
  Scenario: Opting out skips the confirmation for the next deletion
    When I select the node titled "Luna Rivers"
    And I press Backspace, enable "don't ask again", and confirm
    Then the graph should not contain node "Luna Rivers"
    When I select the node titled "Midnight Dreams"
    And I press Backspace
    Then no delete confirmation dialog appears
    And the graph should not contain node "Midnight Dreams"

  # The opt-out is stored in localStorage, so the dialog stays away after a reload.
  Scenario: The "don't ask again" choice persists across a reload
    When I select the node titled "Luna Rivers"
    And I press Backspace, enable "don't ask again", and confirm
    And I reload the page
    And I select the node titled "Midnight Dreams"
    And I press Backspace
    Then no delete confirmation dialog appears
    And the graph should not contain node "Midnight Dreams"

  # The opt-out can be reverted from the user menu: a "Re-enable delete
  # confirmation" item appears only while the opt-out is active, and using it
  # brings the confirmation dialog back for the next deletion.
  Scenario: Re-enabling the confirmation from the menu brings the dialog back
    When I select the node titled "Luna Rivers"
    And I press Backspace, enable "don't ask again", and confirm
    And I re-enable the delete confirmation from the menu
    And I select the node titled "Midnight Dreams"
    And I press Backspace
    Then the delete confirmation dialog appears
