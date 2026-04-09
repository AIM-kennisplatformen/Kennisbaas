@phase2 @typedb @api @serial
Feature: Phase 2 TypeDB visibility

  As a persistence operator
  I want data stored in TypeDB via FastAPI
  So that graph state is durable and queryable

  Background:
    Given docker-compose services are running

  @p2-6 @visibility
  Scenario: TypeDB persists Y.Doc for a team
    Given the API test uses team slug "typedb-visibility"
    When I request PUT /teams/ydoc for team "typedb-visibility" with bytes "01020304"
    Then the API response status should be 200
    When I request GET /teams/ydoc for team "typedb-visibility"
    Then the API response status should be 200
    And the API response body should be non-empty

  @negative @typedb
  Scenario: Unknown team returns 404 from TypeDB
    When I request GET /teams/ydoc for team "typedb-unknown"
    Then the API response status should be 404
