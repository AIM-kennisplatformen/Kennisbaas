@component @teams @a11y
Feature: The Teams panel works from the keyboard

  The team list is a single stop in the tab order that arrow keys move
  through, like the drawer's own tabs. Every form in the panel submits on
  Enter, and its button can always be reached: an incomplete form says what is
  missing instead of hiding its button behind a disabled state.

  Scenario: Tab enters the team list once, on the open team
    Then Tab moves from New team to the open team and from there straight to the team's first action

  Scenario: Arrow keys, Home and End move through the teams
    Then arrow keys select the next and previous team, and Home and End jump to the first and last

  Scenario: A late answer for the previous team never replaces the open team's members
    Then after arrowing past a slow-loading team, the member list belongs to the team now open

  Scenario: Enter in the invite field sends the invitation
    Then typing an address and pressing Enter invites it and clears the field

  Scenario: An empty invitation says what is missing
    Then the Invite button can be reached with Tab, and using it with no address explains why nothing was sent

  Scenario: Enter in the team name field renames the team
    Then editing the name and pressing Enter renames the open team

  Scenario: Adding a member without choosing one says what is missing
    Then the Add button can be reached with Tab, and using it with no user chosen explains why nothing was added

  Scenario: Creating a team without a name says what is missing
    Then the Create team button can be reached with Tab, and using it with no name explains why nothing was created
