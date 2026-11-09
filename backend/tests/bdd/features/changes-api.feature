@api_bdd @integration
Feature: Retained knowledgebase Changes
  Authorized members can catch up on attributed graph edits in stored canvas coordinates.

  Scenario: Read the exact result of a completed concept movement
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And concept "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270" named "Miles Davis" is stored at (12, 34)
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice Vermeer's completed movement to (37, 25)
    Then the movement and its activity are accepted at the next checkpoint
    And the authorized reader sees Alice Vermeer's movement of "Miles Davis" from (12, 34) to (37, 25) with displacement (25, -9)

  Scenario Outline: Group consecutive movements strictly before the inactivity deadline
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And concept "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270" named "Miles Davis" is stored at (12, 34)
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice Vermeer's completed movement to (22, 34)
    And the authorized reader records the first movement group's identity
    And the Changes clock advances by <seconds> seconds
    And the trusted collaboration service projects Alice Vermeer's completed movement to (37, 34)
    Then the authorized reader sees "<grouping>" with exact movement values

    Examples:
      | seconds | grouping             |
      | 29.999  | one continuing group |
      | 30      | two separate groups  |
      | 30.001  | two separate groups  |

  Scenario Outline: Interrupt only the contributor or position affected by intervening movements
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And Bob is a different authorized account also named "Alice Vermeer"
    And concept "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270" named "Miles Davis" is stored at (12, 34)
    And concept "8e7b41f6-20e6-4053-8655-f9fe96b21270" named "Nina Simone" is stored at (100, 34)
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When Alice completes a movement of "Miles Davis" to (22, 34)
    And the authorized reader records the latest movement as "first"
    And the Changes clock advances by 1 seconds
    And <middle_actor> completes a movement of "<middle_concept>" to (<middle_x>, 34)
    And the authorized reader records the latest movement as "middle"
    And the Changes clock advances by 1 seconds
    And Alice completes a movement of "Miles Davis" to (37, 34)
    Then the authorized reader sees "<outcome>" with exact actors and movement boundaries

    Examples:
      | middle_actor | middle_concept | middle_x | outcome                            |
      | Alice        | Nina Simone    | 110      | three Alice groups                 |
      | Bob          | Miles Davis    | 27       | three alternating-account groups   |
      | Bob          | Nina Simone    | 110      | Alice continues around unrelated Bob |

  Scenario: Hide a net-zero movement and revive its original group within the window
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And concept "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270" named "Miles Davis" is stored at (12, 34)
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice Vermeer's completed movement to (22, 34)
    And the authorized reader records the first movement group's identity
    And the Changes clock advances by 5 seconds
    And the trusted collaboration service projects Alice Vermeer's completed movement to (12, 34)
    And the authorized reader sees the recorded movement disappear at its original position
    And the Changes clock advances by 5 seconds
    And the trusted collaboration service projects Alice Vermeer's completed movement to (17, 34)
    Then the authorized reader sees the original movement group revived with net displacement (5, 0)

  Scenario: Retire suppressed movement details after a saved interruption
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And concept "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270" named "Miles Davis" is stored at (12, 34)
    And the concept has saved wiki content "A jazz trumpeter."
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice Vermeer's completed movement to (22, 34)
    And the authorized reader records the first movement group's identity
    And the Changes clock advances by 1 seconds
    And the trusted collaboration service projects Alice Vermeer's completed movement to (12, 34)
    And the Changes clock advances by 1 seconds
    And Alice saves a "concept label" before moving again
    Then the suppressed movement's retained details are removed without losing saved content

  Scenario Outline: Saved non-movement edits end the contributor's movement group
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And concept "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270" named "Miles Davis" is stored at (12, 34)
    And the concept has saved wiki content "A jazz trumpeter."
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice Vermeer's completed movement to (22, 34)
    And the authorized reader records the latest movement as "first"
    And the Changes clock advances by 1 seconds
    And Alice saves a "<edit>" before moving again
    And the authorized reader confirms label "<label>" and wiki "<wiki>" without an extra activity row
    And the Changes clock advances by 1 seconds
    And the trusted collaboration service projects Alice Vermeer's completed movement to (37, 34)
    Then the authorized reader sees distinct movements around the saved edit with latest historical label "<label>"

    Examples:
      | edit          | label            | wiki                         |
      | concept label | Miles Dewey Davis | A jazz trumpeter.            |
      | wiki content  | Miles Davis      | A jazz trumpeter and composer. |

  Scenario: Physically expire retained movement in an inactive knowledgebase
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And concept "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270" named "Miles Davis" is stored at (12, 34)
    And the concept has saved wiki content "A jazz trumpeter."
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice Vermeer's completed movement to (22, 34)
    And the authorized reader records the latest movement as "first"
    And the Changes clock advances by 10 seconds
    And the trusted collaboration service projects Alice Vermeer's completed movement to (37, 34)
    And the authorized reader records the latest movement as "retained"
    And the Changes clock reads "2027-02-06T12:00:09.999999Z"
    And the authorized reader sees the retained movement without extending its lifetime
    And the Changes clock reads "2027-02-06T12:00:10Z"
    And the backend retention sweep runs without an open collaboration room
    And the Changes clock reads "2027-02-06T12:00:09.999999Z"
    Then the expired movement remains absent while current graph and wiki content stay intact

  Scenario: Save movement for an emoji-named contributor with recorded presence initials
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And another authorized editor is named "😀 Alice" with recorded initials "😀"
    And concept "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270" named "Miles Davis" is stored at (12, 34)
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the emoji-named editor completes a movement to (37, 25)
    Then the movement and its activity are accepted at the next checkpoint
    And the authorized reader sees the saved movement by "😀 Alice" with recorded initials "😀"

  Scenario Outline: Existing saved graph operations interrupt movement without premature feed rows
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice Vermeer's completed movement to (22, 34)
    And the authorized reader records the latest movement as "first"
    And the Changes clock advances by 1 seconds
    And Alice saves the existing graph operation "<operation>"
    And the authorized reader verifies "<operation>" without an extra activity row
    And the Changes clock advances by 1 seconds
    And the trusted collaboration service projects Alice Vermeer's completed movement to (37, 34)
    Then the authorized reader sees distinct movements around the saved edit with latest historical label "Miles Davis"

    Examples:
      | operation                       |
      | birth year 1970 to 1971          |
      | arrow direction false to true   |
      | musician to band formed in 2000 |
      | create John Coltrane            |
      | delete Nina Simone              |

  Scenario Outline: Changes access denies unauthenticated visitor surfaces
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And concept "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270" named "Miles Davis" is stored at (12, 34)
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice Vermeer's completed movement to (22, 34)
    And the authorized reader records the latest movement as "first"
    Then a "<visitor>" cannot read the retained movement

    Examples:
      | visitor          |
      | anonymous reader |
      | public visitor   |

  Scenario: Changes access follows grants and revocations with the existing account token
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And concept "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270" named "Miles Davis" is stored at (12, 34)
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice Vermeer's completed movement to (22, 34)
    And the authorized reader records the latest movement as "first"
    And an outsider signs in and is denied the retained movement
    And the Changes clock advances by 5 seconds
    And an administrator grants the outsider's team knowledgebase access
    Then the newly authorized account immediately reads the recorded pre-grant movement
    When an administrator revokes that team's knowledgebase access
    Then the same account token loses Changes access without deleting the retained movement

  Scenario: Changes access preserves contributor snapshots after account removal
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And concept "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270" named "Miles Davis" is stored at (12, 34)
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice Vermeer's completed movement to (22, 34)
    And the authorized reader records the latest movement as "first"
    And an administrator removes Alice's account
    Then the authorized reader still sees Alice's exact historical movement and contributor snapshot

  Scenario: Changes access scopes slug reuse to the new immutable knowledgebase
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And concept "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270" named "Miles Davis" is stored at (12, 34)
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice Vermeer's completed movement to (22, 34)
    And the authorized reader records the latest movement as "first"
    And an administrator deletes the knowledgebase and recreates its slug for the same reader
    Then the replacement knowledgebase exposes none of the recorded history
    When Alice moves the same concept identity in the replacement knowledgebase
    Then the authorized reader sees only the new knowledgebase's distinct movement

  Scenario: Changes read interface browses equal-time movements without omission or duplication
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And Bob is a different authorized account also named "Alice Vermeer"
    And concept "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270" named "Miles Davis" is stored at (12, 34)
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When Alice completes a movement of "Miles Davis" to (22, 34)
    And the authorized reader records the latest movement as "page_one"
    And Bob completes a movement of "Miles Davis" to (27, 34)
    And the authorized reader records the latest movement as "page_two"
    And Alice completes a movement of "Miles Davis" to (37, 34)
    And the authorized reader records the latest movement as "page_three"
    And Bob completes a movement of "Miles Davis" to (42, 34)
    And the authorized reader records the latest movement as "page_four"
    And Alice completes a movement of "Miles Davis" to (47, 34)
    And the authorized reader records the latest movement as "page_five"
    Then the authorized reader browses all five exact movements in three bounded keyset pages
    And the page cursor cannot be used for another immutable knowledgebase

  Scenario: Changes read interface refreshes known identities and explicitly reports missing entries
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And Bob is a different authorized account also named "Alice Vermeer"
    And concept "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270" named "Miles Davis" is stored at (12, 34)
    And concept "8e7b41f6-20e6-4053-8655-f9fe96b21270" named "Nina Simone" is stored at (100, 34)
    And concept "4e85aac7-87c8-4431-9ce4-5ed5e8021270" named "John Coltrane" is stored at (200, 34)
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When Alice completes a movement of "John Coltrane" to (210, 34)
    And the authorized reader records the latest movement as "expired"
    And the Changes clock reads "2026-11-09T12:00:00Z"
    And Alice completes a movement of "Miles Davis" to (22, 34)
    And the authorized reader records the latest movement as "refresh_a"
    And Bob completes a movement of "Nina Simone" to (110, 34)
    And the authorized reader records the latest movement as "refresh_b"
    And Alice completes a movement of "Miles Davis" to (37, 34)
    And Bob completes a movement of "Nina Simone" to (100, 34)
    And the Changes clock reads "2027-02-06T12:00:00Z"
    And another authorized knowledgebase has its own retained movement
    Then the authorized reader refreshes the current movement and receives explicit hidden expired foreign and nonexistent identities
    And known-entry refresh still denies anonymous and unauthorized accounts

  Scenario: Changes status completes an idle movement without another content edit
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And concept "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270" named "Miles Davis" is stored at (12, 34)
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice Vermeer's completed movement to (22, 34)
    And the authorized reader records the latest movement as "first"
    And the Changes clock reads "2026-11-08T12:00:31Z"
    Then the authorized reader sees the idle movement completed without a content change

  Scenario: Changes status preserves an earlier captured move after a later idle read
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And concept "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270" named "Miles Davis" is stored at (12, 34)
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice Vermeer's completed movement to (22, 34)
    And the authorized reader records the latest movement as "first"
    And the Changes clock reads "2026-11-08T12:00:31Z"
    And the authorized reader sees the idle movement completed without a content change
    And the trusted collaboration service projects Alice's earlier move to (37, 34) captured at "2026-11-08T12:00:29.999Z"
    Then the authorized reader sees the same group active with the earlier captured latest edit
    When the Changes clock reads "2026-11-08T12:00:59.999Z"
    Then the continued movement completes without advancing its content markers

  Scenario: Changes durability replays immutable batches and cumulative action prefixes without new activity
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And Bob is a different authorized account also named "Alice Vermeer"
    And concept "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270" named "Miles Davis" is stored at (12, 34)
    And the concept has saved wiki content "A jazz trumpeter."
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When Alice completes a movement of "Miles Davis" to (22, 34)
    And the authorized reader records the latest movement as "replay_alice"
    And the collaboration service freezes the first accepted action for replay
    And Bob completes a movement of "Miles Davis" to (27, 34)
    And the authorized reader records the latest movement as "replay_bob"
    And the collaboration service retries the immutable batch and repeats its frozen action prefix in a new batch
    Then exact graph wiki and Changes content stays unchanged while only the new batch checkpoint advances
    When the Changes clock advances by 1 seconds
    And Bob completes a movement of "Miles Davis" to (37, 34)
    Then Bob continues his original movement group despite the replayed prefix

  Scenario: Changes durability rolls back a complete batch when a later captured action has an ordinal gap
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And Bob is a different authorized account also named "Alice Vermeer"
    And concept "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270" named "Miles Davis" is stored at (12, 34)
    And the concept has saved wiki content "A jazz trumpeter."
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When Alice completes a movement of "Miles Davis" to (22, 34)
    And the authorized reader records the latest movement as "first"
    And the collaboration service projects a valid movement followed by a gapped wiki action in one batch
    Then the entire invalid batch leaves graph wiki activity and checkpoint exactly unchanged

  Scenario: Changes capture prerequisite verifies stable actors independently of display names
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And Bob is a different authorized account also named "Alice Vermeer"
    When Alice and Bob enter the knowledgebase and the collaboration service verifies their real entry tokens
    Then verification identifies each exact account and immutable knowledgebase despite identical display names

  Scenario: Changes capture prerequisite advertises backend semantic projection formats
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And concept "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270" named "Miles Davis" is stored at (12, 34)
    When the trusted collaboration service inspects the real knowledgebase startup status
    Then the backend advertises semantic projection formats 1 and 2 for that existing graph

  Scenario: Mixed wiki command persists its typed graph effect and interrupts movement atomically
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice Vermeer's completed movement to (22, 34)
    And the authorized reader records the latest movement as "first"
    And the Changes clock advances by 1 seconds
    And Alice saves one wiki-edit command with a birth-year correction in the same transaction
    And the authorized reader sees both mixed command effects at one unchanged movement boundary
    And the Changes clock advances by 1 seconds
    And the trusted collaboration service projects Alice Vermeer's completed movement to (37, 34)
    Then the authorized reader sees distinct movements around the saved edit with latest historical label "Miles Davis"

  Scenario: Changes entry identity comes from the resolved registry and verified account
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    When Alice and the authorized reader each enter the same knowledgebase
    Then each entry response identifies that exact registry knowledgebase and its own verified account
