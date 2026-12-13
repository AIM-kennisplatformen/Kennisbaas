@published-site
Feature: Publish a knowledge base for readers

  As an editor with full access
  I want to publish a captured snapshot of my knowledge base
  So that anyone can read it at its public address without seeing later edits

  @multi-user @critical
  Scenario: A full-access editor publishes a point-in-time snapshot
    Given "Alice" and "Bob" are viewing the same shared knowledgebase
    And "Alice" sees the publishing state "Under construction"
    And "Alice" notes the concept id of "Midnight Dreams"
    And "Alice" notes the concept id of "Luna Rivers"
    And "Alice" notes the concept id of "Max Thunder"
    # Alice's wiki edit is still pending; Bob's rename is already shared.
    And "Alice" selects the node titled "Midnight Dreams"
    And "Alice" appends "Pending wiki sentence from Alice." to the wiki editor
    And "Bob" renames node "Luna Rivers" to "Luna Shared" through the graph UI
    And "Alice" should see node "Luna Rivers" with title "Luna Shared" within 10 seconds
    When "Alice" presses Publish and confirms that the knowledgebase becomes public
    Then "Alice" is told that the site is published
    # This edit comes after the capture point.
    When "Bob" renames node "Max Thunder" to "Max Later" through the graph UI
    Then "Alice" should see node "Max Thunder" with title "Max Later" within 10 seconds
    When an anonymous reader opens the homepage of the site of the knowledgebase of "Alice"
    Then the reader sees "Luna Rivers" listed as "Luna Shared"
    And the reader sees "Max Thunder" listed as "Max Thunder"
    And the reader does not see the title "Max Later"
    When the reader opens the concept page of "Midnight Dreams"
    Then the reader sees the article text "Pending wiki sentence from Alice."
    When the reader opens the concept page of "Luna Rivers"
    Then the reader sees the concept titled "Luna Shared"
    When the reader opens the concept page of "Max Thunder"
    Then the reader sees the concept titled "Max Thunder"
    And the reader does not see the title "Max Later"

  Scenario: A knowledge base that was never published shows Under construction
    Given "Alice" is viewing the knowledge graph alone in a shared knowledgebase
    And "Alice" notes the concept id of "Luna Rivers"
    When an anonymous reader opens the homepage of the site of the knowledgebase of "Alice"
    Then the reader sees the Under construction page named after the knowledgebase of "Alice"
    And the page tells search engines not to index it
    And the reader gets a 404 for the concept page of "Luna Rivers"

  Scenario: An admin takedown returns the site to Under construction for an open reader
    Given "Alice" is viewing the knowledge graph alone in a shared knowledgebase
    And "Alice" notes the concept id of "Luna Rivers"
    And "Alice" has published the knowledgebase for the first time
    And an anonymous reader opens the homepage of the site of the knowledgebase of "Alice"
    And the reader sees "Luna Rivers" listed as "Luna Rivers"
    When an admin takes down the site of the knowledgebase of "Alice"
    And the reader searches for "Luna"
    Then the reader is told that the site is not available
    When the reader reloads the site
    Then the reader sees the Under construction page named after the knowledgebase of "Alice"
    And the reader gets a 404 for the concept page of "Luna Rivers"

  Scenario: The legacy public address redirects to the public homepage
    Given "Alice" is viewing the knowledge graph alone in a shared knowledgebase
    When an anonymous reader opens the legacy public address of the knowledgebase of "Alice"
    Then the reader is at the public homepage of the knowledgebase of "Alice"

  @multi-user
  Scenario: Open in editor appears only for a signed-in user with access
    Given "Alice" is viewing the knowledge graph alone in a shared knowledgebase
    And "Alice" notes the concept id of "Luna Rivers"
    And "Alice" has published the knowledgebase for the first time
    When "Alice" opens the homepage of the site in a new tab of their signed-in browser
    Then the reader sees an Open in editor link to the knowledgebase of "Alice"
    # A new tab has no per-tab session entry: the editor enters by itself for a member
    # with exactly one eligible team ("Alice" has one).
    When "Alice" opens the concept page of "Luna Rivers" in a new tab of their signed-in browser
    And the reader presses Open in editor
    Then the reader lands in the editor with "Luna Rivers" focused
    When an anonymous reader opens the homepage of the site of the knowledgebase of "Alice"
    Then the reader sees no Open in editor link

  Scenario: A visitor who is not signed in finds published sites on the start page
    Given "Alice" is viewing the knowledge graph alone in a shared knowledgebase
    And "Alice" has published the knowledgebase for the first time
    And another knowledgebase exists that was never published
    When a visitor who is not signed in opens the start page
    Then the visitor sees the knowledgebase of "Alice" listed as a link
    And the visitor does not see the knowledgebase that was never published
    When the visitor follows the link to the knowledgebase of "Alice"
    Then the reader is at the public homepage of the knowledgebase of "Alice"
