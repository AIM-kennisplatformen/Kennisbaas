@component @teams @a11y
Feature: The Teams panel can be read and operated without seeing the layout

  Keyboard and screen-reader users must be able to tell which team is open,
  whom a row action affects, and where focus is. Dialogs opened from the panel
  sit on the same warm paper as the panel instead of on bright white.

  Scenario: The open team is announced as the current one
    Then only the selected team row is marked as current, and the mark follows a new selection

  Scenario: Member actions name the member they act on
    Then each member's Make owner and Remove buttons carry that member's name

  Scenario: Revoking an invitation names the invited address
    Then the Revoke button of a pending invitation carries its email address

  Scenario: The panel title is not repeated inside the panel
    Then the drawer shows exactly one heading named "Teams"

  Scenario: Keyboard focus on a team row is visible against the paper
    Then a keyboard-focused team row draws a focus ring of at least 3:1 against its background

  Scenario: Dialogs opened from the panel sit on warm paper
    Then the create-team dialog surface is warm paper, not white
