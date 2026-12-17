Feature: Help videos

  Scenario: Record the requested manual topics in the music workspace
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph has loaded
    When I demonstrate the requested manual topics
