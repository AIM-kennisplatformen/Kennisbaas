@auth @serial
Feature: Knowledgebase switcher cache isolation between accounts

  Scenario: The cache does not leak between a logged-out admin and a different signed-in user
    Given the users registry has been reset to the bootstrap admin
    And a registered user "alice@example.com" named "Alice" with password "alice-pass-123"
    And a knowledgebase named "Alice Solo KB" with schema "music" exists
    And a team named "Solo Curators" exists
    And "alice@example.com" belongs to the team "Solo Curators"
    And the team "Solo Curators" has been assigned to the knowledgebase "Alice Solo KB"
    And a knowledgebase named "Admin Only KB" with schema "music" exists
    And the bootstrap admin signs in and opens the knowledgebase "Admin Only KB" as administrator
    And the graph is visible
    When I open the knowledgebase switcher
    Then the switcher should list knowledgebase "Admin Only KB"
    When I close the knowledgebase switcher
    And they log out
    And they submit the login form with email "alice@example.com" and password "alice-pass-123"
    Then the graph should become usable
    When I open the knowledgebase switcher
    Then the switcher should list knowledgebase "Alice Solo KB"
    And the switcher should not list knowledgebase "Admin Only KB"
