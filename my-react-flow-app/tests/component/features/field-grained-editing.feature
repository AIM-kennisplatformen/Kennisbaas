Feature: Field-grained collaborative graph editing
  Scenario: A draft cannot enter a replaced concept type even when its name returns
    Given the musician properties are open with a focused birth year
    When another collaborator changes the type to band and back to musician
    And I continue typing in the original birth year input
    Then the replaced type has no stale birth year and the independent title and position survive

  Scenario: Optional properties and the last subset tag can be cleared
    Given the musician properties contain a birth year and one selected subset tag
    When I empty the birth year and remove the selected subset tag
    Then both controls show empty values and their collaborative fields are cleared

  Scenario: Paused editing rejects property changes without showing an accepted value
    Given the musician properties are open while editing is paused
    When I replace the birth year with another value
    Then the original birth year remains visible and stored

  Scenario: A text field can add and remove distinct values
    Given the Data panel shows an existing alias
    When I add "Luna, Jr." as an alias and try to add it again
    Then both distinct aliases are visible and stored separately
    When I remove both aliases
    Then the alias field is empty and its stored list is cleared

  Scenario: Needed choices can be cleared and filled again
    Given the finished concept has a recording status and one style
    Then the choice fields say they are needed to finish, not required to save
    When I clear the status and remove the last style
    Then both fields are stored empty and listed as needed
    When I fill both choice fields again
    Then the concept is finished again

  Scenario: Multi-value fields store values in their schema types
    Given the Data panel has empty numeric, yes-no and date-time lists
    When I add recording year 0, rating 4.5, false and a session time
    Then the stored lists contain a number, a decimal, a boolean and a date-time respectively

  Scenario: A pending list value cannot be saved into a replaced concept type
    Given I have typed but not added a new alias
    When another collaborator changes the type away and back with a different alias
    And I press Enter in the still-focused alias field
    Then the replacement type keeps only the collaborator's alias

  Scenario: Typing in a data field leaves the wiki text unchanged
    Given a musician's wiki contains an internal link and the caret is in the wiki text
    When I switch to Birth Place and type Oslo
    Then Birth Place keeps focus and contains Oslo, and the wiki text is unchanged

  Scenario: An open arrow label input keeps its original field when the displayed direction changes
    Given the forward arrow label input is open
    When another collaborator flips the arrow and changes its backward label
    And I continue editing the original forward label
    Then only the forward label changes and the remote direction and backward label survive
    When I cancel the still-open arrow label input with Escape
    Then the original forward label is restored without changing the remote backward label or direction

  Scenario Outline: A refused label completion remains available for retry
    Given a "<surface>" label input contains a live provisional label
    When collaboration refuses completion and I "<operation>" the input
    Then the same input remains open with its live provisional label
    When collaboration accepts completion and I retry "<operation>"
    Then the input closes with the "<outcome>" collaborative label

    Examples:
      | surface | operation | outcome  |
      | canvas  | commit    | draft    |
      | canvas  | cancel    | original |
      | detail  | commit    | draft    |
      | detail  | cancel    | original |
      | arrow   | commit    | draft    |
      | arrow   | cancel    | original |

  Scenario Outline: A press outside an open label input closes it and keeps the draft for every pointer type
    Given an open "<surface>" label input contains a live provisional label
    When a "<pointer>" pointer presses outside the input
    Then the input closes and the provisional label stays stored

    Examples:
      | surface | pointer |
      | canvas  | touch   |
      | canvas  | pen     |
      | arrow   | touch   |
      | arrow   | pen     |

  Scenario: Rapid arrow label typing remains live and cancellable
    Given the forward arrow label input is open
    When I replace the label with a long draft using native keystrokes without pauses
    Then the complete draft remains editable and stored on the forward field
    When I cancel the rapid draft with Escape
    Then the original forward label and independent backward label remain stored
