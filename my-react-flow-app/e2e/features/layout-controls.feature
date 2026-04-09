@layout-controls @ui
Feature: Layout controls

  As a collaborator
  I want predictable layout actions for a new or messy graph
  So that the graph is organized without choosing from multiple layout modes

  Background:
    Given auth storage is cleared for the test browser

  @layout-cleanup @smoke
  Scenario: Clean-up layout action is available as a single fcose button
    Given the user is logged in as "Alice" for team "layout-controls"
    Then the clean-up layout button should be visible
    And the clean-up layout button should contain text "Clean-up layout"

  @layout-seeded
  Scenario: Newly seeded workspace performs an initial fcose clean-up layout
    Given "Alice" is viewing team "fresh-layout" knowledge graph
    Then the graph layout should eventually stabilize for "Alice"
