@api_bdd @migrated_api @api
Feature: Schema-defined graph subset API

  Scenario: Demand exposes domain as its multi-valued subset field
    When the Demand schema is requested through the API
    Then the schema subset field should be "domain"
    And the subset field should allow multiple values
