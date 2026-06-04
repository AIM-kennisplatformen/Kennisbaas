@rich-text @markdown-shortcuts
Feature: Markdown shortcuts limited to lists and wiki links (decision D-4)

  As a user typing in the wiki editor
  I want only list and wiki-link markdown shortcuts to auto-format
  So that other markdown (e.g. headings, bold) is left as literal text

  Background:
    Given I have opened an empty wiki editor for node "Luna Rivers"

  @smoke
  Scenario: Typing a dash and space starts a bullet list
    When I type "- first item" into the wiki editor by keystrokes
    Then the wiki editor should contain a bullet list

  Scenario: Typing "1." and space starts a numbered list
    When I type "1. first step" into the wiki editor by keystrokes
    Then the wiki editor should contain a numbered list

  Scenario: A heading shortcut is not in the allowed set and stays literal
    When I type "# Not A Heading" into the wiki editor by keystrokes
    Then the wiki editor should not contain a heading
    And the wiki editor should still contain the text "# Not A Heading"
