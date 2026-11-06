@node-deletion
Feature: Durable node deletion

  Background:
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph has loaded
    And Y.js has entities loaded

  @critical
  Scenario: Deleting a node with Backspace persists across a refresh
    When I select the node titled "Luna Rivers"
    And I press Backspace and confirm the deletion
    Then the graph should not contain node "Luna Rivers"
    And I reload the page
    Then the graph should not contain node "Luna Rivers"

  Scenario: Deleting the focused node closes its wiki panel
    When I focus the node titled "Luna Rivers"
    And I press Backspace and confirm the deletion
    Then no node is the current central node
    And the graph should not contain node "Luna Rivers"

  Scenario: The don't ask again choice persists across a reload
    When I focus the node titled "Luna Rivers"
    And I press Backspace, enable "don't ask again", and confirm
    Then the graph should not contain node "Luna Rivers"
    When I reload the page
    And I focus the node titled "Max Thunder"
    And I press Backspace
    Then no delete confirmation dialog appears
    And the graph should not contain node "Max Thunder"

  Scenario: Re-enabling the confirmation from the menu brings the dialog back
    When I focus the node titled "Luna Rivers"
    And I press Backspace, enable "don't ask again", and confirm
    Then the graph should not contain node "Luna Rivers"
    When I re-enable the delete confirmation from the menu
    And I focus the node titled "Max Thunder"
    And I press Backspace
    Then the delete confirmation dialog appears
    When I cancel the pending deletion
    Then the graph should contain node "Max Thunder"
