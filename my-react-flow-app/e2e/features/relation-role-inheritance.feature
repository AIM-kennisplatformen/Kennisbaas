@api @serial @typedb
Feature: Relation role-player inheritance round-trip
  # Regression guard for the type-bridge relation role-inheritance bug
  # (previously monkey-patched in backend/app/patches/typebridge_compat.py via
  # RelationStrategy.build_fetch_query). Arrow.source/target are roles declared
  # on the ABSTRACT Arrow relation, played by the ABSTRACT Concept and resolved
  # to CONCRETE subtypes (musician, band, ...) at read time. The bug dropped or
  # corrupted role players on readback: backend/app/services/graph_service.py
  # _arrow_to_response then falls back to str(arrow.source) instead of a UUID.
  # These scenarios create edges across DIFFERENT concrete concept subtypes via
  # the structured-graph API and assert both inherited role players hydrate back
  # to valid concept UUIDs that reference real concepts.

  Background:
    Given docker-compose services are running
    And a team "test-role-inherit" exists with seeded data

  Scenario: An arrow across two distinct concrete concept subtypes hydrates both role players
    When I create a "musician" concept "Regression Source"
    And I create a "band" concept "Regression Target"
    And I create an arrow between those two concepts
    And I call GET /teams/test-role-inherit/graph
    Then the response status is 200
    And the created arrow is present with matching source and target concept UUIDs

  Scenario: The created arrow's role players reference existing concepts
    When I create a "musician" concept "Reference Source"
    And I create a "band" concept "Reference Target"
    And I create an arrow between those two concepts
    And I call GET /teams/test-role-inherit/graph
    Then the response status is 200
    And the created arrow's source and target reference existing concepts

  Scenario: Every arrow in a seeded graph has fully hydrated role players
    When I call GET /teams/test-role-inherit/graph
    Then the response status is 200
    And every arrow references existing concepts via both role players
