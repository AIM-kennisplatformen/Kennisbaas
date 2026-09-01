@wiki @component
Feature: Broken and orphaned wiki links

  Background:
    Given an isolated graph wiki with a UUID-bound link to "The Neon Collective"

  Scenario: Deleting the target concept marks the link as broken
    When I delete target UUID "entity-b" through the visible graph context menu
    Then the UUID-bound wiki link has status "broken"

  Scenario: Deleting only the connecting edge marks the link as orphaned
    When I delete edge UUID "edge-a-b" with the focused-edge Delete action
    Then the UUID-bound wiki link has status "orphaned"

  Scenario: The repair menu opens for a broken link and Remove link unlinks it
    Given target UUID "entity-b" was deleted through the graph UI
    When I open the broken link repair menu and activate Remove link
    Then no wiki link remains but exact text "The Neon Collective" remains

  Scenario: Recreate relation restores the missing edge for an orphaned link
    Given edge UUID "edge-a-b" was deleted with the focused-edge Delete action
    When I open the orphaned link repair menu and activate Re-link
    Then the UUID-bound link is healthy and exactly one rendered edge exists
