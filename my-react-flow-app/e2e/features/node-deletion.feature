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
