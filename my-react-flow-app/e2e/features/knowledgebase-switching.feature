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
