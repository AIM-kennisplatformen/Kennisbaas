@graph @title-editing
Feature: Durable and character-level concept title editing

  Background:
    Given I am authenticated and authorized for a unique music knowledgebase
    And Y.js has entities loaded
    And there are at least two nodes on the canvas

  Scenario: A successful title edit survives reload
    When I double-click the node titled "Elena Frost"
    And I type "Elena Survives Reload" into the rename input
    And I press Enter in the rename input
    And Y.js should have node titled "Elena Survives Reload"
    And the knowledgebase document is flushed to the backend
    And I reload the page
    Then Y.js should have node titled "Elena Survives Reload"
    And I should see a node titled "Elena Survives Reload"

  @critical @multi-user
  Scenario: A character-level canvas rename by one client appears live for another
    Given two clients are connected to the same shared knowledgebase for title editing
    When "Alice" double-clicks the node titled "Luna Rivers"
    And "Alice" types "Collab Renamed Live" into the rename input
    Then "Bob" should see Y.js node titled "Collab Renamed Live"
    And "Bob" should see a node titled "Collab Renamed Live" on the canvas
