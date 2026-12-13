@api_bdd @integration @api
Feature: Publish a knowledgebase to its public address

  Every knowledgebase has one permanent public address. Anyone with access to the
  whole knowledgebase can publish a point-in-time snapshot; only administrators
  take it down. Readers only ever see the active snapshot.

  Scenario: A knowledgebase keeps its public address when it is renamed
    Given an administrator creates a "music" knowledgebase named "Data Quality"
    Then its public address is "data-quality"
    When the administrator renames the knowledgebase to "Quality of Data"
    Then its public address is "data-quality"
    And the address "data-quality" shows an under construction page titled "Quality of Data"

  Scenario: Knowledgebase responses carry the public address
    Given an administrator creates a "music" knowledgebase named "Data Quality"
    Then the creation response and the knowledgebase list carry the public address "data-quality"

  Scenario: A deleted address is never given to another knowledgebase
    Given an administrator creates a "music" knowledgebase named "Research"
    When the administrator deletes the knowledgebase
    And an administrator creates a "music" knowledgebase named "Research"
    Then its public address is "research-2"
    And the address "research" is unknown to readers

  Scenario Outline: A name that cannot be a URL path still gets a safe address
    Given an administrator creates a "music" knowledgebase named "<name>"
    Then its public address is "<address>"

    Examples:
      | name            | address         |
      | API             | api-2           |
      | Login           | login-2         |
      | Editor          | editor-2        |
      | 日本語             | site            |
      | Données Qualité | donnees-qualite |

  Scenario: Addresses allocated at the same moment by two backends are distinct
    When 8 knowledgebases named "Race" are given addresses at the same moment by two backends
    Then they hold 8 distinct addresses derived from "race"

  Scenario: Existing knowledgebases get an address without being published
    Given a knowledgebase that predates public addresses and carries the old public flag
    When the public addresses are backfilled twice
    Then the first backfill assigned 1 address and the second assigned 0
    And the knowledgebase has the address "legacy-kb"
    And the address "legacy-kb" shows an under construction page titled "Legacy KB"
    And nothing is published anywhere

  Scenario: The old publication switch no longer exists
    When the administrator uses the old publication switch
    Then the old publication switch is refused
    And knowledgebase responses no longer carry a public flag

  Scenario: A member with access to the whole knowledgebase reserves a publish
    When the member reserves a publish of the music knowledgebase without confirming
    Then the reservation is refused with 409 "CONFIRMATION_REQUIRED"
    When the member reserves a publish of the music knowledgebase confirming
    Then the reservation is accepted
    When the administrator reserves a publish of the music knowledgebase confirming
    Then the reservation is refused with 409 "PUBLISH_IN_PROGRESS"

  Scenario: Someone without access to the knowledgebase cannot publish it
    When the outsider reserves a publish of the music knowledgebase confirming
    Then the reservation is refused with 403 "FULL_ACCESS_REQUIRED"

  Scenario: A member who can see only some subsets cannot publish the whole knowledgebase
    Given a "demand" knowledgebase where Team A can see only the "Data Quality" subset
    When the member reserves a publish of the demand knowledgebase confirming
    Then the reservation is refused with 403 "FULL_ACCESS_REQUIRED"
    When the administrator reserves a publish of the demand knowledgebase confirming
    Then the reservation is accepted

  Scenario: A member who can see every subset can publish a subset-based knowledgebase
    Given a "demand" knowledgebase where Team A can see every subset
    When the member reserves a publish of the demand knowledgebase confirming
    Then the reservation is accepted

  Scenario Outline: Publishing can be restricted
    Given publishing mode is "<mode>"
    When the administrator reserves a publish of the music knowledgebase confirming
    Then the reservation is refused with 403 "PUBLISHING_DISABLED"

    Examples:
      | mode  |
      | off   |
      | pilot |

  Scenario: Only administrators take a site down
    When the member takes the music site down
    Then the takedown is refused with 403 "ADMIN_REQUIRED"

  Scenario: The publisher releases a reservation when the collaboration barrier fails
    Given the member has reserved a publish of the music knowledgebase
    When the administrator reports the reserved attempt as failed with "BARRIER_TIMEOUT"
    Then the report is refused with 403 "ATTEMPT_NOT_OWNED"
    When the member reports the reserved attempt as failed with "BARRIER_TIMEOUT"
    Then the latest attempt is reported as failed with "BARRIER_TIMEOUT"
    When the administrator reserves a publish of the music knowledgebase confirming
    Then the reservation is accepted

  Scenario: An abandoned reservation is reported as failed
    Given the member has reserved a publish of the music knowledgebase
    And that reservation has expired
    Then the latest attempt is reported as failed with "ATTEMPT_EXPIRED"

  Scenario: An abandoned reservation does not block the next publish
    Given the member has reserved a publish of the music knowledgebase
    And that reservation has expired
    When the administrator reserves a publish of the music knowledgebase confirming
    Then the reservation is accepted
    And the member's earlier attempt can no longer be captured

  Scenario: A full-access member publishes a point-in-time snapshot
    Given the music knowledgebase has a shared concept "Miles Davis" with an article
    When the member publishes the music knowledgebase
    Then readers see the music site published with the title "Music"
    And the published snapshot contains the concept "Miles Davis" with its article
    And the editor sees that "Member" published it and there are no unpublished changes
    When a teammate shares another concept "John Coltrane" in the music knowledgebase
    Then the editor sees unpublished changes
    And the published snapshot does not contain the concept "John Coltrane"

  Scenario: Renaming a published knowledgebase counts as an unpublished change
    Given the music knowledgebase has a shared concept "Miles Davis" with an article
    And the member has published the music knowledgebase
    When the administrator renames the music knowledgebase to "Jazz"
    Then the editor sees unpublished changes
    And readers see the music site published with the title "Music"

  Scenario: A capture at the wrong checkpoint never replaces the published site
    Given the music knowledgebase has a shared concept "Miles Davis" with an article
    And the member has published the music knowledgebase
    And a teammate shares another concept "John Coltrane" in the music knowledgebase
    When the member reserves a publish of the music knowledgebase and the collaboration service reports the earlier checkpoint
    Then the capture is refused with 409 "CHECKPOINT_MISMATCH"
    And the earlier snapshot is still the published one
    And the latest attempt is reported as failed with "CHECKPOINT_MISMATCH"

  Scenario: A takedown during a publish wins over the capture
    Given the member has reserved a publish of the music knowledgebase
    When the administrator takes the music site down
    And the collaboration service captures the reserved attempt
    Then the capture is refused with 409 "ATTEMPT_CANCELLED"
    And readers see the music site under construction

  Scenario: A takedown after capture stops the activation
    Given the member has reserved a publish of the music knowledgebase
    And the collaboration service has detached the capture
    When the administrator takes the music site down
    And the replacement snapshot finishes building
    Then the build is refused with "ATTEMPT_CANCELLED"
    And readers see the music site under construction
    And no snapshot of the music knowledgebase is readable

  Scenario: A rename between capture and activation fails the publish and keeps the old site
    Given the music knowledgebase has a shared concept "Miles Davis" with an article
    And the member has published the music knowledgebase
    And the member has reserved a publish of the music knowledgebase
    And the collaboration service has detached the capture
    When the administrator renames the music knowledgebase to "Jazz"
    And the replacement snapshot finishes building
    Then the build is refused with "METADATA_CHANGED"
    And readers see the music site published with the title "Music"

  Scenario: An administrator takes a published site down
    Given the music knowledgebase has a shared concept "Miles Davis" with an article
    And the member has published the music knowledgebase
    When the administrator takes the music site down
    Then readers see the music site under construction
    And the editor sees "Member" as the last publisher of a site that is no longer published
    And the retired snapshot is deleted
    When the administrator takes the music site down
    Then readers see the music site under construction

  Scenario: Open in editor is offered only to accounts with access
    Given the music knowledgebase has a shared concept "Miles Davis" with an article
    And the member has published the music knowledgebase
    Then the member may open the concept "Miles Davis" in the editor through the music address
    And the member is offered the knowledgebase when the concept no longer exists
    And the outsider may not open the music address in the editor
    And an unknown address answers 404 for editor access

  Scenario: The editor routes resolve a knowledgebase by its public or editor address
    Given an administrator creates a "music" knowledgebase named "API"
    Then the administrator resolves the public address "api-2" to that knowledgebase
    And the administrator resolves the editor address "api" to that knowledgebase with public address "api-2"
    And resolving needs exactly one of the two addresses

  Scenario: Resolving a knowledgebase respects access, unknown and deleted addresses
    Then the member resolves the music address through both the public and the editor address
    And the outsider is refused when resolving the music address
    And an unknown address cannot be resolved

  Scenario: A deleted knowledgebase can no longer be resolved
    Given an administrator creates a "music" knowledgebase named "Research"
    When the administrator deletes the knowledgebase
    Then the address "research" can no longer be resolved

  Scenario: The directory lists only sites with an active snapshot
    Given an administrator creates a "music" knowledgebase named "Never Published"
    And the music knowledgebase has a shared concept "Miles Davis" with an article
    Then the directory of published sites is empty
    When the member publishes the music knowledgebase
    Then the directory lists only the music site titled "Music"
    When the administrator takes the music site down
    Then the directory of published sites is empty
