@wiki
Feature: Wiki links target concepts by UUID

  As a wiki editor user
  I want internal links to keep pointing at the right concept after a rename
  So that links never silently break and their text follows the new title

  Background:
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph has loaded
    And the knowledgebase document is flushed to the backend
    And I click on the node titled "Luna Rivers"
    And the detail panel should be visible
    And the wiki editor is ready

  Scenario: A seeded wiki link resolves to its target concept UUID
    Then the wiki link "The Neon Collective" should resolve to the concept titled "The Neon Collective"

  Scenario: A wiki link with no custom display text follows a renamed target
    Given the wiki link "The Neon Collective" should resolve to the concept titled "The Neon Collective"
    When I double-click the node titled "The Neon Collective"
    And I rename the focused node to "The Neon Collective Reborn"
    Then the wiki link for the concept titled "The Neon Collective Reborn" should display "The Neon Collective Reborn"
    And the wiki link for the concept titled "The Neon Collective Reborn" should resolve to the concept titled "The Neon Collective Reborn"

  Scenario: Clicking a wiki link navigates by UUID after the target is renamed
    Given the wiki link "The Neon Collective" should resolve to the concept titled "The Neon Collective"
    When I double-click the node titled "The Neon Collective"
    And I rename the focused node to "Neon Reborn"
    And I open the wiki link for the concept titled "Neon Reborn"
    Then the detail panel should show "Neon Reborn"
    And the URL should reference the node titled "Neon Reborn"
