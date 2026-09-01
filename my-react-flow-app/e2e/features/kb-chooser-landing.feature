@auth @knowledgebases @serial
Feature: Team-grouped knowledgebase chooser landing screen

  After signing in, the user should no longer be asked to type a display name,
  a knowledgebase name and a schema. Instead the landing screen lists the
  knowledgebases they can access so they can pick one. Creating a new
  knowledgebase is one option in that list, and only then is the user asked to
  choose a schema. The display name is dropped in favour of the signed-in
  username.

  # Issue #82: a real email/password login (Stage 1) gates the app. The
  # Background signs in first, then the KB chooser (the new landing screen) is
  # the first thing the user sees.

  Background:
    Given the users registry is reset to the bootstrap admin

  # AC: kbc-1  No display-name / KB-name / schema form on the landing screen
  @smoke
  Scenario: The landing screen shows the knowledgebase chooser, not the old form
    Given a knowledgebase named "Music" with schema "music" exists
    And auth storage is cleared for the test browser
    And the account is signed in as the bootstrap admin
    And a knowledgebase named "Cuisine" with schema "culinary" exists
    When the user opens the root screen
    Then the combined team and knowledgebase chooser should be visible
    And the old team-entry form should not be visible

  # AC: kbc-2  Accessible knowledgebases are grouped by the team used to enter
  Scenario: The user sees the expected team groups and knowledgebase options
    Given a registered user "alice@example.com" named "Alice" with password "alice-pass-123"
    And a knowledgebase named "Music" with schema "music" exists
    And a knowledgebase named "Cuisine" with schema "culinary" exists
    And a team named "Curators" exists
    And a team named "Chefs" exists
    And "alice@example.com" belongs to the team "Curators"
    And "alice@example.com" belongs to the team "Chefs"
    And the team "Curators" has been assigned to the knowledgebase "Music"
    And the team "Chefs" has been assigned to the knowledgebase "Cuisine"
    And auth storage is cleared for the test browser
    And the account is signed in as "alice@example.com" with password "alice-pass-123"
    When the user opens the root screen
    Then the combined team and knowledgebase chooser should be visible
    And chooser group "Curators" should offer knowledgebase option "Music"
    And chooser group "Chefs" should offer knowledgebase option "Cuisine"

  # AC: kbc-3  Creating a new KB is an option, and only then is a schema asked
  Scenario: Creating a new knowledgebase asks for a schema only after choosing create
    Given auth storage is cleared for the test browser
    And the account is signed in as the bootstrap admin
    When the user opens the root screen
    Then the combined team and knowledgebase chooser should be visible
    And no schema selector should be visible yet
    When they choose to create a new knowledgebase
    Then a schema selector should be visible
    When they create a knowledgebase named "Cuisine" with schema "culinary"
    Then chooser group "Administrator access" should offer knowledgebase option "Cuisine"
