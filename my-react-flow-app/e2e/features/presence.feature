@presence
Feature: User presence awareness

  As a collaborator
  I want to see who else is in the shared graph right now
  So that I can work with confidence in a live collaborative session

  Background:
    Given auth storage is cleared for the test browser

  # AC: P5-1
  @smoke
  Scenario: Single user sees their own avatar in the presence bar
    Given "Alice" is viewing team "presence" knowledge graph
    And all connected users have synchronized presence awareness
    Then "Alice" should see the presence bar
    And "Alice" should see awareness user "Alice" within 15 seconds
    And "Alice" should see 1 awareness users
    And "Alice" should see 1 presence avatars
    And "Alice" should see presence avatar for "Alice"
    And "Alice" should see initials "Al" for presence avatar "Alice"
    And "Alice" should see a color on presence avatar "Alice"

  # AC: P5-2
  @multi-user
  Scenario: Second user joins the same team and both avatars appear
    Given "Alice" is viewing team "presence" knowledge graph
    And "Bob" is viewing team "presence" knowledge graph
    And all connected users have synchronized presence awareness
    Then "Alice" should see 2 awareness users
    And "Bob" should see 2 awareness users
    And "Alice" should see 2 presence avatars
    And "Bob" should see 2 presence avatars
    And "Alice" should see presence avatar for "Alice"
    And "Alice" should see presence avatar for "Bob"
    And "Bob" should see presence avatar for "Alice"
    And "Bob" should see presence avatar for "Bob"

  # AC: P5-ui
  Scenario: Presence bar is docked at the top right next to the team panel
    Given "Alice" is viewing team "presence-ui" knowledge graph
    And all connected users have synchronized presence awareness
    Then "Alice" should see the presence bar
    And the team panel and presence bar should be aligned at the top right

  # AC: P5-3
  @multi-user
  Scenario: User disconnects and their avatar disappears
    Given "Alice" is viewing team "presence" knowledge graph
    And "Bob" is viewing team "presence" knowledge graph
    And all connected users have synchronized presence awareness
    When "Bob" closes their browser tab
    Then "Alice" should see 1 awareness users within 30 seconds
    And "Alice" should see 1 presence avatars within 30 seconds
    And "Alice" should see presence avatar for "Alice"
    And "Alice" should not see presence avatar for "Bob"

  # AC: P5-4
  Scenario: Hovering an avatar shows the full username
    Given "Alice" is viewing team "presence" knowledge graph
    And all connected users have synchronized presence awareness
    When "Alice" hovers over the presence avatar for "Alice"
    Then "Alice" should see a tooltip with full username "Alice"

  # AC: P5-5
  @multi-user
  Scenario: Simultaneously connected users have distinct avatar colors
    Given "Alice" is viewing team "presence" knowledge graph
    And "Bob" is viewing team "presence" knowledge graph
    And all connected users have synchronized presence awareness
    Then "Alice" should see different presence colors for "Alice" and "Bob"
    And "Bob" should see different presence colors for "Alice" and "Bob"

  # AC: P5-6
  @serial @slow @multi-user
  Scenario: Overflow indicator appears when more than eight users are connected
    Given "Alice" is viewing team "crowd" knowledge graph
    And "Bob" is viewing team "crowd" knowledge graph
    And "Charlie" is viewing team "crowd" knowledge graph
    And "Dana" is viewing team "crowd" knowledge graph
    And "Eve" is viewing team "crowd" knowledge graph
    And "Frank" is viewing team "crowd" knowledge graph
    And "Grace" is viewing team "crowd" knowledge graph
    And "Heidi" is viewing team "crowd" knowledge graph
    And "Ivan" is viewing team "crowd" knowledge graph
    And "Judy" is viewing team "crowd" knowledge graph
    And all connected users have synchronized presence awareness
    Then "Alice" should see at most 8 presence avatars
    And "Alice" should see presence overflow indicator "+2"

  # AC: P5-7
  @multi-user
  Scenario: User reconnects after disconnecting
    Given "Alice" is viewing team "presence" knowledge graph
    And "Bob" is viewing team "presence" knowledge graph
    And all connected users have synchronized presence awareness
    When "Bob" closes their browser tab
    And "Bob" reconnects to team "presence"
    Then "Alice" should see awareness user "Bob" within 30 seconds
    And "Alice" should see 2 awareness users within 30 seconds
    And "Alice" should see 2 presence avatars within 30 seconds
    And "Alice" should see presence avatar for "Bob"

  @edge
  Scenario: Presence bar stays hidden or empty before collaboration starts
    # A real email/password login (Stage 1) gates the app, so sign in first;
    # the team-entry screen (Stage 2) is what should be gating collaboration.
    Given the account is signed in as the bootstrap admin
    When the user opens the auth-gated team page "presence"
    Then the authentication dialog should be visible
    And the presence bar should be hidden or empty
    And no collaborative connection should have started

  @regression @multi-user
  Scenario: Presence support does not break graph creation and sync
    Given "Alice" is viewing team "presence-regression" knowledge graph
    And "Bob" is viewing team "presence-regression" knowledge graph
    And all connected users have synchronized presence awareness
    When "Alice" creates an entity titled "Presence Smoke Entity"
    Then "Bob" should see node "Presence Smoke Entity" in the graph within 5 seconds
    And "Alice" should see the presence bar
    And "Bob" should see the presence bar
