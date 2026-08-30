@auth @serial
Feature: Unified knowledgebase/team switcher trigger and cached menu (issue #98)

  The knowledgebase and team labels in the identity panel open one shared
  selection menu, so hovering or focusing either half must highlight the whole
  combined trigger, not just that half. Reopening the menu should show the
  last-known knowledgebases and teams immediately (from cache) while a
  background refresh runs, rather than showing "Loading…" every time.

  # AC: hovering either half highlights the whole combined trigger, and the
  # highlight is visibly stronger than the old individual slate-50 hover.
  Scenario: Hovering the knowledge base half highlights the combined trigger
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph is visible
    Then the combined knowledge base and team switcher trigger should not be highlighted
    When I hover over the knowledge base label
    Then the combined knowledge base and team switcher trigger should be highlighted

  Scenario: Hovering the team half highlights the combined trigger
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph is visible
    When I hover over the team label
    Then the combined knowledge base and team switcher trigger should be highlighted
    When I stop hovering the switcher trigger
    Then the combined knowledge base and team switcher trigger should not be highlighted

  # AC: keyboard focus within either half applies the same combined highlight.
  Scenario: Keyboard focus on the team half highlights the combined trigger
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph is visible
    When I focus the team label with the keyboard
    Then the combined knowledge base and team switcher trigger should be highlighted

  # AC: both halves stay individually named, and either half opens the menu.
  Scenario: Both halves keep distinct accessible names and open the same menu
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph is visible
    Then the knowledge base label and team label have distinct accessible names
    When I open the knowledgebase switcher via the team label
    Then the knowledgebase choices should load promptly

  Scenario: The switcher menu mirrors the knowledge base and team panel as a table
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph is visible
    When I open the knowledgebase switcher via the team label
    Then the switcher should not show a redundant title
    And the switcher should show Knowledge base and Team table columns
    And the current switcher row should match the identity panel

  # AC: after one successful load, reopening shows cached content on the first
  # frame, and opening always starts a background refresh.
  Scenario: Reopening the switcher shows cached knowledgebases before the refresh resolves
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph is visible
    And the next knowledgebase access response is held until released
    When I open the knowledgebase switcher
    Then the switcher should show a loading state
    When I release the held knowledgebase access response
    Then the switcher should list the current knowledgebase
    When I close the knowledgebase switcher
    And the next knowledgebase access response is held until released
    And I open the knowledgebase switcher
    Then the switcher should show cached knowledgebases immediately
    When I release the held knowledgebase access response
    Then the knowledgebase choices should load promptly

  # AC: a successful refresh replaces cached content in place without closing.
  Scenario: A successful background refresh updates the switcher without closing it
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph is visible
    When I open the knowledgebase switcher
    Then the knowledgebase choices should load promptly
    When I close the knowledgebase switcher
    And the admin creates a knowledgebase named "Switcher Refresh Target" with schema "music"
    And I open the knowledgebase switcher
    Then the switcher should list knowledgebase "Switcher Refresh Target"
    And the knowledgebase switcher popover should still be visible

  # AC: a failed refresh keeps cached content visible and reports a
  # non-blocking error rather than replacing the list with a hard error.
  Scenario: A failed background refresh keeps the cached choices usable
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph is visible
    When I open the knowledgebase switcher
    Then the knowledgebase choices should load promptly
    When I close the knowledgebase switcher
    And the next knowledgebase access response will fail with a server error
    And I open the knowledgebase switcher
    Then the switcher should show cached knowledgebases immediately
    And the switcher should show a non-blocking refresh error

  # AC: the cache is scoped to the signed-in user and cleared on logout / login
  # as a different user.
  Scenario: The cache does not leak between a logged-out admin and a different signed-in user
    Given the users registry has been reset to the bootstrap admin
    And a registered user "alice@example.com" named "Alice" with password "alice-pass-123"
    And a knowledgebase named "Alice Solo KB" with schema "music" exists
    And a team named "Solo Curators" exists
    And "alice@example.com" belongs to the team "Solo Curators"
    And the team "Solo Curators" has been assigned to the knowledgebase "Alice Solo KB"
    And a knowledgebase named "Admin Only KB" with schema "music" exists
    And the bootstrap admin signs in and opens the knowledgebase "Admin Only KB" as administrator
    And the graph is visible
    When I open the knowledgebase switcher
    Then the switcher should list knowledgebase "Admin Only KB"
    When I close the knowledgebase switcher
    And they log out
    And they submit the login form with email "alice@example.com" and password "alice-pass-123"
    Then the graph should become usable
    When I open the knowledgebase switcher
    Then the switcher should list knowledgebase "Alice Solo KB"
    And the switcher should not list knowledgebase "Admin Only KB"
