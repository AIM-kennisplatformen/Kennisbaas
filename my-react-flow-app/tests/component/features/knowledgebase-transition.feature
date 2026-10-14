Feature: Waiting for a knowledgebase transition
  Scenario: A transition cannot be dismissed while its destination is loading
    Then the wait dialog blocks interaction and cannot be dismissed with Escape

  Scenario: Failed entry returns control to the unchanged current view
    Then dismissing a failed entry restores interaction with the unchanged current view
