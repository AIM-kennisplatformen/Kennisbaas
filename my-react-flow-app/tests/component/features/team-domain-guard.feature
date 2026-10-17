@component @knowledgebases @subsets
Feature: The team assignment dialog keeps every team on at least one domain

  An admin cannot take a team's last domain away, and cannot remove a domain
  from the knowledgebase while some team has it as its only one. The dialog
  says so before the click, and when the server refuses, the reason appears
  inside the dialog instead of behind it.

  Scenario: A team's only domain cannot be switched off
    Then the only selected domain chip of a team explains that the team must keep one, and clicking it sends nothing

  Scenario: A team with several domains can drop one
    Then clicking one of a team's two selected domains sends the other as its new domains

  Scenario: A refused domain removal is explained inside the dialog
    Then removing a domain the server refuses shows the server's reason inside the dialog and keeps the domain listed

  Scenario: A refused team assignment is explained inside the dialog
    Then a refused assignment shows the server's reason inside the dialog and the team stays unassigned

  Scenario: A refused domain addition is explained inside the dialog
    Then a refused addition shows the server's reason inside the dialog and keeps the draft
