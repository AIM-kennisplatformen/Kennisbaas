@api_bdd @api @public-site
Feature: Public site API for anonymous visitors

  A visitor without an account reads a published knowledgebase through routes
  that are explicitly public. Everything else stays behind authentication, and
  a knowledgebase is only reachable because an admin published it (#109).

  Scenario: An anonymous visitor lists the published knowledgebases
    Then the public site API contract "list-published" is enforced

  Scenario: An anonymous visitor reads the graph of a published knowledgebase
    Then the public site API contract "read-published-graph" is enforced

  Scenario: An anonymous visitor reads a wiki page of a published knowledgebase
    Then the public site API contract "read-published-wiki" is enforced

  Scenario: An unpublished knowledgebase is invisible to an anonymous visitor
    Then the public site API contract "unpublished-is-absent" is enforced

  Scenario: A knowledgebase that does not exist is indistinguishable from an unpublished one
    Then the public site API contract "absent-and-unpublished-look-alike" is enforced

  Scenario: Withdrawing a knowledgebase takes it off the public site immediately
    Then the public site API contract "withdrawal-takes-effect" is enforced

  Scenario: An anonymous visitor picks domains and the server projects the graph
    Then the public site API contract "domain-projection" is enforced

  Scenario: A domain the visitor did not pick is absent from the payload, not merely hidden
    Then the public site API contract "unpicked-domain-is-absent" is enforced

  Scenario: The account-authorized routes stay closed to anonymous callers
    Then the public site API contract "private-routes-stay-closed" is enforced

  Scenario: An anonymous read never brings a database into existence
    Then the public site API contract "read-never-creates" is enforced

  Scenario: A concept that is still being made is not published with the rest
    Then the public site API contract "drafts-stay-private" is enforced

  Scenario: The way in names the knowledgebase the visitor is entering
    Then the public site API contract "entry-names-the-knowledgebase" is enforced

  Scenario: Reading public domains never mutates subset configuration
    Then the public site API contract "domain-read-is-side-effect-free" is enforced

  Scenario: Removed domains cannot be requested through a stale public URL
    Then the public site API contract "unknown-domain-is-rejected" is enforced

  Scenario: A public datastore outage is reported as temporary unavailability
    Then the public site API contract "datastore-unavailable" is enforced
