@rich-text @wiki-link @unmentioned
Feature: Unmentioned relations list ("Overige relaties", §10)

  As a user editing a concept's wiki
  I want to see the concept's graph relations that are not yet linked in the text
  So that I can quickly insert them as wiki links

  Background:
    Given I have opened an empty wiki editor for node "Luna Rivers"

  @smoke
  Scenario: The wiki lists the concept's relations not yet linked in the text
    Then the unmentioned relations list should be visible
    And the unmentioned relations list should have at least 1 relation

  Scenario: Inserting an unmentioned relation links it and removes it from the list
    When I insert the first unmentioned relation into the wiki text
    Then that concept should now be a wiki link in the wiki editor
    And that concept should no longer appear in the unmentioned relations list
