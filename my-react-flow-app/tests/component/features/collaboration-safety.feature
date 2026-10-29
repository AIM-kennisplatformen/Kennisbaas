@component @collaboration-safety
Feature: Preventive collaboration safety

  Scenario: An interrupted connection keeps a visible absolute editing countdown
    Then the countdown advances without restarting the warning or repeating its announcement

  Scenario: Editing pauses without moving focus or disabling inspection
    Then the focused inspection control remains focused and the pause is announced as an alert


  Scenario: Paused editing blocks graph and wiki mutation families
    Then title editing, deletion, and wiki input leave the shared document unchanged

  Scenario: Paused editing preserves navigation, selection, inspection, and copying
    Then a concept can still be opened and its wiki text selected and copied

  Scenario: Accepted changes look saved while the database catches up
    Then the saved status keeps the acceptance time before and after database application

  Scenario: Connection warnings stay above dialogs without stealing focus
    Then a connection warning remains in front of an open dialog and preserves its focused control

  Scenario: A changed room generation reports discarded unconfirmed edits
    Then the status alerts that the current server version replaced the disconnected session

  Scenario: An unchanged TypeDB baseline needs no journal timestamp
    Then the accepted baseline displays its durable TypeDB checkpoint without inventing an acceptance time
