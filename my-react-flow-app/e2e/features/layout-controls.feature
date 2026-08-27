@layout-controls @ui
Feature: Layout controls

  As a collaborator
  I want predictable layout actions for a new or messy graph
  So that the graph is organized without choosing from multiple layout modes

  @layout-cleanup @smoke
  Scenario: Clean-up layout action is available as a single fcose button
    Given I am authenticated and authorized for a unique music knowledgebase
    Then the clean-up layout button should be visible
    And the clean-up layout button should contain text "Clean-up layout"

  @layout-seeded
  Scenario: Newly seeded knowledgebase performs an initial fcose clean-up layout
    Given "Alice" is viewing a newly seeded music knowledgebase
    Then the graph layout should eventually stabilize for "Alice"
