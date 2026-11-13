@component @deletion
Feature: Deleting concepts without confirmation
  Deleting is reversible, so it never asks for confirmation. One Undo brings the concepts back with their arrows and
  the wiki text I wrote. The canvas uses the deletion wiring of the app: React Flow's Backspace on the selection, the
  context menu and the Delete or Backspace key on the focused concept.

  Background:
    Given the graph with "Luna Rivers" and "The Neon Collective" is open
    And I wrote "Typed before deleting." in the wiki article of "Luna Rivers"

  Scenario Outline: Deleting the focused concept with Backspace or Delete
    When I press <key> while "Luna Rivers" is focused
    Then no dialog is open
    And "Luna Rivers" and the arrow "member of" are gone
    When I click the Undo button
    Then "Luna Rivers" and the arrow "member of" are back under their own identity
    And the Undo button is disabled
    And the wiki article of "Luna Rivers" reads its saved text and "Typed before deleting."

    Examples:
      | key       |
      | Backspace |
      | Delete    |

  Scenario: Deleting from the context menu
    When I choose "Delete concept" in the context menu of "Luna Rivers"
    Then no dialog is open
    And "Luna Rivers" and the arrow "member of" are gone
    When I click the Undo button
    Then "Luna Rivers" and the arrow "member of" are back under their own identity
    And the Undo button is disabled
    And the wiki article of "Luna Rivers" reads its saved text and "Typed before deleting."

  Scenario: Deleting both selected concepts takes one Undo to bring back
    When I select both concepts and press Backspace
    Then no dialog is open
    And "Luna Rivers", "The Neon Collective" and the arrow "member of" are gone
    When I click the Undo button
    Then "Luna Rivers", "The Neon Collective" and the arrow "member of" are back under their own identity
    And the Undo button is disabled
    And the wiki article of "Luna Rivers" reads its saved text and "Typed before deleting."
