@auth @serial
Feature: Knowledgebase workspace authorization

  The authenticated account selects an eligible knowledgebase context. The
  resulting KB token is used directly for the canonical KB collaboration room;
  there is no second display-name, team-slug, or schema login.

  Background:
    Given the users registry has been reset to the bootstrap admin
    And a registered user "alice@example.com" named "Alice" with password "alice-pass-123"

  @smoke @critical
  Scenario: An eligible account enters the canonical knowledgebase workspace
    Given the bootstrap admin is signed in
    And a knowledgebase named "Music" with schema "music" exists
    And a team named "Curators" exists
    And "alice@example.com" belongs to the team "Curators"
    And the team "Curators" has been assigned to the knowledgebase "Music"
    When "alice@example.com" signs in and opens their only knowledgebase
    Then the canonical knowledgebase URL should be "/music/editor"
    And the legacy display-name and schema screen should not be available
    And the Y.js provider should connect to room "kb-music"

  @critical
  Scenario: The historical team workspace route is rejected before KB entry
    Given auth storage is cleared for the test browser
    And the account is signed in as the bootstrap admin
    And a knowledgebase named "Music" with schema "music" exists
    And a knowledgebase named "Cuisine" with schema "culinary" exists
    When the user opens the legacy team workspace URL "/team/music"
    Then the canonical root chooser URL should be "/"
    And the knowledgebase chooser should be visible
    And the legacy display-name and schema screen should not be available
    And no Y.js provider or document should exist
