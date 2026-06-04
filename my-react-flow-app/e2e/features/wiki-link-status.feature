@rich-text @wiki-link @link-status
Feature: Broken and orphaned wiki link detection (§9)

  As a user of the knowledge graph
  I want wiki links that no longer resolve or lack a relation to be flagged
  So that I can repair them

  Background:
    Given I have opened an empty wiki editor for node "Luna Rivers"

  @smoke
  Scenario: A wiki link to a non-existent concept is marked broken
    When I type "See [[No Such Concept Exists]] today" into the wiki editor by keystrokes
    Then the wiki link for "No Such Concept Exists" should be marked "broken"

  Scenario: A wiki link to an existing but unrelated concept is marked orphaned
    When I type "See [[Max Thunder]] today" into the wiki editor by keystrokes
    Then the wiki link for "Max Thunder" should be marked "orphaned"

  Scenario: Recreating the relation makes an orphaned link healthy again
    When I type "See [[Max Thunder]] today" into the wiki editor by keystrokes
    And the wiki link for "Max Thunder" should be marked "orphaned"
    And I place the caret inside the wiki link "Max Thunder"
    And I click the link-edit "recreate" action
    Then the wiki link for "Max Thunder" should be marked "healthy"
