@changes-feed @multi-user @serial
Feature: Retained graph change transport
  An already open reader receives collaboration invalidations and their history updates before periodic refresh.
  A saved correction reaches the stored graph and Bob's current property input before a type change removes it.
  Recovered wiki writing is also reconstructed in Bob's browser after replacement and reload.

  Scenario: Live movement history
    Given Alice and Bob share the accepted Music seed graph for Changes
    And Bob opens latest Changes before Alice edits
    When Alice completes a real concept drag and durably accepts it
    Then Bob sees Alice's exact retained movement live without reopening Changes
    When Bob reloads and reopens Changes from application-owned entry state
    Then the same retained movement and graph values remain readable

  @journal-replacement
  Scenario: Journal replacement retains movement
    Given Alice and Bob share the accepted Music seed graph for Changes
    When the Changes stack pauses TypeDB projection
    And Alice completes a real drag accepted while projection is pending
    And the Changes Hocuspocus container is recreated on its original journal volume
    And TypeDB returns and both Changes users reload
    Then the recovered graph and retained movement contain the exact accepted values
    When the journal retires the accepted change payload
    And Bob reloads and reopens Changes from application-owned entry state
    Then the same retained movement and graph values remain readable

  Scenario: Live concept input cancellation preserves the committed rename
    Given Alice and Bob share the accepted Music seed graph for Changes
    And Bob opens latest Changes before Alice edits
    When Alice saves the canvas concept title as "Saved concept label"
    Then Bob sees the committed concept rename live
    When Alice leaves a live detail-title draft "Provisional concept label"
    Then Bob sees the provisional concept rename without reopening Changes
    When Alice cancels the detail-title draft with Escape
    Then Bob sees the original committed rename markers restored without a draft entry
    When Bob reloads and reopens Changes from application-owned entry state
    Then the same committed concept rename and unchanged wiki survive reload

  Scenario: Live compound creation and historical cascade deletion
    Given Alice and Bob share the accepted Music seed graph for Changes
    And Bob opens latest Changes before Alice edits
    When Alice creates a concept and arrow together from the original concept handle
    Then Bob sees one attributed creation containing both new objects live
    When Alice confirms deletion of the original concept and its connected content
    Then Bob sees one historical cascade while the newly created concept survives
    When Bob reloads and reopens Changes from application-owned entry state
    Then the same creation and deletion identities and surviving graph remain readable

  Scenario: Live saved property direction and type changes
    Given Alice and Bob share the accepted Music seed graph for Changes
    And Bob opens latest Changes before Alice edits
    When Alice increments the original musician birth year through its property input
    Then Bob sees the actual saved birth-year correction live
    When Alice flips an existing arrow through its real direction command
    Then Bob sees the saved direction without changed endpoints or labels
    When Alice changes the original musician to a band through the type selector
    Then Bob sees one atomic type replacement with the old subtype values
    When Bob reloads and reopens Changes from application-owned entry state
    Then the same property direction and type records and current graph survive reload
    When Bob follows the retained arrow from an open current concept
    Then the current arrow remains selected after Changes and the concept panel close
    When Bob goes back after revealing the retained arrow
    Then the original current concept is restored by browser history
    When Bob goes forward after returning to the current concept
    Then the graph root is shown without changing saved content or retained activity

  Scenario: Live selected movement retains both saved positions
    Given Alice and Bob share the accepted Music seed graph for Changes
    And Bob opens latest Changes before Alice edits
    When Alice completes a real two-concept selected drag and durably accepts it
    Then Bob sees one attributed bulk movement with both saved position pairs live
    When Bob reloads and reopens Changes from application-owned entry state
    Then the same bulk movement identity and both saved positions remain readable

  @journal-replacement
  Scenario: Shared wiki activity survives journal replacement
    Given Alice and Bob share the accepted Music seed graph for Changes
    When Alice and Bob contribute through their real wiki editors
    Then Bob sees one shared wiki entry live with both actual contributors and saved writing
    When the Changes stack pauses TypeDB projection
    And Alice appends wiki writing durably accepted while projection is pending
    And the Changes Hocuspocus container is recreated on its original journal volume
    And TypeDB returns and both Changes users reload
    Then the shared wiki entry and all accepted writing recover without duplicate activity
    When the journal retires the accepted change payload
    And Bob reloads and reopens Changes from application-owned entry state
    Then the same shared wiki activity and complete writing survive reload and retirement

