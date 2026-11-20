@graph @component
Feature: Concept title editing (canvas and detail panel)

  Background:
    Given an isolated two-node graph with UUIDs "entity-a" and "entity-b"

  Scenario: Double-clicking a canvas node title opens rename mode with the title selected
    When I double-click UUID "entity-a"
    Then its exact rename input is visible with all title text selected

  Scenario: Context-menu Edit title opens the same canvas rename input
    When I choose Edit title for UUID "entity-a" from its visible context menu
    Then its exact rename input is visible

  Scenario: Typing in the canvas rename input updates Y.js immediately
    When I rename UUID "entity-a" to "Luna Rivers Renamed" without committing
    Then UUID "entity-a" has exact Y.js title "Luna Rivers Renamed"

  Scenario: Enter commits the canvas rename and exits edit mode
    When I rename UUID "entity-a" to "Luna Enter Commit" and press Enter
    Then UUID "entity-a" has exact rendered and Y.js title "Luna Enter Commit" with zero rename inputs

  Scenario: Tab commits the canvas rename and exits edit mode
    When I rename UUID "entity-a" to "Luna Tab Commit" and press Tab
    Then UUID "entity-a" has exact rendered and Y.js title "Luna Tab Commit" with zero rename inputs

  Scenario: Clicking away from the canvas rename input commits the new value
    When I rename UUID "entity-a" to "Luna Click Away" and click the real canvas
    Then UUID "entity-a" has exact rendered and Y.js title "Luna Click Away" with zero rename inputs

  Scenario: Escape restores the canvas title from before the edit started
    When I rename UUID "entity-a" to "Luna Escape Discard" and press Escape
    Then UUID "entity-a" has exact rendered and Y.js title "Luna Rivers" with zero rename inputs

  Scenario: Selecting text in the canvas rename input does not drag the node or pan the canvas
    When I drag across the exact rename input for UUID "entity-a"
    Then its text is selected and the node and viewport transforms are unchanged

  Scenario: Clicking the detail-panel title opens its title input
    When I open UUID "entity-b" and click its exact detail heading
    Then the exact detail title input contains "The Neon Collective"

  Scenario: Enter commits a detail-panel rename
    When I rename UUID "entity-b" in the detail panel to "Neon Enter Commit" and press Enter
    Then UUID "entity-b" has exact rendered, panel, and Y.js title "Neon Enter Commit"

  Scenario: Tab commits a detail-panel rename
    When I rename UUID "entity-b" in the detail panel to "Neon Tab Commit" and press Tab
    Then UUID "entity-b" has exact rendered, panel, and Y.js title "Neon Tab Commit"

  Scenario: Blurring the detail-panel title input commits the rename
    When I rename UUID "entity-b" in the detail panel to "Neon Blur Commit" and click elsewhere
    Then UUID "entity-b" has exact rendered, panel, and Y.js title "Neon Blur Commit"

  Scenario: Escape reverts a detail-panel rename and closes the panel
    When I rename UUID "entity-b" in the detail panel to "Neon Escape Discard" and press Escape
    Then UUID "entity-b" keeps exact Y.js title "The Neon Collective" and the panel is closed

  Scenario: Renaming on the canvas updates the open detail panel
    When I open UUID "entity-a" and rename it on the canvas to "Luna Canvas To Panel"
    Then UUID "entity-a" has exact rendered, panel, and Y.js title "Luna Canvas To Panel"

  Scenario: Renaming in the detail panel updates the canvas card
    When I rename UUID "entity-b" in the detail panel to "Neon Panel To Canvas" and press Enter
    Then UUID "entity-b" has exact rendered, panel, and Y.js title "Neon Panel To Canvas"
