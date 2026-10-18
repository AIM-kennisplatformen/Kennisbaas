@auth @user-auth @serial
Feature: Recovering from an expired session

  Background:
    Given the users registry is reset to the bootstrap admin
    And a registered user "member@example.com" with password "Sup3rSecret!" and name "Mona Member" exists
    And auth storage is cleared for the test browser

  Scenario: Sign in again exposes the login form and restores the destination
    Given the user has logged in with email "member@example.com" and password "Sup3rSecret!"
    And the user is viewing protected destination "/?panel=teams"
    When their session expires and they try to create a team
    And they choose to sign in again
    Then the session-expired dialog should not be visible
    And the login form should be interactive
    When they submit the login form with email "member@example.com" and password "Sup3rSecret!"
    Then the protected destination "/?panel=teams" should be restored