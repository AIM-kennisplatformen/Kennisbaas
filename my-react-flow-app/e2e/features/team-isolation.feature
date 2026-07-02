@team-isolation
Feature: Multi-Room Team Isolation

  As a collaborative editor
  I want teams to have isolated knowledge graphs
  So that each team works independently without interference

  # ─────────────────────────────────────────────────
  # Routing & Navigation
  # ─────────────────────────────────────────────────

  # AC: p3-1
  @routing @smoke
  Scenario: Navigate to a team URL connects to the correct room
    Given "Alice" is viewing team "alpha" knowledge graph
    Then the Y.js room name should contain "team-alpha" for "Alice"
    And the UI should display team name "alpha"

  # AC: p3-1b
  @routing
  Scenario: Root URL redirects to team selector
    When a user navigates to the root URL
    Then they should see the root entry screen
    And they should see a team name input

  # AC: p3-1c
  @routing
  Scenario: Team selector navigates to the correct team
    Given a user is on the team selector page
    When they complete the entry form for team "gamma"
    Then the URL should contain "/team/gamma"
    And the Y.js provider should connect to a room containing "team-gamma"

  # ─────────────────────────────────────────────────
  # Data Isolation
  # ─────────────────────────────────────────────────

  # AC: p3-2
  @isolation @critical
  Scenario: Entity created in Team Alpha is only visible in Team Alpha
    Given "Alice" is viewing team "alpha" knowledge graph
    And "Bob" is viewing team "beta" knowledge graph
    When "Alice" creates an entity titled "Alpha Exclusive Node"
    And "Alice" waits for the Y.js sync
    Then "Alice" should see node "Alpha Exclusive Node" in the graph
    But "Bob" should not see node "Alpha Exclusive Node" in the graph

  # AC: p3-3
  @isolation @critical
  Scenario: Different team shows independent graph state
    Given "Alice" is viewing team "alpha" knowledge graph
    And "Bob" is viewing team "beta" knowledge graph
    Then "Alice" and "Bob" should both see the seed data nodes
    And "Alice" and "Bob" are on different Y.js rooms

  # AC: p3-4
  @isolation @critical
  Scenario: Entity created in Team Beta is not visible in Team Alpha
    Given "Alice" is viewing team "alpha" knowledge graph
    And "Bob" is viewing team "beta" knowledge graph
    When "Bob" creates an entity titled "Beta Secret Node"
    And "Bob" waits for the Y.js sync
    Then "Bob" should see node "Beta Secret Node" in the graph
    But "Alice" should not see node "Beta Secret Node" in the graph

  # AC: p3-4b
  @isolation
  Scenario: Title change in one team does not affect another team
    Given "Alice" is viewing team "alpha" knowledge graph
    And "Bob" is viewing team "beta" knowledge graph
    When "Alice" changes the title for node "Luna Rivers" to "Luna Alpha Version"
    And "Alice" waits for the Y.js sync
    Then "Alice" should see node "Luna Rivers" with title "Luna Alpha Version"
    But "Bob" should still see node "Luna Rivers" with original title "Luna Rivers"

  # ─────────────────────────────────────────────────
  # Intra-Team Sync
  # ─────────────────────────────────────────────────

  # AC: p3-5
  @sync @critical
  Scenario: Two users in the same team see real-time sync
    Given "Alice" is viewing team "alpha" knowledge graph
    And "Charlie" is viewing team "alpha" knowledge graph
    When "Alice" creates an entity titled "Shared Alpha Node"
    And "Alice" waits for the Y.js sync
    Then "Charlie" should see node "Shared Alpha Node" in the graph within 5 seconds

  # AC: p3-5b
  @sync
  Scenario: Attribute edits sync within the same team
    Given "Alice" is viewing team "alpha" knowledge graph
    And "Charlie" is viewing team "alpha" knowledge graph
    When "Alice" changes the birth year to "1990" for node "Luna Rivers"
    And "Alice" waits for the Y.js sync
    Then "Charlie" should see birth year "1990" for node "Luna Rivers" within 5 seconds

  # ─────────────────────────────────────────────────
  # Backend / TypeDB Isolation
  # ─────────────────────────────────────────────────

  # AC: p3-6
  @backend @persistence @docker
  Scenario: TypeDB creates separate databases per team
    Given docker-compose services are running
    And "Alice" is viewing team "db-test-alpha" knowledge graph
    And "Bob" is viewing team "db-test-beta" knowledge graph
    When "Alice" creates an entity titled "DB Alpha Entity"
    And "Alice" waits for the Y.js sync
    And "Bob" creates an entity titled "DB Beta Entity"
    And "Bob" waits for the Y.js sync
    Then the backend should expose a structured graph for team "db-test-alpha"
    And the backend should expose a structured graph for team "db-test-beta"
    And the backend structured graph for team "db-test-alpha" should contain label "DB Alpha Entity"
    And the backend structured graph for team "db-test-alpha" should not contain label "DB Beta Entity"
    And the backend structured graph for team "db-test-beta" should contain label "DB Beta Entity"
    And the backend structured graph for team "db-test-beta" should not contain label "DB Alpha Entity"

  # ─────────────────────────────────────────────────
  # UI Elements
  # ─────────────────────────────────────────────────

  # AC: p3-ui
  @ui
  Scenario: Team name is displayed in the application header
    Given "Alice" is viewing team "alpha" knowledge graph
    Then the UI should display team name "alpha"

  # AC: p3-ui-switch
  @ui
  Scenario: User can switch teams via the team selector
    Given "Alice" is viewing team "alpha" knowledge graph
    When "Alice" navigates to the team selector
    And "Alice" completes the entry form for team "delta"
    Then the URL should contain "/team/delta"
    And the UI should display team name "delta"

  # ─────────────────────────────────────────────────
  # Edge Cases & Regression
  # ─────────────────────────────────────────────────

  # AC: p3-edge
  @edge-case
  Scenario: Hyphenated numeric team slug is handled
    Given "Alice" is viewing team "my-team-123" knowledge graph
    Then the Y.js room name should contain "team-my-team-123" for "Alice"
    And the UI should display team name "my-team-123"

  # AC: p3-regression
  @regression
  Scenario: Entity CRUD in a team still works
    Given "Alice" is viewing team "regression" knowledge graph
    When "Alice" creates an entity titled "Regression Test Entity"
    And "Alice" waits for the Y.js sync
    Then "Alice" should see node "Regression Test Entity" in the graph
    When "Alice" changes the title for node "Regression Test Entity" to "Regression Updated"
    And "Alice" waits for the Y.js sync
    Then "Alice" should see node "Regression Test Entity" with title "Regression Updated"
