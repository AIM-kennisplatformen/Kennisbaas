@api_bdd @auth @admin
Feature: Admin overview of who is editing right now

  A deploy restarts the collaboration server and briefly disconnects everyone
  who has a knowledgebase open. Before moving the deployed branch forward, an
  admin checks who that would interrupt.

  Background:
    Given the API user registry is reset to the bootstrap admin
    And an API user "member@example.com" with password "Sup3rSecret!" and name "Mona Member" exists

  Scenario: An admin sees who has which knowledgebase open
    Given "Mona Member" has had the knowledgebase "music" open since "2026-11-12T10:00:00Z" and last edited it at "2026-11-12T10:05:00Z"
    And the API user has logged in with email "admin@example.com" and password "admin-password"
    When the admin asks who is online
    Then the admin API response status should be 200
    And the online overview lists "Mona Member" in the knowledgebase "Music" since "2026-11-12T10:00:00Z" with a last edit at "2026-11-12T10:05:00Z"

  Scenario: An admin sees that nobody is online
    Given nobody has a knowledgebase open
    And the API user has logged in with email "admin@example.com" and password "admin-password"
    When the admin asks who is online
    Then the admin API response status should be 200
    And the online overview lists no knowledgebases

  Scenario: A member cannot see who is online
    Given the API user has logged in with email "member@example.com" and password "Sup3rSecret!"
    When the admin asks who is online
    Then the admin API response status should be 403

  Scenario: An unanswered collaboration server is not reported as nobody online
    Given the collaboration server does not answer
    And the API user has logged in with email "admin@example.com" and password "admin-password"
    When the admin asks who is online
    Then the admin API response status should be 503
