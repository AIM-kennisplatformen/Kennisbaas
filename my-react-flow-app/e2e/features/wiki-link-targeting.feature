@rich-text @wiki-link @wiki-link-targeting
Feature: Wiki link UUID targeting (WikiLinkNode v2)

  As the knowledge graph
  I want wiki links to resolve to a concept's stable UUID, not just its title
  So that links survive renames and can be classified as healthy or broken

  Background:
    Given I have opened an empty wiki editor for node "Luna Rivers"

  @smoke
  Scenario: Typing [[Concept]] creates a wiki link element
    When I type "See [[Max Thunder]] now" into the wiki editor by keystrokes
    Then a wiki link for "Max Thunder" should appear in the wiki editor

  Scenario: A wiki link to an existing concept resolves to that concept's UUID
    When I type "See [[Max Thunder]] now" into the wiki editor by keystrokes
    Then the wiki link for "Max Thunder" should carry the UUID of entity "Max Thunder"

  Scenario: A wiki link to a non-existent concept carries no UUID
    When I type "See [[Totally Unknown Concept]] now" into the wiki editor by keystrokes
    Then a wiki link for "Totally Unknown Concept" should appear in the wiki editor
    And the wiki link for "Totally Unknown Concept" should carry no UUID
