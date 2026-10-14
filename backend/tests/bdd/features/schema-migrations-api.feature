@api_bdd @migrated_api @api @integration
Feature: Schema migration API persistence

  Scenario: Backend graph response includes flipped_direction on arrows
    Given an API graph with a legacy arrow exists
    And the legacy flags are absent from TypeDB storage
    When the API graph is read
    Then every API arrow has "flipped_direction" equal to false

  Scenario: Backend graph response includes is_unplaced on concepts
    Given an API graph with a legacy concept exists
    And the legacy flags are absent from TypeDB storage
    When the API graph is read
    Then every API concept has "is_unplaced" equal to false

  Scenario: flipped_direction persists through graph delta application
    Given an API graph with a legacy arrow exists
    And the legacy flags are absent from TypeDB storage
    When the API graph is read
    And "flipped_direction" is set to true and the graph delta is applied
    Then a fresh API graph read is at the delta receipt checkpoint
    And the persisted API arrow has "flipped_direction" equal to true

  Scenario: is_unplaced persists through graph delta application
    Given an API graph with a legacy concept exists
    And the legacy flags are absent from TypeDB storage
    When the API graph is read
    And "is_unplaced" is set to true and the graph delta is applied
    Then a fresh API graph read is at the delta receipt checkpoint
    And the persisted API concept has "is_unplaced" equal to true
