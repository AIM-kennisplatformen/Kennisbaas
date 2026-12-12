@component @filter
Feature: Concepts that stay although they do not match
  A concept you create, open or restore stays on the map even when the filter does not match it. It is held until
  you press Refresh, change the filter or reload the page. The concept that is open is never hidden.

  Background:
    Given a map with three musicians, a band, two songs and a concept without a type

  Scenario: A new concept stays
    Given the filter "title:Miles Davis" is applied
    And the concept "Miles Davis" is selected
    When I duplicate the selection
    Then the concept "Miles Davis (copy)" is on the map and held
    And the applied filter says "1 outside filter"
    And hovering the held card says "Does not match the filter."

  Scenario: An edit that stops matching keeps the card
    Given the filter "birth_year:1926" is applied
    When I change the birth year of "John Coltrane" to 1927
    Then "John Coltrane" is on the map and held

  Scenario: A collaborator's edit that stops matching keeps the card
    Given the filter "birth_year:1926" is applied
    When a collaborator changes the birth year of "John Coltrane" to 1927
    Then "John Coltrane" is on the map and held

  Scenario: A collaborator's edit that starts matching shows the card
    Given the filter "birth_year:1926" is applied
    When a collaborator changes the birth year of "Björk" to 1926
    Then "Björk" is on the map and not held

  Scenario: A collaborator's new concept that does not match stays hidden
    Given the filter "birth_year:1926" is applied
    When a collaborator creates the song "Blue in Green"
    Then "Blue in Green" is not on the map

  Scenario: Refresh hides held concepts and deselects them
    Given the filter "birth_year:1926" is applied
    And the concept "John Coltrane" is selected
    And I change the birth year of "John Coltrane" to 1927
    When I click Refresh
    Then "John Coltrane" is not on the map
    And there is no Refresh button
    When I click Clear
    Then "John Coltrane" is on the map again and not selected

  Scenario: The open concept survives Refresh
    Given the filter "birth_year:1926" is applied with "John Coltrane" open
    And I change the birth year of "John Coltrane" and "Miles Davis" to 1927
    When I click Refresh
    Then "Miles Davis" is not on the map
    And "John Coltrane" is on the map

  Scenario: A wiki link opens a hidden concept
    Given the filter "is a:musician" is applied with the wiki of "Miles Davis" open and linking to "The Beatles"
    When I click the wiki link to "The Beatles"
    Then "The Beatles" is on the map and held

  Scenario: Undo of a delete shows the concept
    Given the filter "title:Miles Davis" is applied with the undo toolbar
    And "The Beatles" was deleted
    When I click the Undo button
    Then "The Beatles" is on the map and held

  Scenario: Reload releases held concepts except the open one
    Given the filter "is a:musician" is applied with the wiki of "Miles Davis" open and linking to "The Beatles"
    And I click the wiki link to "The Beatles"
    When I reload the page with "Miles Davis" open
    Then "The Beatles" is not on the map
    When I reload the page with "The Beatles" open
    Then "The Beatles" is on the map

  Scenario: One type in the filter is preselected in the type menu
    Given the filter "is a:band" is applied and the type menu is open for a new concept
    Then the type menu highlights "band"
    And the new concept is on the map and held
    When I press Enter in the type menu
    Then the new concept is a "band"
    And the new concept is on the map

  Scenario: Two types in the filter preselect nothing
    Given the filter "is a:band,song" is applied and the type menu is open for a new concept
    Then the type menu highlights "musician"

  Scenario: A negated type in the filter preselects nothing
    Given the filter "-is a:band" is applied and the type menu is open for a new concept
    Then the type menu highlights "musician"

  Scenario: One assigned domain in the filter is written to the new concept
    Given the filter "is a:band domain:Rock" is applied and the type menu is open for a new concept
    When I press Enter in the type menu
    Then the new concept is a "band" with the domains "Rock"

  Scenario: A domain the team is not assigned is not written
    Given the filter "is a:band domain:Folk" is applied and the type menu is open for a new concept
    When I press Enter in the type menu
    Then the new concept is a "band" with no domain

  Scenario: A range is never prefilled
    Given the filter "is a:musician birth_year:1920..1929 domain:Jazz..Rock" is applied and the type menu is open for a new concept
    When I press Enter in the type menu
    Then the new concept is a "musician" with no domain and no birth year
