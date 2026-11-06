Feature: Matching graph versions before collaborative editing
  Scenario: An incompatible graph explains how to reopen safely
    Given the collaborative graph reports an incompatible record format
    Then the startup screen requires a refresh or update and offers no retry

  Scenario: An incompatible graph does not claim local edits were saved
    Given the incompatible graph still has unconfirmed local edits
    Then the startup screen warns that those edits must not be assumed saved
