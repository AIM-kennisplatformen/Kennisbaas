@component @undo
Feature: The automatic layout is not an undo step
  A newly seeded knowledge base is laid out once, automatically. The new places are shared with my collaborators,
  but they are no step of my undo history.

  Scenario: The automatic layout after seeding is not a step of mine
    Given the graph with "Luna Rivers" and "The Neon Collective" is open
    When an automatic layout runs
    And the layout is in progress
    Then the Undo button is disabled and its tooltip reads "Nothing to undo"
    When the layout has finished
    Then both concepts end up at the places the layout calculated
    And the Undo button is disabled and its tooltip reads "Nothing to undo"
