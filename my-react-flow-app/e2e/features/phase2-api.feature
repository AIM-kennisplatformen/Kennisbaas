@phase2 @api @serial
Feature: Structured Graph API

  Background:
    Given docker-compose services are running

  @health
  Scenario: Health endpoint responds
    When I call GET /health
    Then the response status is 200
    And the response contains "status" "ok"

  @schema
  Scenario: Schema endpoint returns concept types
    When I call GET /schema/concept-types for schema "music"
    Then the response status is 200
    And the response contains concept types with display metadata
    And each concept type has a type_name, display icon, color, and bg_color

  @graph
  Scenario: Full graph endpoint returns concepts and arrows
    Given a team "test-api" exists with seeded data
    When I call GET /teams/test-api/graph
    Then the response status is 200
    And the response contains a "concepts" array
    And the response contains a "arrows" array
    And each concept has a concept_uuid, label, type_name, position_x, and position_y

  @upsert
  Scenario: Bulk graph upsert persists structured data
    Given a team "test-api" exists with seeded data
    When I upsert a concept with type_name "musician" and label "Test Artist"
    And I call GET /teams/test-api/graph
    Then the response status is 200
    And the response contains a concept with label "Test Artist"
