@component @teams
Feature: Team management protects owners and members from irreversible mistakes

  Renaming acts on the team the panel is showing, the last owner cannot strand
  their own team, and removing a member is a decision the user confirms.

  Scenario: The rename field carries the selected team even when the selection arrives from the URL
    Then a team selected by the URL shows its own name in the rename field

  Scenario: Switching teams moves the rename field to the newly selected team
    Then selecting a second team replaces the rename field with that team's name

  Scenario: Renaming submits the name of the team currently on screen
    Then renaming the URL-selected team submits that team's identifier and its edited name

  Scenario: The last owner cannot demote themselves
    Then a sole owner is offered no control that would leave the team without an owner

  Scenario: An owner with a co-owner can still step down
    Then a co-owned team offers the signed-in owner a demotion control

  Scenario: Removing a member requires confirmation and names the person
    Then removing a member asks for confirmation naming that member before any request

  Scenario: Cancelling the removal confirmation leaves the member in place
    Then dismissing the removal confirmation sends no request and keeps the member listed
