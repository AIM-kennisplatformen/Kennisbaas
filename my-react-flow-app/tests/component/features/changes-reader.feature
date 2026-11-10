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
