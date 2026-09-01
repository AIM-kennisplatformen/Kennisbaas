@graph @title-editing
Feature: Concept title editing (canvas and detail panel)

  As a user of the knowledge graph
  I want to rename a concept's title from either the canvas card or the
  detail panel, with immediate collaborative persistence
  So that renaming a concept is reliable regardless of which surface I use

  # Regression coverage for Kennisbaas #100 / story #4. Every scenario drives
  # the real rename input (never `window.ydoc` directly) so a broken editor
  # interaction — not just a broken persistence path — would be caught.

  Background:
    Given I am authenticated and authorized for a unique music knowledgebase
    And Y.js has entities loaded
    And there are at least two nodes on the canvas

  # ── Canvas entry paths ──────────────────────────────────────────────────

  @critical
  Scenario: Double-clicking a canvas node title opens rename mode with the title selected
    When I double-click the node titled "Luna Rivers"
    Then the node titled "Luna Rivers" should be in rename mode
    And the rename input text should be fully selected

  Scenario: Context-menu Edit Title opens the same canvas rename input
    When I right-click the node titled "Luna Rivers"
    And I choose "Edit Title" from the context menu
    Then the node titled "Luna Rivers" should be in rename mode

  @critical
  Scenario: Typing in the canvas rename input updates Y.js immediately
    When I double-click the node titled "Luna Rivers"
    And I type "Luna Rivers Renamed" into the rename input
    Then Y.js should have node titled "Luna Rivers Renamed"

  Scenario: Enter commits the canvas rename and exits edit mode
    When I double-click the node titled "Luna Rivers"
    And I type "Luna Enter Commit" into the rename input
    And I press Enter in the rename input
    Then the node titled "Luna Enter Commit" should not be in rename mode
    And Y.js should have node titled "Luna Enter Commit"

  Scenario: Tab commits the canvas rename and exits edit mode
    When I double-click the node titled "Luna Rivers"
    And I type "Luna Tab Commit" into the rename input
    And I press Tab in the rename input
    Then the node titled "Luna Tab Commit" should not be in rename mode
    And Y.js should have node titled "Luna Tab Commit"

  Scenario: Clicking away from the canvas rename input commits the new value
    When I double-click the node titled "Luna Rivers"
    And I type "Luna Click Away" into the rename input
    And I click on empty canvas
    Then the node titled "Luna Click Away" should not be in rename mode
    And Y.js should have node titled "Luna Click Away"

  @critical
  Scenario: Escape restores the canvas title from before the edit started
    When I double-click the node titled "Luna Rivers"
    And I type "Luna Escape Discard" into the rename input
    And I press Escape in the rename input
    Then the node titled "Luna Rivers" should not be in rename mode
    And Y.js should have node titled "Luna Rivers"
    And Y.js should not have node titled "Luna Escape Discard"

  Scenario: Selecting text in the canvas rename input does not drag the node or pan the canvas
    When I double-click the node titled "Luna Rivers"
    And I note the current viewport
    And I note the position of node "Luna Rivers"
    And I select text in the rename input by dragging
    Then the viewport should not have changed
    And node "Luna Rivers" should not have moved

  # ── Detail-panel entry path ─────────────────────────────────────────────

  @critical
  Scenario: Clicking the detail-panel title opens its title input
    When I focus the node titled "Max Thunder"
    And I click the detail panel title
    Then the detail panel title input should be visible
    And the detail panel title input should contain "Max Thunder"

  Scenario: Enter commits a detail-panel rename
    When I focus the node titled "Max Thunder"
    And I click the detail panel title
    And I type "Max Enter Commit" into the detail panel title input
    And I press Enter in the detail panel title input
    Then the detail panel title input should not be visible
    And the detail panel heading should read "Max Enter Commit"
    And Y.js should have node titled "Max Enter Commit"

  Scenario: Tab commits a detail-panel rename
    When I focus the node titled "Max Thunder"
    And I click the detail panel title
    And I type "Max Tab Commit" into the detail panel title input
    And I press Tab in the detail panel title input
    Then the detail panel title input should not be visible
    And Y.js should have node titled "Max Tab Commit"

  Scenario: Blurring the detail-panel title input commits the rename
    When I focus the node titled "Max Thunder"
    And I click the detail panel title
    And I type "Max Blur Commit" into the detail panel title input
    And I click elsewhere in the detail panel
    Then the detail panel title input should not be visible
    And Y.js should have node titled "Max Blur Commit"

  @critical
  Scenario: Escape reverts a detail-panel rename and closes the panel
    When I focus the node titled "Max Thunder"
    And I click the detail panel title
    And I type "Max Escape Discard" into the detail panel title input
    And I press Escape in the detail panel title input
    Then the detail panel should not be visible
    And Y.js should have node titled "Max Thunder"
    And Y.js should not have node titled "Max Escape Discard"

  # ── Cross-surface propagation ───────────────────────────────────────────

  @critical
  Scenario: Renaming on the canvas updates the open detail panel
    When I focus the node titled "Sophie Blake"
    And I double-click the node titled "Sophie Blake"
    And I type "Sophie Canvas To Panel" into the rename input
    And I press Enter in the rename input
    Then the detail panel heading should read "Sophie Canvas To Panel"

  @critical
  Scenario: Renaming in the detail panel updates the canvas card
    When I focus the node titled "Marcus Stone"
    And I click the detail panel title
    And I type "Marcus Panel To Canvas" into the detail panel title input
    And I press Enter in the detail panel title input
    Then I should see a node titled "Marcus Panel To Canvas"

  # ── Persistence ──────────────────────────────────────────────────────────

  Scenario: A successful title edit survives reload
    When I double-click the node titled "Elena Frost"
    And I type "Elena Survives Reload" into the rename input
    And I press Enter in the rename input
    And Y.js should have node titled "Elena Survives Reload"
    And the knowledgebase document is flushed to the backend
    And I reload the page
    Then Y.js should have node titled "Elena Survives Reload"
    And I should see a node titled "Elena Survives Reload"

  # ── Collaborative propagation ───────────────────────────────────────────

  @critical @multi-user
  Scenario: A character-level canvas rename by one client appears live for another
    Given two clients are connected to the same shared knowledgebase for title editing
    When "Alice" double-clicks the node titled "Luna Rivers"
    And "Alice" types "Collab Renamed Live" into the rename input
    Then "Bob" should see Y.js node titled "Collab Renamed Live"
    And "Bob" should see a node titled "Collab Renamed Live" on the canvas
