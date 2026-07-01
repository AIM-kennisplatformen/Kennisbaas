@auth @teams @teams-ui @serial
Feature: Teams management UI (issue #43)

  The teams screen lets a signed-in user create teams, invite collaborators and
  manage the teams they own. These scenarios drive the actual UI (the screen at
  /teams) on top of the same registry-backed API the API scenarios cover.

  Background:
    Given the users registry has been reset to the bootstrap admin
    And a registered user "carol@example.com" named "Carol" with password "carol-pass-123"
    And the team browser auth storage is cleared

  # AC-1: Self-service team creation via the UI
  Scenario: A user creates a team from the teams screen and becomes its owner
    Given "carol@example.com" signs in through the UI
    When she opens the teams screen
    And she creates a team named "Design" through the UI
    Then the teams list should include "Design"
    And the team detail should show "Design"
    And the team detail should list herself as an owner

  # AC-2: Admin manages teams from the UI
  Scenario: An admin renames and deletes a team from the UI
    Given the bootstrap admin signs in through the UI
    When the admin opens the teams screen
    And the admin creates a team named "Sales" through the UI
    And the admin renames the selected team to "Revenue" through the UI
    Then the teams list should include "Revenue"
    When the admin deletes the selected team through the UI
    Then the teams list should not include "Revenue"

  # AC-4 + AC-6: Invite then revoke from the UI
  Scenario: An owner invites and then revokes an invitation from the UI
    Given "carol@example.com" signs in through the UI
    And "carol@example.com" owns a team named "Design"
    When she opens the teams screen
    And she selects the team "Design" in the UI
    And she invites "dan@example.com" to the selected team through the UI
    Then the invitations list should show "dan@example.com" as pending
    When she revokes the invitation for "dan@example.com" through the UI
    Then the invitations list should not show "dan@example.com"
