@component @publishing
Feature: Opening an editor link in a tab that never entered the knowledge base

  Open in editor on a published page, and any shared
  /<public-slug>/editor/concepts/<uuid> link, opens a fresh tab. A signed-in
  person with access goes straight into the editor on that concept when the way
  in is unambiguous. When they must pick a team they pick it once and land on the
  same concept. Without access they get the start page.

  Scenario: One eligible team enters directly and keeps the concept
    Given the signed-in person belongs to one team that can open the knowledge base
    When they open the concept link in a new tab
    Then they enter as that team and the address stays on the concept

  Scenario: An administrator without a team enters in administrator context
    Given the signed-in administrator has no team for the knowledge base
    When they open the concept link in a new tab
    Then they enter in administrator context and the address stays on the concept

  Scenario: Several eligible teams ask which team to open it as
    Given the signed-in person belongs to two teams that can open the knowledge base
    When they open the concept link in a new tab
    Then the start page offers that knowledge base's team choice and nothing was entered
    And picking a team lands on the original concept link

  Scenario: A knowledge base the account may not open goes to the start page
    Given the server refuses the account access to the knowledge base
    When they open the concept link in a new tab
    Then they are on the start page and nothing was entered

  Scenario: A knowledge base missing from the account's access goes to the start page
    Given the knowledge base exists but none of the account's teams can open it
    When they open the concept link in a new tab
    Then they are on the start page without a team choice and nothing was entered
