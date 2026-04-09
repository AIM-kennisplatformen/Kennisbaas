@phase2 @api @serial
Feature: Phase 2 Persistence API (FastAPI + TypeDB)

  As an API client
  I want to load and store Y.Doc binaries
  So that Hocuspocus can persist collaboration state

  Background:
    Given docker-compose services are running

  @p2-1 @health
  Scenario: FastAPI server starts and Swagger UI is available
    When I request GET /docs from FastAPI
    Then the API response status should be 200
    And the API response body should contain text "Swagger UI"

  @p2-2 @empty
  Scenario: GET /teams/{team}/ydoc returns 404 when no document stored
    Given the API test uses team slug "empty-team"
    When I request GET /teams/ydoc for team "empty-team"
    Then the API response status should be 404

  @p2-2 @negative
  Scenario: PUT /teams/{team}/ydoc rejects empty payload
    When I request PUT /teams/ydoc for team "empty-payload" with bytes ""
    Then the API response status should be 400

  @p2-2 @binary
  Scenario: PUT /teams/{team}/ydoc accepts binary and GET returns binary
    Given the API test uses team slug "binary-team"
    When I request PUT /teams/ydoc for team "binary-team" with bytes "0a0b0c0d"
    Then the API response status should be 200
    When I request GET /teams/ydoc for team "binary-team"
    Then the API response status should be 200
    And the API response header "content-type" should contain "application/octet-stream"
    And the API response body should be non-empty

  @negative @error
  Scenario: API request fails when backend is stopped
    When I stop all docker-compose services
    And I request GET /teams/ydoc for team "missing-backend"
    Then an API error should be captured
