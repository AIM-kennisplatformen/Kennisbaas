@auth @knowledgebases @serial
Feature: Canonical knowledgebase browser entry

  Background:
    Given the users registry has been reset to the bootstrap admin
    And a registered user "alice@example.com" named "Alice" with password "alice-pass-123"

  @critical @ui
  Scenario: A member enters the canonical knowledgebase room without legacy onboarding
    Given the bootstrap admin is signed in
    And a knowledgebase named "Music" with schema "music" exists
    And a team named "Curators" exists
    And "alice@example.com" belongs to the team "Curators"
    And the team "Curators" has been assigned to the knowledgebase "Music"
    When "alice@example.com" signs in and opens their only knowledgebase
    Then the canonical knowledgebase URL should be "/music/editor"
    And the legacy display-name and schema screen should not be available
    And the Y.js provider should connect to room "kb-music"
