@layout-controls @ui @serial
Feature: Seeded graph layout is coordinated and persisted

  # Issue #101: a freshly seeded knowledgebase used to render every node at
  # (0,0) forever because the Hocuspocus startup-status probe always reported
  # loadState "unknown" (never "missing"), so App.jsx's auto-seeded fcose
  # layout effect — which is gated on loadState === 'missing' — never fired.
  # These scenarios assert the OUTCOME (distinct positions, no overlap,
  # persistence to Y.js and TypeDB) rather than only a layout diagnostic flag,
  # and cover the "exactly one coordinated layout" and "existing layout is
  # left alone" guarantees.

  @layout-seeded @regression
  Scenario: A freshly seeded knowledgebase ends up with distinct node positions
    Given "Alice" is viewing a newly seeded music knowledgebase
    Then the graph layout should eventually stabilize for "Alice"
    And every node should occupy a distinct position for "Alice"

  @layout-seeded @regression
  Scenario: The seeded layout's final positions survive a page reload
    Given "Alice" is viewing a newly seeded music knowledgebase
    Then the graph layout should eventually stabilize for "Alice"
    When "Alice" notes every node's position
    And "Alice" reloads the page
    Then "Alice" sees every node at its noted position

  @layout-seeded @regression @persistence
  Scenario: The seeded layout's final positions are persisted to TypeDB
    Given "Alice" is viewing a newly seeded music knowledgebase
    Then the graph layout should eventually stabilize for "Alice"
    When the knowledgebase document for "Alice" is flushed to the backend
    Then the backend graph for "Alice" reports every concept at a non-zero position

  @layout-seeded @multi-user @regression
  Scenario: Two clients connecting to the same freshly seeded knowledgebase run only one layout
    Given "Alice" and "Bob" are viewing the same newly seeded music knowledgebase
    Then the graph layout should eventually stabilize for "Alice"
    And the graph layout should eventually stabilize for "Bob"
    And exactly one client claimed the auto-seeded layout

  @layout-seeded @regression
  Scenario: A knowledgebase with existing non-zero positions is not rearranged
    Given "Alice" is viewing a music knowledgebase that already has a real layout
    When "Alice" notes every node's position
    And "Alice" reloads the page
    Then "Alice" sees every node at its noted position
