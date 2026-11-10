@changes-feed @multi-user @serial
Feature: Retained graph change transport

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
    When the journal retires the accepted movement payload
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
