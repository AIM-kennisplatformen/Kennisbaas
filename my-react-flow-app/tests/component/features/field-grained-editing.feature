Feature: Field-grained collaborative concept editing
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
