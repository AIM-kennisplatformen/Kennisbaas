@component @deletion
Feature: Delete keys never delete the open concept by accident
  Backspace and Delete act alike: they delete the selected concepts, else the focused concept, else the open
  concept. A key press that is about something else, or one that was refused, leaves the open concept and its wiki
  alone.

  Scenario Outline: <key> on a selected concept deletes it, not the open concept
    Given the graph with "Luna Rivers" and "The Neon Collective" is open and "Luna Rivers" is the open concept
    When I select "The Neon Collective" and press <key>
    Then "The Neon Collective" is gone
    And "Luna Rivers" and its open wiki are still there

    Examples:
      | key       |
      | Backspace |
      | Delete    |

  Scenario Outline: <key> on a concept reached with Tab deletes that concept, not the open concept
    Given the graph with "Luna Rivers" and "The Neon Collective" is open and "Luna Rivers" is the open concept
    When I Tab to "The Neon Collective" without selecting it
    And I press <key>
    Then "The Neon Collective" is gone
    And "Luna Rivers" and its open wiki are still there

    Examples:
      | key       |
      | Backspace |
      | Delete    |

  Scenario Outline: <key> twice on Tab-focused concepts deletes the next focused concept, not the open concept
    Given the graph with "Luna Rivers", "The Neon Collective" and "Sam Delta" is open and "Luna Rivers" is the open concept
    When I Tab to "Sam Delta" without selecting it
    And I press <key> on it
    Then "Sam Delta" is gone
    And the focus is on "The Neon Collective"
    When I press <key> again
    Then "The Neon Collective" is gone
    And "Luna Rivers" and its open wiki are still there

    Examples:
      | key       |
      | Backspace |
      | Delete    |

  Scenario: Deleting a Tab-focused concept is refused while editing is blocked and the focus stays
    Given the graph is open with "Luna Rivers" as the open concept while editing is blocked
    When I Tab to "The Neon Collective" without selecting it
    And I press Delete
    Then "The Neon Collective" is still there
    And the focus is on "The Neon Collective"
    And "Luna Rivers" and its open wiki are still there

  Scenario Outline: <key> in a dropdown of the open concept's properties does not delete it
    Given the graph is open with "The Neon Collective" as the open concept and its properties panel shown
    When I focus the "Band Status" dropdown
    And I press <key>
    Then "The Neon Collective" and its open wiki are still there

    Examples:
      | key       |
      | Backspace |
      | Delete    |

  Scenario Outline: <key> with one concept selected and another focused deletes only the selected one
    Given the graph with "Luna Rivers" and "The Neon Collective" is open and "Luna Rivers" is the open concept
    And "The Neon Collective" is selected
    And "Luna Rivers" is focused
    When I press <key>
    Then "The Neon Collective" is gone
    And "Luna Rivers" and its open wiki are still there

    Examples:
      | key       |
      | Backspace |
      | Delete    |

  Scenario Outline: <key> with no concept focused or selected deletes the open concept
    Given the graph with "Luna Rivers" and "The Neon Collective" is open and "Luna Rivers" is the open concept
    And no concept is focused or selected
    When I press <key>
    Then "Luna Rivers" is gone
    And "The Neon Collective" is still there

    Examples:
      | key       |
      | Backspace |
      | Delete    |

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
    And "The Neon Collective" is still there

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
