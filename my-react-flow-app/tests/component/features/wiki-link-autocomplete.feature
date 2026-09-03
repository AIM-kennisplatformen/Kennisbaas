@wiki @component
Feature: Wiki link autocomplete

  Background:
    Given an isolated editable wiki containing rendered text "Guitar"

  Scenario: Typing [[ opens the autocomplete and filters concepts
    When I type the wiki trigger query "the neon"
    Then the autocomplete lists "The Neon Collective" and excludes "Luna Rivers"

  Scenario: Selecting a concept inserts a wiki link resolving by UUID
    When I type the wiki trigger query "the neon"
    And I select autocomplete concept "The Neon Collective"
    Then a wiki link resolves to UUID "entity-b"

  Scenario: The keyboard shortcut opens the autocomplete
    When I press the platform modifier shift K shortcut in the editor
    Then the concept autocomplete search field is visible and enabled

  Scenario: The toolbar wiki-link button opens the autocomplete
    When I select rendered text "Guitar"
    And I activate the visible Wiki Link toolbar action
    Then the concept autocomplete search field is visible and enabled

  Scenario: Create new opens the type selector in creation mode
    When I type the wiki trigger query "Brand New Concept"
    And I activate Create new
    Then the type selector offers genre and Keep it untyped

  Scenario: Type selection creates the complete linked concept contract
    When I type the wiki trigger query "Jazz Fusion"
    And I activate Create new
    And I select type "genre" from the type selector
    Then created concept "entity-created-1" has label "Jazz Fusion", type "genre", unplaced state, and south-east position
    And edge "edge-created-1" connects the current concept to "entity-created-1" with placeholder label
    And wiki "entity-created-1" is registered with an empty collaborative root
    And a wiki link resolves to UUID "entity-created-1"

  Scenario: Created concept enters the todo list without changing the current concept
    When I type the wiki trigger query "Jazz Fusion"
    And I activate Create new
    And I select type "genre" from the type selector
    Then "Jazz Fusion" appears in the todo list because it has no wiki article
    And current concept "entity-a" and its editor remain active

  Scenario: Escape keeps the created concept untyped
    When I type the wiki trigger query "Unclassified Sound"
    And I activate Create new
    And I press Escape in the type selector
    Then created concept "entity-created-1" remains an unplaced UFC with its edge and wiki link

  Scenario: Escape dismisses the autocomplete and keeps the typed text
    When I type the wiki trigger query "the neon"
    And I press Escape in the autocomplete
    Then the autocomplete is absent and exact typed query "the neon" remains

  Scenario: The keyboard shortcut seeds the search with the selected text
    When I select rendered text "Guitar"
    And I press the platform modifier shift K shortcut in the editor
    Then the autocomplete query is exactly "Guitar"

  Scenario: Create new is disabled when the query exactly matches a concept
    When I type the wiki trigger query "The Neon Collective"
    Then Create new is disabled and the exact existing concept is listed
