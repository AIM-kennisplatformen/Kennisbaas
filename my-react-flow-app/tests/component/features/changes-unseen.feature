Feature: Private browser-local unseen collaborator activity
  Members notice retained content contributions from other accounts without read receipts.
  Only a presented latest unfiltered catch-up snapshot acknowledges them.

  Scenario: First browser shows other activity while Changes is closed and Todo is empty
    Given Bob enters Music with Alice's retained contribution at sequence 12 and no local marker
    Then Changes has a subtle accessible unseen dot without a numeric count
    And the drawer stays closed and no reading marker has been stored
    When Bob opens the latest unfiltered Changes
    Then Alice's activity is presented and the unseen dot clears
    And only a private sequence marker is stored without a server write

  Scenario Outline: Actual supported content follows account identity rather than command purpose
    Given Bob enters Music with no retained other activity
    When the server records a "<category>" content contribution by "<actor>"
    Then the closed Changes unseen dot is "<state>"

    Examples:
      | category    | actor | state  |
      | movement    | Alice | shown  |
      | rename      | Alice | shown  |
      | wiki        | Alice | shown  |
      | creation    | Alice | shown  |
      | deletion    | Alice | shown  |
      | property    | Alice | shown  |
      | type-change | Alice | shown  |
      | direction   | Alice | shown  |
      | layout      | Alice | shown  |
      | type-change | Bob   | absent |
      | wiki        | Bob   | absent |

  Scenario: A later own contribution cannot erase an unseen shared contribution
    Given Bob has acknowledged a shared wiki through sequence 10
    When Alice contributes sequence 12 to that same wiki while Changes is closed
    Then Changes has a subtle accessible unseen dot without a numeric count
    When Bob contributes sequence 13 to the same group without another Alice edit
    Then Bob's later own edit leaves the unseen collaborator dot visible
    When Bob opens the latest unfiltered Changes
    Then the shared wiki is presented and the dot clears through Alice's sequence 12
    When Alice contributes sequence 14 to the already acknowledged shared group
    Then the live latest presentation acknowledges Alice's actually rendered sequence 14

  Scenario: A held older head cannot acknowledge future metadata
    Given Bob enters Music with Alice's retained contribution at sequence 12 and no local marker
    Then Changes has a subtle accessible unseen dot without a numeric count
    When Bob opens Changes but its head snapshot at 12 is held
    And newer metadata reports Alice 14 after Bob's own group edit at 15
    And the held head snapshot at 12 is finally presented
    Then the unseen dot remains for Alice 14 and the private marker is only 12
    When the current head at Alice 14 is successfully refreshed and presented
    Then the dot clears through 14 rather than Bob's aggregate sequence 15

  Scenario: Known-identity responses cannot replace the head presentation boundary
    Given Bob has acknowledged a shared wiki through sequence 10
    When an unfiltered refresh reads Alice 12 but its known-identity response already includes Alice 14
    Then the updated shared row is rendered but Alice 14 remains unseen beyond the head boundary

  Scenario: Filters and clearing controls never acknowledge hidden work before presentation
    Given Bob has acknowledged a shared wiki through sequence 10
    When Bob selects the Movements filter
    And Alice contributes sequence 12 to that same wiki while Changes is filtered
    Then the dot remains while the filtered feed has no matching wiki
    When Bob closes and reopens the filtered reader
    Then the filter remains active and Alice 12 remains unseen
    When Bob clears filters while the unfiltered head is held
    Then the unseen dot remains before the unfiltered head is presented
    When the current unfiltered head is released
    Then the shared wiki is presented and the dot clears through Alice's sequence 12

  Scenario: Restored older reading waits for New changes
    Given Bob has acknowledged a scrollable unfiltered history through sequence 10
    When Bob scrolls into older activity and closes Changes
    And Alice contributes sequence 12 while the drawer is closed
    And Bob reopens the restored older reading position
    Then the older position and unseen dot remain with New changes available
    When Bob chooses New changes
    Then the reader returns to the physical top and acknowledges the presented head through 12

  Scenario: A hidden browser document does not acknowledge background refreshes
    Given Bob has acknowledged a shared wiki through sequence 10
    When the browser document becomes hidden
    And Alice contributes sequence 12 while the latest drawer remains open
    Then Alice 12 remains unseen despite the background row refresh
    When the visible browser document presents that latest snapshot again
    Then the shared wiki is presented and the dot clears through Alice's sequence 12

  Scenario: Document room and page recreation preserve the immutable browser marker
    Given Bob has acknowledged a shared wiki through sequence 10
    When Bob reloads with a new document provider and room generation for the same Music identity
    Then Changes has no unseen dot and the drawer is closed
    When Alice contributes sequence 12 to that same wiki while Changes is closed
    Then Changes has a subtle accessible unseen dot without a numeric count

  Scenario: Independent browser storage does not inherit another browser's acknowledgment
    Given Bob has acknowledged a shared wiki through sequence 10
    When Bob opens Music in independent empty browser storage
    Then Changes has a subtle accessible unseen dot without a numeric count
    When Bob returns to the original browser storage without reading in the second browser
    Then Changes has no unseen dot and the drawer is closed

  Scenario Outline: Knowledgebase and account identity separate local markers
    Given Bob has acknowledged a shared wiki through sequence 10
    When the browser enters "<destination>" with retained other activity at 10
    Then Changes has a subtle accessible unseen dot without a numeric count
    When Bob returns to the original Music identity
    Then Changes has no unseen dot and the drawer is closed

    Examples:
      | destination                        |
      | another knowledgebase              |
      | a new knowledgebase reusing music   |
      | Alice's signed-in account          |

  Scenario: Expiry and net-zero suppression remove orphaned dots
    Given Bob enters Music with Alice's retained contribution at sequence 12 and no local marker
    Then Changes has a subtle accessible unseen dot without a numeric count
    When the retained contribution disappears as a net-zero group
    Then Changes has no unseen dot and no reading marker has been stored
    When another retained contribution appears just before its expiry
    Then the newly retained contribution makes the unseen dot visible again
    When its authoritative expiry deadline passes without another content action
    Then expiry removes the unseen dot without creating a reading marker

  Scenario: Hydration finalization reconstruction and old durable acceptance are not content
    Given Bob has acknowledged a shared wiki through sequence 10
    When the document is technically reconstructed and status and save acknowledgments advance without content
    Then Changes has no unseen dot and the private marker is still 10
    When Alice contributes sequence 12 to that same wiki while Changes is closed
    And Bob's older durable acceptance and own sequence 13 arrive without another Alice edit
    Then Changes has a subtle accessible unseen dot without a numeric count

  Scenario: Access denial retires a held metadata response even after retry
    Given Bob enters Music with Alice's retained contribution at sequence 12 and no local marker
    Then Changes has a subtle accessible unseen dot without a numeric count
    When an older metadata response is held and the open feed denies current access
    Then private rows and the unseen indicator are cleared
    When the pre-denial metadata succeeds and fresh same-credential authorization is still held
    Then no private dot or row flashes before reauthorization

  Scenario: Late metadata from a replaced account cannot reveal or acknowledge its activity
    Given Bob enters Music with Alice's retained contribution at sequence 12 and no local marker
    Then Changes has a subtle accessible unseen dot without a numeric count
    When Bob's next metadata response is held and Alice signs into an empty authorized history
    And Bob's old metadata response finally succeeds
    Then Alice sees no unseen dot or Bob history and has no inherited reading marker

  Scenario: Unavailable metadata cannot manufacture a successful acknowledgment
    Given Bob enters Music with Alice's retained contribution at sequence 12 and no local marker
    Then Changes has a subtle accessible unseen dot without a numeric count
    When metadata and the requested head become unavailable
    Then the previous unseen dot remains with a retryable feed error and no reading marker

  Scenario: Corrupt and unavailable local storage cannot acknowledge unseen retained work
    Given Bob enters Music with corrupt browser markers and Alice's retained contribution
    Then Changes has a subtle accessible unseen dot without a numeric count
    When browser marker writes fail and Bob reads the latest unfiltered Changes
    Then the rendered activity clears the in-memory dot without claiming a persisted marker
    When Bob reloads after browser marker storage becomes available again
    Then the unpersisted acknowledgment leaves collaborator activity unseen after reload

  Scenario: Same-browser notifications cannot rewind the private acknowledgment
    Given Bob has acknowledged a shared wiki through sequence 10
    When Alice contributes sequence 12 to that same wiki while Changes is closed
    Then Changes has a subtle accessible unseen dot without a numeric count
    When another tab of this browser acknowledges 12 for the same immutable identity
    Then Changes has no unseen dot without opening the drawer
    When an unrelated account storage notification and an older head at 10 arrive
    Then the private marker remains at 12 and Alice 14 can still become unseen

  Scenario: A concurrent older same-key write cannot survive a closed browser reload
    Given Bob has acknowledged a shared wiki through sequence 10
    When Alice contributes sequence 12 and another browser tab acknowledges it
    Then the closed Changes handle has no unseen dot through sequence 12
    When a concurrent browser tab writes acknowledgment 11 to the same identity key
    Then the browser repairs the persisted acknowledgment to 12 without opening Changes
    When Bob reloads the closed browser on the same retained sequence 12
    Then the repaired acknowledgment survives without a fresh unseen dot
    When Alice contributes sequence 14 after that closed reload
    Then the later collaborator contribution has an unseen dot again

  Scenario: Same-account credential renewal preserves known unseen activity during an outage
    Given Bob has acknowledged a shared wiki through sequence 10
    When Alice contributes sequence 12 to that same wiki while Changes is closed
    Then Changes has a subtle accessible unseen dot without a numeric count
    When Bob renews same-account credentials while the new metadata request is held unavailable
    Then the known unseen dot remains during same-account credential revalidation
    When the renewed metadata request completes with HTTP 503
    Then the outage leaves Alice 12 unseen and acknowledgment 10 unchanged

  Scenario: An invalidation burst cannot starve an available metadata response
    Given Bob enters Music with no retained other activity
    When the metadata read for Alice 12 is held
    And newer Alice 14 invalidations arrive while all subsequent metadata responses are held
    And the first metadata response for Alice 12 completes
    Then the closed Changes dot shows the available collaborator activity before the next response
    When the following metadata response for Alice 14 completes
    Then collaborator activity remains unseen without a drawer presentation or stored marker

