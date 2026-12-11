@component @filter
Feature: Showing only the concepts that match
  A filter hides the concepts that do not match it, with the relations that lead to them. It is the one thing the
  search box can do that takes concepts off the map.

  Background:
    Given a map with three musicians, a band, two songs and a concept without a type

  Scenario: Shift+Enter shows only the matches
    When I type "type:musician" in the search box
    And I press Shift+Enter
    Then only "Miles Davis", "John Coltrane" and "Björk" are on the map
    And the filter row holds the chip "type musician"
    And the search box is empty

  Scenario: A relation to a hidden concept is not drawn
    Given the filter "type:musician" is applied
    Then the relations "miles-trane" and "bjork-miles" are drawn
    And the relations "miles-kob", "beatles-help" and "miles-beatles" are not drawn

  Scenario: The filter row counts the shown concepts
    Given the filter "type:musician" is applied
    Then the filter row says "3 of 7 shown"

  Scenario: Removing a chip applies at once
    Given the filter "type:musician birth_year:1926" is applied
    Then only "Miles Davis" and "John Coltrane" are on the map
    When I remove the chip "birth_year 1926"
    Then only "Miles Davis", "John Coltrane" and "Björk" are on the map

  Scenario: Clear shows everything again
    Given the filter "type:musician" is applied
    When I click Clear
    Then all seven concepts are on the map
    And there is no filter row

  Scenario: A filter on an unknown key is flagged and hides nothing
    Given the filter "colour:red" is applied
    Then the filter row flags the chip "colour red" as "no such field"
    And all seven concepts are on the map

  Scenario: A filter that matches nothing says so
    Given the filter "type:instrument" is applied
    Then the map says "No concept matches this filter"
    When I click Clear filter
    Then all seven concepts are on the map

  Scenario: Hiding a selected concept deselects it
    Given the concepts "Miles Davis" and "The Beatles" are selected
    When I apply the filter "type:musician" with the search box
    Then the concept "Miles Davis" is selected
    And "The Beatles" is not on the map
    When I click Clear
    Then "The Beatles" is on the map again and not selected

  Scenario: Select all selects the shown concepts only
    Given the filter "type:musician" is applied
    When I press the select-all shortcut on the map
    Then the concepts "Miles Davis", "John Coltrane" and "Björk" are selected

  Scenario: Fit map keeps the filter and fits the shown concepts
    Given the filter "type:musician birth_year:1926" is applied
    When I click Fit map
    Then the filter row says "2 of 7 shown"
    And "Miles Davis" and "John Coltrane" are in view

  Scenario: A wiki link to a hidden concept is not marked as outside the team's domains
    Given the open wiki of "Miles Davis" links to "The Beatles"
    When I apply the filter "type:musician" with the search box
    Then "The Beatles" is not on the map
    And the wiki link to "The Beatles" has no status

  Scenario: Naming a concept like a hidden one on the card says so
    Given the filter "type:musician" is applied
    When I rename "Björk" on the card to " the beatles"
    Then the filter row says "“The Beatles” already exists but is hidden by the filter"

  Scenario: Naming a concept like a hidden one in the panel says so and the title gets a number
    Given the filter "type:musician" is applied with "Miles Davis" open in the panel
    When I rename "Miles Davis" in the panel to "the beatles"
    Then the panel shows the title "the beatles (2)"
    And the filter row says "“The Beatles” already exists but is hidden by the filter"

  Scenario: Show it shows, selects and reveals the hidden concept
    Given the filter "type:musician" is applied
    And I rename "Björk" on the card to "The Beatles"
    When I click Show it
    Then "The Beatles" is on the map, held and selected
    And "The Beatles" is in view
    And the filter row has no duplicate-title message

  Scenario: A concept outside the team subset does not trigger the message
    Given the filter "type:musician" is applied and "The Beatles" is outside the team subset
    When I rename "Björk" on the card to "The Beatles"
    Then the card of "Björk" is titled "The Beatles"
    And the filter row has no duplicate-title message

  Scenario: Without a filter there is no message
    When I rename "Björk" on the card to "The Beatles"
    Then the card of "Björk" is titled "The Beatles"
    And there is no filter row
