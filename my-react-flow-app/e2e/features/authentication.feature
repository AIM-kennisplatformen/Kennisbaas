@auth @serial
Feature: Team-entry session (post-login team token)

  As a collaborator who has already authenticated
  I want lightweight team identity before entering a team graph
  So that presence and authorship can rely on a canonical team session identity

  # Issue #82: a real email/password login (Stage 1) now gates the app. These
  # scenarios cover the team-entry screen (Stage 2), so the Background first
  # signs in as the bootstrap admin to get past Stage 1.

  Background:
    Given the users registry is reset to the bootstrap admin
    And auth storage is cleared for the test browser
    And the account is signed in as the bootstrap admin

  # AC: p4-1
  @smoke
  Scenario: Login is required before graph access when no JWT exists
    When the user opens the auth-gated team page "alpha"
    Then the authentication dialog should be visible
    And the graph should be blocked
    And no collaborative connection should have started

  # AC: p4-2, p4-5, p4-7
  @critical
  Scenario: Successful login enters the team graph and stores canonical identity
    When the user opens the root login page
    And they submit the login form with display name "Alice" and team "Alpha Team"
    Then the URL should contain "/team/alpha-team"
    And the authentication dialog should not be visible
    And session storage should contain a JWT auth token
    And local storage should remember display name "Alice" and team slug "alpha-team"
    And the JWT auth token should contain username "Alice" and team slug "alpha-team"
    And the Y.js provider should connect to room "team-alpha-team"
    And the graph should become usable

  # AC: p4-3
  Scenario: Reloading the same tab reuses the existing session token
    Given the user is logged in as "Alice" for team "Alpha Team"
    And I note the current JWT auth token
    When they reload the page
    Then the authentication dialog should not be visible
    And session storage should still contain the same JWT auth token
    And the Y.js provider should connect to room "team-alpha-team"
    And the graph should become usable

  # AC: p4-4
  Scenario Outline: Client-side validation keeps the user on the auth dialog
    When the user opens the root login page
    And they submit the login form with display name "<displayName>" and team "<teamName>"
    Then the authentication dialog should be visible
    And the auth screen should show an inline error
    And no collaborative connection should have started

    Examples:
      | displayName | teamName |
      | [empty]     | alpha    |
      | Alice       | [empty]  |

  # AC: p4-4b
  Scenario: Login request failure shows an inline auth error
    Given the login API will fail once with status 500
    When the user opens the root login page
    And they submit the login form with display name "Alice" and team "alpha"
    Then the authentication dialog should be visible
    And the auth screen should show an inline error
    And no collaborative connection should have started

  # AC: p4-6
  @critical
  Scenario: Invalid session token is rejected and graph access stays blocked
    Given session storage contains an invalid JWT auth token
    When the user opens the auth-gated team page "alpha"
    Then the authentication dialog should be visible
    And the auth screen should show an inline error
    And the graph should be blocked
    And Y.js should not be connected to the server

  # AC: p4-8
  Scenario: Logout clears the session token but keeps remembered login fields
    Given the user is logged in as "Alice" for team "Alpha Team"
    When they log out
    Then the authentication dialog should be visible
    And session storage should not contain a JWT auth token
    And the login form should be prefilled with display name "Alice" and team "alpha-team"
    And local storage should remember display name "Alice" and team slug "alpha-team"

  # AC: p4-ui
  @ui
  Scenario: Team panel menu exposes switch team and logout actions
    Given the user is logged in as "Alice" for team "Alpha Team"
    Then the team menu trigger should be visible
    When they open the team menu
    Then the team menu should show action "Switch Team"
    And the team menu should show action "Log out"
