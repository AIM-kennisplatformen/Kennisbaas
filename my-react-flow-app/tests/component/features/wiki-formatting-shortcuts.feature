@wiki @component
Feature: Wiki formatting shortcuts

  Background:
    Given an isolated wiki containing the seeded H2 "Early Career"

  Scenario: Toggle bold with the platform modifier shortcut
    When I type and select "phase one bold text"
    And I press the platform modifier B shortcut
    Then exact text "phase one bold text" is bold

  Scenario: Seeded markdown headings render as headings
    Then "Early Career" is an H2 without a visible markdown marker

  Scenario: Convert a typed markdown marker into a bullet list
    When I type a new bullet item "typed bullet item"
    Then "typed bullet item" is inside a bullet list

  Scenario: Convert a typed markdown marker into a numbered list
    When I type a new numbered item "typed numbered item"
    Then "typed numbered item" is inside a numbered list

  Scenario: Toggle numbered list with the platform modifier shift 7 shortcut
    When I type a plain line "shortcut numbered item"
    And I press platform modifier shift 7
    Then "shortcut numbered item" is inside a numbered list

  Scenario: Toggle bullet list with the platform modifier shift 8 shortcut
    When I type a plain line "shortcut bullet item"
    And I press platform modifier shift 8
    Then "shortcut bullet item" is inside a bullet list

  Scenario: Platform modifier shift 9 is not a formatting shortcut
    When I type a plain line "not a quote shortcut"
    And I press platform modifier shift 9
    Then exact text "not a quote shortcut" remains in a plain paragraph

  Scenario: Toggle numbered list off with the platform modifier shift 7 shortcut
    Given a numbered list item "numbered off item" exists
    When I press platform modifier shift 7
    Then exact text "numbered off item" remains in a plain paragraph

  Scenario: Toggle bullet list off with the platform modifier shift 8 shortcut
    Given a bullet list item "bullet off item" exists
    When I press platform modifier shift 8
    Then exact text "bullet off item" remains in a plain paragraph

  Scenario: Toggling a numbered list off preserves a multi-paragraph selection
    Given a selected two-item numbered list containing "numbered first" and "numbered second"
    When I press platform modifier shift 7
    Then both exact texts remain as separate paragraphs outside a list

  Scenario: Toggling a bullet list off preserves a multi-paragraph selection
    Given a selected two-item bullet list containing "bullet first" and "bullet second"
    When I press platform modifier shift 8
    Then both exact texts remain as separate paragraphs outside a list

  Scenario: Press Enter on an empty bullet list item exits the list
    When I type a bullet item "bullet before exit" and exit its empty successor with Enter
    Then the caret is in a paragraph outside the bullet list

  Scenario: Press Enter on an empty numbered list item exits the list
    When I type a numbered item "number before exit" and exit its empty successor with Enter
    Then the caret is in a paragraph outside the numbered list

  Scenario: Exiting an empty bullet item keeps existing bullet items styled
    When I type a bullet item "preserved bullet" and exit its empty successor with Enter
    Then "preserved bullet" remains inside a bullet list

  Scenario: Exiting an empty numbered item keeps existing numbered items styled
    When I type a numbered item "preserved number" and exit its empty successor with Enter
    Then "preserved number" remains inside a numbered list

  Scenario: Underline shortcut is intentionally ignored
    When I type and select "phase one plain text"
    And I press the platform modifier U shortcut
    Then exact text "phase one plain text" remains present and not underlined
