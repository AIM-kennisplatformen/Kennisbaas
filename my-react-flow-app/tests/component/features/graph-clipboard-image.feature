@component @clipboard
Feature: A graph copy also carries a picture
  The picture contains cards and their internal relations, while the editable graph keeps its wiki content.

  Scenario Outline: Copy and cut offer editable concepts and a picture together
    Given two selected concepts, one with a formatted wiki article
    When I "<action>" them using the "<surface>"
    Then another application receives a PNG, the concept titles and the editable graph with its wiki article
    And the source concepts are "<state>"

    Examples:
      | action | surface  | state   |
      | copy   | keyboard | present |
      | copy   | menu     | present |
      | cut    | keyboard | removed |
      | cut    | menu     | removed |
      | cut    | toolbar  | removed |

  Scenario: A pending cut cannot overwrite a newer text copy
    Given a cut from the menu is waiting for its picture
    When I copy some text before the picture finishes
    Then the clipboard keeps that text and the cut concepts stay on the map
