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

  Scenario: A link to a filtered concept stays readable and restores without reload
    Given the knowledgebase has subset values "DataOps" and "Responsible Data"
    And the active team is assigned only subset "DataOps"
    When I open the subset knowledgebase
    And I add related concepts "Subset Link Source" and "Subset Link Target" in subset "DataOps"
    And I open the wiki for subset concept "Subset Link Source"
    And the wiki editor is ready
    And I trigger the wiki link autocomplete by typing "Subset Link Target"
    And I click the autocomplete concept "Subset Link Target"
    Then a wiki link for the concept titled "Subset Link Target" should appear in the editor
    When I hover over the healthy wiki link "Subset Link Target"
    Then the wiki link navigation action should be visible
    When I place the caret inside the wiki link for concept "Subset Link Target"
    Then the link edit popover should be visible
    When I move the concept "Subset Link Target" to subset "Responsible Data"
    Then the wiki link navigation action should be closed
    And the wiki link edit popover should be closed
    And the wiki link "Subset Link Target" should have status "filtered"
    And the filtered wiki link "Subset Link Target" should remain readable and disabled
    When I try to open the filtered wiki link "Subset Link Target"
    Then the filtered wiki link should offer no navigation or repair actions
    And the detail panel should show "Subset Link Source"
    And the URL should reference the node titled "Subset Link Source"
    When I move the concept "Subset Link Target" to subset "DataOps"
    Then the wiki link "Subset Link Target" should have status "healthy"
    And the wiki link edit popover should be closed
    When I open the wiki link for the concept titled "Subset Link Target"
    Then the detail panel should show "Subset Link Target"
    And the URL should reference the node titled "Subset Link Target"

  Scenario: An unmentioned relation hides and restores with its filtered target
    Given the knowledgebase has subset values "DataOps" and "Responsible Data"
    And the active team is assigned only subset "DataOps"
    When I open the subset knowledgebase
    And I add related concepts "Subset Relation Source" and "Subset Relation Target" in subset "DataOps"
    And I open the wiki for subset concept "Subset Relation Source"
    And the wiki editor is ready
    Then the unmentioned relations list should contain "Subset Relation Target"
    When I move the concept "Subset Relation Target" to subset "Responsible Data"
    Then the unmentioned relations list should not contain "Subset Relation Target"
    When I move the concept "Subset Relation Target" to subset "DataOps"
    Then the unmentioned relations list should contain "Subset Relation Target"

  Scenario: A type change during blank wiki loading uses the latest template
    Given the knowledgebase has subset values "DataOps" and "Responsible Data"
    And the active team is assigned only subset "DataOps"
    When I open the subset knowledgebase
    And I add a blank concept "Subset Template Source" in subset "DataOps"
    And I begin opening the wiki for "Subset Template Source" with a delayed empty response
    And I change the concept "Subset Template Source" to type "solution"
    And the delayed empty wiki response completes
    Then the wiki editor is ready
    And the wiki editor should contain heading "Solution Description"
    And the wiki editor should not contain heading "Problem Story"