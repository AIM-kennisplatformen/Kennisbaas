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
    Then the expired group is gone and the next surviving older group remains at its previous visible offset
    And no New changes action is waiting

  Scenario: Status refresh is not fresh activity
    Given Music has a scrollable live retained history with an active older group
    When I open the current Changes reader
    And I read an expanded older group partway through its visible row
    Then the expanded older group is active and its target is available
    When only finalization and current target availability change
    Then the expanded older group is completed and its target is unavailable
    And the same expanded group remains at the same visible pixel offset
    And no New changes action is waiting

  Scenario Outline: Restore older reading with newer activity pending
    Given Music has a scrollable live retained history with current collaborator sequences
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
    And I close and reopen older reading with new activity waiting
    And current access is refused on refresh
    Then private rows expansion and pending activity are removed
    When I retry authorization while a fresh history response is held
    Then no cached private history returns before reauthorization
    When the fresh authorized history response arrives
    Then only fresh history returns at latest with no restored expansion or pending activity


  Scenario: A growing expanded rename keeps the visible group through inline toggles
    Given Music has a scrollable retained long rename
    When I open the current Changes reader
    And I read an expanded older group partway through its visible row
    And that expanded rename receives a much longer saved value
    Then the expanded After value is the longer saved title and the row has grown
    And the same expanded group remains at the same visible pixel offset
    And New changes offers a deliberate return to newest activity
    When I collapse and reopen that updated inline detail
    Then inline toggling retains that expanded group's visible pixel offset

  Scenario: Apply and clear contributor and category filters beyond the loaded page
    Given Music has paginated filter history with a shared wiki beyond the loaded page
    When I open the current Changes reader
    Then only the first two unfiltered group identities are displayed
    And contributor choices include distinct same-name accounts from unloaded retained history
    When I choose Alice's contributor filter
    Then only Alice's first matching page is displayed
    When I choose the wiki change type
    Then the shared wiki is the only displayed group with both contributors and its combined summary
    And this latest reader remains explicitly filtered rather than latest unfiltered
    When I clear the Changes filters
    Then the unfiltered first page returns with its own continuation
    When I load the next unfiltered Changes page
    Then the first four unfiltered group identities are displayed in order
    When I load the final unfiltered Changes page
    Then all six unfiltered group identities are displayed with no older page remaining

  Scenario: Browse all filtered pages using the selected query
    Given Music has paginated filter history with a shared wiki beyond the loaded page
    When I open the current Changes reader
    And I choose Alice's contributor filter
    And I load the next older Changes page
    Then all four Alice group identities are displayed in order without another account's movement
    And no older matching page remains

  Scenario: Live matching inserts and corrected participants enter and leave the active query
    Given Music has paginated filter history with a shared wiki beyond the loaded page
    When I open the current Changes reader
    And I choose Bob's contributor filter and the wiki change type
    Then the shared wiki is the only displayed group with both contributors and its combined summary
    When the saved shared wiki loses Bob's contribution and a new shared wiki includes him
    Then only the new shared wiki is displayed rather than the excluded known identity
    When another knowledgebase announces saved activity
    Then the current filtered result still contains only the new shared wiki

  Scenario Outline: Fence delayed responses from a replaced filter query
    Given Music has paginated filter history with a shared wiki beyond the loaded page
    When I open the current Changes reader
    And I choose Alice's contributor filter
    And an old-filter "<response>" response is held
    And I clear the Changes filters
    Then the unfiltered first page returns with its own continuation
    When the old-filter response finally arrives
    Then no old-filter result or option flashes over the current unfiltered query
    When I load the next unfiltered Changes page
    Then the first four unfiltered group identities are displayed in order
    When I load the final unfiltered Changes page
    Then all six unfiltered group identities are displayed with no older page remaining

    Examples:
      | response |
      | page     |
      | refresh  |

  Scenario: Keep filtered older reading across close live refresh and credential renewal
    Given Music has scrollable contributor-filtered retained history
    When I open the current Changes reader
    And I choose Alice's contributor filter
    And I read an expanded older group partway through its visible row
    And I close and reopen the filtered Changes reader
    Then the same expanded group remains at the same visible pixel offset
    And restored older reading still has active filters
    When a matching new head arrives after Bob renews credentials
    Then credential renewal preserves the same expanded group and visible pixel offset
    And New changes offers a deliberate return to newest activity
    When I activate New changes
    Then the filtered reader returns to physical top without becoming latest unfiltered
    When I clear the Changes filters
    Then the unfiltered query starts at physical top without restored expansion or an older anchor

  Scenario: A choices failure is not an empty history and retry preserves older reading
    Given Music has scrollable contributor-filtered retained history
    When I open the current Changes reader
    And I choose Alice's contributor filter
    And I read an expanded older group partway through its visible row
    And filter choices become temporarily unavailable on refresh
    Then a filter choices error is visible alongside the same retained reading anchor
    When I retry the filter choices
    Then available contributor choices return without losing the older reading anchor

  Scenario Outline: Fence private filter options across account and knowledgebase replacement
    Given Music has paginated filter history with a shared wiki beyond the loaded page
    When I open the current Changes reader
    And I choose Alice's contributor filter
    And old filter choices are held while "<replacement>" replaces the reader owner
    Then no previous private choices or retained rows are displayed while replacement access is pending
    When the old filter choices finally arrive
    Then no previous private choices or retained rows flash over the replacement owner
    When the replacement owner receives an access denial
    Then the replacement owner sees an access error without previous private choices or rows

    Examples:
      | replacement   |
      | account       |
      | knowledgebase |

  Scenario: Reject foreign filter choices instead of offering them as current history
    Given Music has paginated filter history with a shared wiki beyond the loaded page
    And the choices response belongs to another immutable knowledgebase
    When I open the current Changes reader
    Then a filter choices error is visible without foreign private options

  Scenario: Authoritative denial fences a late choices response before same-credential retry
    Given Music has paginated filter history with a shared wiki beyond the loaded page
    When I open the current Changes reader
    And I choose Alice's contributor filter
    And a choices response is held while the current feed loses authorization
    Then authoritative denial removes private rows and choices for the same owner
    When the pre-denial choices response finally arrives
    And I retry with the same credentials while fresh authorization responses are held
    Then no pre-denial option or row is displayed or flashed before reauthorization

