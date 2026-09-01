@api_bdd @migrated_api @api
Feature: Schema migration API persistence

  Scenario: Backend graph response includes flipped_direction on arrows
    Given an API graph with a legacy arrow exists
    When the API graph is read
    Then every API arrow has "flipped_direction" equal to false

  Scenario: Backend graph response includes is_unplaced on concepts
    Given an API graph with a legacy concept exists
    When the API graph is read
    Then every API concept has "is_unplaced" equal to false

  Scenario: flipped_direction persists through full graph upsert cycle
    Given an API graph with a legacy arrow exists
    When "flipped_direction" is set to true and the full graph is upserted
    Then the persisted API arrow has "flipped_direction" equal to true

  Scenario: is_unplaced persists through full graph upsert cycle
    Given an API graph with a legacy concept exists
    When "is_unplaced" is set to true and the full graph is upserted
    Then the persisted API concept has "is_unplaced" equal to true
