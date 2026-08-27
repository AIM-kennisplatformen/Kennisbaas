@wiki @rich-text
Feature: Unmentioned relations ("Overige relaties") + click-to-insert

  As a wiki editor user
  I want to see relations of the current concept that are not yet linked in its text
  So that I can quickly insert those links or navigate to the related concept

  Background:
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph has loaded
    And I click on the node titled "Luna Rivers"
    And the detail panel should be visible
    And the wiki editor is ready

  Scenario: An edge with no matching wiki link appears as an unmentioned relation
    Given an unmentioned relation from "Luna Rivers" to a new concept "Unmentioned Alpha" exists in the shared graph document
    Then the unmentioned relations list should be visible
    And the unmentioned relations list should contain "Unmentioned Alpha"

  Scenario: Inserting an unmentioned relation adds the link and removes the item
    Given an unmentioned relation from "Luna Rivers" to a new concept "Unmentioned Beta" exists in the shared graph document
    And the unmentioned relations list should contain "Unmentioned Beta"
    When I place the caret at the end of the wiki editor
    And I open the unmentioned relation "Unmentioned Beta"
    And I choose Insert in text in the unmentioned relation menu
    Then a wiki link for the concept titled "Unmentioned Beta" should appear in the editor
    And the wiki editor is ready
    And the unmentioned relations list should not contain "Unmentioned Beta"

  Scenario: Navigating from an unmentioned relation opens the related concept
    Given an unmentioned relation from "Luna Rivers" to a new concept "Unmentioned Gamma" exists in the shared graph document
    And the unmentioned relations list should contain "Unmentioned Gamma"
    When I open the unmentioned relation "Unmentioned Gamma"
    And I choose Go to the related concept in the unmentioned relation menu
    Then the detail panel should show "Unmentioned Gamma"
    And the URL should reference the node titled "Unmentioned Gamma"

  Scenario: A concept already linked in the text is not listed as unmentioned
    Given an unmentioned relation from "Luna Rivers" to a new concept "Unmentioned Delta" exists in the shared graph document
    And the unmentioned relations list should contain "Unmentioned Delta"
    When I place the caret at the end of the wiki editor
    And I open the unmentioned relation "Unmentioned Delta"
    And I choose Insert in text in the unmentioned relation menu
    Then a wiki link for the concept titled "Unmentioned Delta" should appear in the editor
    And the wiki editor is ready
    And the unmentioned relations list should not contain "Unmentioned Delta"
