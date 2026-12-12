@component @filter
Feature: Showing only the concepts that match
  A filter hides the concepts that do not match it, with the relations that lead to them. It is the one thing the
  search box can do that takes concepts off the map.

  Background:
    Given a map with three musicians, a band, two songs and a concept without a type

  Scenario: Shift+Enter shows only the matches
    When I type "is a:musician" in the search box
    And I press Shift+Enter
    Then only "Miles Davis", "John Coltrane" and "Björk" are on the map
    And the filter row holds the chip "is a: musician"
    And the search box is empty

  Scenario: A relation to a hidden concept is not part of the interactive map
    Given the filter "is a:musician" is applied
    Then the relations "miles-trane" and "bjork-miles" are drawn
    And the relations "miles-kob", "beatles-help" and "miles-beatles" are not drawn

  Scenario: The pointer reveals only previews of concepts hidden by the filter
    Given the filter "is a:musician" is applied with "The Beatles" outside the team subset
    When I move the pointer near "Help!" without hovering its preview
    Then "Help!" appears at ten percent opacity under a soft spotlight
    And the spotlight does not show "The Beatles" at the same position
    And the preview leaves the map and its selection unchanged
    When I move the pointer over the position of "Help!"
    Then its preview fades up to eighty percent opacity over one and a half seconds
    When I move the pointer just off its preview
    Then it fades back to ten percent over four tenths of a second
    When the pointer leaves the map
    Then the preview disappears

  Scenario: Filtered relations appear faintly in the spotlight
    Given the filter "is a:musician" is applied
    When I move the spotlight near "Help!"
    Then filtered relations appear faintly behind the cards without becoming interactive
    When the spotlight leaves the map
    Then the filtered relations disappear

  Scenario: Clicking a hidden preview opens its wiki and holds its card
    Given the filter "is a:musician" is applied
    When I point at the hidden "Help!" card
    And I click the preview
    Then the wiki of "Help!" is open
    And "Help!" stays on the map when the spotlight leaves
    And the filter is still applied

  Scenario: The Search tab shows the count and keeps filter controls in the drawer
    Given the filter "is a:musician" is applied
    Then the closed Search tab says "3 of 7"
    And the map has no filter row
    When I open Search
    Then the filter row says "3 of 7 shown"

  Scenario: Removing a chip applies at once
    Given the filter "is a:musician birth_year:1926" is applied
    Then only "Miles Davis" and "John Coltrane" are on the map
    When I remove the chip "Birth Year: 1926"
    Then only "Miles Davis", "John Coltrane" and "Björk" are on the map

  Scenario: Clear shows everything again
    Given the filter "is a:musician" is applied
    When I click Clear
    Then all seven concepts are on the map
    And there is no filter row

  Scenario: A filter on an unknown key is flagged and hides nothing
    Given the filter "colour:red" is applied
    Then the filter row flags the chip "colour: red" as "no such field"
    And all seven concepts are on the map

  Scenario: A filter that matches nothing says so
    Given the filter "is a:instrument" is applied
    Then the map says "No concept matches this filter"
    When I click Clear filter
    Then all seven concepts are on the map

  Scenario: Hiding a selected concept deselects it
    Given the concepts "Miles Davis" and "The Beatles" are selected
    When I apply the filter "is a:musician" with the search box
    Then the concept "Miles Davis" is selected
    And "The Beatles" is not on the map
    When I dismiss the search suggestions
    When I click Clear
    Then "The Beatles" is on the map again and not selected

  Scenario: Select all selects the shown concepts only
    Given the filter "is a:musician" is applied
    When I press the select-all shortcut on the map
    Then the concepts "Miles Davis", "John Coltrane" and "Björk" are selected

  Scenario: Fit map keeps the filter and fits the shown concepts
    Given the filter "is a:musician birth_year:1926" is applied
    And the map is zoomed in on its top-left corner
    When I click Fit map
    Then the filter row says "2 of 7 shown"
    And "Miles Davis" and "John Coltrane" are in view

  Scenario: A wiki link to a hidden concept is not marked as outside the team's domains
    Given the open wiki of "Miles Davis" links to "The Beatles"
    When I apply the filter "is a:musician" with the search box
    Then "The Beatles" is not on the map
    And the wiki link to "The Beatles" has no status

  Scenario: Naming a concept like a hidden one on the card says so
    Given the filter "is a:musician" is applied
    When I rename "Björk" on the card to " the beatles"
    Then the map says "“The Beatles” already exists but is hidden by the filter"

  Scenario: Naming a concept like a hidden one in the panel says so and the title gets a number
    Given the filter "is a:musician" is applied with "Miles Davis" open in the panel
    When I rename "Miles Davis" in the panel to "the beatles"
    Then the panel shows the title "the beatles (2)"
    And the map says "“The Beatles” already exists but is hidden by the filter"

  Scenario: Show it shows, selects and reveals the hidden concept
    Given the filter "is a:musician" is applied
    And I rename "Björk" on the card to "The Beatles"
    When I click Show it
    Then "The Beatles" is on the map, held and selected
    And "The Beatles" is in view
    And the map has no duplicate-title notice

  Scenario: A concept outside the team subset does not trigger the message
    Given the filter "is a:musician" is applied and "The Beatles" is outside the team subset
    When I rename "Björk" on the card to "The Beatles"
    Then the card of "Björk" is titled "The Beatles"
    And the map has no duplicate-title notice

  Scenario: Without a filter there is no message
    When I rename "Björk" on the card to "The Beatles"
    Then the card of "Björk" is titled "The Beatles"
    And the map has no duplicate-title notice
