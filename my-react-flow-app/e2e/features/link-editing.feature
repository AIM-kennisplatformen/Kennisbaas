@rich-text @link-editing
Feature: Link editing popover and external links

  As a user editing a concept's wiki
  I want a small popover when my caret is inside a link
  So that I can open, relabel, or remove the link, and add external URLs

  Background:
    Given I have opened an empty wiki editor for node "Luna Rivers"

  @smoke
  Scenario: Caret inside a wiki link shows the link-edit popover
    When I type "See: [[Max" into the wiki editor by keystrokes
    And I choose "Max Thunder" from the wiki autocomplete
    And I place the caret inside the wiki link "Max Thunder"
    Then the link-edit popover should be visible
    And the link-edit popover should offer to open and unlink

  Scenario: Unlinking a wiki link leaves its text as plain text
    When I type "See: [[Max" into the wiki editor by keystrokes
    And I choose "Max Thunder" from the wiki autocomplete
    And I place the caret inside the wiki link "Max Thunder"
    And I click the link-edit "unlink" action
    Then no wiki link for "Max Thunder" should remain in the wiki editor
    And the wiki editor should still contain the text "Max Thunder"

  @smoke
  Scenario: Ctrl+K inserts an external link on the selected text
    When I type "Visit our site here" in the wiki editor
    And I select "here" in the wiki editor
    And I press the insert-link shortcut
    And I enter the URL "example.com" into the link input
    Then "here" should be an external link to "https://example.com" in the wiki editor

  Scenario: Caret inside an external link shows its URL and can open it
    When I type "Visit our site here" in the wiki editor
    And I select "here" in the wiki editor
    And I press the insert-link shortcut
    And I enter the URL "https://example.com" into the link input
    And I place the caret inside the external link "here"
    Then the link-edit popover should be visible
    And the link-edit popover should show the URL "https://example.com"
