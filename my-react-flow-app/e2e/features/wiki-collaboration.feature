@wiki @collaboration @serial
Feature: Collaborative Wiki Editing

  As a collaborator
  I want wiki content for an entity to stay synchronized across browsers
  So that multiple users can edit the same knowledge graph article together

  Background:
    Given docker-compose services are running
    And the users registry has been reset to the bootstrap admin
    And a registered user "alice@example.com" named "Alice" with password "alice-pass-123"
    And a registered user "bob@example.com" named "Bob" with password "bob-pass-123"
    And a knowledgebase named "Wiki Collaboration" with schema "music" exists
    And a team named "Editors" exists
    And "alice@example.com" belongs to the team "Editors"
    And "bob@example.com" belongs to the team "Editors"
    And the team "Editors" has been assigned to the knowledgebase "Wiki Collaboration"
    And "Alice" is signed in as "alice@example.com" and viewing knowledgebase "Wiki Collaboration" as team "Editors"
    And "Bob" is signed in as "bob@example.com" and viewing knowledgebase "Wiki Collaboration" as team "Editors"
    And all connected users have synchronized presence awareness
    And the collaborative wiki seed is persisted

  # AC: P6-1
  @multi-user
  Scenario: Open entity wiki in a single client
    When "Alice" selects the node titled "Luna Rivers"
    Then "Alice" should see the wiki editor and it should be editable
    And "Alice" should see wiki content containing the seeded excerpt "Luna Rivers emerged on the music scene as a talented guitarist"

  # AC: P6-2
  @multi-user
  Scenario: Both clients see the same seeded wiki content
    When "Alice" selects the node titled "Luna Rivers"
    And "Bob" selects the node titled "Luna Rivers"
    Then both "Alice" and "Bob" should eventually see matching wiki content containing the seeded excerpt "Luna Rivers emerged on the music scene as a talented guitarist"

  # AC: P6-3
  @multi-user
  Scenario: Text typed in one client appears in the other in real-time
    Given "Alice" and "Bob" have opened the wiki for node "Luna Rivers"
    When "Alice" appends "Hello from Alice" to the wiki editor
    Then "Bob" should see "Hello from Alice" in the wiki editor within 3 seconds
    And both "Alice" and "Bob" should eventually see matching wiki content containing "Hello from Alice"

  # AC: P6-4
  @multi-user
  Scenario: Remote collaborator caret presence is rendered in the shared wiki session
    Given "Alice" and "Bob" have opened the wiki for node "Luna Rivers"
    When "Alice" places the caret in the wiki editor
    Then "Bob" should recognize "Alice" as a collaborator in the shared wiki session within 3 seconds
    And "Bob" should see a remote wiki caret for "Alice" within 3 seconds
    And "Bob" should see a remote wiki caret label for "Alice"
    And neither "Alice" nor "Bob" should have browser collaboration runtime errors

  @regression @multi-user
  Scenario: Remote collaborator selection range is rendered
    Given "Alice" and "Bob" have opened the wiki for node "Luna Rivers"
    When "Alice" selects the seeded excerpt "Luna Rivers emerged"
    Then "Bob" should see a remote wiki caret for "Alice" within 3 seconds
    And "Bob" should see a remote wiki selection for "Alice" within 3 seconds

  @regression @multi-user
  Scenario: Remote collaborator caret is removed after blur
    Given "Alice" and "Bob" have opened the wiki for node "Luna Rivers"
    And "Alice" places the caret in the wiki editor
    Then "Bob" should see a remote wiki caret for "Alice" within 3 seconds
    When "Alice" blurs the wiki editor
    Then "Bob" should not see a remote wiki caret for "Alice" within 3 seconds

  @regression @multi-user
  Scenario: Remote collaborator caret is removed after disconnect
    Given "Alice" and "Bob" have opened the wiki for node "Luna Rivers"
    And "Alice" places the caret in the wiki editor
    Then "Bob" should see a remote wiki caret for "Alice" within 3 seconds
    When "Alice" closes their browser tab
    Then "Bob" should not see a remote wiki caret for "Alice" within 35 seconds

  @regression @multi-user
  Scenario: Wiki edits stay isolated to the selected entity
    When "Alice" selects the node titled "Luna Rivers"
    And "Bob" selects the node titled "Max Thunder"
    And "Alice" appends "LUNA-ONLY-PHASE6-MARKER" to the wiki editor
    Then "Alice" should see "LUNA-ONLY-PHASE6-MARKER" in the wiki editor within 3 seconds
    And "Bob" should see wiki content containing the seeded excerpt "Max Thunder didn't just join The Neon Collective"
    And "Bob" should not see "LUNA-ONLY-PHASE6-MARKER" in the wiki editor

  # AC: P6-5
  @multi-user
  Scenario: Simultaneous typing by both users merges without conflict
    Given "Alice" and "Bob" have opened the wiki for node "Luna Rivers"
    When "Alice" and "Bob" type "ALICE-P6-MARKER" and "BOB-P6-MARKER" in the wiki editor simultaneously
    Then both "Alice" and "Bob" should converge on identical wiki content containing "ALICE-P6-MARKER" and "BOB-P6-MARKER" exactly once
    And no wiki collaboration startup or loading error should be shown in either "Alice" or "Bob" browser
    And neither "Alice" nor "Bob" should have browser collaboration runtime errors

  # AC: P6-6
  @multi-user
  Scenario: Formatting changes sync between clients
    Given "Alice" and "Bob" have opened the wiki for node "Luna Rivers"
    When "Alice" types "important text" in the wiki editor
    And "Alice" selects "important text" and applies bold formatting
    Then "Bob" should see bold text containing "important text" within 3 seconds
    And both "Alice" and "Bob" should eventually see matching wiki content containing "important text"

  @regression @multi-user
  Scenario: Collaborative wiki content survives reload and reopen
    Given "Alice" and "Bob" have opened the wiki for node "Luna Rivers"
    When "Alice" appends "RELOAD-PERSISTENCE-MARKER" to the wiki editor
    Then "Bob" should see "RELOAD-PERSISTENCE-MARKER" in the wiki editor within 3 seconds
    When "Alice" reloads the page and reopens the wiki for node "Luna Rivers"
    And "Bob" reloads the page and reopens the wiki for node "Luna Rivers"
    Then both "Alice" and "Bob" should eventually see matching wiki content containing "RELOAD-PERSISTENCE-MARKER"
    And neither "Alice" nor "Bob" should have browser collaboration runtime errors

  @story-create-entity-from-wiki @multi-user
  Scenario: A wiki-created concept synchronizes as one graph change
    Given "Alice" and "Bob" have opened the wiki for node "Luna Rivers"
    And "Alice" has room south-east of the current concept for wiki creation
    When "Alice" creates wiki concept "Collaborative Jazz" with type "genre"
    Then "Alice" should see the complete linked concept contract for "Collaborative Jazz" with type "genre"
    And "Bob" should see wiki-created concept "Collaborative Jazz" with its edge and wiki link within 2 seconds
