@component @search
Feature: Searching the map
  The search box finds concepts by title and by field. Typing only marks the matches with a ring; Enter selects them,
  a concept in the list opens it, and nothing is hidden.

  Background:
    Given a map with three musicians, a band, two songs and a concept without a type

  Scenario: Field suggestions close when the search input loses focus
    When I put the cursor in the search box
    Then the dropdown offers "is a", "finished", "has" and "has empty" before field labels such as "Birth Year"
    And the dropdown has no "Keys" heading
    When I press Escape
    Then the suggestions dropdown is closed
    And the search box no longer has focus

  Scenario: A key and a colon offer the values of that field with their counts
    When I type "birth_year:" in the search box
    Then the list offers the values "1926" with 2, "1965" with 1 and the ranges "1920..1929" with 2 and "1960..1969" with 1
    And the dropdown has no "Values" heading

  Scenario: A value is found without naming its field
    When I type "1926" in the search box
    Then the dropdown offers "Birth Year: 1926" under the visible "Found as a value" heading with 2
    When I choose "Birth Year: 1926" in the dropdown
    Then the draft holds the chip "Birth Year: 1926"

  Scenario: A key typed in another spelling names the same field
    When I type "birth-year:1926 " in the search box
    Then the draft holds the chip "Birth Year: 1926"

  Scenario: Words before a colon join into a key with a space
    When I type "miles birth year:1926 " in the search box
    Then the draft holds the chip "Birth Year: 1926"
    And the box still holds the word "miles"

  Scenario: A short key stands for every field it is a word of
    When I type "year:1965 " in the search box
    Then the draft holds the chip "year (5 fields): 1965"
    And the concepts "Björk" and "Help!" carry the ring

  Scenario: Typing rings matches only while Search is open
    When I type "miles" in the search box
    Then the concept "Miles Davis" carries the ring and no other concept does
    And the results heading reads "1 match:"
    And no concept is selected
    When I close Search
    Then no concept carries the ring

  Scenario: Selecting several matches closes the wiki without filtering the map
    Given the wiki of "The Beatles" is open
    When I type "is a:musician" in the search box
    Then Select and Filter share the row with "3 matches:"
    When I dismiss the dropdown
    When I click Select
    Then the concepts "Miles Davis", "John Coltrane" and "Björk" are selected
    And the wiki is closed and no concept is current
    And all seven concepts are still on the map
    When I click Filter
    Then only the three musicians remain on the map

  Scenario: Suggestions open directly below the search box and cover the match controls
    When I type "is a:musician " in the search box
    Then the dropdown starts at the bottom of the box and covers Select, Filter and the results

  Scenario: A field with a value can be completed in the dropdown
    When I type "has:birth_year" in the search box
    And I choose the suggested value with the arrow key and Enter
    Then the draft holds the chip "has: Birth Year"
    And three concepts are listed in Matches

  Scenario: A field without a value can be completed in the dropdown
    When I type "has empty:wiki" in the search box
    And I choose the suggested value with the arrow key and Enter
    Then the draft holds the chip "has empty: wiki"
    And six concepts are listed in Matches

  Scenario: Every matching concept is listed
    Given a map with 101 songs named "Take 1" through "Take 101"
    When I type "Take" in the search box
    Then all 101 matches are listed
    And the results heading reads "101 matches:"

  Scenario: Enter selects the matches and Backspace then edits the text
    When I type "birth_year:1926" in the search box
    And I press Enter
    Then the concepts "Miles Davis" and "John Coltrane" are selected
    And the cursor is still in the search box
    And all seven concepts are still on the map
    When I press Backspace
    Then the box holds "birth_year:192"
    And the concepts "Miles Davis" and "John Coltrane" are still selected

  Scenario: Backspace editing a pill removes the value, then the key
    When I type "is a:musician birth_year:1926,1965 miles" in the search box
    And I press Home and Backspace
    Then only the "is a: musician" pill remains
    And the box holds "miles birth_year:" with the cursor after the colon
    When I press Backspace again
    Then the box holds "miles" with the cursor before it
    And the "is a: musician" pill is still there
    And all seven concepts are still on the map

  Scenario: Two Backspaces between pills leave the cursor before the next pill
    When I type "birth_year:1926 finished:yes " in the search box
    And I press Left, then Backspace twice
    Then only the "finished: yes" pill remains
    And it has keyboard focus

  Scenario: Delete before a pill removes it without touching its neighbours
    When I type "is a:musician birth_year:1926 finished:yes miles" in the search box
    And I move left from the text to the Birth Year pill
    And I press Delete
    Then the pills are "is a: musician" and "finished: yes"
    When I move right into the text and press Delete
    Then the box holds "iles"
    And all seven concepts are still on the map

  Scenario: A result hidden by the filter opens without losing the draft
    Given the filter "is a:band" is applied
    When I type "birth_year:1926" in the search box
    Then "John Coltrane" is listed as hidden by the filter
    And Filter is enabled
    When I choose "John Coltrane" in the list
    Then the concept "John Coltrane" is open
    And the search panel is closed
    When I press the slash key on the map
    Then the box holds "birth_year:1926"

  Scenario: A search without a match says so once the word is finished
    When I type "bir" in the search box
    Then "No matches:" is not shown yet
    When I type a space
    Then the results heading reads "No matches:"
    And no concept carries the ring
    And Filter is disabled
    When I press Shift+Enter
    Then the search text is unchanged and all seven concepts are still on the map

  Scenario: Slash opens Search and Escape returns focus to its handle
    Given the search panel is closed
    When I press the slash key on the map
    Then the cursor is in the search box
    And the box is still empty
    And the map is not dimmed
    When I press Escape
    Then the search panel is still open but the box is not focused
    When I press Escape again
    Then the search panel is closed
    And the Search handle has focus

  Scenario: The slash key is a character in the wiki
    Given the cursor is in the wiki of "Miles Davis"
    When I press the slash key
    Then the wiki of "Miles Davis" contains a slash
    And the cursor is not in the search box
