@wiki @component
Feature: Unmentioned graph relations in wiki text

  Scenario: An edge with no matching wiki link appears as an unmentioned relation
    Given an isolated wiki with a related concept not mentioned in its text
    Then the unmentioned relation "The Neon Collective" is listed

  Scenario: Inserting an unmentioned relation adds the link and removes the item
    Given an isolated wiki with a related concept not mentioned in its text
    When I insert the unmentioned relation "The Neon Collective" through its visible menu
    Then a UUID-bound wiki link to "The Neon Collective" is present
    And the unmentioned relation "The Neon Collective" is no longer listed

  Scenario: Navigating from an unmentioned relation opens the related concept
    Given an isolated wiki with a related concept not mentioned in its text
    When I open the unmentioned relation "The Neon Collective" through its visible menu
    Then navigation targets UUID "entity-b"

  Scenario: A concept already linked in the text is not listed as unmentioned
    Given an isolated wiki with a genuinely pre-existing UUID-bound link to "The Neon Collective"
    Then the unmentioned relation "The Neon Collective" is not listed
