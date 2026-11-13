@component @keyboard
Feature: Keyboard shortcuts and Escape behavior

  Scenario: Backspace deletes the focused concept when nothing is selected
    Then Backspace deletes the exact focused UUID at once with no selected nodes

  Scenario: Backspace while renaming edits the title instead of deleting the concept
    Then Backspace in the exact rename input edits its value without deleting the concept

  Scenario: Escape in the wiki editor closes the editor panel
    Then Escape from the real contenteditable closes the focused panel without deleting its UUID

  Scenario: Escape while editing the concept title in the panel reverts it and closes the panel
    Then Escape from the real detail title input restores the exact UUID title and closes the panel
