@component @search
Feature: Searching the map
  The search box finds concepts by title and by field. Typing only marks the matches with a ring; Enter selects them,
  a concept in the list opens it, and nothing is hidden.

  Background:
    Given a map with three musicians, a band, two songs and a concept without a type

  Scenario: Putting the cursor in the box offers the keys
    When I put the cursor in the search box
    Then the list offers the keys "type", "is" and "has" before the fields of the schema

  Scenario: A key and a colon offer the values of that field with their counts
    When I type "birth_year:" in the search box
    Then the list offers the values "1926" with 2, "1965" with 1 and the ranges "1920..1929" with 2 and "1960..1969" with 1

  Scenario: A value is found without naming its field
    When I type "1926" in the search box
    Then the list offers "birth_year 1926" under "Found as a value" with 2
    When I choose "birth_year 1926" in the list
    Then the draft holds the chip "birth_year 1926"

  Scenario: A key typed in another spelling names the same field
    When I type "birth-year:1926 " in the search box
    Then the draft holds the chip "birth_year 1926"

  Scenario: Words before a colon join into a key with a space
    When I type "miles birth year:1926 " in the search box
    Then the draft holds the chip "birth_year 1926"
    And the box still holds the word "miles"

  Scenario: A short key stands for every field it is a word of
    When I type "year:1926 " in the search box
    Then the draft holds the chip "year (5 fields) 1926"
    And the concepts "Miles Davis" and "John Coltrane" carry the ring

  Scenario: Typing rings the matches and selects nothing
    When I type "miles" in the search box
    Then the concept "Miles Davis" carries the ring and no other concept does
    And the box says "1 match"
    And no concept is selected

  Scenario: Enter selects the matches and Backspace then edits the text
    When I type "birth_year:1926" in the search box
    And I press Enter
    Then the concepts "Miles Davis" and "John Coltrane" are selected
    And the cursor is still in the search box
    When I press Backspace
    Then the box holds "birth_year:192"
    And the concepts "Miles Davis" and "John Coltrane" are still selected

  Scenario: A concept in the list is opened
    When I type "coltrane" in the search box
    And I choose "John Coltrane" in the list
    Then the concept "John Coltrane" is open
    And the search box is empty

  Scenario: A search without a match says so once the word is finished
    When I type "bir" in the search box
    Then the box does not say "No concept matches" yet
    When I type a space
    Then the box says "No concept matches"
    And no concept carries the ring

  Scenario: The slash key puts the cursor in the box from the map
    When I press the slash key on the map
    Then the cursor is in the search box
    And the box is still empty

  Scenario: The slash key is a character in the wiki
    Given the cursor is in the wiki of "Miles Davis"
    When I press the slash key
    Then the wiki of "Miles Davis" contains a slash
    And the cursor is not in the search box
