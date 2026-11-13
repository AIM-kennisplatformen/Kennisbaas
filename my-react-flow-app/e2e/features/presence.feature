@presence @serial
Feature: User presence awareness

  As a collaborator
  I want to see who else is in the shared graph right now
  So that I can work with confidence in a live collaborative session

  Background:
    Given the users registry has been reset to the bootstrap admin
    And a knowledgebase named "Presence" with schema "music" exists
    And a team named "Curators" exists
    And the team "Curators" has been assigned to the knowledgebase "Presence"
    And the following registered users belong to the team "Curators":
      | email               | name    | password       |
      | alice@example.com   | Alice   | alice-pass-123 |
      | bob@example.com     | Bob     | bob-pass-123   |
      | charlie@example.com | Charlie | user-pass-123  |
      | dana@example.com    | Dana    | user-pass-123  |
      | eve@example.com     | Eve     | user-pass-123  |
      | frank@example.com   | Frank   | user-pass-123  |
      | grace@example.com   | Grace   | user-pass-123  |
      | heidi@example.com   | Heidi   | user-pass-123  |
      | ivan@example.com    | Ivan    | user-pass-123  |
      | judy@example.com    | Judy    | user-pass-123  |

  # AC: P5-1
  @smoke
  Scenario: Single user sees their own avatar in the presence bar
    Given "Alice" is signed in as "alice@example.com" and viewing knowledgebase "Presence" as team "Curators"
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
  Scenario: Second real user joins the same knowledgebase and both avatars appear
    Given "Alice" is signed in as "alice@example.com" and viewing knowledgebase "Presence" as team "Curators"
    And "Bob" is signed in as "bob@example.com" and viewing knowledgebase "Presence" as team "Curators"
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
  Scenario: Presence bar is docked beside the knowledgebase and team labels
    Given "Alice" is signed in as "alice@example.com" and viewing knowledgebase "Presence" as team "Curators"
    And all connected users have synchronized presence awareness
    Then "Alice" should see the presence bar
    And the knowledgebase label, team label, and presence bar should be aligned at the top right

  # AC: P5-3
  @multi-user
  Scenario: User disconnects and their avatar disappears
    Given "Alice" is signed in as "alice@example.com" and viewing knowledgebase "Presence" as team "Curators"
    And "Bob" is signed in as "bob@example.com" and viewing knowledgebase "Presence" as team "Curators"
    And all connected users have synchronized presence awareness
    When "Bob" closes their browser tab
    Then "Alice" should see 1 awareness users within 30 seconds
    And "Alice" should see 1 presence avatars within 30 seconds
    And "Alice" should see presence avatar for "Alice"
    And "Alice" should not see presence avatar for "Bob"

  # AC: P5-4
  Scenario: Hovering an avatar shows the full username
    Given "Alice" is signed in as "alice@example.com" and viewing knowledgebase "Presence" as team "Curators"
    And all connected users have synchronized presence awareness
    When "Alice" hovers over the presence avatar for "Alice"
    Then "Alice" should see a tooltip with full username "Alice"

  # AC: P5-5
  @multi-user
  Scenario: Account avatar colors agree between clients and survive reload
    Given "Alice" is signed in as "alice@example.com" and viewing knowledgebase "Presence" as team "Curators"
    And "Bob" is signed in as "bob@example.com" and viewing knowledgebase "Presence" as team "Curators"
    And all connected users have synchronized presence awareness
    Then "Alice" should see the same color for "Bob" as "Bob"
    When "Alice" notes the presence colors
    And "Alice" reloads the page
    Then "Alice" sees the noted presence colors

  # AC: P5-6
  @serial @slow @multi-user
  Scenario: Overflow indicator appears when more than eight users are connected
    Given these users sign in and view knowledgebase "Presence" as team "Curators":
      | email               | name    |
      | alice@example.com   | Alice   |
      | bob@example.com     | Bob     |
      | charlie@example.com | Charlie |
      | dana@example.com    | Dana    |
      | eve@example.com     | Eve     |
      | frank@example.com   | Frank   |
      | grace@example.com   | Grace   |
      | heidi@example.com   | Heidi   |
      | ivan@example.com    | Ivan    |
      | judy@example.com    | Judy    |
    And all connected users have synchronized presence awareness
    Then "Alice" should see at most 8 presence avatars
    And "Alice" should see presence overflow indicator "+2"

  # AC: P5-7
  @multi-user
  Scenario: User reconnects after disconnecting
    Given "Alice" is signed in as "alice@example.com" and viewing knowledgebase "Presence" as team "Curators"
    And "Bob" is signed in as "bob@example.com" and viewing knowledgebase "Presence" as team "Curators"
    And all connected users have synchronized presence awareness
    When "Bob" closes their browser tab
    And "Bob" signs in again as "bob@example.com" and reopens knowledgebase "Presence" as team "Curators"
    Then "Alice" should see awareness user "Bob" within 30 seconds
    And "Alice" should see 2 awareness users within 30 seconds
    And "Alice" should see 2 presence avatars within 30 seconds
    And "Alice" should see presence avatar for "Bob"

  @edge
  Scenario: Signed-in chooser starts no collaboration before knowledgebase entry
    Given "Alice" is signed in as "alice@example.com"
    When "Alice" opens the signed-in knowledgebase chooser through the UI
    Then "Alice" should see the knowledgebase chooser
    And "Alice" should have no selected knowledgebase
    And "Alice" should have no Y.js provider
    And "Alice" should have no Y.Doc
    And "Alice" should see no presence avatars

  @regression @multi-user
  Scenario: Presence support does not break graph creation and sync
    Given "Alice" is signed in as "alice@example.com" and viewing knowledgebase "Presence" as team "Curators"
    And "Bob" is signed in as "bob@example.com" and viewing knowledgebase "Presence" as team "Curators"
    And all connected users have synchronized presence awareness
    When "Alice" creates an entity titled "Presence Smoke Entity" through the graph UI
    Then "Bob" should see node "Presence Smoke Entity" in the graph within 5 seconds
    And "Alice" should see the presence bar
    And "Bob" should see the presence bar
