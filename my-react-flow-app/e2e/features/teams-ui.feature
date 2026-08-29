@auth @teams @teams-ui @serial
Feature: Teams management drawer (issue #43)

  The route-backed Teams drawer lets a signed-in user create teams, invite
  collaborators and manage owned teams without replacing the underlying page.
  The historical /teams route remains only as a compatibility redirect.

  Background:
    Given the users registry has been reset to the bootstrap admin
    And a registered user "carol@example.com" named "Carol" with password "carol-pass-123"
    And the team browser auth storage is cleared

  # AC-1: Self-service team creation via the UI
  Scenario: A user creates a team from the Teams drawer and becomes its owner
    Given "carol@example.com" signs in through the UI
    When she opens Teams management from the root account controls
    Then the Teams management drawer should be visible
    And the canonical management URL should be "/?panel=teams"
    When she creates a team named "Design" through the UI
    Then the teams list should include "Design"
    And the team detail should show "Design"
    And the "You" member row should contain the "Owner" role

  Scenario: The Teams drawer fits its content and animates both ways
    Given the bootstrap admin signs in through the UI
    When the admin opens the compatibility teams route
    Then the Teams management drawer should contain its page content
    And the Teams management drawer should finish its entrance animation
    When the admin closes the Teams management drawer
    Then the Teams management drawer should start its exit animation
    And the Teams management drawer should be removed after its exit animation

  # AC-2: Admin manages teams from the UI
  Scenario: The compatibility Teams route opens the canonical drawer
    Given the bootstrap admin signs in through the UI
    When the admin opens the compatibility teams route
    Then the Teams management drawer should be visible
    And the canonical management URL should be "/?panel=teams"
    When the admin creates a team named "Sales" through the UI
    And the admin renames the selected team to "Revenue" through the UI
    Then the teams list should include "Revenue"
    When the admin deletes the selected team through the UI
    Then the teams list should not include "Revenue"

  # AC-4 + AC-6: Invite then revoke from the UI
  Scenario: An owner invites and then revokes an invitation from the UI
    Given "carol@example.com" signs in through the UI
    And "carol@example.com" owns a team named "Design"
    When she opens Teams management from the root account controls
    And she selects the team "Design" in the UI
    Then the canonical Teams URL should encode selected team "Design"
    When she reloads the Teams management drawer
    Then the selected team detail should still show "Design"
    When she invites "dan@example.com" to the selected team through the UI
    Then the invitations list should show "dan@example.com" as pending
    When she revokes the invitation for "dan@example.com" through the UI
    Then the invitations list should not show "dan@example.com"
