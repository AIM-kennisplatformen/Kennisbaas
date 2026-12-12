@component
Feature: Data fields in the concept panel

  Scenario: A choice field without a value keeps the height of a field
    Given the open concept "The Neon Collective" has no "Band Status"
    Then its empty "Band Status" choice field is as tall as its "Origin" field
    When I choose "Active" for "Band Status"
    Then its "Band Status" choice field keeps that height
