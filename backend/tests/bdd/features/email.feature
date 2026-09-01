@api_bdd @migrated_api @integration @auth @email
Feature: Transactional email (invites and password resets)

  As the application
  I want to deliver account invites and password-reset links by email
  So that users can set or recover their passwords through a verified channel

  # The users registry is a single global TypeDB database, so these scenarios
  # share backend state and run serially. The backend routes outbound email
  # through the local MailPit SMTP sink (EMAIL_BACKEND=smtp); assertions read
  # MailPit's REST API. Each scenario starts from an empty mailbox.

  Background:
    Given the users registry is reset to the bootstrap admin
    And a registered user "member@example.com" with password "Sup3rSecret!" and name "Mona Member" exists
    And the mailbox is empty

  Scenario: A password-reset email carries a token redeemable by the backend API
    When a password reset is requested for "member@example.com"
    Then the "reset" email is delivered to "member@example.com"
    When the "reset" link from the email to "member@example.com" is captured
    And the backend reset endpoint redeems the captured token with password "BrandN3wPass!"
    Then login with email "member@example.com" and password "Sup3rSecret!" should be rejected
    And login with email "member@example.com" and password "BrandN3wPass!" should succeed

  Scenario: Reset requests for unknown emails send nothing (no enumeration)
    When a password reset is requested for "member@example.com"
    And the public password-reset response is noted
    And a password reset is requested for "ghost@example.com"
    Then both public requests should return the same success status and the unknown email should expose no test token
    And no email should arrive for "ghost@example.com" throughout the normal delivery observation window

  Scenario: An admin invite emails a link the user accepts to activate the account
    When an admin invites a user "invitee@example.com" with name "Inv Itee"
    Then the "invite" email is delivered to "invitee@example.com"
    When the "invite" link from the email to "invitee@example.com" is captured
    And the captured invite is accepted with password "Welcome123!"
    Then login with email "invitee@example.com" and password "Welcome123!" should succeed
