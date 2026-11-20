Feature: Matching Changes capture before collaborative editing
  A version mismatch pauses editing without pretending local work was saved or retrying an incompatible protocol.

  Scenario: Missing Changes capture support blocks startup
    Given the collaboration service advertises graph format 3 without Changes capture support
    Then editing is paused for a matching-version update without a retry control
    And no connection or retry loop can bypass that version block

  Scenario: A different Changes capture format blocks startup
    Given the collaboration service advertises graph format 3 and Changes capture format 7
    Then editing is paused for a matching-version update without a retry control
    And no connection or retry loop can bypass that version block

  Scenario: Legacy action-only Changes capture blocks startup
    Given the collaboration service advertises graph format 3 and Changes capture format 1
    Then editing is paused for a matching-version update without a retry control
    And no connection or retry loop can bypass that version block

  Scenario: An incompatible backend cannot be opened as an offline graph
    Given startup reports HTTP 409 ACTIVITY_BACKEND_INCOMPATIBLE
    Then editing is paused for a matching-version update without a retry control
    And no connection or retry loop can bypass that version block

  Scenario: Matching Changes capture permits normal ready editing
    Given graph format 3 and Changes capture format 6 open the shared graph
    Then the ready connection sends activity capture format 6 independently of graph format 3
    And a real guarded concept label edit updates the shared document

  Scenario: Capture authentication denial permanently pauses an open editor
    Given a matching shared graph has an unconfirmed local concept label edit
    When authentication denies ACTIVITY_FORMAT_MISMATCH
    Then editing is paused for a matching-version update without a retry control
    And the local label stays unconfirmed and further edits are refused
    And late callbacks and reconnect attempts cannot reopen editing

  Scenario: Capture mismatch closure never enters offline editing grace
    Given a matching shared graph has an unconfirmed local concept label edit
    When the connection closes with ACTIVITY_FORMAT_MISMATCH
    Then editing is paused for a matching-version update without a retry control
    And the local label stays unconfirmed and further edits are refused
    And late callbacks and reconnect attempts cannot reopen editing

  Scenario: Graph format mismatch keeps priority over capture mismatch
    Given both graph format 1 and Changes capture format 7 are incompatible
    Then the existing graph-version block takes priority over Changes capture
    And no connection or retry loop can bypass that version block

  Scenario: Legacy label-only Changes capture blocks startup
    Given the collaboration service advertises graph format 3 and Changes capture format 2
    Then editing is paused for a matching-version update without a retry control
    And no connection or retry loop can bypass that version block

  Scenario: Legacy lifecycle-only Changes capture blocks startup
    Given the collaboration service advertises graph format 3 and Changes capture format 3
    Then editing is paused for a matching-version update without a retry control
    And no connection or retry loop can bypass that version block

  Scenario: Legacy property-only Changes capture blocks startup
    Given the collaboration service advertises graph format 3 and Changes capture format 4
    Then editing is paused for a matching-version update without a retry control
    And no connection or retry loop can bypass that version block

  Scenario: Legacy layout-only Changes capture blocks startup
    Given the collaboration service advertises graph format 3 and Changes capture format 5
    Then editing is paused for a matching-version update without a retry control
    And no connection or retry loop can bypass that version block
