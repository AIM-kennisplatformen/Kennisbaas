@component @filter
Feature: Related concepts that the filter hides
  A card that has relations to concepts the filter hides carries a small +N on its edge. Clicking it shows those
  concepts with their relations. Concepts the team may not see are never counted.

  Background:
    Given a map with three musicians, a band, two songs and a concept without a type

  Scenario: A card counts its hidden related concepts
    Given the filter "type:musician" is applied
    Then "Miles Davis" carries the control "Show 2 hidden related concepts" with the text "+2"
    And "John Coltrane" and "Björk" carry no such control

  Scenario: Concepts outside the team subset are not counted
    Given the filter "type:musician" is applied and "The Beatles" is outside the team subset
    Then "Miles Davis" carries the control "Show 1 hidden related concept" with the text "+1"

  Scenario: Clicking it shows the concepts with their relations
    Given the filter "type:musician" is applied
    When I click the control "Show 2 hidden related concepts" on "Miles Davis"
    Then "Kind of Blue" and "The Beatles" are on the map and held
    And the relations "miles-kob" and "miles-beatles" are drawn
    And "Miles Davis" carries no such control

  Scenario: The control does not change the card
    Given the filter "type:musician" is applied
    Then the card of "Miles Davis" is as high and as wide as without a filter

  Scenario: No control without a filter
    Then no card carries a control to show hidden related concepts
