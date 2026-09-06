@component @collaboration-safety
Feature: Preventive collaboration safety

  Scenario: An interrupted connection keeps a visible absolute editing countdown
    Then the status says changes are tab-only and editing pauses in 02:00

  Scenario: Editing pauses without moving focus or disabling inspection
    Then the focused inspection control remains focused and the pause is announced as an alert


  Scenario: Paused editing blocks graph and wiki mutation families
    Then title editing, deletion, and wiki input leave the shared document unchanged

  Scenario: Paused editing preserves navigation, selection, inspection, and copying
    Then a concept can still be opened and its wiki text selected and copied

  Scenario: Reconnection does not claim changes are saved before confirmation
    Then restored connection status distinguishes pending, failed, and server-confirmed saving

  Scenario: A changed room generation reports discarded unconfirmed edits
    Then the status alerts that the current server version replaced the disconnected session
