@back-navigation
Feature: Back-Navigation via Client-Side Routing

  As a graph editor user
  I want the browser Back and Forward buttons to move through my navigation history
  So that I can retrace my steps without losing my place

  Background:
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph has loaded
    And Y.js has entities loaded

  # AC-1: Clicking a node pushes a history entry and updates the URL
  @critical
  Scenario: Focusing a node pushes a history entry and updates the URL
    When I focus the node titled "Luna Rivers"
    Then the URL should match the canonical route "/:publicSlug/editor/concepts/:conceptUuid" for node "Luna Rivers"
    And node "Luna Rivers" is the current central node

  # AC-2: Browser Back returns to the previous CCN
  Scenario: Browser Back returns to the previous central node
    When I focus the node titled "Luna Rivers"
    And I focus the node titled "Midnight Dreams"
    And I press the browser back button
    Then the URL should match the canonical route "/:publicSlug/editor/concepts/:conceptUuid" for node "Luna Rivers"
    And node "Luna Rivers" is the current central node

  # AC-3: Browser Forward re-applies a popped entry
  Scenario: Browser Forward re-applies a popped entry
    When I focus the node titled "Luna Rivers"
    And I focus the node titled "Midnight Dreams"
    And I press the browser back button
    And I press the browser forward button
    Then the URL should match the canonical route "/:publicSlug/editor/concepts/:conceptUuid" for node "Midnight Dreams"
    And node "Midnight Dreams" is the current central node

  # AC-4: Clearing the CCN is its own history entry
  Scenario: Clearing the central node is its own history entry
    When I focus the node titled "Luna Rivers"
    And I clear the central node by clicking empty canvas
    Then the URL should match the canonical knowledgebase root route "/:publicSlug/editor"
    And no node is the current central node
    When I press the browser back button
    Then the URL should match the canonical route "/:publicSlug/editor/concepts/:conceptUuid" for node "Luna Rivers"
    And node "Luna Rivers" is the current central node

  # Regression: every command-layer CCN clear path must keep URL and CCN in sync
  Scenario: Fit map clears the central node route
    When I focus the node titled "Luna Rivers"
    And I fit the map from the toolbar
    Then the URL should match the canonical knowledgebase root route "/:publicSlug/editor"
    And no node is the current central node
    When I press the browser back button
    Then the URL should match the canonical route "/:publicSlug/editor/concepts/:conceptUuid" for node "Luna Rivers"
    And node "Luna Rivers" is the current central node

  # Regression: deleting the routed CCN must not leave a stale node URL
  Scenario: Deleting the routed central node returns to the knowledgebase root
    When I focus the node titled "Luna Rivers"
    And I delete the current central node from the context menu
    Then the URL should match the canonical knowledgebase root route "/:publicSlug/editor"
    And no node is the current central node
    And the graph should not contain node "Luna Rivers"

  # The knowledge base / team switcher opens in-place as a popover rather than
  # navigating away, so focus/history are preserved.
  Scenario: Opening the knowledgebase switcher preserves the focused node
    When I focus the node titled "Luna Rivers"
    And I open the knowledgebase switch flow
    Then the URL should match the canonical route "/:publicSlug/editor/concepts/:conceptUuid" for node "Luna Rivers"
    And node "Luna Rivers" is the current central node

  # The switcher shows teams grouped under knowledgebases.
  Scenario: Opening the knowledgebase switcher shows grouped knowledgebases and teams
    Given I have multiple knowledgebases with distinct team choices
    When I focus the node titled "Luna Rivers"
    And I choose to switch knowledgebase
    Then I should see the team entry flow

  # AC-6: Deep-link navigation focuses the node
  Scenario: Deep-link navigation focuses the node
    When I open the deep link for node "Rock"
    Then node "Rock" is the current central node
    And the URL should match the canonical route "/:publicSlug/editor/concepts/:conceptUuid" for node "Rock"

  # AC-7: Deep link to a non-existent node
  Scenario: Deep link to a non-existent node falls back gracefully
    When I open a deep link for a non-existent node
    Then no node is the current central node
    And the URL should match the canonical knowledgebase root route "/:publicSlug/editor"
    And no application error is shown

  # Legacy editor links (/kb/<editor-slug>[/node/<uuid>]) resolve to the new editor URL
  Scenario: A legacy editor link lands on the new editor URL
    When I open the legacy editor link for node "Rock"
    Then the URL should match the canonical route "/:publicSlug/editor/concepts/:conceptUuid" for node "Rock"
    And node "Rock" is the current central node
    When I open the legacy editor link for the knowledgebase
    Then the URL should match the canonical knowledgebase root route "/:publicSlug/editor"
    And no node is the current central node

  # AC-8: Navigation does not undo edits
  Scenario: Back navigation does not undo edits
    When I focus the node titled "Luna Rivers"
    And I rename node "Luna Rivers" to "Luna Renamed"
    And I focus the node titled "Midnight Dreams"
    And I press the browser back button
    Then the URL should match the canonical route "/:publicSlug/editor/concepts/:conceptUuid" for node "Luna Renamed"
    And node "Luna Renamed" is the current central node
    And the renamed node is still labeled "Luna Renamed"
