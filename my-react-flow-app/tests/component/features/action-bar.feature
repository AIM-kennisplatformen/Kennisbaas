Feature: One grouped editor action bar

  Scenario Outline: Every enabled action has visible hover and keyboard focus
    Given all editor actions are available
    When I hover the "<action>" control
    Then its hover fill is visibly different from the resting bar
    When I reach that control with Tab
    Then its focus indicator is visible without being clipped

    Examples:
      | action |
      | cut    |
      | copy   |
      | paste  |
      | undo   |
      | redo   |
      | fit    |
      | help   |

  Scenario: Disabled actions are clearly inactive but remain keyboard accessible
    Given the editor actions are unavailable during an animation
    Then the unavailable icons are clearly faded
    When I Tab through and activate the unavailable actions
    Then every unavailable action keeps focus without running a command

  Scenario: Clipboard history and view actions share one bar
    Given all editor actions are available
    Then clipboard history and view controls share one background with group dividers
    And the help circle extends above and below that bar

  Scenario: The protruding help control remains clickable on a narrow screen
    Given all editor actions are available on a narrow screen
    Then the full bar and all its controls fit on screen
    When I click the part of the help circle above the bar
    Then the help manual opens
