@auth @teams @serial
Feature: Teams, membership and invitations (issue #43)

  Teams are global registry objects. Any user can create a team and becomes its
  owner; teams may have multiple owners. Membership is granted via invitations
  that stay pending until accepted, and may target an email with no account yet.
  Global admins can manage and repair any team. These scenarios drive the
  backend registry + API directly (no UI), as the primary verification for #43.

  Background:
    Given the users registry has been reset to the bootstrap admin
    And a registered user "alice@example.com" named "Alice" with password "alice-pass-123"
    And a registered user "bob@example.com" named "Bob" with password "bob-pass-12345"

  # AC-1: Self-service team creation (creator becomes owner)
  Scenario: A logged-in user creates a team and becomes its owner
    Given "alice@example.com" is signed in
    When "alice@example.com" creates a team named "Research"
    Then the team "Research" exists in the registry
    And "alice@example.com" is an owner of "Research"

  # AC-2: Admin can create/rename/delete teams
  Scenario: An admin can create, rename and delete a team
    Given the bootstrap admin is signed in
    When the admin creates a team named "Ops"
    Then the team "Ops" exists in the registry
    When the admin renames "Ops" to "Operations"
    Then the team "Operations" exists in the registry
    When the admin deletes "Operations"
    Then the team "Operations" does not exist in the registry

  # AC-3: View team membership
  Scenario: Viewing a team shows its members and which are owners
    Given "alice@example.com" is signed in
    And "alice@example.com" owns a team named "Research"
    And "bob@example.com" has been added to "Research"
    When "alice@example.com" views the members of "Research"
    Then the exact membership API response returned to "alice@example.com" includes "alice@example.com" as an owner
    And that same membership API response includes "bob@example.com" as a non-owner

  # AC-4: Invite a user to a team I own or belong to (pending invite)
  Scenario: An owner invites another user, creating a pending invitation
    Given "alice@example.com" is signed in
    And "alice@example.com" owns a team named "Research"
    When "alice@example.com" invites "bob@example.com" to "Research"
    Then a pending invitation to "Research" exists for "bob@example.com"
    And "bob@example.com" is not a member of "Research"

  # AC-4: Regular members can invite too (not just owners)
  Scenario: A non-owner member can invite another user
    Given "alice@example.com" is signed in
    And "alice@example.com" owns a team named "Research"
    And "bob@example.com" has been added to "Research"
    And a registered user "carol@example.com" named "Carol" with password "carol-pass-123"
    And "bob@example.com" is signed in
    When "bob@example.com" invites "carol@example.com" to "Research"
    Then a pending invitation to "Research" exists for "carol@example.com"

  # AC-5: Invite an email with no account yet
  Scenario: Inviting an email with no account, who becomes a member on acceptance
    Given "alice@example.com" is signed in
    And "alice@example.com" owns a team named "Research"
    When "alice@example.com" invites "newperson@example.com" to "Research"
    Then a pending invitation to "Research" exists for "newperson@example.com"
    And no account exists for "newperson@example.com"
    When "newperson@example.com" accepts the invitation with password "brand-new-pass-1"
    Then an account exists for "newperson@example.com"
    And "newperson@example.com" is a member of "Research"
    And "newperson@example.com" can log in with password "brand-new-pass-1"

  # AC-6: Accept makes a member
  Scenario: Accepting a pending invitation creates membership
    Given "alice@example.com" is signed in
    And "alice@example.com" owns a team named "Research"
    And "alice@example.com" has invited "bob@example.com" to "Research"
    When "bob@example.com" accepts the invitation with password "bob-pass-12345"
    Then "bob@example.com" is a member of "Research"

  # AC-6: Decline leaves no membership and is no longer actionable
  Scenario: Declining a pending invitation creates no membership
    Given "alice@example.com" is signed in
    And "alice@example.com" owns a team named "Research"
    And "alice@example.com" has invited "bob@example.com" to "Research"
    When "bob@example.com" declines the invitation
    Then "bob@example.com" is not a member of "Research"
    And the invitation can no longer be accepted

  # AC-6: Revoke leaves no membership and is no longer actionable
  Scenario: Revoking a pending invitation creates no membership
    Given "alice@example.com" is signed in
    And "alice@example.com" owns a team named "Research"
    And "alice@example.com" has invited "bob@example.com" to "Research"
    When "alice@example.com" revokes the invitation for "bob@example.com" to "Research"
    Then "bob@example.com" is not a member of "Research"
    And the invitation can no longer be accepted

  # AC-6: Expire leaves no membership and is no longer actionable
  Scenario: Expiring a pending invitation creates no account or membership
    Given "alice@example.com" is signed in
    And "alice@example.com" owns a team named "Research"
    And "alice@example.com" has invited "newperson@example.com" to "Research"
    When the invitation expires
    Then "newperson@example.com" is not a member of "Research"
    And the invitation can no longer be accepted
    And no account exists for "newperson@example.com"

  # AC-7: Cannot invite to a team you don't belong to
  Scenario: A non-member, non-admin cannot invite to a team
    Given "alice@example.com" is signed in
    And "alice@example.com" owns a team named "Marketing"
    And "bob@example.com" is signed in
    When "bob@example.com" attempts to invite "newperson@example.com" to "Marketing"
    Then the action is not permitted

  # AC-8: Multiple owners and ownership transfer
  Scenario: An owner can promote a member to owner, allowing multiple owners
    Given "alice@example.com" is signed in
    And "alice@example.com" owns a team named "Research"
    And "bob@example.com" has been added to "Research"
    When "alice@example.com" makes "bob@example.com" an owner of "Research"
    Then "alice@example.com" is an owner of "Research"
    And "bob@example.com" is an owner of "Research"

  # AC-9: Owner can delete their own team
  Scenario: An owner can delete a team they own
    Given "alice@example.com" is signed in
    And "alice@example.com" owns a team named "Research"
    And "bob@example.com" has been added to "Research"
    When "alice@example.com" deletes "Research"
    Then the team "Research" does not exist in the registry
    And "bob@example.com" is not a member of "Research"

  # AC-10: Admin manages any membership and can repair ownership
  Scenario: An admin adds, removes and reassigns ownership on any team
    Given "alice@example.com" is signed in
    And "alice@example.com" owns a team named "Research"
    And the bootstrap admin is signed in
    When the admin adds "bob@example.com" to "Research"
    Then "bob@example.com" is a member of "Research"
    When the admin makes "bob@example.com" an owner of "Research"
    Then "bob@example.com" is an owner of "Research"
    When the admin removes "alice@example.com" from "Research"
    Then "alice@example.com" is not a member of "Research"

  # AC-10: Admin can repair an ownerless team
  Scenario: An admin repairs ownership on an ownerless team
    Given "alice@example.com" is signed in
    And "alice@example.com" owns a team named "Research"
    And "bob@example.com" has been added to "Research"
    And the bootstrap admin is signed in
    When the admin makes "alice@example.com" a non-owner of "Research"
    Then "Research" has no owners
    When the admin makes "bob@example.com" an owner of "Research"
    Then "bob@example.com" is an owner of "Research"
