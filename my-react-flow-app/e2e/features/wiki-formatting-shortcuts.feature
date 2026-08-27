@wiki
Feature: Wiki formatting shortcuts

  As a wiki editor user
  I want keyboard and markdown shortcuts for common formatting
  So that I can format content without leaving the keyboard

  Background:
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph has loaded
    And I click on the node titled "Luna Rivers"
    And the detail panel should be visible

  Scenario: Toggle bold with the platform modifier shortcut
    Given the wiki editor is ready
    When I append "phase one bold text" to the wiki editor
    And I select "phase one bold text" in the wiki editor
    And I press the platform modifier shortcut "B" in the wiki editor
    Then the wiki editor should contain bold text "phase one bold text"

  Scenario: Seeded markdown headings render as headings
    Given the wiki editor is ready
    Then the wiki editor should contain a level 2 heading "Early Career"
    And the wiki editor should not show visible markdown heading marker "## Early Career"

  Scenario: Convert a typed markdown marker into a bullet list
    Given the wiki editor is ready
    When I place the caret on a new line at the end of the wiki editor
    And I type "- " in the wiki editor
    And I type "phase one bullet" in the wiki editor
    Then the wiki editor should contain a bullet list item "phase one bullet"

  Scenario: Convert a typed markdown marker into a numbered list
    Given the wiki editor is ready
    When I place the caret on a new line at the end of the wiki editor
    And I type "1. " in the wiki editor
    And I type "phase one number" in the wiki editor
    Then the wiki editor should contain a numbered list item "phase one number"

  Scenario: Toggle numbered list with the platform modifier shift 7 shortcut
    Given the wiki editor is ready
    When I place the caret on a new line at the end of the wiki editor
    And I type "shortcut numbered item" in the wiki editor
    And I select "shortcut numbered item" in the wiki editor
    And I press the platform modifier shift shortcut "7" in the wiki editor
    Then the wiki editor should contain a numbered list item "shortcut numbered item"

  Scenario: Toggle bullet list with the platform modifier shift 8 shortcut
    Given the wiki editor is ready
    When I place the caret on a new line at the end of the wiki editor
    And I type "shortcut bullet item" in the wiki editor
    And I select "shortcut bullet item" in the wiki editor
    And I press the platform modifier shift shortcut "8" in the wiki editor
    Then the wiki editor should contain a bullet list item "shortcut bullet item"

  Scenario: Platform modifier shift 9 is not a formatting shortcut
    Given the wiki editor is ready
    When I place the caret on a new line at the end of the wiki editor
    And I type "not a quote shortcut" in the wiki editor
    And I select "not a quote shortcut" in the wiki editor
    And I press the platform modifier shift shortcut "9" in the wiki editor
    Then the wiki editor should not contain a blockquote "not a quote shortcut"

  Scenario: Toggle numbered list off with the platform modifier shift 7 shortcut
    Given the wiki editor is ready
    When I place the caret on a new line at the end of the wiki editor
    And I type "1. " in the wiki editor
    And I type "toggle numbered item" in the wiki editor
    And I select "toggle numbered item" in the wiki editor
    And I press the platform modifier shift shortcut "7" in the wiki editor
    Then the wiki editor should not contain a numbered list item "toggle numbered item"
    And the wiki editor should contain plain paragraph text "toggle numbered item"

  Scenario: Toggle bullet list off with the platform modifier shift 8 shortcut
    Given the wiki editor is ready
    When I place the caret on a new line at the end of the wiki editor
    And I type "- " in the wiki editor
    And I type "toggle bullet item" in the wiki editor
    And I select "toggle bullet item" in the wiki editor
    And I press the platform modifier shift shortcut "8" in the wiki editor
    Then the wiki editor should not contain a bullet list item "toggle bullet item"
    And the wiki editor should contain plain paragraph text "toggle bullet item"

  Scenario: Toggling a numbered list off preserves a multi-paragraph selection
    Given the wiki editor is ready
    When I place the caret on a new line at the end of the wiki editor
    And I type "numbered selection first" in the wiki editor
    And I press Enter in the wiki editor
    And I type "numbered selection second" in the wiki editor
    And I select from "numbered selection first" through "numbered selection second" in the wiki editor
    And I press the platform modifier shift shortcut "7" in the wiki editor
    And I press the platform modifier shift shortcut "7" in the wiki editor
    Then the wiki editor selection should contain "numbered selection first"
    And the wiki editor selection should contain "numbered selection second"
    And the wiki editor should contain plain paragraph text "numbered selection first"
    And the wiki editor should contain plain paragraph text "numbered selection second"

  Scenario: Toggling a bullet list off preserves a multi-paragraph selection
    Given the wiki editor is ready
    When I place the caret on a new line at the end of the wiki editor
    And I type "bullet selection first" in the wiki editor
    And I press Enter in the wiki editor
    And I type "bullet selection second" in the wiki editor
    And I select from "bullet selection first" through "bullet selection second" in the wiki editor
    And I press the platform modifier shift shortcut "8" in the wiki editor
    And I press the platform modifier shift shortcut "8" in the wiki editor
    Then the wiki editor selection should contain "bullet selection first"
    And the wiki editor selection should contain "bullet selection second"
    And the wiki editor should contain plain paragraph text "bullet selection first"
    And the wiki editor should contain plain paragraph text "bullet selection second"

  Scenario: Press Enter on an empty bullet list item exits the list
    Given the wiki editor is ready
    When I place the caret on a new line at the end of the wiki editor
    And I type "- " in the wiki editor
    And I press Enter in the wiki editor
    Then the wiki cursor should not be inside a list item
    And the wiki editor should not contain an empty bullet list item

  Scenario: Press Enter on an empty numbered list item exits the list
    Given the wiki editor is ready
    When I place the caret on a new line at the end of the wiki editor
    And I type "1. " in the wiki editor
    And I press Enter in the wiki editor
    Then the wiki cursor should not be inside a list item
    And the wiki editor should not contain an empty numbered list item

  Scenario: Exiting an empty bullet item keeps existing bullet items styled
    Given the wiki editor is ready
    When I place the caret on a new line at the end of the wiki editor
    And I type "- " in the wiki editor
    And I type "kept bullet item" in the wiki editor
    And I press Enter in the wiki editor
    And I press Enter in the wiki editor
    Then the wiki cursor should not be inside a list item
    And the wiki editor should contain a bullet list item "kept bullet item"

  Scenario: Exiting an empty numbered item keeps existing numbered items styled
    Given the wiki editor is ready
    When I place the caret on a new line at the end of the wiki editor
    And I type "1. " in the wiki editor
    And I type "kept numbered item" in the wiki editor
    And I press Enter in the wiki editor
    And I press Enter in the wiki editor
    Then the wiki cursor should not be inside a list item
    And the wiki editor should contain a numbered list item "kept numbered item"

  Scenario: Underline shortcut is intentionally ignored
    Given the wiki editor is ready
    When I append "phase one plain text" to the wiki editor
    And I select "phase one plain text" in the wiki editor
    And I press the platform modifier shortcut "U" in the wiki editor
    Then the wiki editor should not contain underlined text "phase one plain text"
