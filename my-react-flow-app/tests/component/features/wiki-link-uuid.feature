@wiki @component
Feature: Wiki links target concepts by UUID

  As a wiki editor user
  I want internal links to keep pointing at the right concept after a rename
  So that links never silently break and their text follows the new title

  Background:
    Given an isolated graph workspace with a seeded link to "The Neon Collective"

  Scenario: A seeded wiki link resolves to its target concept UUID
    Then the wiki link "The Neon Collective" resolves to UUID "entity-b"

  Scenario: A wiki link with no custom display text follows a renamed target
    When the target concept is renamed to "The Neon Collective Reborn" through the graph UI
    Then the UUID-bound wiki link displays "The Neon Collective Reborn"

  Scenario: Clicking a wiki link navigates by UUID after the target is renamed
    When the target concept is renamed to "Neon Reborn" through the graph UI
    And I open the UUID-bound wiki link
    Then navigation targets UUID "entity-b"

  Scenario: A platform-modifier click on a wiki link follows it
    When I click the wiki link while holding the platform modifier
    Then navigation targets UUID "entity-b"

  Scenario: A plain click on a wiki link only puts the caret in it
    When I click the wiki link
    Then the internal link popover is shown
    And no navigation happened

  Scenario: The pointer over a wiki link is an i-beam unless the platform modifier is held
    Then the pointer over the wiki link is an i-beam
    And the pointer over the wiki link is a hand only while I hold the platform modifier
