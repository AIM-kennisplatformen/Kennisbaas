@rich-text @floating-toolbar
Feature: Floating formatting toolbar

  As a user editing a concept's wiki
  I want a bubble toolbar that appears when I select text
  So that I can apply inline and block formatting without a persistent toolbar

  Background:
    Given I have opened an empty wiki editor for node "Luna Rivers"

  @smoke
  Scenario: Toolbar appears on selection and hides when the selection collapses
    When I type "Hello toolbar world" in the wiki editor
    And I select "Hello toolbar world" in the wiki editor
    Then the floating toolbar should be visible
    When I collapse the selection in the wiki editor
    Then the floating toolbar should not be visible

  Scenario: Escape dismisses the floating toolbar without closing the panel
    When I type "Dismiss me please" in the wiki editor
    And I select "Dismiss me please" in the wiki editor
    Then the floating toolbar should be visible
    When I press "Escape" in the wiki editor
    Then the floating toolbar should not be visible
    And the detail panel should be visible

  @smoke
  Scenario: Bold button formats the selection and reflects active state
    When I type "make this bold" in the wiki editor
    And I select "make this bold" in the wiki editor
    And I click the "bold" toolbar button
    Then "make this bold" should be bold in the wiki editor
    And the "bold" toolbar button should be active

  Scenario: Italic button formats the selection
    When I type "make this italic" in the wiki editor
    And I select "make this italic" in the wiki editor
    And I click the "italic" toolbar button
    Then "make this italic" should be italic in the wiki editor

  Scenario: Inline code button formats the selection
    When I type "inline code here" in the wiki editor
    And I select "inline code here" in the wiki editor
    And I click the "code" toolbar button
    Then "inline code here" should be inline code in the wiki editor

  Scenario: Heading dropdown converts a paragraph to H2 and back to paragraph
    When I type "A section heading" in the wiki editor
    And I select "A section heading" in the wiki editor
    And I choose "h2" from the heading dropdown
    Then "A section heading" should be inside an "h2" in the wiki editor
    When I select "A section heading" in the wiki editor
    And I choose "paragraph" from the heading dropdown
    Then "A section heading" should be inside a "p" in the wiki editor

  Scenario: Bullet list button converts the block to a bulleted list
    When I type "a bullet item" in the wiki editor
    And I select "a bullet item" in the wiki editor
    And I click the "bullet-list" toolbar button
    Then "a bullet item" should be inside a bulleted list in the wiki editor

  Scenario: Numbered list button converts the block to a numbered list
    When I type "an ordered item" in the wiki editor
    And I select "an ordered item" in the wiki editor
    And I click the "numbered-list" toolbar button
    Then "an ordered item" should be inside a numbered list in the wiki editor

  Scenario: Blockquote button converts the block to a quote
    When I type "quote this line" in the wiki editor
    And I select "quote this line" in the wiki editor
    And I click the "quote" toolbar button
    Then "quote this line" should be inside a blockquote in the wiki editor

  @smoke
  Scenario: Ctrl+I keyboard shortcut toggles italic
    When I type "shortcut italic text" in the wiki editor
    And I select "shortcut italic text" in the wiki editor
    And I press the "italic" formatting shortcut in the wiki editor
    Then "shortcut italic text" should be italic in the wiki editor

  Scenario: Ctrl+E keyboard shortcut toggles inline code
    When I type "shortcut code text" in the wiki editor
    And I select "shortcut code text" in the wiki editor
    And I press the "code" formatting shortcut in the wiki editor
    Then "shortcut code text" should be inline code in the wiki editor

  Scenario: Ctrl+Shift+8 keyboard shortcut creates a bullet list
    When I type "shortcut bullet item" in the wiki editor
    And I select "shortcut bullet item" in the wiki editor
    And I press the "bullet-list" formatting shortcut in the wiki editor
    Then "shortcut bullet item" should be inside a bulleted list in the wiki editor

  Scenario: Ctrl+Shift+7 keyboard shortcut creates a numbered list
    When I type "shortcut ordered item" in the wiki editor
    And I select "shortcut ordered item" in the wiki editor
    And I press the "numbered-list" formatting shortcut in the wiki editor
    Then "shortcut ordered item" should be inside a numbered list in the wiki editor

  Scenario: Ctrl+Shift+9 keyboard shortcut creates a blockquote
    When I type "shortcut quote line" in the wiki editor
    And I select "shortcut quote line" in the wiki editor
    And I press the "quote" formatting shortcut in the wiki editor
    Then "shortcut quote line" should be inside a blockquote in the wiki editor

  @smoke
  Scenario: Highlight button marks the selection (new in Lexical 0.45)
    When I type "highlight this text" in the wiki editor
    And I select "highlight this text" in the wiki editor
    And I click the "highlight" toolbar button
    Then "highlight this text" should be highlighted in the wiki editor
    And the "highlight" toolbar button should be active

  Scenario: Ctrl+Shift+H keyboard shortcut toggles highlight
    When I type "shortcut highlight text" in the wiki editor
    And I select "shortcut highlight text" in the wiki editor
    And I press the "highlight" formatting shortcut in the wiki editor
    Then "shortcut highlight text" should be highlighted in the wiki editor

  Scenario: Underline shortcut is disabled per design decision D-2
    When I type "no underline here" in the wiki editor
    And I select "no underline here" in the wiki editor
    And I press the "underline" formatting shortcut in the wiki editor
    Then "no underline here" should not be underlined in the wiki editor
