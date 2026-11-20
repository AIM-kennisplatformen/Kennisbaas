@api_bdd @integration
Feature: Ordered graph projection
  A durably accepted batch becomes visible in graph reads only after the complete batch commits.

  Scenario: Apply a graph and wiki batch
    Given an isolated knowledgebase projection
    When the service projects a concept and its wiki in one ordered batch
    Then the application receipt identifies the committed checkpoint without graph data
    And a fresh graph read contains the concept and wiki at that checkpoint

  Scenario: Reject an obsolete knowledgebase stream
    Given an isolated knowledgebase projection
    When the service projects a batch from an obsolete data epoch
    Then the projection is rejected without advancing its checkpoint

  Scenario: Require service authentication
    Given an isolated knowledgebase projection
    When an unauthenticated caller projects a batch
    Then the projection response status is 401

  Scenario: Change a concept type without losing its shared information
    Given an isolated knowledgebase projection
    And a musician with a wiki and an incident relationship
    When the service changes the musician to a band and clears musician-only information
    Then the band retains its identity, shared information, wiki and relationship

  Scenario: Reject incompatible information during a type change
    Given an isolated knowledgebase projection
    And a musician with a wiki and an incident relationship
    When the service changes the musician to a band with unknown information
    Then the type change is rejected without changing the graph or checkpoint
