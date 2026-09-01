@wiki @demand @regression
Feature: Demand wiki reference links

  Scenario: A seeded Demand reference is a titled external link
    Given I am authenticated and authorized for the Demand Research knowledgebase
    And the Demand graph is connected
    And the knowledgebase document is flushed to the backend
    When I open the Demand node titled "DG S0: Data Governance" with the keyboard
    Then the detail panel should be visible
    And the wiki editor is ready
    And the Demand reference "Data governance -wikipedia.org" should link to "https://en.wikipedia.org/wiki/Data_governance" in a new tab
    And the Demand wiki references should not contain angle-bracket URLs