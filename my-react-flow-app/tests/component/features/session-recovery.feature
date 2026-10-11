Feature: One protected destination per session recovery
  Scenario: Late expiration notifications preserve the interrupted destination
    Given recovery remembers the Teams destination while the login page is visible
    When another expiration notification arrives from the login page
    And I choose to sign in again
    And another expiration notification arrives while I am entering credentials
    Then the login form stays interactive without another expiration dialog
    When I sign in successfully
    Then the Teams destination is restored

  Scenario: A new recovery episode remembers a new destination
    Given recovery remembers the Teams destination while the login page is visible
    When I choose to sign in again
    And I sign in successfully
    Then the Teams destination is restored
    When the authenticated session expires at the Account destination
    And I choose to sign in again
    And I sign in successfully for the new session
    Then the Account destination is restored

  Scenario: An anonymous login request cannot start session recovery
    Given the anonymous login page is visible
    When an expiration notification arrives from the login page
    Then the login form stays interactive without another expiration dialog
