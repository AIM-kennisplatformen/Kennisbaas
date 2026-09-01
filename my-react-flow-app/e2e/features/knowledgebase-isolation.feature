@knowledgebase-isolation @serial
Feature: Knowledgebase routing, sharing, and isolation

  As a signed-in collaborator
  I want knowledgebases to own graph data and collaboration rooms
  So that teams can share one knowledgebase without leaking into another

  Background:
    Given the users registry has been reset to the bootstrap admin
    And a registered user "alice@example.com" named "Alice" with password "alice-pass-123"
    And a registered user "bob@example.com" named "Bob" with password "bob-pass-123"
    And a registered user "charlie@example.com" named "Charlie" with password "charlie-pass-123"

  @routing @smoke
  Scenario: Canonical knowledgebase route connects to the knowledgebase room
    Given a knowledgebase named "Music" with schema "music" exists
    And a team named "Curators" exists
    And "alice@example.com" belongs to the team "Curators"
    And the team "Curators" has been assigned to the knowledgebase "Music"
    When "Alice" signs in as "alice@example.com" and opens knowledgebase "Music" as team "Curators" through the UI
    Then "Alice" should be at knowledgebase URL "/kb/music"
    And "Alice" should be connected to Y.js room "kb-music"

  @routing
  Scenario: Root URL shows the signed-in knowledgebase chooser
    Given "Alice" is signed in as "alice@example.com"
    When "Alice" opens the root URL
    Then "Alice" should see the knowledgebase chooser

  @isolation @critical @multi-user
  Scenario: Different knowledgebases use isolated Y.js rooms and graph databases
    Given a knowledgebase named "Music" with schema "music" exists
    And a knowledgebase named "Cuisine" with schema "culinary" exists
    And a team named "Curators" exists
    And a team named "Chefs" exists
    And "alice@example.com" belongs to the team "Curators"
    And "bob@example.com" belongs to the team "Chefs"
    And the team "Curators" has been assigned to the knowledgebase "Music"
    And the team "Chefs" has been assigned to the knowledgebase "Cuisine"
    And "Alice" is signed in as "alice@example.com" and viewing knowledgebase "Music" as team "Curators"
    And "Bob" is signed in as "bob@example.com" and viewing knowledgebase "Cuisine" as team "Chefs"
    Then "Alice" should be connected to Y.js room "kb-music"
    And "Bob" should be connected to Y.js room "kb-cuisine"
    And knowledgebases "Music" and "Cuisine" should use different backing graph databases

  @isolation @critical @multi-user
  Scenario: A graph mutation stays isolated from another knowledgebase
    Given a knowledgebase named "Music" with schema "music" exists
    And a knowledgebase named "Cuisine" with schema "culinary" exists
    And a team named "Curators" exists
    And a team named "Chefs" exists
    And "alice@example.com" belongs to the team "Curators"
    And "bob@example.com" belongs to the team "Chefs"
    And the team "Curators" has been assigned to the knowledgebase "Music"
    And the team "Chefs" has been assigned to the knowledgebase "Cuisine"
    And "Alice" is signed in as "alice@example.com" and viewing knowledgebase "Music" as team "Curators"
    And "Bob" is signed in as "bob@example.com" and viewing knowledgebase "Cuisine" as team "Chefs"
    When "Alice" creates an entity titled "Music Only" through the graph UI
    Then "Alice" should see node "Music Only" in the graph
    But "Bob" should not see node "Music Only" during a 3 second stable observation
    And the backing graph database for knowledgebase "Music" should contain label "Music Only"
    But the backing graph database for knowledgebase "Cuisine" should not contain label "Music Only"

  @sync @critical @multi-user
  Scenario: Different assigned teams share one knowledgebase graph
    Given a knowledgebase named "Music" with schema "music" exists
    And a team named "Curators" exists
    And a team named "Researchers" exists
    And "alice@example.com" belongs to the team "Curators"
    And "charlie@example.com" belongs to the team "Researchers"
    And the team "Curators" has been assigned to the knowledgebase "Music"
    And the team "Researchers" has been assigned to the knowledgebase "Music"
    And "Alice" is signed in as "alice@example.com" and viewing knowledgebase "Music" as team "Curators"
    And "Charlie" is signed in as "charlie@example.com" and viewing knowledgebase "Music" as team "Researchers"
    When "Alice" creates an entity titled "Shared Across Teams" through the graph UI
    Then "Charlie" should see node "Shared Across Teams" in the graph within 5 seconds
    And "Alice" and "Charlie" should both be connected to Y.js room "kb-music"

  @ui
  Scenario: Header displays separate knowledgebase and team labels
    Given a knowledgebase named "Music" with schema "music" exists
    And a team named "Curators" exists
    And "alice@example.com" belongs to the team "Curators"
    And the team "Curators" has been assigned to the knowledgebase "Music"
    When "Alice" signs in as "alice@example.com" and opens knowledgebase "Music" as team "Curators" through the UI
    Then "Alice" should see knowledgebase label "Music"
    And "Alice" should see team label "Curators" separately from the knowledgebase label

  @ui @switcher
  Scenario: Grouped switcher changes the selected knowledgebase and team
    Given a knowledgebase named "Music" with schema "music" exists
    And a knowledgebase named "Cuisine" with schema "culinary" exists
    And a team named "Curators" exists
    And a team named "Chefs" exists
    And "alice@example.com" belongs to the team "Curators"
    And "alice@example.com" belongs to the team "Chefs"
    And the team "Curators" has been assigned to the knowledgebase "Music"
    And the team "Chefs" has been assigned to the knowledgebase "Cuisine"
    And "Alice" is signed in as "alice@example.com" and viewing knowledgebase "Music" as team "Curators"
    When "Alice" opens the grouped knowledgebase and team switcher through the UI
    And "Alice" chooses knowledgebase "Cuisine" under team "Chefs" through the UI
    Then "Alice" should be at knowledgebase URL "/kb/cuisine"
    And "Alice" should see knowledgebase label "Cuisine"
    And "Alice" should see team label "Chefs" separately from the knowledgebase label
    And "Alice" should be connected to Y.js room "kb-cuisine"

  @edge-case
  Scenario: Hyphenated knowledgebase slug remains canonical
    Given a knowledgebase named "Market Research 2026" with schema "music" exists
    And a team named "Analysts" exists
    And "alice@example.com" belongs to the team "Analysts"
    And the team "Analysts" has been assigned to the knowledgebase "Market Research 2026"
    When "Alice" signs in as "alice@example.com" and opens knowledgebase "Market Research 2026" as team "Analysts" through the UI
    Then "Alice" should be at knowledgebase URL "/kb/market-research-2026"
    And "Alice" should be connected to Y.js room "kb-market-research-2026"

  @regression @crud
  Scenario: Entity CRUD works inside a knowledgebase
    Given a knowledgebase named "Regression" with schema "music" exists
    And a team named "Editors" exists
    And "alice@example.com" belongs to the team "Editors"
    And the team "Editors" has been assigned to the knowledgebase "Regression"
    And "Alice" is signed in as "alice@example.com" and viewing knowledgebase "Regression" as team "Editors"
    When "Alice" creates an entity titled "CRUD Entity" through the graph UI
    Then "Alice" should see node "CRUD Entity" in the graph
    When "Alice" renames node "CRUD Entity" to "CRUD Updated" through the graph UI
    Then "Alice" should see node "CRUD Updated" in the graph
    When "Alice" deletes node "CRUD Updated" through the graph UI
    Then "Alice" should not see node "CRUD Updated" in the graph