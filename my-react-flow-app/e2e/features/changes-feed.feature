@changes-feed @multi-user @serial
Feature: Retained movement transport

  Scenario: Live movement history
    Given Alice and Bob share the accepted Music seed graph for Changes
    And Bob opens latest Changes before Alice moves a concept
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
