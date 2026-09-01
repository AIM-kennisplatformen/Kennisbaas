@wiki @component
Feature: Floating wiki formatting toolbar

  Background:
    Given an isolated editable wiki

  Scenario: Selecting text shows the floating toolbar
    When I type and select "phase two toolbar text"
    Then the wiki floating toolbar is visible

  Scenario: Bold toolbar button formats selected text
    When I type and select "phase two bold toolbar text"
    And I activate the exact "Bold" toolbar action
    Then exact text "phase two bold toolbar text" is bold

  Scenario: Heading dropdown converts selected text to H2
    When I type and select "phase two heading toolbar text"
    And I choose heading level H2
    Then exact text "phase two heading toolbar text" is in an H2 element

  Scenario: Code block toolbar button toggles back to paragraph
    When I type and select "phase two code block toolbar text"
    And I activate the exact "Code block" toolbar action twice
    Then exact text "phase two code block toolbar text" is in a paragraph and not a code block

  Scenario: Blockquote toolbar button wraps the selection in a blockquote
    When I type and select "phase two distinctive quote text"
    And I activate the exact "Blockquote" toolbar action
    Then exact text "phase two distinctive quote text" is in a blockquote

  Scenario: Collapsing the selection hides the floating toolbar
    When I type and select "phase two hidden toolbar text"
    And I collapse the selection with a real arrow key
    Then the wiki floating toolbar is absent
