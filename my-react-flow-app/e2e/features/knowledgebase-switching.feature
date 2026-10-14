@knowledgebase-switching @serial @regression
Feature: Switching between knowledgebases

  As a collaborator with access to several knowledgebases
  I want switching knowledgebases to replace the current graph
  So that data and layout state never leak between knowledgebases

  Scenario: Switching from Music to World Cuisine replaces and lays out the graph
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph has loaded
    When I switch to "World Cuisine" from the graph header
    Then only the World Cuisine graph data should be rendered
    And the World Cuisine graph should be laid out

  Scenario: A large Demand graph remains reloadable while the switcher is used
    Given I am authenticated and authorized for the Demand Research knowledgebase
    And the graph has loaded
    When I open the knowledgebase switcher
    Then the knowledgebase choices should load promptly
    And the switcher should group teams under knowledgebases
    When I reload the current knowledgebase
    Then the Demand graph should load again

  Scenario: A direct Demand page reload reaches schema and structured sync services
    Given I am authenticated and authorized for the Demand Research knowledgebase
    And the Demand graph is connected
    When I reload the current knowledgebase
    Then the Demand schema should load without a network error
    And structured sync startup should succeed
    And the Demand graph should load again

  Scenario: A Demand page reload renews a stale knowledgebase token
    Given I am authenticated and authorized for the Demand Research knowledgebase
    And the Demand graph is connected
    And the stored knowledgebase token is stale
    When I reload the current knowledgebase
    Then the stored knowledgebase token should be renewed
    And structured sync startup should succeed
    And the Demand graph should load again

  Scenario: Switching teams within one knowledgebase applies each team subset
    Given I belong to two teams with disjoint subsets in one knowledgebase
    Then only team A's subset projection should be visible
    Given team B's projection response is delayed
    When I switch to team B in the current knowledgebase
    Then a blocking wait modal should hide the graph until the projection is ready
    When team B's projection response arrives
    Then team B should become the active stored identity
    And the schema should be requested for team B's subset
    And only team B's subset projection should be visible
    And collaboration should reconnect to the same room with team B's token
    And the collaboration document and wiki state should be preserved
    When I reload the current knowledgebase
    Then team B and its subset projection should be restored
    When I switch back to team A in the current knowledgebase
    Then team A should become the active stored identity
    And the schema should be requested for team A's subset
    And only team A's subset projection should be visible
    And collaboration should reconnect to the same room with team A's token
    And the collaboration document and wiki state should be preserved
