@component @deletion
Feature: Delete keys never delete the open concept by accident
  Backspace and Delete delete the selected concepts, or the open concept when nothing is selected. A key press
  that is about something else, or one that was refused, leaves the open concept and its wiki alone.

  Scenario: Backspace on a selected concept deletes it, not the open concept
    Given the graph with "Luna Rivers" and "The Neon Collective" is open and "Luna Rivers" is the open concept
    When I select "The Neon Collective" and press Backspace
    Then "The Neon Collective" is gone
    And "Luna Rivers" and its open wiki are still there

  Scenario: Holding Backspace deletes the selection once, not the open concept after it
    Given the graph with "Luna Rivers" and "The Neon Collective" is open and "Luna Rivers" is the open concept
    When I select "The Neon Collective" and press Backspace
    And the Backspace key repeats while it is held down
    Then "Luna Rivers" and its open wiki are still there

  Scenario: Backspace on a selected arrow deletes the arrow, not the open concept
    Given the graph with "Luna Rivers" and "The Neon Collective" is open and "Luna Rivers" is the open concept
    When I select the arrow "member of" and move the focus away from it
    And I press Backspace
    Then the arrow "member of" is gone
    And "Luna Rivers" and its open wiki are still there

  Scenario: Delete on a focused arrow leaves the open concept alone
    Given the graph with "Luna Rivers" and "The Neon Collective" is open and "Luna Rivers" is the open concept
    When I focus the arrow "member of" without selecting it
    And I press Delete
    Then "Luna Rivers" and its open wiki are still there

  Scenario: Backspace in the management drawer does not delete the open concept
    Given the graph with "Luna Rivers" and "The Neon Collective" is open and "Luna Rivers" is the open concept
    And the management drawer is open over the graph
    When I press Backspace on the drawer's Close button
    Then "Luna Rivers" and its open wiki are still there

  Scenario: Backspace in the management drawer does not delete the selected concepts
    Given the graph with "Luna Rivers" and "The Neon Collective" is open and "Luna Rivers" is the open concept
    And "The Neon Collective" is selected
    And the management drawer is open over the graph
    When I press Backspace on the drawer's Close button
    Then "The Neon Collective" is still there

  Scenario Outline: Deleting while editing is blocked keeps the concept and its open wiki
    Given the graph is open with "Luna Rivers" as the open concept while editing is blocked
    When I delete "Luna Rivers" by <way>
    Then "Luna Rivers" and its open wiki are still there

    Examples:
      | way                       |
      | pressing Delete           |
      | selecting it and Backspace |
