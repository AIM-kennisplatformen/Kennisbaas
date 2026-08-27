@auth @password-reset-ui @email @serial
Feature: Forgot-password and invite browser UI

  As a user who forgot their password or was invited
  I want browser screens to reset or set my password from emailed links
  So that I can regain or activate access without developer tools

  # The users registry is the single global TypeDB database, so these scenarios
  # share backend state and run serially. The backend routes outbound email
  # through MailPit (EMAIL_BACKEND=smtp); the reset/invite link is read from
  # MailPit's REST API and opened in the browser like a real user would.

  Background:
    Given the users registry is reset to the bootstrap admin
    And a registered user "member@example.com" with password "Sup3rSecret!" and name "Mona Member" exists
    And auth storage is cleared for the test browser
    And the mailbox is empty

  Scenario: A user resets their password from the login screen
    When the user opens the login page
    And they follow the forgot-password link
    And they request a reset for "member@example.com"
    Then the forgot-password confirmation is shown
    When they open the emailed "reset" link for "member@example.com"
    And they submit a new password "BrandN3wPass!"
    Then the set-password success message is shown
    When the user opens the login page
    And they submit the login form with email "member@example.com" and password "BrandN3wPass!"
    Then the login dialog should not be visible
    And local storage should contain a user auth token

  Scenario: An invited user activates their account from the invite link
    When an admin invites a user "invitee@example.com" with name "Inv Itee"
    And they open the emailed "invite" link for "invitee@example.com"
    And they submit a new password "Welcome123!"
    Then the set-password success message is shown
    When the user opens the login page
    And they submit the login form with email "invitee@example.com" and password "Welcome123!"
    Then the login dialog should not be visible
    And local storage should contain a user auth token

  Scenario: Mismatched passwords are rejected inline before submitting
    When an admin invites a user "mismatch@example.com" with name "Miss Match"
    And they open the emailed "invite" link for "mismatch@example.com"
    And they submit a new password "Welcome123!" with confirmation "Different456!"
    Then the set-password screen shows an inline error
