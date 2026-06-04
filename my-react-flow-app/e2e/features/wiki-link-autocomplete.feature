@rich-text @wiki-link @wiki-autocomplete
Feature: Wiki link autocomplete ([[ menu)

  As a user writing a concept's wiki
  I want an autocomplete menu when I type [[
  So that I can quickly link to existing concepts by their stable identity

  Background:
    Given I have opened an empty wiki editor for node "Luna Rivers"

  @smoke
  Scenario: Typing [[ opens the autocomplete with matching concepts
    When I type "Related: [[Max" into the wiki editor by keystrokes
    Then the wiki link autocomplete should be visible
    And the autocomplete should list "Max Thunder"

  Scenario: Selecting a concept inserts a wiki link resolved to its UUID
    When I type "Related: [[Max" into the wiki editor by keystrokes
    And I choose "Max Thunder" from the wiki autocomplete
    Then a wiki link for "Max Thunder" should appear in the wiki editor
    And the wiki link for "Max Thunder" should carry the UUID of entity "Max Thunder"

  Scenario: Placeholder concepts ("????") are excluded from the autocomplete
    When I type "Related: [[" into the wiki editor by keystrokes
    Then the wiki link autocomplete should be visible
    And the autocomplete should not list "????"
