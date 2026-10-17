@api_bdd @integration @typedb @subsets
Feature: A team always keeps at least one domain in a knowledgebase with domains

  A team assigned to a knowledgebase whose schema has a domain field sees only
  the concepts in its domains. A team with no domains would see nothing, so an
  admin cannot leave a team without one: removing a team's last domain is
  refused, and so is removing a domain from the knowledgebase while some
  assigned team has it as its only domain. A team starts with every domain when
  it is assigned, whichever way it is assigned. Looking at a team's domains
  never changes them.

  Background:
    Given a Demand knowledgebase with the domains "DataOps", "Responsible Data" and "Data Quality"
    And the team "Reviewers" is assigned to it with only the domain "Responsible Data"
    And the team "Engineers" is assigned to it with the domains "DataOps" and "Responsible Data"

  Scenario: Removing a team's last domain is refused
    When the admin sets the domains of "Reviewers" to none
    Then the change is refused with a message naming "Reviewers"
    And "Reviewers" still has only the domain "Responsible Data"

  Scenario: Narrowing a team to a single domain is allowed
    When the admin sets the domains of "Engineers" to "DataOps"
    Then "Engineers" has only the domain "DataOps"

  Scenario: Removing a domain that some team relies on is refused
    When the admin removes the domain "Responsible Data" from the knowledgebase
    Then the change is refused with a message naming "Reviewers" and "Responsible Data"
    And the knowledgebase still has the domains "DataOps", "Responsible Data" and "Data Quality"
    And "Engineers" still has the domains "DataOps" and "Responsible Data"

  Scenario: Removing a domain no team relies on alone is allowed
    When the admin removes the domain "Data Quality" from the knowledgebase
    Then the knowledgebase has the domains "DataOps" and "Responsible Data"

  Scenario: Removing a domain that a team shares with another of its domains is allowed
    Given the team "Reviewers" has the domains "DataOps" and "Responsible Data"
    When the admin removes the domain "DataOps" from the knowledgebase
    Then "Engineers" has only the domain "Responsible Data"
    And "Reviewers" has only the domain "Responsible Data"

  Scenario: Reading a team's domains never changes them
    Given the team "Newcomers" is assigned to it with no domain rows stored
    When the domains of "Newcomers" are read twice
    Then both reads report no domains for "Newcomers"
    And no domain rows are stored for "Newcomers"

  Scenario: A domain only an unassigned team had can be removed
    Given the team "Former" is assigned to it with only the domain "Data Quality"
    And the team "Former" is unassigned from it
    When the admin removes the domain "Data Quality" from the knowledgebase
    Then the knowledgebase has the domains "DataOps" and "Responsible Data"

  Scenario: Assigning a team after every domain was removed restores the defaults
    Given the team "Reviewers" is unassigned from it
    And the team "Engineers" is unassigned from it
    And the admin has removed every domain from the knowledgebase
    When the admin assigns the new team "Latecomers" to it
    Then "Latecomers" has every default Demand domain

  Scenario: Assigning a team to a knowledgebase with a domain field but no domains is refused
    Given the Demand schema offers no default domains
    And the team "Reviewers" is unassigned from it
    And the team "Engineers" is unassigned from it
    And the admin has removed every domain from the knowledgebase
    When the admin assigns the new team "Latecomers" to it
    Then the change is refused with a message naming "Latecomers"
    And "Latecomers" is not assigned to the knowledgebase

  Scenario: Migrating a legacy Demand container gives its team every default domain
    When the legacy Demand container "legacy-demand" is migrated
    Then the migrated team "legacy-demand" has every default Demand domain

  Scenario: A domain change interrupted partway leaves the team's domains unchanged
    Given storage fails after the first domain row is changed
    When the admin sets the domains of "Engineers" to "DataOps"
    Then the change fails
    And "Engineers" still has the domains "DataOps" and "Responsible Data"

  Scenario: A domain removal interrupted partway leaves the knowledgebase unchanged
    Given storage fails after the first domain row is changed
    When the admin removes the domain "Data Quality" from the knowledgebase
    Then the change fails
    And the knowledgebase still has the domains "DataOps", "Responsible Data" and "Data Quality"

  Scenario: An assignment interrupted while granting domains leaves the team unassigned
    Given storage fails after the first domain row is changed
    When the admin assigns the new team "Latecomers" to it
    Then the change fails
    And "Latecomers" is not assigned to the knowledgebase
