@api @serial
Feature: Knowledgebase Structured Graph API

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

  @schema @demand @regression
  Scenario: Demand schema distinguishes problems from solutions by color
    When I call GET /schema/concept-types for schema "demand"
    Then the response status is 200
    And concept type "problem" should have display color "#8F3F71"
    And concept type "solution" should have display color "#315D79"

  @graph
  Scenario: An authorized member reads the knowledgebase graph
    Given a knowledgebase "test-api" with schema "music" and seeded graph data exists
    And "Alice" is authorized for the knowledgebase "test-api"
    When "Alice" calls GET /knowledgebases/test-api/graph with their knowledgebase token
    Then the preceding captured response status is 200
    And the preceding captured response contains a "concepts" array
    And the preceding captured response contains an "arrows" array
    And each concept in the preceding captured response has a concept_uuid, label, type_name, position_x, and position_y

  @upsert @internal
  Scenario: Hocuspocus upserts and reads back a full knowledgebase graph
    Given a knowledgebase "test-api" with schema "music" and seeded graph data exists
    When the Hocuspocus service calls GET /internal/knowledgebases/test-api/graph
    And the Hocuspocus service adds a concept with type_name "musician" and label "Test Artist" to the captured full graph
    And the Hocuspocus service calls POST /internal/knowledgebases/test-api/graph with the captured full graph
    And the Hocuspocus service calls GET /internal/knowledgebases/test-api/graph
    Then the preceding captured response status is 200
    And the preceding captured response contains a concept with label "Test Artist"

  @graph @security
  Scenario: An unauthenticated client cannot read a knowledgebase graph
    Given a knowledgebase "test-api" with schema "music" and seeded graph data exists
    When an unauthenticated client calls GET /knowledgebases/test-api/graph
    Then the preceding captured response status is 401
