@component @undo
Feature: Undoing a layout as one step
  The Clean-up layout button arranges all concepts. The new places are shared with my collaborators and are one step
  of my undo history: one press of Undo takes every concept back that nobody has moved since, instantly.

  Background:
    Given the graph with "Luna Rivers" and "The Neon Collective" is open

  Scenario: The Clean-up layout button is visible next to Fit Map and runs the layout
    Given "The Neon Collective" is selected and "Luna Rivers" is the open concept
    Then the Clean-up layout button is visible and enabled, directly right of the Fit Map button
    When I click the Clean-up layout button
    Then both concepts end up at the places the layout calculated
    And the shared document holds those places
    And no concept is selected and no concept is open

  Scenario: One layout is one undo step however many frames the animation has
    When I click the Clean-up layout button
    And the layout has finished
    Then the shared document changed once during the layout
    And the Undo button is enabled, named "Undo layout", and its tooltip reads "Undo layout" with the undo shortcut
    When I click the Undo button
    Then both concepts are back at their first places
    And the Undo button is disabled

  Scenario: Undo jumps back without animation
    Given I clicked the Clean-up layout button and the layout has finished
    When I click the Undo button
    Then both concepts are back at their first places on the canvas at once
    And they never showed a place between the laid-out and the first places

  Scenario: A concept that someone moved after the layout keeps its place
    Given I clicked the Clean-up layout button and the layout has finished
    And a collaborator moved "The Neon Collective" afterwards
    When I click the Undo button
    Then "Luna Rivers" is back at its first place
    And "The Neon Collective" stays where the collaborator put it
    And the message reads "Undid layout; 1 change kept because it was edited later."

  Scenario: A collaborator renaming a concept during the layout does not stop it
    When I click the Clean-up layout button
    And the concepts are on their way
    And a collaborator renames "Luna Rivers" to "Luna" meanwhile
    Then the layout keeps moving the concepts and "Luna Rivers" is titled "Luna"
    When the layout has finished
    Then both concepts end up at the places the layout calculated
    And the Undo button is enabled, named "Undo layout", and its tooltip reads "Undo layout" with the undo shortcut

  Scenario: Redo lays the concepts out again in one step
    Given I clicked the Clean-up layout button and the layout has finished
    And I clicked the Undo button
    When I click the Redo button
    Then both concepts end up at the places the layout calculated
    And the Redo button is disabled

  Scenario: Undo while the layout is moving the concepts stops the layout
    Given I moved the concept "Luna Rivers"
    When I click the Clean-up layout button
    And the concepts are on their way
    Then the Undo button reads "Undo layout" and the Redo button is disabled
    When I click the Undo button
    Then both concepts are back at the places they had before the layout, on the canvas and in the shared document
    And the Clean-up layout button is enabled again
    And the Undo button still offers to undo the move of "Luna Rivers"

  Scenario: The automatic layout after seeding is not a step of mine
    When an automatic layout runs
    And the concepts are on their way
    Then the Undo button is disabled and its tooltip reads "Nothing to undo"
    When the layout has finished
    Then both concepts end up at the places the layout calculated
    And the Undo button is disabled and its tooltip reads "Nothing to undo"

  Scenario: While editing is paused the Clean-up layout button is unavailable
    When editing becomes blocked
    Then the Clean-up layout button is unavailable and says why
    When I activate the Clean-up layout button anyway
    Then nothing was laid out and no layout claim was written
    And a layout I ask for is refused but an automatic layout still starts

  Scenario Outline: Another client's layout blocks mine only while its claim is younger than 15 seconds
    Given another client started a layout <age> seconds ago
    When I click the Clean-up layout button
    Then the message reads "<message>" in the polite live region
    And <holder> holds the layout claim
    And <outcome>

    Examples:
      | age | message                                           | holder           | outcome                                                           |
      | 14  | Another layout is running. Try again in a moment. | the other client | no concept moves and nothing is added to my undo history          |
      | 16  |                                                   | my client        | the concepts end up at the places the layout calculated and I can undo them |

  Scenario: A refused layout keeps my selection and the open concept
    Given "The Neon Collective" is selected and "Luna Rivers" is the open concept
    And another client started a layout 14 seconds ago
    When I click the Clean-up layout button
    Then the message reads "Another layout is running. Try again in a moment."
    And "The Neon Collective" is still selected and the wiki of "Luna Rivers" is still open
