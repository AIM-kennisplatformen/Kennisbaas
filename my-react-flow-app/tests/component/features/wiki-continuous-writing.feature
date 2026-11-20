Feature: Continuous collaborative wiki writing
  Ordinary writing must preserve all saved text without exhausting editor update listeners.

  Scenario: Append several paragraphs without a collaboration update cascade
    Given an isolated wiki with saved starting text and no wiki links
    When I append three ordinary paragraphs through the real wiki editor
    Then the editor and shared wiki retain the starting text and every appended paragraph
    And no Lexical collaboration error was reported during writing

  Scenario: Independent remote updates do not accumulate into a collaboration cascade
    Given two plain Lexical V2 editors use separate shared documents without application plugins
    When one editor sends more than two hundred ordinary character changes to the other
    Then both editors and shared documents contain the complete remote text
    And neither plain editor reports an update cascade

  Scenario: A genuinely recursive update listener remains bounded
    Given a plain editor has an update listener that always changes its text again
    When an edit starts that recursive listener
    Then the editor reports the endless update cascade instead of continuing forever
