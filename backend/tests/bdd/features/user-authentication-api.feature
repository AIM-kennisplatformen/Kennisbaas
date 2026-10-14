@api_bdd @migrated_api @integration @auth
Feature: Email and password API authentication

  Background:
    Given the API user registry is reset to the bootstrap admin
    And an API user "member@example.com" with password "Sup3rSecret!" and name "Mona Member" exists

  Scenario: Stored credentials are hashed, never plaintext
    Given an API user "another@example.com" with password "Sup3rSecret!" and name "Another Member" exists
    Then the registry credential for "member@example.com" is a salted hash and not the plaintext password "Sup3rSecret!"
    And the registry credential for "another@example.com" is a salted hash and not the plaintext password "Sup3rSecret!"
    And the registry credentials for "member@example.com" and "another@example.com" have different salted hashes
    And API login with email "member@example.com" and password "Sup3rSecret!" should succeed
    And API login with email "member@example.com" and password "WrongPassword!" should be rejected

  Scenario: The backend redeems a test-only password-reset token
    When the backend password-reset API redeems a test-only token for "member@example.com" with new password "BrandN3wPass!"
    Then API login with email "member@example.com" and password "Sup3rSecret!" should be rejected
    And API login with email "member@example.com" and password "BrandN3wPass!" should succeed
    And the registry credential for "member@example.com" is a salted hash and not the plaintext password "BrandN3wPass!"
