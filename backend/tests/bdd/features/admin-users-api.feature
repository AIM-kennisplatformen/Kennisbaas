@api_bdd @migrated_api @auth @admin
Feature: Admin users API authorization

  Background:
    Given the API user registry is reset to the bootstrap admin
    And an API user "member@example.com" with password "Sup3rSecret!" and name "Mona Member" exists

  Scenario: The admin API rejects non-admin callers
    Given the API user has logged in with email "member@example.com" and password "Sup3rSecret!"
    When the admin users API is called with the current API user token
    Then the admin API response status should be 403
