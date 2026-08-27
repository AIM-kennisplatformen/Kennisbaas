@auth @user-auth @serial
Feature: Email and password authentication

  As a user of the knowledge base
  I want to sign in with a real email and password
  So that my identity is verified before I enter protected application areas

  # The users registry is a single global TypeDB database, so these scenarios
  # share backend state and must run serially. The Background resets the
  # registry to the bootstrap admin only, then ensures a known non-admin test
  # user exists.

  Background:
    Given the users registry is reset to the bootstrap admin
    And a registered user "member@example.com" with password "Sup3rSecret!" and name "Mona Member" exists
    And auth storage is cleared for the test browser

  # AC: 82-1
  @smoke @critical
  Scenario: Login with valid credentials establishes a session
    When the user opens the login page
    And they submit the login form with email "member@example.com" and password "Sup3rSecret!"
    Then the login dialog should not be visible
    And local storage should contain a user auth token
    And the user auth token should identify "member@example.com"

  # AC: 82-2
  @critical
  Scenario Outline: Invalid credentials are rejected with an inline error
    When the user opens the login page
    And they submit the login form with email "<email>" and password "<password>"
    Then the login dialog should be visible
    And the login screen should show an inline error
    And local storage should not contain a user auth token

    Examples:
      | email               | password      |
      | member@example.com  | wrong-password |
      | nobody@example.com  | Sup3rSecret!   |

  # AC: 82-3
  Scenario: Stored credentials are hashed, never plaintext
    Then the registry credential for "member@example.com" is a salted hash and not the plaintext password "Sup3rSecret!"

  # AC: 82-4
  Scenario: Session persists across a page reload
    Given the user has logged in with email "member@example.com" and password "Sup3rSecret!"
    And I note the current user auth token
    When they reload the page
    Then the login dialog should not be visible
    And local storage should still contain the same user auth token
    And the authenticated "/auth/me" response should identify "member@example.com"

  # AC: 82-5
  Scenario: Logout clears the session and re-gates protected areas
    Given the user has logged in with email "member@example.com" and password "Sup3rSecret!"
    When they log out of their account
    Then the login dialog should be visible
    And local storage should not contain a user auth token

  # AC: 82-6
  Scenario: An expired session token is treated as logged out
    Given local storage contains an expired user auth token
    When the user opens a protected page
    Then the login dialog should be visible
    And local storage should not contain a user auth token

  # AC: 82-14
  Scenario: A user changes their password through the Account drawer
    Given the bootstrap admin is signed in
    And a knowledgebase named "Music" with schema "music" exists
    And a team named "Members" exists
    And "member@example.com" belongs to the team "Members"
    And the team "Members" has been assigned to the knowledgebase "Music"
    And the user has logged in with email "member@example.com" and password "Sup3rSecret!"
    Then the canonical knowledgebase URL should be "/kb/music"
    When they open Account management from the account menu
    Then the Account management drawer should be visible
    And the canonical management URL should be "/kb/music?panel=account"
    When they change their password from "Sup3rSecret!" to "EvenStr0nger!" through the Account drawer
    Then the Account drawer should confirm the password change
    And login with email "member@example.com" and password "Sup3rSecret!" should be rejected
    And login with email "member@example.com" and password "EvenStr0nger!" should succeed

  # AC: 82-14
  Scenario: The backend redeems a test-only password-reset token
    When the backend password-reset API redeems a test-only token for "member@example.com" with new password "BrandN3wPass!"
    Then login with email "member@example.com" and password "Sup3rSecret!" should be rejected
    And login with email "member@example.com" and password "BrandN3wPass!" should succeed
