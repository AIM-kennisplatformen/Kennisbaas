@api_bdd @migrated_api @api
Feature: Knowledgebases and team assignment API

  Scenario: An admin creates a knowledgebase
    Then the knowledgebase API contract "create" is enforced

  Scenario: A new Demand knowledgebase exposes its seeded domains
    Then the knowledgebase API contract "demand-domains" is enforced

  Scenario: A team assigned to a new Demand knowledgebase sees its seeded domains
    Then the knowledgebase API contract "assigned-domains" is enforced

  Scenario: Creating a knowledgebase avoids an orphaned backing database slug
    Then the knowledgebase API contract "orphan-slug" is enforced

  Scenario: An admin renames a knowledgebase
    Then the knowledgebase API contract "rename" is enforced

  Scenario: An admin deletes a knowledgebase
    Then the knowledgebase API contract "delete" is enforced

  Scenario: A non-admin user cannot create a knowledgebase
    Then the knowledgebase API contract "non-admin-create" is enforced

  Scenario: An admin assigns a team to a knowledgebase
    Then the knowledgebase API contract "assign" is enforced

  Scenario: An admin unassigns a team from a knowledgebase
    Then the knowledgebase API contract "unassign" is enforced

  Scenario: A knowledgebase token is revoked when its team is unassigned
    Then the knowledgebase API contract "revoked-token" is enforced

  @integration
  Scenario: Hocuspocus rejects an unauthenticated room-unload request
    Then the knowledgebase API contract "unload-auth" is enforced

  Scenario: A user sees only knowledgebases with an assigned team they belong to
    Then the knowledgebase API contract "accessible-set" is enforced

  Scenario: A user's eligible teams for a knowledgebase are those assigned and containing them
    Then the knowledgebase API contract "eligible-set" is enforced

  Scenario: A user enters a knowledgebase as an assigned team
    Then the knowledgebase API contract "member-entry" is enforced

  Scenario: The legacy team-login endpoint is absent
    Then the knowledgebase API contract "legacy-absent" is enforced

  Scenario: A user with no eligible team cannot enter a knowledgebase
    Then the knowledgebase API contract "ineligible-entry" is enforced

  Scenario: The knowledgebase graph API requires authentication
    Then the knowledgebase API contract "graph-auth" is enforced

  Scenario: An admin enters a knowledgebase without belonging to an assigned team
    Then the knowledgebase API contract "admin-entry" is enforced

  Scenario: Deleting a knowledgebase drops its backing graph database
    Then the knowledgebase API contract "drop-database" is enforced

  Scenario: Migrating the legacy team model creates knowledgebases with teams and assignments
    Then the knowledgebase API contract "legacy-migration" is enforced
