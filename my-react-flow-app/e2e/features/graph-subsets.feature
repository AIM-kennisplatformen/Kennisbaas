@graph @subsets @serial
Feature: Schema-defined graph subsets

  A schema can designate one multi-valued concept field as the graph subset.
  Teams are assigned allowed subset values and see the matching graph projection.

  Background:
    Given I have a Demand knowledgebase with a team named "Subset researchers"

  Scenario: Demand exposes domain as its multi-valued subset field
    When I read the active knowledgebase schema
    Then the schema subset field should be "domain"
    And the subset field should allow multiple values

  Scenario: A single team subset is applied to new concepts
    Given the knowledgebase has subset values "DataOps" and "Responsible Data"
    And the active team is assigned only subset "DataOps"
    When I open the subset knowledgebase
    And I create a new problem concept
    Then the new concept subset values should be "DataOps"
    And the subset control should be below the concept title
    And the subset control should be read-only
    And the subset control should start on a single line
    And the subset control should not explain team assignment
    And the subset control should have no enclosing surface
    And the Data panel should not contain the subset field

  Scenario: Multiple team subsets require an explicit choice
    Given the knowledgebase has subset values "DataOps" and "Responsible Data"
    And the active team is assigned subsets "DataOps" and "Responsible Data"
    When I open the subset knowledgebase
    And I create a new problem concept
    Then the new concept subset values should be empty
    And the new concept should be unfinished because "Domain" is needed
    When I add subset tag "Responsible Data"
    Then the new concept subset values should be "Responsible Data"

  Scenario: Knowledgebase managers assign subsets to teams
    Given the knowledgebase has subset values "DataOps" and "Responsible Data"
    When the manager replaces the active team's subsets with "Responsible Data"
    Then the active team should be assigned only subset "Responsible Data"