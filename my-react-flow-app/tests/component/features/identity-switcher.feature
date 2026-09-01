@component @identity
Feature: Unified knowledgebase and team switcher

  Scenario: Hovering the knowledge base half highlights the combined trigger
    Then the knowledge base half produces a combined hover highlight

  Scenario: Hovering the team half highlights the combined trigger
    Then the team half produces the same combined hover highlight

  Scenario: Keyboard focus on the team half highlights the combined trigger
    Then keyboard focus highlights the combined trigger

  Scenario: Both halves keep distinct accessible names and open the same menu
    Then both named halves open the same single popover

  Scenario: The switcher menu mirrors the knowledge base and team panel as a table
    Then the menu renders exact knowledgebase and team cells in a table

  Scenario: Reopening the switcher shows cached knowledgebases before the refresh resolves
    Then cached choices render on the first request-gated frame

  Scenario: A successful background refresh updates the switcher without closing it
    Then a successful refresh replaces cached choices in the open popover

  Scenario: A failed background refresh keeps the cached choices usable
    Then a failed refresh preserves an enabled cached choice and reports the refresh error
