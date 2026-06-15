@back-navigation
Feature: Back-Navigation via Client-Side Routing

  As a graph editor user
  I want the browser Back and Forward buttons to move through my navigation history
  So that I can retrace my steps without losing my place

  Background:
    Given I am on the knowledge graph
    And the graph has loaded
    And Y.js has entities loaded

  # AC-1: Clicking a node pushes a history entry and updates the URL
  @critical
  Scenario: Focusing a node pushes a history entry and updates the URL
    When I focus the node titled "Luna Rivers"
    Then the URL should reference the node titled "Luna Rivers"
    And node "Luna Rivers" is the current central node

  # AC-2: Browser Back returns to the previous CCN
  Scenario: Browser Back returns to the previous central node
    When I focus the node titled "Luna Rivers"
    And I focus the node titled "Midnight Dreams"
    And I press the browser back button
    Then the URL should reference the node titled "Luna Rivers"
    And node "Luna Rivers" is the current central node

  # AC-3: Browser Forward re-applies a popped entry
  Scenario: Browser Forward re-applies a popped entry
    When I focus the node titled "Luna Rivers"
    And I focus the node titled "Midnight Dreams"
    And I press the browser back button
    And I press the browser forward button
    Then the URL should reference the node titled "Midnight Dreams"
    And node "Midnight Dreams" is the current central node

  # AC-4: Clearing the CCN is its own history entry
  Scenario: Clearing the central node is its own history entry
    When I focus the node titled "Luna Rivers"
    And I clear the central node by clicking empty canvas
    Then the URL should be the team root
    And no node is the current central node
    When I press the browser back button
    Then the URL should reference the node titled "Luna Rivers"
    And node "Luna Rivers" is the current central node

  # AC-5: Team/route changes participate in history
  Scenario: Switching knowledgebase participates in history
    When I focus the node titled "Luna Rivers"
    And I switch to another knowledgebase
    And I press the browser back button
    Then the URL should reference the node titled "Luna Rivers"
    And node "Luna Rivers" is the current central node

  # AC-6: Deep-link cold load focuses the node
  Scenario: Deep-link load focuses the node
    When I open the deep link for node "Rock"
    Then node "Rock" is the current central node
    And the URL should reference the node titled "Rock"

  # AC-7: Deep link to a non-existent node
  Scenario: Deep link to a non-existent node falls back gracefully
    When I open a deep link for a non-existent node
    Then no node is the current central node
    And the URL should be the team root
    And no application error is shown

  # AC-8: Navigation does not undo edits
  Scenario: Back navigation does not undo edits
    When I rename node "Luna Rivers" to "Luna Renamed"
    And I focus the node titled "Midnight Dreams"
    And I press the browser back button
    Then the renamed node is still labeled "Luna Renamed"
