@auth @admin @serial
Feature: Admin users registry management drawer

  As an application admin
  I want to manage user accounts from the route-backed Users drawer
  So that identities can be administered across the whole application

  # The users registry is a single global TypeDB database, so these scenarios
  # share backend state and must run serially. The Background resets the
  # registry to a known state (bootstrap admin + one non-admin member) and
  # logs in as the admin unless a scenario states otherwise.

  Background:
    Given the users registry is reset to the bootstrap admin
    And a registered user "member@example.com" with password "Sup3rSecret!" and name "Mona Member" exists
    And auth storage is cleared for the test browser

  # AC: 82-7
  @smoke
  Scenario: The bootstrap admin can reach Users through the compatibility route
    Given the user has logged in as the bootstrap admin
    When the user opens the compatibility admin route
    Then the Users management drawer should be visible
    And the canonical management URL should be "/?panel=users"
    And the admin users list should include "member@example.com"

  # AC: 82-8
  Scenario: An admin selection is restored after reload
    Given the user has logged in as the bootstrap admin
    And the Users management drawer is open
    Then the admin users list should include "member@example.com" with admin flag "false"
    And the admin users list should include the bootstrap admin with admin flag "true"
    When the admin selects the bootstrap admin
    Then the canonical Users URL should encode the selected bootstrap admin
    When they reload the Users management drawer
    Then the selected user detail should still show the bootstrap admin

  # AC: 82-9
  Scenario: An admin creates a user who can then log in
    Given the user has logged in as the bootstrap admin
    And the Users management drawer is open
    When they create a user with email "newbie@example.com" name "New Bie" and password "Welcome123!"
    Then the admin users list should include "newbie@example.com"
    And login with email "newbie@example.com" and password "Welcome123!" should succeed

  # AC: 82-10
  Scenario: An admin grants admin rights by toggling the admin flag
    Given the user has logged in as the bootstrap admin
    And the Users management drawer is open
    When they toggle the admin flag for "member@example.com"
    Then the admin users list should include "member@example.com" with admin flag "true"

  # AC: 82-11
  Scenario: An admin deletes a user, who can no longer log in
    Given the user has logged in as the bootstrap admin
    And the Users management drawer is open
    When they delete the user "member@example.com"
    Then the admin users list should not include "member@example.com"
    And login with email "member@example.com" and password "Sup3rSecret!" should be rejected

  # AC: 82-12
  Scenario: The last remaining admin cannot be deleted or demoted
    Given the user has logged in as the bootstrap admin
    And the Users management drawer is open
    When they attempt to delete the bootstrap admin
    Then the action should be refused with a last-admin error
    When they attempt to remove the admin flag from the bootstrap admin
    Then the action should be refused with a last-admin error

  # AC: 82-13
  Scenario: Email addresses are unique and compared case-insensitively
    Given the user has logged in as the bootstrap admin
    And the Users management drawer is open
    When they create a user with email "MEMBER@Example.com" name "Dup Licate" and password "Welcome123!"
    Then the user creation should be refused as a duplicate email

  # AC: 82-7
  Scenario: The Users management action opens the canonical drawer for an admin
    Given the user has logged in as the bootstrap admin
    When the user opens the root screen
    Then the admin link should be visible on the root screen
    When they follow the admin link from the root screen
    Then the Users management drawer should be visible
    And the canonical management URL should be "/?panel=users"

  # AC: 82-16
  Scenario: A non-admin is not offered the admin link on the root screen
    Given the user has logged in with email "member@example.com" and password "Sup3rSecret!"
    When the user opens the root screen
    Then the admin link should not be visible on the root screen

  # AC: 82-16
  Scenario: A non-admin cannot open the Users management drawer
    Given the user has logged in with email "member@example.com" and password "Sup3rSecret!"
    When the user opens "/?panel=users"
    Then the Users management drawer should not be visible
    And the canonical management URL should be "/?panel=users"

  # AC: 82-16
  Scenario: The admin API rejects non-admin callers
    Given the user has logged in with email "member@example.com" and password "Sup3rSecret!"
    When the admin users API is called with the current user token
    Then the admin API response status should be 403
