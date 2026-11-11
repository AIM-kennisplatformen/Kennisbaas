Feature: Changes reader
  Loading, unavailable history and an empty history are different outcomes.
  Older pages and delayed responses must preserve the current knowledgebase and account boundary.

  Scenario: Empty, loading and retry
    Given Bob has an authorized Music entry whose history is empty
    When I open the current Changes reader
    Then a successful empty history has no retained rows
    When I reopen Changes while its next response is held
    Then the reader is loading rather than empty or unavailable
    When the held request returns HTTP unavailable
    Then the unavailable reader offers retry without claiming the history is empty
    When I retry and the service returns Miles Davis's retained movement
    Then the reader shows only Miles Davis's saved movement

  Scenario: Read every older page
    Given Music has five retained movements in three bounded server pages
    When I open the current Changes reader
    Then the first page shows Miles Davis followed by Nina Simone
    When I load the next older Changes page
    Then four movements remain in exact newest-first order without a duplicate head
    When I load the final older Changes page
    Then all five retained movements are present in exact order and no older page remains

  Scenario: Replace a KB with the same slug
    Given Bob's first Music history response is held
    When I open the current Changes reader
    And Bob enters a replacement knowledgebase that reuses the Music slug
    Then the reader shows only the replacement knowledgebase's Nina Simone movement
    When the previous knowledgebase response finally returns Miles Davis
    Then the reader still shows only the replacement knowledgebase's Nina Simone movement

  Scenario: Fence a new account
    Given Bob's first Music history response is held
    When I open the current Changes reader
    And Alice becomes the current Music account but current access is refused
    Then the current account sees an access error and no retained history
    When Bob's earlier response finally returns Miles Davis
    Then the current account still sees an access error and no retained history

  Scenario: Reject response identities
    Given Music returns a successful response that uses its slug instead of its immutable identity
    When I open the current Changes reader
    Then the invalid response is rejected rather than displayed as history or an empty result
    When I retry while a foreign knowledgebase response is held
    Then the reader is loading rather than empty or unavailable
    When the held response returns a different immutable knowledgebase identity
    Then the foreign response is rejected rather than displayed as history or an empty result

  Scenario: Active renames do not refetch every second after the movement deadline
    Given Music has an active concept rename last edited forty seconds ago
    When I open the current Changes reader
    Then the recorded rename is still active
    When one second passes without a content change
    Then no premature history refresh has been requested
    When the remaining reconciliation interval passes
    Then one head and known-entry refresh preserve the active rename

  Scenario: Latest activity follows continuing groups and deterministic ties
    Given Music has a scrollable live retained history
    When I open the current Changes reader
    And a saved continuation promotes an older group with a tied timestamp
    Then the latest reader shows the deterministic current ordering at the top
    And no New changes action is waiting

  Scenario Outline: Keep the visible group and pixel offset during live changes
    Given Music has a scrollable live retained history
    When I open the current Changes reader
    And I read an expanded older group partway through its visible row
    And the feed receives "<change>"
    Then the same expanded group remains at the same visible pixel offset
    And New changes offers a deliberate return to newest activity
    When I activate New changes
    Then the reader returns to the current newest ordering and physical top

    Examples:
      | change                         |
      | a new head                     |
      | a reordered expanded anchor    |
      | a taller group above the anchor |

  Scenario: Resizing the drawer preserves the older reading anchor
    Given Music has a scrollable live retained history
    When I open the current Changes reader
    And I read an expanded older group partway through its visible row
    And the drawer becomes narrower while I read
    Then the same expanded group remains at the same visible pixel offset
    And no New changes action is waiting

  Scenario: A removed anchor keeps the nearest surviving reading position
    Given Music has a scrollable live retained history
    When I open the current Changes reader
    And I read an expanded older group partway through its visible row
    And the visible group expires from retained history
    Then the next surviving older group remains at its previous visible offset
    And no New changes action is waiting

  Scenario: Status refresh is not fresh activity
    Given Music has a scrollable live retained history
    When I open the current Changes reader
    And I read an expanded older group partway through its visible row
    And only finalization and current target availability change
    Then the same expanded group remains at the same visible pixel offset
    And no New changes action is waiting

  Scenario Outline: Restore older reading without acknowledging newest activity
    Given Music has a scrollable live retained history
    When I open the current Changes reader
    And I read an expanded older group partway through its visible row
    And I leave Changes through "<route>"
    And new activity arrives before I reopen Changes
    Then the restored reader retains its expanded older group and pixel offset
    And New changes offers a deliberate return to newest activity
    When I activate New changes
    Then the reader returns to the current newest ordering and physical top

    Examples:
      | route         |
      | closing       |
      | switching Todo |

  Scenario: A refresh failure and retry preserve older reading
    Given Music has a scrollable live retained history
    When I open the current Changes reader
    And I read an expanded older group partway through its visible row
    And a live refresh fails temporarily
    Then the refresh error is visible alongside the same reading anchor
    When I retry the refresh with newer activity available
    Then the same expanded group remains at the same visible pixel offset
    And New changes offers a deliberate return to newest activity


  Scenario: Reopening the latest reader remains latest
    Given Music has a scrollable live retained history
    When I open the current Changes reader
    And I close and reopen Changes without leaving the latest position
    Then the reopened reader is latest rather than restored older history

  Scenario: Credential renewal preserves older reading and fences stale responses
    Given Music has a scrollable live retained history
    When I open the current Changes reader
    And I read an expanded older group partway through its visible row
    And Bob renews credentials while an old-token refresh is held
    Then the same expanded group remains at the same visible pixel offset
    And New changes offers a deliberate return to newest activity
    When the old-token history response finally arrives
    Then no stale credential result replaces or flashes over the current reading position

  Scenario: Authorization loss clears restored private history
    Given Music has a scrollable live retained history
    When I open the current Changes reader
    And I read an expanded older group partway through its visible row
    And current access is refused on refresh
    Then private rows expansion and pending activity are removed


  Scenario: A growing expanded rename keeps the visible group through inline toggles
    Given Music has a scrollable retained long rename
    When I open the current Changes reader
    And I read an expanded older group partway through its visible row
    And that expanded rename receives a much longer saved value
    Then the same expanded group remains at the same visible pixel offset
    And New changes offers a deliberate return to newest activity
    When I collapse and reopen that updated inline detail
    Then inline toggling retains that expanded group's visible pixel offset

