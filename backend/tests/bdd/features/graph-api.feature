@api_bdd @migrated_api @api
Feature: Knowledgebase Structured Graph API

  Background:
    Given docker-compose services are running

  @health
  Scenario: Health endpoint responds
    When I call GET /health
    Then the route response status is 200
    And the response contains "status" "ok"

  @schema
  Scenario: Schema endpoint returns concept types
    When I call GET /schema/concept-types for schema "music"
    Then the route response status is 200
    And the response contains concept types with display metadata
    And each concept type has a type_name, display icon, color, and bg_color

  @schema @demand @regression
  Scenario: Demand schema distinguishes problems from solutions by color
    When I call GET /schema/concept-types for schema "demand"
    Then the route response status is 200
    And concept type "problem" should have display color "#8F3F71"
    And concept type "solution" should have display color "#2878A9"

  @graph
  Scenario: An authorized member reads the knowledgebase graph
    Given a knowledgebase "test-api" with schema "music" and seeded graph data exists
    And "Alice" is authorized for the knowledgebase "test-api"
    When "Alice" calls GET /knowledgebases/test-api/graph with their account token
    Then the route response status is 200
    And the route response contains a "concepts" array
    And the route response contains an "arrows" array
    And each concept in the route response has a concept_uuid, label, type_name, position_x, and position_y

  @upsert @internal
  Scenario: Hocuspocus applies changes and reads back the knowledgebase graph
    Given a knowledgebase "test-api" with schema "music" and seeded graph data exists
    And the Hocuspocus service captured the full graph from GET /internal/knowledgebases/test-api/graph
    Then the initial graph response status is 200
    When the Hocuspocus service adds a concept with type_name "musician" and label "Test Artist" to the captured full graph
    And the Hocuspocus service calls POST /internal/knowledgebases/test-api/delta with the captured changes
    Then the upsert response status is 200
    When the Hocuspocus service calls GET /internal/knowledgebases/test-api/graph
    Then the final graph readback status is 200
    And the final graph readback contains a concept with label "Test Artist"
    And the final graph readback preserves every original concept and arrow UUID

  @graph @security
  Scenario: An unauthenticated client cannot read a knowledgebase graph
    Given a knowledgebase "test-api" with schema "music" and seeded graph data exists
    When an unauthenticated client calls GET /knowledgebases/test-api/graph
    Then the route response status is 401
