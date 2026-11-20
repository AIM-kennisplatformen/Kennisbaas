@auth @management-tabs
Feature: Management drawer tabs

  The management drawer keeps the graph in place while signed-in users move
  between the management pages available to their role.

  Scenario: A member sees only member management tabs
    Given a member is viewing a knowledge graph for management tabs
    When they open Teams from the current-user menu
    Then the management tab list should contain, in order:
      | Teams   |
      | Account |
    And the management drawer should show the Teams panel

  Scenario: An administrator sees every management tab
    Given an administrator is viewing a knowledge graph for management tabs
    When they open Teams from the current-user menu
    Then the management tab list should contain, in order:
      | Teams           |
      | Account         |
      | Knowledge bases |
      | Users           |
      | Online          |
    When they select the "Account" management tab
    Then the management drawer should show the Account panel
    When they select the "Knowledge bases" management tab
    Then the management drawer should show the Knowledge bases panel
    When they select the "Users" management tab
    Then the management drawer should show the Users panel
    And the original management drawer should still be open
    And the management tabs should not contain avatar-menu actions

  Scenario Outline: An administrator opens a management destination directly from the avatar menu
    Given an administrator is viewing a knowledge graph for management tabs
    When they open "<destination>" from the current-user menu
    Then the "<destination>" management tab should be selected
    And the management drawer should show the "<destination>" panel as its only drawer

    Examples:
      | destination     |
      | Account         |
      | Knowledge bases |
      | Users           |

  Scenario: Tab selection preserves the drawer, graph, URL history, and selected record
    Given a member is viewing a knowledge graph for management tabs
    When they open Teams from the current-user menu
    And they note the management drawer and collaboration document
    And they select their team in the management drawer
    Then the canonical management URL should select that team in the Teams panel
    When they select the "Account" management tab
    Then the canonical management URL should select only the Account panel
    And the original management drawer should still be open
    And the active collaboration document should not have reconnected
    And the "Account" management tab should be selected
    When they press the browser back button in management history
    Then the canonical management URL should select that team in the Teams panel
    And the selected team detail should be restored
    And the original management drawer should still be open
    When they reload the management drawer
    Then the "Teams" management tab should be selected
    And the selected team detail should be restored
    When they press the browser forward button in management history
    Then the canonical management URL should select only the Account panel
    And the "Account" management tab should be selected

  Scenario: Reload restores the non-default Account tab exactly
    Given a member is viewing a knowledge graph for management tabs
    When they open Teams from the current-user menu
    And they select the "Account" management tab
    Then the canonical management URL should select only the Account panel
    When they reload the management drawer
    Then the canonical management URL should select only the Account panel
    And the "Account" management tab should be selected
    And the management drawer should show the "Account" panel as its only drawer

  Scenario: Closing by keyboard or button restores focus to the current-user avatar
    Given a member is viewing a knowledge graph for management tabs
    When they open Teams from the current-user menu
    And they press Escape in the management drawer tabs
    Then the management drawer should close
    And focus should return to the current-user avatar
    When they reopen Teams from the current-user menu
    And they use the management drawer close button
    Then the management drawer should close
    And focus should return to the current-user avatar

  Scenario: Management tabs support keyboard selection
    Given a member is viewing a knowledge graph for management tabs
    When they open Teams from the current-user menu
    And they press Home on the active management tab
    Then management history should not gain an entry
    And the "Teams" management tab should be selected
    When they move to the next management tab with the keyboard
    Then the "Account" management tab should be selected
    And the canonical management URL should select only the Account panel

  Scenario: Administrator tabs remain usable across animated panel-specific widths
    Given an administrator is viewing a knowledge graph for management tabs
    When they open Teams from the current-user menu
    Then the management drawer should use the wide width
    And every management tab should be usable in the wide drawer
    When they select the "Account" management tab
    Then the management drawer should animate from wide to compact width
    And every management tab should be usable in the compact drawer
    When they select the "Knowledge bases" management tab
    Then the management drawer should animate from compact to medium width
    And every management tab should be usable in the medium drawer
    When they select the "Users" management tab
    Then the management drawer should use the medium width
    And every management tab should be usable in the medium drawer
    And the original management drawer should still be open
