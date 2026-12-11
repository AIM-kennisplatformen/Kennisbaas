@component @filter
Feature: Related concepts that the filter hides
  A card with hidden related concepts can reveal them and hide them again. Concepts the team may not see are never counted.

  Background:
    Given a map with three musicians, a band, two songs and a concept without a type

  Scenario: A card counts its hidden related concepts
    Given the filter "is a:musician" is applied
    Then "Miles Davis" carries the control "reveal 2"
    And "John Coltrane" and "Björk" carry no such control

  Scenario: Concepts outside the team subset are not counted
    Given the filter "is a:musician" is applied and "The Beatles" is outside the team subset
    Then "Miles Davis" carries the control "reveal 1"

  Scenario: The badge reveals and hides related concepts and their relations
    Given the filter "is a:musician" is applied
    When I click "reveal 2" on "Miles Davis"
    Then "Kind of Blue" and "The Beatles" are on the map and held
    And the relations "miles-kob" and "miles-beatles" are drawn
    And "Miles Davis" carries the control "hide 2"
    When I click "hide 2" on "Miles Davis"
    Then only the three musicians remain on the map
    And their relations are the only ones drawn
    And "Miles Davis" offers "reveal 2" again

  Scenario: Hiding revealed concepts keeps the open wiki on the map
    Given the filter "is a:musician" is applied
    When I click "reveal 2" on "Miles Davis"
    And I open the wiki of "Kind of Blue"
    Then only one revealed neighbour is still available to hide
    When I click "hide 1" on "Miles Davis"
    Then "Kind of Blue" stays open and "The Beatles" is hidden

  Scenario: Refresh resets the reveal toggle
    Given the filter "is a:musician" is applied
    When I click "reveal 2" on "Miles Davis"
    And I refresh the applied filter
    Then only the three musicians remain on the map
    And "Miles Davis" offers "reveal 2" again

  Scenario: The control does not change the card
    Given the filter "is a:musician" is applied
    Then the card of "Miles Davis" is as high and as wide as without a filter

  Scenario: No control without a filter
    Then no card carries a control to show hidden related concepts
