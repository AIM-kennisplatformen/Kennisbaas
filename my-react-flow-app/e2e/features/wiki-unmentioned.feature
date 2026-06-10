@wiki @rich-text @phase7
Feature: Unmentioned relations ("Overige relaties") + click-to-insert

  As a wiki editor user
  I want to see relations of the current concept that are not yet linked in its text
  So that I can quickly insert those links or navigate to the related concept

  Background:
    Given I am on the knowledge graph
    And the graph has loaded
    And I click on the node titled "Luna Rivers"
    And the detail panel should be visible
    And the wiki editor is ready

  Scenario: An edge with no matching wiki link appears as an unmentioned relation
    When I add a graph relation from "Luna Rivers" to a new concept "Phase7 Unmentioned A"
    Then the unmentioned relations list should be visible
    And the unmentioned relations list should contain "Phase7 Unmentioned A"

  Scenario: Inserting an unmentioned relation adds the link and removes the item
    When I add a graph relation from "Luna Rivers" to a new concept "Phase7 Unmentioned B"
    And the unmentioned relations list should contain "Phase7 Unmentioned B"
    And I place the caret at the end of the wiki editor
    And I open the unmentioned relation "Phase7 Unmentioned B"
    And I choose Insert in text in the unmentioned relation menu
    Then a wiki link for the concept titled "Phase7 Unmentioned B" should appear in the editor
    And the unmentioned relations list should not contain "Phase7 Unmentioned B"

  Scenario: A concept already linked in the text is not listed as unmentioned
    When I add a graph relation from "Luna Rivers" to a new concept "Phase7 Unmentioned C"
    And the unmentioned relations list should contain "Phase7 Unmentioned C"
    And I place the caret at the end of the wiki editor
    And I open the unmentioned relation "Phase7 Unmentioned C"
    And I choose Insert in text in the unmentioned relation menu
    Then the unmentioned relations list should not contain "Phase7 Unmentioned C"
