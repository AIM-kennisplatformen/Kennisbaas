@wiki @rich-text
Feature: Broken and orphaned wiki-link detection and repair

  As a wiki editor user
  I want broken and orphaned internal links to be flagged and repairable
  So that my wiki text stays in sync with the knowledge graph

  Background:
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph has loaded
    And the Luna Rivers wiki response contains its Neon Collective link
    And I click on the node titled "Luna Rivers"
    And the detail panel should be visible
    And the wiki editor is ready
    And the wiki link "The Neon Collective" should resolve to the concept titled "The Neon Collective"
    And the broken-link wiki fixture can be released after bootstrap

  Scenario: Deleting the target concept marks the link as broken
    When I delete the concept "The Neon Collective" through the graph UI
    Then the wiki link "The Neon Collective" should have status "broken"

  Scenario: Deleting only the connecting edge marks the link as orphaned
    When I delete the relation between "Luna Rivers" and "The Neon Collective" through the graph UI
    Then the wiki link "The Neon Collective" should have status "orphaned"

  Scenario: The repair menu opens for a broken link and Remove link unlinks it
    Given the shared graph document no longer contains the concept "The Neon Collective"
    When I click the broken wiki link "The Neon Collective"
    Then the wiki link repair menu should be visible
    When I choose Remove link in the repair menu
    Then the wiki editor text should contain "The Neon Collective"
    And the wiki editor is ready
    And no wiki link "The Neon Collective" should remain in the editor

  Scenario: Recreate relation restores the missing edge for an orphaned link
    Given the shared graph document no longer contains a relation between "Luna Rivers" and "The Neon Collective"
    When I click the orphaned wiki link "The Neon Collective"
    Then the wiki link repair menu should be visible
    And the repair menu should offer Recreate relation
    When I choose Recreate relation in the repair menu
    Then a relation from "Luna Rivers" to "The Neon Collective" should exist in the graph
    And the wiki link "The Neon Collective" should have status "healthy"
