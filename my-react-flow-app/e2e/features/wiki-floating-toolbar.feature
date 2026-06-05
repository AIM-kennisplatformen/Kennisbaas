@wiki @rich-text @phase2
Feature: Wiki floating toolbar

  As a wiki editor user
  I want a floating toolbar when I select text
  So that I can format content without memorizing shortcuts

  Background:
    Given I am on the knowledge graph
    And the graph has loaded
    And I click on the node titled "Luna Rivers"
    And the detail panel should be visible
    And the wiki editor is ready

  Scenario: Selecting text shows the floating toolbar
    When I append "phase two toolbar text" to the wiki editor
    And I select "phase two toolbar text" in the wiki editor
    Then the wiki floating toolbar should be visible

  Scenario: Bold toolbar button formats selected text
    When I append "phase two bold toolbar text" to the wiki editor
    And I select "phase two bold toolbar text" in the wiki editor
    And I click the wiki toolbar button "Bold"
    Then the wiki editor should contain bold text "phase two bold toolbar text"

  Scenario: Heading dropdown converts selected text to H2
    When I place the caret on a new line at the end of the wiki editor
    And I type "phase two heading toolbar text" in the wiki editor
    And I select "phase two heading toolbar text" in the wiki editor
    And I choose heading "H2" from the wiki toolbar
    Then the wiki editor should contain a level 2 heading "phase two heading toolbar text"

  Scenario: Code block toolbar button toggles back to paragraph
    When I place the caret on a new line at the end of the wiki editor
    And I type "phase two code block toolbar text" in the wiki editor
    And I select "phase two code block toolbar text" in the wiki editor
    And I click the wiki toolbar button "Code Block"
    Then the wiki editor should contain a code block "phase two code block toolbar text"
    When I click the wiki toolbar button "Code Block"
    Then the wiki editor should not contain a code block "phase two code block toolbar text"
    And the wiki editor should contain plain paragraph text "phase two code block toolbar text"

  Scenario: Blockquote toolbar button applies distinctive quote styling
    When I place the caret on a new line at the end of the wiki editor
    And I type "phase two distinctive quote text" in the wiki editor
    And I select "phase two distinctive quote text" in the wiki editor
    And I click the wiki toolbar button "Blockquote"
    Then the wiki editor should contain a blockquote "phase two distinctive quote text"
    And the blockquote "phase two distinctive quote text" should have distinctive quote styling

  Scenario: Collapsing the selection hides the floating toolbar
    When I append "phase two hidden toolbar text" to the wiki editor
    And I select "phase two hidden toolbar text" in the wiki editor
    Then the wiki floating toolbar should be visible
    When I collapse the wiki editor selection
    Then the wiki floating toolbar should be hidden
