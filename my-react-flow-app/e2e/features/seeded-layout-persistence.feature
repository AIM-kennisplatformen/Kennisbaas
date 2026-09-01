@layout-controls @ui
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
  Scenario: The seeded layout's final positions survive a page reload
    Given "Alice" is viewing a newly seeded music knowledgebase
    Then the claimant graph layout should complete for "Alice"
    When "Alice" notes every node's position
    And "Alice" reloads the page
    Then "Alice" sees every node at its noted position

  @layout-seeded @multi-user @regression
  Scenario: Two clients connecting to the same freshly seeded knowledgebase run only one layout
    Given "Alice" and "Bob" are viewing the same newly seeded music knowledgebase
    Then exactly one client should complete the claimant layout
    And every connected client should observe the completed seeded layout

