@auth @knowledgebases @serial
Feature: Knowledgebases and team assignment (issue #44 / story 036)

  A knowledgebase (KB) is the top-level container — its own TypeDB graph DB and
  Y.js room. Global teams (issue #43) are assigned to knowledgebases, and a user
  enters a KB as one of their assigned teams. Admins create, rename and delete
  knowledgebases. These scenarios drive the backend registry + API directly (no
  UI), matching the test-first BDD-E2E convention; they run @serial because they
  share the single global registry database (reset in the Background).

  Background:
    Given the users registry has been reset to the bootstrap admin
    And a registered user "alice@example.com" named "Alice" with password "alice-pass-123"

  # AC: 44-1  An admin can create a knowledgebase (with a backing graph DB)
  Scenario: An admin creates a knowledgebase
    Given the bootstrap admin is signed in
    When the admin creates a knowledgebase named "Music" with schema "music"
    Then the knowledgebase "Music" exists in the registry
    And the knowledgebase "Music" has a backing graph database

  # AC: 44-1  An admin can rename a knowledgebase
  Scenario: An admin renames a knowledgebase
    Given the bootstrap admin is signed in
    And a knowledgebase named "Music" with schema "music" exists
    When the admin renames the knowledgebase "Music" to "Music Library"
    Then the knowledgebase "Music Library" exists in the registry
    And the knowledgebase "Music" does not exist in the registry

  # AC: 44-1  An admin can delete a knowledgebase
  Scenario: An admin deletes a knowledgebase
    Given the bootstrap admin is signed in
    And a knowledgebase named "Scratch" with schema "music" exists
    When the admin deletes the knowledgebase "Scratch"
    Then the knowledgebase "Scratch" does not exist in the registry

  # AC: 44-1  Knowledgebase administration requires admin rights
  Scenario: A non-admin user cannot create a knowledgebase
    Given "alice@example.com" is signed in
    When "alice@example.com" attempts to create a knowledgebase named "Rogue" with schema "music"
    Then knowledgebase creation is forbidden
    And the knowledgebase "Rogue" does not exist in the registry

  # AC: 44-2  An admin assigns a team to a knowledgebase
  Scenario: An admin assigns a team to a knowledgebase
    Given the bootstrap admin is signed in
    And a knowledgebase named "Music" with schema "music" exists
    And a team named "Curators" exists
    When the admin assigns the team "Curators" to the knowledgebase "Music"
    Then the team "Curators" is assigned to the knowledgebase "Music"

  # AC: 44-2  An admin unassigns a team from a knowledgebase
  Scenario: An admin unassigns a team from a knowledgebase
    Given the bootstrap admin is signed in
    And a knowledgebase named "Music" with schema "music" exists
    And a team named "Curators" exists
    And the team "Curators" has been assigned to the knowledgebase "Music"
    When the admin unassigns the team "Curators" from the knowledgebase "Music"
    Then the team "Curators" is not assigned to the knowledgebase "Music"

  # AC: 44-5  A user sees exactly the knowledgebases they can access
  Scenario: A user sees only knowledgebases with an assigned team they belong to
    Given the bootstrap admin is signed in
    And a knowledgebase named "Music" with schema "music" exists
    And a knowledgebase named "Cuisine" with schema "culinary" exists
    And a team named "Curators" exists
    And "alice@example.com" belongs to the team "Curators"
    And the team "Curators" has been assigned to the knowledgebase "Music"
    When "alice@example.com" lists the knowledgebases they can access
    Then the accessible knowledgebases include "Music"
    And the accessible knowledgebases do not include "Cuisine"

  # AC: 44-3 (setup)  A user lists their eligible teams for a knowledgebase
  Scenario: A user's eligible teams for a knowledgebase are those assigned and containing them
    Given the bootstrap admin is signed in
    And a knowledgebase named "Music" with schema "music" exists
    And a team named "Curators" exists
    And a team named "Editors" exists
    And "alice@example.com" belongs to the team "Curators"
    And "alice@example.com" belongs to the team "Editors"
    And the team "Curators" has been assigned to the knowledgebase "Music"
    When "alice@example.com" lists their eligible teams for the knowledgebase "Music"
    Then the eligible teams include "Curators"
    And the eligible teams do not include "Editors"

  # AC: 44-3  A user enters a knowledgebase as one of their assigned teams
  Scenario: A user enters a knowledgebase as an assigned team
    Given the bootstrap admin is signed in
    And a knowledgebase named "Music" with schema "music" exists
    And a team named "Curators" exists
    And "alice@example.com" belongs to the team "Curators"
    And the team "Curators" has been assigned to the knowledgebase "Music"
    When "alice@example.com" enters the knowledgebase "Music" as the team "Curators"
    Then a knowledgebase entry token is issued for "Music" as "Curators"
    And "alice@example.com" can read the graph of the knowledgebase "Music"

  # AC: 44-3/44-4  The UI uses the KB token and the kb-* collaboration room
  Scenario: A user enters a knowledgebase through the UI and connects to its KB room
    Given the bootstrap admin is signed in
    And a knowledgebase named "Music" with schema "music" exists
    And a team named "Curators" exists
    And "alice@example.com" belongs to the team "Curators"
    And the team "Curators" has been assigned to the knowledgebase "Music"
    When "alice@example.com" opens the knowledgebase "Music" through the UI
    Then the browser is on the opened knowledgebase graph route
    And the browser is connected to the opened knowledgebase room

  # AC: 44-4  KB access is backend-enforced (no eligible team → denied)
  Scenario: A user with no eligible team cannot enter a knowledgebase
    Given the bootstrap admin is signed in
    And a knowledgebase named "Music" with schema "music" exists
    And a team named "Curators" exists
    And the team "Curators" has been assigned to the knowledgebase "Music"
    When "alice@example.com" attempts to enter the knowledgebase "Music" as the team "Curators"
    Then knowledgebase entry is forbidden
    And "alice@example.com" is denied reading the graph of the knowledgebase "Music"

  # AC: 44-4  The KB graph API rejects an unauthenticated request outright
  Scenario: The knowledgebase graph API requires authentication
    Given the bootstrap admin is signed in
    And a knowledgebase named "Music" with schema "music" exists
    When an unauthenticated client reads the graph of the knowledgebase "Music"
    Then the knowledgebase graph read is unauthorized

  # AC: 44-4  Legacy team entry cannot be used as a backdoor into a KB DB
  Scenario: Legacy team login cannot enter a knowledgebase slug
    Given the bootstrap admin is signed in
    And a knowledgebase named "Music" with schema "music" exists
    When "alice@example.com" attempts legacy team login for "Music" with schema "music"
    Then legacy team login is forbidden

  # AC: 44-4  The selected team in a KB room token is rechecked on verify
  Scenario: A KB room token is rejected after its selected team is unassigned
    Given the bootstrap admin is signed in
    And a knowledgebase named "Music" with schema "music" exists
    And a team named "Curators" exists
    And "alice@example.com" belongs to the team "Curators"
    And the team "Curators" has been assigned to the knowledgebase "Music"
    And a previous knowledgebase entry token exists for "alice@example.com" in "Music" as "Curators"
    When the admin unassigns the team "Curators" from the knowledgebase "Music"
    Then the previous knowledgebase room token for "Music" is rejected

  # AC: 44-10  A global admin may enter any knowledgebase (admin override)
  Scenario: An admin enters a knowledgebase without belonging to an assigned team
    Given the bootstrap admin is signed in
    And a knowledgebase named "Music" with schema "music" exists
    When the admin enters the knowledgebase "Music" as an admin context
    Then a knowledgebase entry token is issued for the admin in "Music"
    And the admin can read the graph of the knowledgebase "Music"

  # AC: 44-7  Deleting a knowledgebase cleans up its backing graph database
  Scenario: Deleting a knowledgebase drops its backing graph database
    Given the bootstrap admin is signed in
    And a knowledgebase named "Scratch" with schema "music" exists
    And the knowledgebase "Scratch" has a backing graph database
    When the admin deletes the knowledgebase "Scratch"
    Then the knowledgebase "Scratch" does not exist in the registry
    And the backing graph database of the deleted knowledgebase "Scratch" is gone

  # AC: 44-9  Migration converts a legacy team-as-container into a knowledgebase
  Scenario: Migrating the legacy team model creates knowledgebases with teams and assignments
    Given the bootstrap admin is signed in
    And a legacy team container "legacyband" with schema "music" exists
    When the legacy team model is migrated
    Then the knowledgebase "legacyband" exists in the registry
    And a team assigned to the knowledgebase "legacyband" exists
    And "alice@example.com" can access the knowledgebase "legacyband"
