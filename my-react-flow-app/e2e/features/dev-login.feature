@auth @dev-login @dev-server @serial
Feature: Fast development login

  Scenario: The development login control appears without waiting for its user list
    Given the development user list is delayed
    When the user opens the login page
    Then the development login control should already be visible
    When the development user list finishes loading
    Then the development login control should become interactive