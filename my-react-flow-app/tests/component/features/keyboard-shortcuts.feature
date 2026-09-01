@component @keyboard
Feature: Keyboard shortcuts and Escape behavior

  Scenario: Backspace deletes the focused concept when nothing is selected
    Then Backspace confirms and deletes the exact focused UUID with no selected nodes

  Scenario: Cancelling the confirmation keeps the focused concept and its panel
    Then cancelling Backspace keeps the exact focused UUID and panel

  Scenario: Backspace while renaming edits the title instead of deleting the concept
    Then Backspace in the exact rename input edits its value without opening deletion confirmation

  Scenario: Escape in the wiki editor closes the editor panel
    Then Escape from the real contenteditable closes the focused panel without deleting its UUID

  Scenario: Escape while editing the concept title in the panel reverts it and closes the panel
    Then Escape from the real detail title input restores the exact UUID title and closes the panel
