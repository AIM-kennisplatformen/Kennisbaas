@component @undo
Feature: Undo toolbar, shortcuts and feedback on the graph
  The Undo and Redo buttons and the Mod+Z, Mod+Shift+Z and Mod+Y shortcuts act on my own graph steps.
  Text fields and the wiki editor keep their own undo. When something could not be undone I am told, neutrally.

  Background:
    Given the graph with "Luna Rivers" and "The Neon Collective" is open

  Scenario: The undo buttons sit at the bottom right, directly left of Fit Map
    Then the Undo and Redo buttons form one group directly left of the Fit Map button
    And that group is at the bottom right of the graph, apart from the identity panel

  Scenario: With nothing to undo or redo both buttons are disabled and say so
    Then the Undo button is disabled and its tooltip reads "Nothing to undo"
    And the Redo button is disabled and its tooltip reads "Nothing to redo"

  Scenario Outline: The Undo tooltip names the step it would revert
    When I <action>
    Then the Undo button is enabled, named "<tooltip>", and its tooltip reads "<tooltip>" with the undo shortcut

    Examples:
      | action                                                     | tooltip                                  |
      | create the concept "New concept"                           | Undo create of “New concept”             |
      | create the concept "Jazz" with an arrow from "Luna Rivers" | Undo create of “Jazz” and 1 arrow        |
      | delete the concept "Luna Rivers"                           | Undo delete of “Luna Rivers” and 1 arrow |
      | delete both concepts                                       | Undo delete of 2 concepts and 1 arrow    |
      | delete the arrow                                           | Undo delete of “member of”               |
      | create an arrow "knows" between the two concepts           | Undo create of “knows”                   |
      | describe the concept "Luna Rivers" as "A pianist"          | Undo edit of “Luna Rivers”               |
      | move the concept "Luna Rivers"                             | Undo move of “Luna Rivers”               |
      | move both concepts                                         | Undo move of 2 concepts                  |
      | run a layout                                               | Undo layout                              |
      | rename the concept "Luna Rivers" to "Luna" on the canvas   | Undo rename of “Luna”                    |
      | rename the arrow to "plays with"                           | Undo rename of “plays with”              |
      | change the type of "Luna Rivers" to "band"                 | Undo type change of “Luna Rivers”        |
      | flip the arrow                                             | Undo direction flip                      |

  Scenario: The Undo tooltip cuts a long name after 40 characters
    When I rename the concept "Luna Rivers" to a name of 45 letters on the canvas
    Then the Undo tooltip reads the name cut after 40 letters with an ellipsis

  Scenario: The buttons undo and redo one step each
    When I rename the concept "Luna Rivers" to "Luna" on the canvas
    And I click the Undo button
    Then the renamed concept is titled "Luna Rivers"
    And the Undo button is disabled
    And the Redo button is enabled, named "Redo rename of “Luna”", and its tooltip reads "Redo rename of “Luna”" with the redo shortcut
    When I click the Redo button
    Then the renamed concept is titled "Luna"
    And the Redo button is disabled

  Scenario: Mod+Z, Mod+Shift+Z and Mod+Y on the canvas undo and redo a graph step
    When I move the concept "Luna Rivers"
    And I press Mod+Z on the canvas
    Then "Luna Rivers" is back at its first place
    When I press Mod+Shift+Z on the canvas
    Then "Luna Rivers" is at its new place
    When I press Mod+Z on the canvas again
    Then "Luna Rivers" is back at its first place once more
    When I press Mod+Y on the canvas
    Then "Luna Rivers" is again at its new place

  Scenario: Mod+Z inside a concept label input leaves the graph history alone
    Given I moved the concept "Luna Rivers"
    When I start renaming "Luna Rivers" on the canvas and type "Luna"
    And I press Mod+Z inside the rename input
    Then the rename input is back to "Luna Rivers" through the browser's own text undo
    And nothing was undone in the graph
    And the Undo button still offers to undo the rename

  Scenario: Mod+Z inside a detail panel field leaves the graph history alone
    Given the graph is open with its detail panel
    And I moved the concept "Luna Rivers"
    When I start editing the concept title in the detail panel and type " Jr"
    And I press Mod+Z inside the detail panel title input
    Then the browser's own text undo has taken back part of what I typed in the title input
    And nothing was undone in the graph
    And the Undo button still offers to undo the rename

  Scenario: Mod+Z inside the wiki editor undoes wiki text, never the graph
    Given I moved the concept "Luna Rivers"
    When I type " More words." at the end of the wiki article
    And I press Mod+Z inside the wiki article
    Then the wiki article reads its saved text again
    And nothing was undone in the graph
    And the Undo button still reads "Undo move of “Luna Rivers”"

  Scenario: The Undo button undoes the graph step and leaves the wiki text alone while the wiki editor has focus
    Given I moved the concept "Luna Rivers"
    When I type " More words." at the end of the wiki article
    And I click the Undo button
    Then "Luna Rivers" is back at its first place
    And the wiki article still ends with " More words."

  Scenario: Buttons and shortcuts do nothing while editing is blocked, and the history is kept
    Given I moved the concept "Luna Rivers"
    And I moved the concept "The Neon Collective"
    And I undid the move of "The Neon Collective" with the Undo button
    When editing becomes blocked
    Then both toolbar buttons are disabled
    And the Undo tooltip reads "Undo is unavailable while editing is paused"
    And the Redo tooltip reads "Redo is unavailable while editing is paused"
    When I press Mod+Z on the canvas
    Then "Luna Rivers" is at its new place
    And the feedback bubble is empty
    When I press Mod+Shift+Z on the canvas
    And I press Mod+Y on the canvas
    Then "The Neon Collective" is at its first place
    And the feedback bubble is still empty
    When editing is possible again
    Then the Undo button is enabled and named "Undo move of “Luna Rivers”"
    And the Redo button is enabled and named "Redo move of “The Neon Collective”"

  Scenario: A fully applied undo shows no message
    When I rename the concept "Luna Rivers" to "Luna" on the canvas
    And I click the Undo button
    Then the feedback bubble is empty

  Scenario: A collaborator moved one of the concepts afterwards
    Given I moved both concepts
    And a collaborator moved "The Neon Collective" afterwards
    When I click the Undo button
    Then "Luna Rivers" is back at its first place
    And "The Neon Collective" stays where the collaborator put it
    And the message reads "Undid move of 2 concepts; 1 change kept because it was edited later."
    And the message is a polite announcement anchored above the undo buttons that names nobody

  Scenario: A collaborator deleted a concept that my deleted concept was connected to
    Given I deleted the concept "Luna Rivers"
    And a collaborator deleted "The Neon Collective" afterwards
    When I click the Undo button
    Then the concept "Luna Rivers" is back without its arrow
    And the message reads "Undid delete of “Luna Rivers” and 1 arrow; 1 arrow not restored because a connected concept no longer exists."

  Scenario: A collaborator renamed the concept after my rename
    Given I renamed the concept "Luna Rivers" to "Luna" on the canvas
    And a collaborator renamed that concept to "Luna R." afterwards
    When I click the Undo button
    Then the renamed concept is titled "Luna R."
    And the message reads "Not undone: “Luna” was changed by a later edit."
    And the Undo button is disabled

  Scenario: A collaborator connected an arrow to the concept I created
    Given I created the concept "Jazz" with an arrow from "Luna Rivers"
    And a collaborator connected an arrow from "The Neon Collective" to "Jazz"
    When I click the Undo button
    Then the concept "Jazz" still exists
    And the message reads "Not undone: another arrow now connects to “Jazz”."

  Scenario: A redo that a later edit overtook says it was not redone
    Given I renamed the concept "Luna Rivers" to "Luna" on the canvas
    And I clicked the Undo button
    And a collaborator renamed that concept to "Luna R." afterwards
    When I click the Redo button
    Then the renamed concept is titled "Luna R."
    And the message reads "Not redone: “Luna” was changed by a later edit."

  Scenario: The message disappears by itself
    Given I renamed the concept "Luna Rivers" to "Luna" on the canvas
    And a collaborator renamed that concept to "Luna R." afterwards
    When I click the Undo button
    Then the message reads "Not undone: “Luna” was changed by a later edit."
    And the message disappears by itself

  Scenario: Undo selects the concepts the step changed and nothing else
    Given I moved both concepts
    And I renamed the concept "The Neon Collective" to "Neon" on the canvas
    And I selected "Luna Rivers" by shift-clicking it
    When I click the Undo button
    Then only "The Neon Collective" is selected
    When I click the Undo button again
    Then "Luna Rivers" and "The Neon Collective" are selected

  Scenario: Undo replaces a selected arrow with the concepts the step changed
    Given I moved the concept "Luna Rivers"
    And I selected the arrow "member of" by clicking it
    When I click the Undo button
    Then "Luna Rivers" is selected and the arrow "member of" is not

  Scenario: Undoing a delete selects the concept that came back
    Given I deleted the concept "Luna Rivers"
    When I click the Undo button
    Then "Luna Rivers" is back on the canvas and is the only selected concept

  Scenario: The viewport stays put when the concept is on screen and moves when it is off screen
    Given I moved the concept "Luna Rivers" far outside the visible canvas
    When I click the Undo button
    Then "Luna Rivers" is selected and the viewport has not moved
    When I click the Redo button
    Then "Luna Rivers" is selected and the viewport moved so that it is on screen at once

  Scenario: A concept behind a panel that covers the canvas counts as off screen
    Given the graph is open with a panel covering the left of the canvas
    And "Luna Rivers" sits entirely behind that panel
    And I moved the concept "Luna Rivers" far outside the visible canvas
    When I click the Undo button
    Then "Luna Rivers" is selected and the view moved so that it is fully visible beside the panel

  Scenario: Mod+Z inside an open dialog leaves the graph alone
    Given the graph is open and deleting a concept asks for confirmation
    And I moved the concept "Luna Rivers"
    And the delete confirmation dialog is open
    When I press Mod+Z inside the dialog
    Then "Luna Rivers" is at its new place
    And after cancelling the dialog the Undo button still offers to undo the move

  Scenario: Mod+Z on the wiki formatting toolbar leaves the graph alone
    Given I moved the concept "Luna Rivers"
    When I select wiki text so that the formatting toolbar appears
    And I press Mod+Z on the toolbar's heading dropdown
    Then "Luna Rivers" is at its new place
    And the Undo button still offers to undo the move

  Scenario: Undo closes an open context menu
    Given I moved the concept "Luna Rivers"
    And the context menu of "The Neon Collective" is open
    When I press Mod+Z on the canvas
    Then "Luna Rivers" is back at its first place
    And the context menu is closed

  Scenario: The Undo button keeps focus after the last undo and its tooltip stays reachable
    Given I moved the concept "Luna Rivers"
    When I click the Undo button
    Then the Undo button still has focus and is unavailable to assistive technology
    When I move focus to the canvas and back to the Undo button
    Then the Undo tooltip reads "Nothing to undo"
    And pressing Enter on the Undo button changes nothing

  Scenario: Undoing an arrow step selects the arrow, as a click on the arrow does
    Given I renamed the arrow to "plays with"
    And I selected "Luna Rivers" by shift-clicking it
    When I click the Undo button
    Then the arrow "member of" is selected and no concept is

  Scenario: Undoing the creation of an arrow selects the two concepts it connected
    Given I created an arrow "knows" between the two concepts
    When I click the Undo button
    Then "Luna Rivers" and "The Neon Collective" are selected and no arrow is

  Scenario: The view shows both concepts of the arrow that is selected
    Given I moved both concepts far outside the visible canvas
    And I renamed the arrow to "plays with"
    When I click the Undo button
    Then the arrow "member of" is selected and the view moved so that both of its concepts are visible

  Scenario: A concept behind the open Changes drawer is revealed beside it
    Given the graph is open with the Changes drawer shown over the left of the canvas
    And "Luna Rivers" sits entirely behind the drawer
    And I moved the concept "Luna Rivers" far outside the visible canvas
    When I press Mod+Z on the canvas
    Then "Luna Rivers" is selected and the view moved so that it is fully visible beside the drawer
