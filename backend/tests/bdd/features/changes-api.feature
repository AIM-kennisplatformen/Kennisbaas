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

  Scenario: Read a retained concept rename without changing its position or wiki
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And concept "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270" named "Miles Davis" is stored at (12, 34)
    And the concept has saved wiki content "A jazz trumpeter."
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice Vermeer's saved "concept label"
    Then the renamed concept "Miles Dewey Davis" is checkpointed at (12, 34) with unchanged wiki "A jazz trumpeter."
    And the authorized reader sees Alice Vermeer's concept rename from "Miles Davis" to "Miles Dewey Davis"

  Scenario: Cancel a live concept label input after the rename window has elapsed
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice's open concept label input from "Miles Davis" to "Miles Dewey Davis"
    And the authorized reader records the first concept rename group's identity and contribution markers
    And the Changes clock advances by 121 seconds
    And the authorized reader sees the open input's rename completed by the read clock alone
    And the trusted collaboration service projects Alice's Escape restoration and correlated input cancellation
    Then the renamed concept "Miles Davis" is checkpointed at (12, 34) with unchanged wiki "A jazz trumpeter."
    And the canceled input's draft activity is absent without phantom contributors or unrelated content loss

  Scenario: Cancel a later live label input without removing its earlier committed rename
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice's open concept label input from "Miles Davis" to "Miles Dewey Davis"
    And the Changes clock advances by 1 seconds
    And the trusted collaboration service commits Alice's current label input without a content action
    And the authorized reader records the first concept rename group's identity and contribution markers
    And the Changes clock advances by 1 seconds
    And the trusted collaboration service projects Alice's open concept label input from "Miles Dewey Davis" to "Miles Dewey Davis III"
    And the authorized reader sees the later input continue the committed rename group
    And the Changes clock advances by 121 seconds
    And the trusted collaboration service projects Alice's Escape restoration and correlated input cancellation
    Then the renamed concept "Miles Dewey Davis" is checkpointed at (12, 34) with unchanged wiki "A jazz trumpeter."
    And cancellation preserves the original committed rename values and markers without input support

  Scenario Outline: Cancel only the open input around another contributor's same-field edits
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And Bob is a different authorized account also named "Alice Vermeer"
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice's open concept label input from "Miles Davis" to "Miles Dewey Davis"
    And the authorized reader records the first concept rename group's identity and contribution markers
    And the Changes clock advances by 1 seconds
    And Bob makes a "<case>" same-field intervention in the open input
    And the authorized reader records Bob's intervening contribution identity
    And the Changes clock advances by 1 seconds
    And Alice cancels the open input after the "<case>" intervention
    Then the renamed concept "Miles Davis" is checkpointed at (12, 34) with unchanged wiki "A jazz trumpeter."
    And the authorized reader preserves Bob's "<case>" contribution and only Alice's actual restoration

    Examples:
      | case             |
      | applied          |
      | value-cycle/noop |

  Scenario: Cancel one of two same-account label inputs after a value cycle
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice's open concept label input from "Miles Davis" to "Miles Dewey Davis"
    And Alice keeps the current open label input as "first"
    And the authorized reader records the first concept rename group's identity and contribution markers
    And the Changes clock advances by 1 seconds
    And the trusted collaboration service projects Alice's open concept label input from "Miles Dewey Davis" to "Miles Dewey Davis III"
    And the authorized reader sees both same-account inputs sharing the original rename group
    And the Changes clock advances by 1 seconds
    And the trusted collaboration service commits Alice's current label input without a content action
    And the Changes clock advances by 1 seconds
    And Alice resumes label input "first" from "Miles Dewey Davis III" to "Miles Dewey Davis"
    Then the renamed concept "Miles Dewey Davis" is checkpointed at (12, 34) with unchanged wiki "A jazz trumpeter."
    When the Changes clock advances by 1 seconds
    And the trusted collaboration service projects Alice's Escape restoration and correlated input cancellation
    Then the renamed concept "Miles Davis" is checkpointed at (12, 34) with unchanged wiki "A jazz trumpeter."
    And the authorized reader retains the second input's committed baseline and the first input's actual restoration

  Scenario Outline: Finalize an edited label input without a successful restoration
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice's open concept label input from "Miles Davis" to "Miles Dewey Davis"
    And the authorized reader records the first concept rename group's identity and contribution markers
    And the Changes clock advances by 1 seconds
    And the edited label target is "<target>" before finalization
    And the Changes clock advances by 5 seconds
    And the trusted collaboration service finalizes the input with "<completion>" and no successful restoration
    Then finalization preserves the accepted rename and the "<target>" target state without private input support

    Examples:
      | completion | target  |
      | commit     | present |
      | rejected   | present |
      | rejected   | deleted |

  Scenario: Replay label input batches and an overlapping capture prefix without duplicate activity
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice's open concept label input from "Miles Davis" to "Miles Dewey Davis"
    And the authorized reader records the first concept rename group's identity and contribution markers
    And the collaboration service freezes the current format-3 batch as "start"
    And the collaboration service retries format-3 batch "start" without changing current content or activity
    And the Changes clock advances by 1 seconds
    And the collaboration service projects a new cancellation tail after the accepted start prefix
    Then the renamed concept "Miles Davis" is checkpointed at (12, 34) with unchanged wiki "A jazz trumpeter."
    And the authorized reader sees the original concept rename absent from the feed and known-ID refresh
    When the collaboration service freezes the current format-3 batch as "cancel"
    And the collaboration service retries format-3 batch "cancel" without changing current content or activity
    And the collaboration service retries format-3 batch "start" without changing current content or activity
    Then only the new cancellation tail has advanced durable activity input ordering

  Scenario Outline: Reject an invalid live input binding without applying any part of its batch
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And Bob is a different authorized account also named "Alice Vermeer"
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice's open concept label input from "Miles Davis" to "Miles Dewey Davis"
    And the authorized reader records the first concept rename group's identity and contribution markers
    And the Changes clock advances by 1 seconds
    And the collaboration service attempts a graph and wiki batch with an invalid "<binding>" input binding
    Then the authoritative input rejection returns 422 and preserves the complete pre-batch state
    When the trusted collaboration service projects Alice's Escape restoration and correlated input cancellation
    Then the renamed concept "Miles Davis" is checkpointed at (12, 34) with unchanged wiki "A jazz trumpeter."
    And the authorized reader sees the original concept rename absent from the feed and known-ID refresh

    Examples:
      | binding     |
      | contributor |
      | field       |
      | generation  |

  Scenario: Expire input support on its own edit clock before a late Escape
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice's open concept label input from "Miles Davis" to "Miles Dewey Davis"
    And Alice keeps the current open label input as "old"
    And the authorized reader records the first concept rename group's identity and contribution markers
    And the Changes clock advances by 10 seconds
    And Alice resumes label input "old" from "Miles Dewey Davis" to "Miles Dewey Davis III"
    And the Changes clock advances by 1 seconds
    And the trusted collaboration service projects Alice's open concept label input from "Miles Dewey Davis III" to "Miles Davis Quartet"
    And the Changes clock reads "2027-02-05T12:00:00Z"
    And Alice saves an unrelated movement while the label inputs stay open
    And the Changes clock reads "2027-02-06T12:00:09.999999Z"
    And the authorized reader checks the older input's own ninety-day deadline
    And the trusted collaboration service commits Alice's current label input without a content action
    And the authorized reader checks the older input's own ninety-day deadline
    And the Changes clock reads "2027-02-06T12:00:10Z"
    And the backend sweeps expired input support in the inactive knowledgebase with batches of one
    Then the older input support is physically expired while its retained rename survives
    When the Changes clock reads "2027-02-06T12:00:10.500000Z"
    And Alice returns to label input "old" without editing
    And the trusted collaboration service projects Alice's Escape restoration and correlated input cancellation
    Then the renamed concept "Miles Davis" is checkpointed at (22, 34) with unchanged wiki "A jazz trumpeter."
    And the late Escape is fresh attributed content without resurrecting expired input support

  Scenario: Finalize a superseded input only after its accepted source tail is projected
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice's open concept label input from "Miles Davis" to "Miles Dewey Davis"
    And Alice keeps the current open label input as "old"
    And the authorized reader records the first concept rename group's identity and contribution markers
    And the collaboration service freezes the current format-3 batch as "old-start"
    And the Changes clock advances by 1 seconds
    And the collaboration service retries format-3 batch "old-start" without changing current content or activity
    And the backend sweeps support while the capture source is unchanged
    And the Changes clock advances by 1 seconds
    And Alice resumes label input "old" from "Miles Dewey Davis" to "Miles Dewey Davis III"
    And the authorized reader records the accepted old-source label tail
    And the Changes clock advances by 1 seconds
    And a replacement capture source begins at ordinal one with a saved movement
    And the backend sweeps superseded input support in bounded inactive-knowledgebase batches
    Then source finalization preserves the accepted label tail without new label content markers
    When the Changes clock advances by 1 seconds
    And the superseded source attempts its next restoration and cancellation
    Then the obsolete-source write is atomically rejected without changing retained activity or current content
    And the renamed concept "Miles Dewey Davis III" is checkpointed at (22, 34) with unchanged wiki "A jazz trumpeter."

  Scenario Outline: Group saved concept renames strictly before the two-minute deadline
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And concept "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270" named "Miles Davis" is stored at (12, 34)
    And the concept has saved wiki content "A jazz trumpeter."
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice Vermeer's concept label to "Miles Dewey Davis"
    And the authorized reader records the first concept rename group's identity and contribution markers
    And the Changes clock advances by <seconds> seconds
    And the trusted collaboration service projects Alice Vermeer's concept label to "Miles Dewey Davis III"
    Then the renamed concept "Miles Dewey Davis III" is checkpointed at (12, 34) with unchanged wiki "A jazz trumpeter."
    And the authorized reader sees "<grouping>" with exact concept rename values and contribution markers

    Examples:
      | seconds | grouping             |
      | 119.999 | one continuing group |
      | 120     | two separate groups  |
      | 120.001 | two separate groups  |

  Scenario: Suppress a saved net-zero concept rename and revive its original group
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And concept "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270" named "Miles Davis" is stored at (12, 34)
    And the concept has saved wiki content "A jazz trumpeter."
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice Vermeer's concept label to "Miles Dewey Davis"
    And the authorized reader records the first concept rename group's identity and contribution markers
    And the Changes clock advances by 5 seconds
    And the trusted collaboration service projects Alice Vermeer's concept label to "Miles Davis"
    Then the renamed concept "Miles Davis" is checkpointed at (12, 34) with unchanged wiki "A jazz trumpeter."
    And the authorized reader sees the original concept rename absent from the feed and known-ID refresh
    When the Changes clock advances by 5 seconds
    And the trusted collaboration service projects Alice Vermeer's concept label to "Miles Dewey Davis III"
    Then the renamed concept "Miles Dewey Davis III" is checkpointed at (12, 34) with unchanged wiki "A jazz trumpeter."
    And the authorized reader sees the original concept rename group revived with exact values and contribution markers

  Scenario Outline: Fence concept renames only for another contributor editing the same field
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And Bob is a different authorized account also named "Alice Vermeer"
    And concept "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270" named "Miles Davis" is stored at (12, 34)
    And the concept has saved wiki content "A jazz trumpeter."
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice Vermeer's concept label to "Miles Dewey Davis"
    And the authorized reader records the first concept rename group's identity and contribution markers
    And the Changes clock advances by 1 seconds
    And Bob saves an intervening "<edit>" before Alice resumes the concept rename
    And the authorized reader records Bob's intervening contribution identity
    And the Changes clock advances by 1 seconds
    And the trusted collaboration service projects Alice Vermeer's concept label to "Miles Dewey Davis III"
    Then the renamed concept "Miles Dewey Davis III" is checkpointed at (<x>, 34) with unchanged wiki "A jazz trumpeter."
    And the authorized reader sees exact author-specific rename boundaries after Bob's "<edit>"

    Examples:
      | edit               | x  |
      | same label         | 12 |
      | unrelated position | 22 |

  Scenario Outline: A contributor's saved work elsewhere ends their concept rename group
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice Vermeer's concept label to "Miles Dewey Davis"
    And the authorized reader records the first concept rename group's identity and contribution markers
    And the Changes clock advances by 1 seconds
    And Alice saves an intervening "<edit>" before resuming the concept rename
    And the Changes clock advances by 1 seconds
    And the trusted collaboration service projects Alice Vermeer's concept label to "Miles Dewey Davis III"
    Then the renamed concept "Miles Dewey Davis III" is checkpointed at (<x>, 34) with unchanged wiki "<wiki>"
    And the authorized reader sees two exact Miles rename groups and Nina named "<other_label>"

    Examples:
      | edit                | x  | wiki                          | other_label      |
      | movement            | 22 | A jazz trumpeter.             | Nina Simone      |
      | wiki content        | 12 | A jazz trumpeter and composer. | Nina Simone     |
      | other concept label | 12 | A jazz trumpeter.             | Nina Simone Ross |

  Scenario Outline: Retain either directional arrow rename alongside an independent concept move
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice Vermeer's arrow field "<field>" from "<before>" to "<after>" alongside a concept move
    Then the saved arrow field "<field>" is "<after>" while "<other_field>" remains "<other_label>" with both endpoints and wikis preserved
    And the authorized reader sees Alice Vermeer's exact arrow rename of "<field>" from "<before>" to "<after>"

    Examples:
      | field          | before          | after             | other_field    | other_label     |
      | label_forward  | performs with   | records with      | label_backward | plays alongside |
      | label_backward | plays alongside | is accompanied by | label_forward  | performs with   |

  Scenario: Editing the opposite arrow direction ends the contributor's previous rename group
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice Vermeer's arrow field "label_forward" from "performs with" to "records with"
    And the authorized reader records the latest arrow rename as "first"
    And the Changes clock advances by 1 seconds
    And the trusted collaboration service projects Alice Vermeer's arrow field "label_backward" from "plays alongside" to "was recorded by"
    And the authorized reader records the latest arrow rename as "middle"
    And the Changes clock advances by 1 seconds
    And the trusted collaboration service projects Alice Vermeer's arrow field "label_forward" from "records with" to "tours with"
    Then the authorized reader sees three exact arrow rename groups around the opposite direction edit
    And the saved arrow retains forward "tours with" and backward "was recorded by" without changing its endpoints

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
    And the authorized reader confirms label "<label>" and wiki "<wiki>" while preserving the recorded movement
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

  Scenario Outline: Existing saved graph operations interrupt movement with their supported activity
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice Vermeer's completed movement to (22, 34)
    And the authorized reader records the latest movement as "first"
    And the Changes clock advances by 1 seconds
    And Alice saves the existing graph operation "<operation>"
    And the authorized reader verifies "<operation>" with its supported activity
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
    Then the backend advertises semantic projection formats 1, 2 and 3 for that existing graph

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

  Scenario: A journal-delayed input edit renews correlation from its actual capture time
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice's open concept label input from "Miles Davis" to "Miles Dewey Davis"
    And the Changes clock reads "2027-02-06T12:00:01Z"
    And the trusted collaboration service projects Alice's scoped label correction to "Miles Dewey Davis III" captured at "2027-02-06T11:59:59Z"
    And the trusted collaboration service projects Alice's Escape restoration and correlated input cancellation
    Then the renamed concept "Miles Davis" is checkpointed at (12, 34) with unchanged wiki "A jazz trumpeter."
    And the journal-delayed input leaves no retained provisional concept rename

  Scenario: Input expiry cleanup drains an accepted renewal before removing supporting state
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice's open concept label input from "Miles Davis" to "Miles Dewey Davis"
    And the Changes clock reads "2027-02-06T11:59:59Z"
    And the journal accepts Alice's scoped correction to "Miles Dewey Davis III" without projecting it yet
    And the Changes clock reads "2027-02-06T12:00:01Z"
    And input expiry cleanup runs while that accepted renewal is still unprojected
    Then cleanup has checkpointed the renewal and preserved its renewed input support
    When the service retries the accepted input renewal after cleanup
    And the trusted collaboration service projects Alice's Escape restoration and correlated input cancellation
    Then the renamed concept "Miles Davis" is checkpointed at (12, 34) with unchanged wiki "A jazz trumpeter."
    And the journal-delayed input leaves no retained provisional concept rename

  Scenario Outline: Read one intentional graph creation with its exact supported values
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When Alice saves one intentional "<creation>" lifecycle command
    Then the lifecycle content is checkpointed without changing unrelated graph or wiki content
    And the reader sees one completed creation with the exact command identities and historical graph values

    Examples:
      | creation               |
      | concept creation       |
      | arrow creation         |
      | related concept creation |

  Scenario Outline: Read one deletion with its complete historical cascade
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When Alice saves one intentional "<deletion>" lifecycle command
    Then the lifecycle content is checkpointed without changing unrelated graph or wiki content
    And the reader sees one completed deletion with the exact command identities and historical cascade

    Examples:
      | deletion         |
      | concept deletion |
      | arrow deletion   |

  Scenario: Repeated lifecycle transport does not invent more intentional commands
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When Alice saves one intentional "related concept creation" lifecycle command
    Then the reader sees one completed creation with the exact command identities and historical graph values
    When the service repeats the accepted lifecycle batch and cumulative input prefix
    Then lifecycle content and retained command identities remain unchanged
    When the Changes clock advances by 1 seconds
    And Alice saves one intentional "created concept deletion" lifecycle command
    Then the lifecycle content is checkpointed without changing unrelated graph or wiki content
    And the reader sees separate creation and deletion commands for the same affected identities

  Scenario: Historical target availability follows exact identities rather than matching labels
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When Alice saves one intentional "concept creation" lifecycle command
    Then the reader sees one completed creation with the exact command identities and historical graph values
    When the Changes clock advances by 1 seconds
    And Alice saves one intentional "created concept deletion" lifecycle command
    Then the creation keeps its recorded label and values but marks only its own missing target unavailable

  # Collaborative undo (epic #141) sends the inverse command as an ordinary command of the invoking
  # account: undo of a creation is a deletion, undo of a deletion a creation, redo repeats the original.
  # Undo of a movement and of a rename is covered by the net-zero scenarios above.
  Scenario: Undo and redo of a created related concept are ordinary lifecycle commands by the same account
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When Alice saves one intentional "related concept creation" lifecycle command
    And the Changes clock advances by 1 seconds
    And Alice saves one intentional "created concept deletion" lifecycle command
    Then the lifecycle content is checkpointed without changing unrelated graph or wiki content
    And the newest Changes entry is Alice's lifecycle command
    When the Changes clock advances by 1 seconds
    And Alice saves one intentional "related concept creation" lifecycle command
    Then the lifecycle content is checkpointed without changing unrelated graph or wiki content
    And the newest Changes entry is Alice's lifecycle command

  Scenario: Undo and redo of a cascaded concept deletion restore and remove the concept with its arrow
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When Alice saves one intentional "concept deletion" lifecycle command
    Then the lifecycle content is checkpointed without changing unrelated graph or wiki content
    When the Changes clock advances by 1 seconds
    And Alice saves one intentional "restored concept creation" lifecycle command
    Then the lifecycle content is checkpointed without changing unrelated graph or wiki content
    And the newest Changes entry is Alice's lifecycle command
    When the Changes clock advances by 1 seconds
    And Alice saves one intentional "concept deletion" lifecycle command
    Then the lifecycle content is checkpointed without changing unrelated graph or wiki content
    And the newest Changes entry is Alice's lifecycle command

  Scenario: Undo of a final layout is a second layout summary that returns the original positions
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When Alice saves a "layout" position command for "Miles and Nina" ending at (37, 25) and (125, 25)
    And the Changes clock advances by 1 seconds
    And Alice saves a "layout" position command for "Miles and Nina" ending at (12, 34) and (100, 34)
    Then the reader sees the layout and its undo as two layout summaries by Alice that return the original positions

  Scenario: A no-effect deletion checkpoint is not successful deletion activity
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the service checkpoints a no-effect deletion without a captured content action
    Then no deletion activity exists and both concepts their arrow and their wikis survive

  Scenario: Deletion history follows current access and physically expires on its content clock
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When Alice saves one intentional "concept deletion" lifecycle command
    Then the reader sees one completed deletion with the exact command identities and historical cascade
    And current access grants and revocations govern that exact retained deletion
    When the Changes clock reads "2027-02-06T11:59:59.999999Z"
    Then the exact deletion remains readable without extending its expiry
    When the Changes clock reads "2027-02-06T12:00:00Z"
    And the backend retention sweep runs without an open collaboration room
    Then the deletion group and its contributors are physically removed while surviving content remains

  Scenario Outline: Delete only genuinely owned dependent wiki content
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And a concept with "<ownership>" wiki ownership is ready for deletion
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When Alice saves one intentional "created concept deletion" lifecycle command
    Then the lifecycle content is checkpointed without changing unrelated graph or wiki content
    And the reader sees one completed deletion with the exact command identities and historical cascade

    Examples:
      | ownership |
      | absent    |
      | empty     |

  Scenario: Preserve wiki ownership written and deleted inside one accepted prefix
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And a concept with "absent" wiki ownership is ready for deletion
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the service projects pending wiki writing and concept deletion together
    Then the lifecycle content is checkpointed without changing unrelated graph or wiki content
    And the reader sees one completed deletion with the exact command identities and historical cascade
    And both independent actions remain readable with the earlier wiki target unavailable and no historical text

  Scenario: Wiki removal inside one deletion intent does not become separate writing activity
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the service projects one mixed command deleting a concept and its wiki content
    Then the reader sees one completed deletion with the exact command identities and historical cascade
    And only that intentional cascade is retained without duplicate wiki removal

  Scenario Outline: Negotiate lifecycle capture support before opening collaboration
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    When the collaboration service requests startup with activity capture capability "<capability>"
    Then startup "<result>" the lifecycle-aware collaboration contract

    Examples:
      | capability | result |
      | missing    | rejects |
      | 2          | rejects |
      | 6          | admits  |

  Scenario Outline: Retain graph lifecycle effects carried by a real mixed wiki command
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When Alice saves wiki writing and graph "<lifecycle>" in one mixed command
    Then the mixed command checkpoints its exact graph effects and preserves the surviving wiki writing
    And the reader sees the mixed command's one completed "<lifecycle>" summary without retaining wiki fingerprints

    Examples:
      | lifecycle |
      | creation  |
      | deletion  |

  Scenario Outline: Read the actual saved result of one graph property command
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When Alice saves the supported property command "<operation>"
    Then its exact saved values are checkpointed without changing omitted graph or wiki fields
    And the reader sees one completed "<category>" action with the original command and exact logical changes

    Examples:
      | operation                     | category    |
      | birth year correction         | property    |
      | optional birth year clear     | property    |
      | concept description           | property    |
      | arrow description empty       | property    |
      | arrow direction flip          | direction   |
      | saved unplaced appearance     | property    |
      | multiple concept properties   | property    |
      | musician to band              | type-change |

  Scenario: Repeated sparse type transport does not invent lifecycle actions or historical clears
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When Alice saves the supported property command "musician to band"
    And the reader records that saved property action
    And the service replays the property input and repeats already-absent source-type tombstones
    Then its exact saved values are checkpointed without changing omitted graph or wiki fields
    And only the original type-change action remains with its musician values and band values

  Scenario: Equal property writes and omitted fields do not create an action or interrupt a movement
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When the trusted collaboration service projects Alice Vermeer's completed movement to (22, 34)
    And Alice saves a sparse property transport with equal values and no description update
    And the Changes clock advances by 1 seconds
    And the trusted collaboration service projects Alice Vermeer's completed movement to (37, 34)
    Then only one movement remains from (12, 34) to (37, 34) with the original saved properties

  Scenario: A collection omission preserves its values while an explicit empty collection clears them
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And an authorized DEMAND problem has code "P1" and domains "DataOps" and "Data Governance"
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When Alice changes only the problem code to "P2"
    Then the saved domains remain unchanged and only the code change is retained
    When the Changes clock advances by 1 seconds
    And Alice clears the problem code and domain collection in one command
    Then the saved code is null and domains are empty in one completed action with both actual clears

  Scenario Outline: Negotiate saved property presentation before opening collaboration
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    When the collaboration service requests startup with activity capture capability "<capability>"
    Then startup "<result>" the property-aware collaboration contract

    Examples:
      | capability | result  |
      | missing    | rejects |
      | 3          | rejects |
      | 4          | rejects |
      | 6          | admits  |

  Scenario Outline: Continue bulk drags only for the original identical selection before the deadline
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When Alice saves a "move" position command for "Miles and Nina" ending at (22, 30) and (110, 30)
    And the reader remembers the selected movement group
    And the Changes clock advances by <seconds> seconds
    And Alice saves a "move" position command for "<selection>" ending at (37, 25) and (125, 25)
    Then the reader sees "<result>" with exact selected movement results
    And all saved position pairs preserve unrelated graph and wiki values

    Examples:
      | seconds | selection      | result             |
      | 29.999  | Nina and Miles | one original group |
      | 30      | Miles and Nina | separate bulk      |
      | 1       | Nina only      | separate subset    |

  Scenario: Suppress zero-net members without changing a bulk group's original selection
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When Alice saves a "move" position command for "Miles and Nina" ending at (22, 30) and (110, 30)
    And the reader remembers the selected movement group
    And the Changes clock advances by 1 seconds
    And Alice saves a "move" position command for "Nina and Miles" ending at (12, 34) and (125, 25)
    Then the original bulk row shows only Nina's meaningful net movement
    When the Changes clock advances by 1 seconds
    And Alice saves a "move" position command for "Nina only" ending at (12, 34) and (130, 20)
    Then Nina's new single-target drag does not continue the original bulk selection

  Scenario: Revive zero-net bulk members with their original positions and historical labels
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And Bob is a different authorized account also named "Alice Vermeer"
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When Alice saves a "move" position command for "Miles and Nina" ending at (22, 30) and (110, 30)
    And the reader remembers the selected movement group
    And the Changes clock advances by 1 seconds
    And Alice saves a "move" position command for "Miles and Nina" ending at (12, 34) and (100, 34)
    Then the original bulk group is absent from the feed and known-ID refresh
    When Bob saves an intervening concept label while Alice's selected movement remains eligible
    And the Changes clock advances by 1 seconds
    And Alice saves a "move" position command for "Nina and Miles" ending at (17, 31) and (105, 31)
    Then the original bulk group revives with both historical labels and net movement (5, -3)

  Scenario: Preserve the baseline of an initially stationary selected member
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And Bob is a different authorized account also named "Alice Vermeer"
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When Alice saves a "move" position command for "Miles and Nina" ending at (12, 34) and (110, 30)
    And the reader remembers the selected movement group
    And Bob saves an intervening concept label while Alice's selected movement remains eligible
    And the Changes clock advances by 1 seconds
    And Alice saves a "move" position command for "Nina and Miles" ending at (17, 31) and (105, 31)
    Then the original bulk group revives with both historical labels and net movement (5, -3)

  Scenario Outline: Fence selected movement only for the actual intervening contributor or position property
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And Bob is a different authorized account also named "Alice Vermeer"
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When Alice saves a "move" position command for "Miles and Nina" ending at (22, 30) and (110, 30)
    And the reader remembers the selected movement group
    And the Changes clock advances by 1 seconds
    And "<actor>" saves an intervening selected-target "<property>"
    And the Changes clock advances by 1 seconds
    And Alice saves a "move" position command for "Nina and Miles" ending at (37, 25) and (125, 25)
    Then the selected movement has "<boundary>" around that saved action

    Examples:
      | actor | property | boundary           |
      | Alice | label    | separate groups    |
      | Bob   | position | separate groups    |
      | Bob   | label    | one original group |

  Scenario: A supported final layout remains distinct from manual dragging and another layout
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When Alice saves a "move" position command for "Miles and Nina" ending at (22, 30) and (110, 30)
    And the reader remembers the selected movement group
    And the Changes clock advances by 1 seconds
    And Alice saves a "layout" position command for "Nina and Miles" ending at (37, 25) and (125, 25)
    And the Changes clock advances by 1 seconds
    And Alice saves a "layout" position command for "Miles and Nina" ending at (50, 20) and (140, 20)
    Then the reader sees two completed final layout summaries separate from the manual movement
    And all saved position pairs preserve unrelated graph and wiki values

  Scenario: Replay selected position commands and repeated sparse captures without duplicate activity
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When Alice saves a "move" position command for "Miles and Nina" ending at (22, 30) and (110, 30)
    And the reader remembers the selected movement group
    And the Changes clock advances by 1 seconds
    And Alice saves a "move" position command for "Nina and Miles" ending at (37, 25) and (125, 25)
    And the service retries the selected command batch and repeats its sparse positions and accepted input
    Then the reader sees "one original group" with exact selected movement results
    And replay preserves the bulk feed's content markers and expiry

  Scenario Outline: Negotiate final layout support before opening collaboration
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    When the collaboration service requests startup with activity capture capability "<capability>"
    Then startup "<result>" the layout-aware collaboration contract

    Examples:
      | capability | result  |
      | missing    | rejects |
      | 4          | rejects |
      | 5          | rejects |
      | 6          | admits  |
      | 7          | rejects |

  Scenario: Share a generic wiki entry while retaining each actual contributor's own freshness
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And Bob is a different authorized account also named "Alice Vermeer"
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When "Alice" saves the wiki of "Miles" as "A jazz trumpeter and composer."
    Then the reader records one content-free wiki entry attached to Miles Davis
    When the Changes clock advances by 599 seconds
    And "Bob" saves the wiki of "Miles" as "A jazz trumpeter, composer and bandleader."
    Then the same wiki group names both stable accounts with separate contribution markers
    When the Changes clock advances by 599 seconds
    And "Alice" saves the wiki of "Miles" as "A jazz trumpeter, composer, bandleader and arranger."
    Then the shared wiki group renews from its latest edit without refreshing Bob's contribution
    And all current wiki writing is checkpointed without changing unrelated graph values

  Scenario Outline: Apply the strict ten-minute wiki boundary to captured content time
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When "Alice" saves the wiki of "Miles" as "A jazz trumpeter and composer."
    Then the reader records one content-free wiki entry attached to Miles Davis
    When the Changes clock advances by <seconds> seconds
    And "Alice" saves the wiki of "Miles" as "A jazz trumpeter and bandleader."
    Then the wiki feed has "<result>" with the exact original and latest edit metadata

    Examples:
      | seconds | result             |
      | 599.999 | one original group |
      | 600     | two distinct groups |
      | 600.001 | two distinct groups |

  Scenario: Different wikis keep independent groups when editing returns to the first concept
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When "Alice" saves the wiki of "Miles" as "A jazz trumpeter and composer."
    Then the reader records one content-free wiki entry attached to Miles Davis
    When the Changes clock advances by 1 seconds
    And "Alice" saves the wiki of "Nina" as "A jazz pianist, singer and activist."
    And the Changes clock advances by 1 seconds
    And "Alice" saves the wiki of "Miles" as "A jazz trumpeter and bandleader."
    Then two wiki identities remain separate and Miles keeps the original group
    And all current wiki writing is checkpointed without changing unrelated graph values

  Scenario Outline: Only the actual wiki writer interrupts their own graph grouping
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And Bob is a different authorized account also named "Alice Vermeer"
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When "Alice" saves the wiki of "Miles" as "A jazz trumpeter and composer."
    Then the reader records one content-free wiki entry attached to Miles Davis
    When the Changes clock advances by 1 seconds
    And the trusted collaboration service projects Alice Vermeer's completed movement to (22, 34)
    And the reader records Alice's movement between wiki contributions
    And the Changes clock advances by 1 seconds
    And "<writer>" saves the wiki of "Miles" as "A jazz trumpeter and bandleader."
    And the Changes clock advances by 1 seconds
    And the trusted collaboration service projects Alice Vermeer's completed movement to (37, 34)
    Then Alice's movements have "<result>" while the same wiki group survives the graph work

    Examples:
      | writer | result              |
      | Bob    | one original group  |
      | Alice  | two distinct groups |

  Scenario Outline: Generic wiki activity includes every supported saved rich-content change
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And Miles has unrecorded starting wiki content "<before>"
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When "Alice" saves the wiki of "Miles" as "<after>"
    Then the reader records one content-free wiki entry attached to Miles Davis
    And all current wiki writing is checkpointed without changing unrelated graph values

    Examples:
      | before                       | after                            |
      |                              | A jazz trumpeter.                |
      | A jazz trumpeter.            |                                  |
      | A jazz trumpeter.            | A **jazz** trumpeter.             |
      | A jazz trumpeter.            | A jazz trumpeter!                |
      | A [jazz](https://old.test).   | A [jazz](https://new.test).       |

  Scenario: Complete rich-content restoration hides a wiki aggregate that can revive with its original participants
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And Bob is a different authorized account also named "Alice Vermeer"
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When "Alice" saves the wiki of "Miles" as "A **jazz** trumpeter."
    Then the reader records one content-free wiki entry attached to Miles Davis
    When the Changes clock advances by 1 seconds
    And "Bob" saves the wiki of "Miles" as "A jazz trumpeter."
    Then the restored wiki group is absent from both feed and known-ID refresh
    When the Changes clock advances by 1 seconds
    And "Alice" saves the wiki of "Miles" as "A jazz trumpeter and composer."
    Then the original wiki group revives with both actual contributors and its first edit time

  Scenario: A hidden wiki baseline cannot revive after the ten-minute grouping deadline
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When "Alice" saves the wiki of "Miles" as "A **jazz** trumpeter."
    Then the reader records one content-free wiki entry attached to Miles Davis
    When the Changes clock advances by 1 seconds
    And "Alice" saves the wiki of "Miles" as "A jazz trumpeter."
    And the Changes clock advances by 600 seconds
    And "Alice" saves the wiki of "Miles" as "A jazz trumpeter and composer."
    Then a fresh wiki group replaces the definitively expired hidden aggregate

  Scenario: Duplicate accepted wiki inputs do not refresh contributors ordering or expiry
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When "Alice" saves the wiki of "Miles" as "A jazz trumpeter and composer."
    Then the reader records one content-free wiki entry attached to Miles Davis
    When the Changes clock advances by 601 seconds
    And the service retries the accepted wiki batch and cumulative input prefix
    Then the exact wiki entry and its contribution markers remain unchanged

  Scenario: Delayed projection uses captured wiki edit time rather than the arrival clock
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When "Alice" saves the wiki of "Miles" as "A jazz trumpeter and composer."
    Then the reader records one content-free wiki entry attached to Miles Davis
    When the Changes clock reads "2026-11-08T12:20:00Z"
    And the service projects wiki writing captured at "2026-11-08T12:09:59.999Z"
    Then the wiki feed has "one original group" with the exact original and latest edit metadata

  Scenario: Wiki groups physically expire on their latest content edit without losing current writing
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When "Alice" saves the wiki of "Miles" as "A jazz trumpeter and composer."
    Then the reader records one content-free wiki entry attached to Miles Davis
    When the Changes clock reads "2026-11-08T12:05:00Z"
    And "Alice" saves the wiki of "Miles" as "A jazz trumpeter, composer, and arranger."
    Then the wiki feed has "one original group" with the exact original and latest edit metadata
    When the Changes clock reads "2027-02-06T12:00:00Z"
    And the backend retention sweep checks the original wiki deadline
    Then the renewed wiki group and participants survive the original retention deadline
    When the Changes clock reads "2027-02-06T12:04:59.999Z"
    Then the renewed wiki group and participants survive the original retention deadline
    When the Changes clock reads "2027-02-06T12:05:00Z"
    And the backend retention sweep runs without an open collaboration room
    Then the wiki group and participants are physically removed while current writing survives
    When "Alice" saves the wiki of "Miles" as "A jazz trumpeter and bandleader."
    Then new writing after retention starts a fresh wiki group and first edit time

  Scenario Outline: Negotiate shared wiki presentation before opening collaboration
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    When the collaboration service requests startup with activity capture capability "<capability>"
    Then startup "<result>" the wiki-aware collaboration contract

    Examples:
      | capability | result  |
      | missing    | rejects |
      | 5          | rejects |
      | 6          | admits  |
      | 7          | rejects |

  Scenario: Renaming the attached concept neither invents wiki activity nor rewrites its historical title
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And the Changes clock reads "2026-11-08T12:00:00Z"
    When "Alice" saves the wiki of "Miles" as "A jazz trumpeter and composer."
    Then the reader records one content-free wiki entry attached to Miles Davis
    When the Changes clock advances by 1 seconds
    And the trusted collaboration service projects Alice Vermeer's concept label to "Miles Dewey Davis"
    Then the exact wiki entry and its contribution markers remain unchanged
    When the Changes clock advances by 1 seconds
    And "Alice" saves the wiki of "Miles" as "A jazz trumpeter and bandleader."
    Then the one wiki group retains its historical title alongside one real concept rename

  Scenario Outline: Filter retained semantic activity by stable contributor and category
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And retained filter history includes own shared and same-name historical contributors
    When the reader queries retained Changes for contributor "<contributor>" and category "<category>"
    Then the filtered group references are exactly "<references>" without rewritten entries

    Examples:
      | contributor | category  | references                                      |
      | Alice       | movement  | alice-move                                      |
      | namesake    | movement  | namesake-move                                   |
      | reader      | all       | own-move,shared-wiki                             |
      | Alice       | wiki      | shared-wiki                                     |
      | namesake    | wiki      |                                                 |
      | all         | rename    | alice-rename                                    |
      | all         | type-change | alice-type                                    |
      | all         | property  | alice-property                                  |
      | all         | direction | alice-direction                                 |
      | all         | layout    | alice-layout                                    |
      | all         | creation  | alice-creation                                  |
      | all         | deletion  | alice-deletion                                  |
      | all         | position  |                                                 |
      | all         | typed     |                                                 |

  Scenario: Discover filter choices from all visible retained history after account removal
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And retained filter history includes own shared and same-name historical contributors
    When an administrator removes Alice's account
    And the reader requests Changes filter choices after loading only one row
    Then choices retain distinct stable accounts and latest retained presentations across all categories
    And removed Alice's old and newer recorded presentations remain readable through her stable filter

  Scenario: Discover filter choices using each contributor's own latest retained presentation
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And retained filter history includes own shared and same-name historical contributors
    And the retained shared wiki has a newer reader edit without another Alice contribution
    When the reader requests Changes filter choices after loading only one row
    Then Alice's option keeps her newer own presentation while the shared row keeps her older snapshot


  Scenario: Browse every matching page rather than filtering an unfiltered result portion
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And retained filter history includes own shared and same-name historical contributors
    And 105 older matching movements alternate with 105 other contributors' movements
    When the reader browses all Alice movement pages with page size 25
    Then all 106 exact matching group identities are returned once in retained order

  Scenario Outline: Bind pagination to the normalized filter and immutable knowledgebase
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And retained filter history includes own shared and same-name historical contributors
    When the reader continues a contributor-filtered cursor with "<scope>"
    Then the cursor continuation is "<result>" without another query's rows

    Examples:
      | scope                | result   |
      | same contributor     | accepted |
      | uppercase same UUID  | accepted |
      | another contributor  | rejected |
      | cleared contributor  | rejected |
      | added category       | rejected |
      | another knowledgebase | rejected |

  Scenario: Known identity refresh applies the active predicates after a shared participant correction
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And retained filter history includes own shared and same-name historical contributors
    When the reader refreshes all known identities for their own wiki filter
    Then only the unchanged shared wiki is returned and every excluded identity is explicitly missing
    When the retained shared wiki no longer contains the reader's contribution
    And the reader refreshes all known identities for their own wiki filter
    Then the shared wiki is explicitly missing rather than reintroduced by its known identity

  Scenario Outline: Apply current authorization to filtered pages refreshes and choices
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And retained filter history includes own shared and same-name historical contributors
    When a "<visitor>" requests filtered Changes pages known identities and choices
    Then each filter boundary denies access with HTTP <status> and no retained identities or presentations

    Examples:
      | visitor   | status |
      | anonymous | 401    |
      | outsider  | 403    |
      | revoked   | 403    |

  Scenario: Filtering choices pagination and clearing are read-only
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And a musician pair with saved wikis and an arrow is ready for graph boundary edits
    And retained filter history includes own shared and same-name historical contributors
    When the reader browses contributor and category filters and a continuation page then clears both
    Then graph wiki checkpoint retained groups and contributor content markers are unchanged

  Scenario Outline: Reject malformed filter values without interpreting persistence fields
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    When the reader supplies invalid Changes filter "<field>" as "<value>"
    Then both page and known-entry filter requests reject the value with HTTP 422

    Examples:
      | field          | value     |
      | contributor_id | Alice     |
      | category       |           |
      | category       | whitespace |
      | category       | oversized |

  Scenario: Read viewer-specific content metadata across all retained groups
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And retained unseen history has 55 newer own groups and an older shared contribution
    When the reader requests unseen metadata and a one-row unfiltered head
    Then both reads identify the authenticated reader and the other contribution at sequence 12
    And metadata and head reads do not alter retained content or checkpoints

  Scenario: Filtered pages and older cursors cannot claim an unfiltered head snapshot
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And retained unseen history has 55 newer own groups and an older shared contribution
    When the reader requests filtered and cursor pages and known identities
    Then none claims a fresh unfiltered presentation boundary

  Scenario: Read the same retained content relative to another authenticated viewer
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And retained unseen history has 55 newer own groups and an older shared contribution
    When Alice requests unseen metadata while claiming the reader in a query parameter
    Then metadata identifies Alice and the reader contribution at sequence 74

  Scenario: Expired and hidden other contributions leave no retained metadata marker
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And retained unseen history has 55 newer own groups and an older shared contribution
    When the last visible other contribution expires exactly at the Changes clock
    Then unseen metadata explicitly reports zero without hidden expired or foreign markers

  Scenario Outline: Authorize unseen metadata before exposing viewer or content markers
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    When a "<visitor>" requests unseen metadata
    Then unseen metadata denies access with HTTP <status> and no private markers

    Examples:
      | visitor   | status |
      | anonymous | 401    |
      | outsider  | 403    |
      | revoked   | 403    |

  Scenario: Keep a head watermark in the actual page read transaction
    Given an isolated music knowledgebase with Alice Vermeer and an authorized reader
    And retained unseen history has 55 newer own groups and an older shared contribution
    When another retained contribution commits while the head resolves current target availability
    Then the head snapshot stays at 12 while subsequent metadata reports 100

