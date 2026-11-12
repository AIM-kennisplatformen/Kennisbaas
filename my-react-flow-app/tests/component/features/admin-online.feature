@component @admin
Feature: Admins see who is editing before a deploy

  A deploy restarts the collaboration server and briefly disconnects everyone
  who has a knowledge base open. The Online tab shows an admin who that is.

  Scenario: The Online tab lists each open knowledge base with the people editing it
    Then an admin opening the Online tab sees each open knowledge base with its editors and their last edit

  Scenario: Nobody online tells the admin a deploy interrupts nobody
    Then an admin with nobody online is told that a deploy now interrupts nobody

  Scenario: An unanswered collaboration server is not shown as nobody online
    Then an admin is told the online status is unknown when the collaboration server does not answer

  Scenario: Members do not get the Online tab
    Then a member's management drawer offers no Online tab
