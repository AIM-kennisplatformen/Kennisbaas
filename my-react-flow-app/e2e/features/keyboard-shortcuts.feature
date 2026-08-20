@graph @keyboard
Feature: Keyboard shortcuts and Escape behaviour

  As a graph editor user
  I want keyboard shortcuts and context-dependent Escape behaviour
  So that I can work efficiently without reaching for the mouse

  # Implements the remaining scope of Kennisbaas #18. Three of its criteria
  # already ship with earlier stories and stay covered where they live:
  # AC-1 (Delete removes the selection) and AC-8 (Escape deselects) in
  # selection-model.feature, AC-4/AC-5 (Escape reverts an inline title/label
  # edit) in entity-editing.feature and the inline-edit scenarios. What is new
  # here: Delete acting on the focused concept when nothing is selected (AC-2),
  # Delete staying out of the way while typing (AC-3), and Escape closing the
  # editor panel from the wiki editor (AC-6) and the panel title field (AC-7).

  Background:
    Given I am on the knowledge graph
    And the graph has loaded
    And Y.js has entities loaded

  # AC-2: after Escape the wiki stays open while the selection is gone — the
  # user still sees a focused concept, so Delete must act on it. Today nothing
  # happens, because React Flow only deletes nodes carrying `selected`.
  @critical
  Scenario: Backspace deletes the focused concept when nothing is selected
    When I focus the node titled "Luna Rivers"
    And I press the Escape key
    Then node "Luna Rivers" is the current central node
    And no nodes should be selected
    When I press Backspace and confirm the deletion
    Then the graph should not contain node "Luna Rivers"
    And no node is the current central node
    And the detail panel should not be visible

  # AC-2: the same confirmation applies, so cancelling keeps both the concept
  # and the panel the user was reading.
  Scenario: Cancelling the confirmation keeps the focused concept and its panel
    When I focus the node titled "Luna Rivers"
    And I press the Escape key
    And I press Backspace and cancel the deletion
    Then the graph should contain node "Luna Rivers"
    And node "Luna Rivers" is the current central node
    And the detail panel should be visible

  # AC-3: while typing, Backspace belongs to the text field. It must edit the
  # title and never delete the concept (nor pop the confirmation).
  Scenario: Backspace while renaming edits the title instead of deleting the concept
    When I double-click the node titled "Luna Rivers"
    Then the node titled "Luna Rivers" should be in rename mode
    When I press Backspace at the end of the rename input
    Then no delete confirmation dialog appears
    And the rename input should contain "Luna River"
    And the graph should contain node "Luna River"

  # AC-6: Escape in the wiki editor closes the panel. The content needs no
  # explicit commit — every keystroke already persists via Y.js.
  @critical
  Scenario: Escape in the wiki editor closes the editor panel
    When I focus the node titled "Luna Rivers"
    And the wiki editor is ready
    And I place the caret at the start of the wiki editor
    And I press the Escape key
    Then the detail panel should not be visible
    And no node is the current central node
    And the graph should contain node "Luna Rivers"

  # AC-7: Escape in the panel's concept title reverts the typed value (the
  # keystrokes were already written to Y.js) and closes the panel.
  Scenario: Escape while editing the concept title in the panel reverts it and closes the panel
    When I focus the node titled "Luna Rivers"
    And I edit the concept title in the panel to "Panel Renamed"
    And I press the Escape key
    Then the detail panel should not be visible
    And the graph should contain node "Luna Rivers"
    And the graph should not contain node "Panel Renamed"
