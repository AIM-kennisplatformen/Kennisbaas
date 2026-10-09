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
