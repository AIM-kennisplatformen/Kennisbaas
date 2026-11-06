@component @deletion
Feature: Node deletion confirmation preferences

  Scenario: Cancelling the confirmation keeps the node
    Then cancelling a focused-node deletion keeps exact UUID "entity-a"

  Scenario: A second Backspace while confirming does not open a second dialog
    Then repeated Backspace presents exactly one pending delete dialog

  Scenario: Opting out skips the confirmation for the next deletion
    Then confirming with Don't ask again deletes the next focused UUID without another dialog
