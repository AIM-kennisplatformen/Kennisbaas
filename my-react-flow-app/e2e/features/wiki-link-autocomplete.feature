@wiki
Feature: Internal wiki-link autocomplete

  As a wiki editor user
  I want to insert internal links to concepts via an autocomplete menu
  So that I can quickly link my text to the knowledge graph

  Background:
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph has loaded
    And I click on the node titled "Luna Rivers"
    And the detail panel should be visible
    And the wiki editor is ready

  Scenario: Typing [[ opens the autocomplete and filters concepts
    When I trigger the wiki link autocomplete by typing "the neon"
    Then the wiki link autocomplete should be visible
    And the autocomplete should list the concept "The Neon Collective"
    And the autocomplete should not list the concept "????"

  Scenario: Selecting a concept inserts a wiki link resolving by UUID
    When I trigger the wiki link autocomplete by typing "the neon"
    And I click the autocomplete concept "The Neon Collective"
    Then a wiki link for the concept titled "The Neon Collective" should appear in the editor
    And the wiki link for the concept titled "The Neon Collective" should resolve to the concept titled "The Neon Collective"

  Scenario: The keyboard shortcut opens the autocomplete
    When I open the wiki link autocomplete with the keyboard shortcut
    Then the wiki link autocomplete should be visible

  Scenario: The toolbar wiki-link button opens the autocomplete
    When I select the text "guitarist" in the wiki link editor
    And I click the floating toolbar wiki-link button
    Then the wiki link autocomplete should be visible

  Scenario: Create new creates a node and a relation and inserts a link
    When I note the current entity and edge counts
    And I trigger the wiki link autocomplete by typing "Brand New Concept"
    And I choose Create new in the autocomplete
    And I dismiss the type selector with Escape
    Then a new concept titled "Brand New Concept" should exist in the graph
    And a relation from "Luna Rivers" to "Brand New Concept" should exist in the graph
    And the entity count should have increased by 1
    And the edge count should have increased by 1
    And a wiki link for the concept titled "Brand New Concept" should appear in the editor
    And the node titled "Brand New Concept" should be marked as unplaced
    And the detail panel should show "Luna Rivers"

  Scenario: Escape dismisses the autocomplete and keeps the typed text
    When I trigger the wiki link autocomplete by typing "the neon"
    Then the wiki link autocomplete should be visible
    When I dismiss the wiki link autocomplete with Escape
    Then the wiki editor is ready
    And the wiki link autocomplete should not be visible
    And the wiki editor text should contain "[[the neon"

  Scenario: The keyboard shortcut seeds the search with the selected text
    When I select the text "guitarist" in the wiki link editor
    And I open the wiki link autocomplete with the keyboard shortcut
    Then the wiki link autocomplete should be visible
    And the autocomplete search field should contain "guitarist"

  Scenario: Create new is disabled when the query exactly matches a concept
    When I trigger the wiki link autocomplete by typing "The Neon Collective"
    Then the autocomplete should list the concept "The Neon Collective"
    And the Create new option should be disabled
