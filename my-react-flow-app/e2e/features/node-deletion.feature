@node-deletion
Feature: Durable node deletion that can be undone
  Deleting a concept never asks for confirmation. Undo brings it back with its arrows and its wiki text.

  Background:
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph has loaded
    And Y.js has entities loaded

  @critical
  Scenario: Deleting a node with Backspace needs no confirmation and persists across a refresh
    When I select the node titled "Luna Rivers"
    And I press Backspace
    Then the graph should not contain node "Luna Rivers"
    And no confirmation dialog is open
    When the knowledgebase document is flushed to the backend
    And I reload the page
    Then the graph should not contain node "Luna Rivers"

  Scenario Outline: Deleting the focused node with <key> closes its wiki panel
    When I focus the node titled "Luna Rivers"
    And I press the Escape key
    Then no nodes should be selected
    When I press the "<key>" key on the canvas
    Then no node is the current central node
    And the graph should not contain node "Luna Rivers"
    And no confirmation dialog is open

    Examples:
      | key       |
      | Backspace |
      | Delete    |

  Scenario: Deleting from the context menu needs no confirmation
    When I focus the node titled "Luna Rivers"
    And I delete the current central node from the context menu
    Then the graph should not contain node "Luna Rivers"
    And no confirmation dialog is open

  Scenario: Deleting several selected nodes needs no confirmation and one undo brings them all back
    When I select the node titled "Luna Rivers"
    And I note the node titled "Luna Rivers" and its arrows
    And I note the node titled "Max Thunder" and its arrows
    And I shift-click the node titled "Max Thunder"
    And I press Backspace
    Then the noted nodes and their arrows are gone
    And no confirmation dialog is open
    When I click the Undo button
    Then the noted nodes and their arrows are back

  Scenario: Undo brings back a deleted node, its arrows and its wiki text
    When I focus the node titled "Luna Rivers"
    And the wiki editor is ready
    And I append "Written before the deletion" to the wiki editor
    And I note the node titled "Luna Rivers" and its arrows
    And I select the node titled "Luna Rivers"
    And I press Backspace
    Then the noted nodes and their arrows are gone
    And no confirmation dialog is open
    When I click the Undo button
    Then the noted nodes and their arrows are back
    When I focus the node titled "Luna Rivers"
    Then the wiki editor should contain the text "Written before the deletion"

  Scenario: After undoing a deletion, clicking the restored concept opens it
    When I select the node titled "Luna Rivers"
    And I press Backspace
    Then the graph should not contain node "Luna Rivers"
    When I click the Undo button
    Then the node titled "Luna Rivers" should be selected
    And no node is the current central node
    When I click the node titled "Luna Rivers"
    Then node "Luna Rivers" is the current central node

  Scenario: After undoing a deletion, the concept, its arrows and its wiki text survive a reload
    When I focus the node titled "Luna Rivers"
    And the wiki editor is ready
    And I append "Written before the deletion" to the wiki editor
    And I note the node titled "Luna Rivers" and its arrows
    And I select the node titled "Luna Rivers"
    And I press Backspace
    Then the noted nodes and their arrows are gone
    When the knowledgebase document is flushed to the backend
    Then the backend graph holds none of the noted nodes
    When I click the Undo button
    Then the noted nodes and their arrows are back
    When the knowledgebase document is flushed to the backend
    Then the backend graph holds the noted nodes and their arrows
    And the backend wiki of the node titled "Luna Rivers" contains "Written before the deletion"
    When I reload the page
    Then the noted nodes and their arrows are back
    When I focus the node titled "Luna Rivers"
    Then the wiki editor should contain the text "Written before the deletion"
