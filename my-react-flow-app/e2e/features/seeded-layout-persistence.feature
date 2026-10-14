@layout-controls @ui
Feature: Seeded graph layout is coordinated and persisted

  # Issue #101: seeds without stored positions must run one coordinated layout.
  # Current committed music seeds already have distinct positions, so those
  # coordinates must survive every client entry and reload without a layout.
  # The unpositioned fixture explicitly resets the real seed to origin-only
  # coordinates before its first claimant layout; it does not fake completion.

  @layout-seeded @regression
  Scenario: An initially unpositioned seed's final layout survives a page reload
    Given "Alice" is viewing a music knowledgebase whose seed has no stored layout
    Then the claimant graph layout should complete for "Alice"
    And every node should occupy a distinct position for "Alice"
    When "Alice" notes every node's position
    And "Alice" reloads the page
    Then "Alice" sees every node at its noted position
    When the knowledgebase document for "Alice" is flushed to the backend
    Then the backend graph for "Alice" matches every Y.js coordinate by UUID

  @layout-seeded @multi-user @regression
  Scenario: Two clients viewing the same initially unpositioned seed run only one layout
    Given "Alice" and "Bob" are viewing the same music knowledgebase whose seed has no stored layout
    Then exactly one client should complete the claimant layout
    And every connected client should observe the completed seeded layout

  @layout-seeded @multi-user @regression
  Scenario: Stored seed positions survive both clients entering and reloading without automatic layout
    Given "Alice" and "Bob" are viewing the same music knowledgebase with stored seed positions
    Then every connected client should preserve the stored seed positions without automatic layout
    When "Alice" reloads the page
    Then every connected client should preserve the stored seed positions without automatic layout
    When "Bob" reloads the page
    Then every connected client should preserve the stored seed positions without automatic layout
