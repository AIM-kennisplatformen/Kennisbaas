Feature: Help can be read and shared outside the editor

  Scenario: Open a link to an individual help topic
    Given I open the help page for the picture clipboard topic
    Then the Advanced manual and picture clipboard topic are readable
    And that topic offers its own permanent link
    And I can download the complete manual

  Scenario: Follow help topics and return with browser history
    Given I open the help page for the picture clipboard topic
    When I follow the screen section in Basics
    Then the screen section has its own web address
    When I go back
    Then I return to the picture clipboard topic

  Scenario: Open the modal's current reading position separately
    Given the manual modal is open on Advanced
    When I scroll to the picture clipboard topic
    Then Open in new tab points to that topic
    And the modal offers the complete manual PDF
    When I select the already active Advanced tab
    Then Open in new tab still points to the visible topic

  Scenario: Keep a manual search when opening a separate page
    Given the manual modal is open on Advanced
    When I search the manual for wiki
    Then Open in new tab preserves the search
    When I open that help search page
    Then the search and its results are preserved

  Scenario: Recover from an unknown help address
    Given I open an unknown manual section
    Then the help page explains that the topic was not found
    And I can return to the manual without entering the editor

  Scenario: Keep typing a search on the help page
    Given I open the Basics help page
    When I type wiki into the help search
    Then the complete search is entered without losing focus
