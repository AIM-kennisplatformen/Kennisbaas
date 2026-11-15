@component @help
Feature: The in-app manual and its release notes

  Scenario: The editor hides the Clean-up layout button
    Given the editor's floating buttons are on screen
    Then Clean-up layout is absent while Fit Map and help remain available

  Scenario: The help button opens the manual on Basics
    Given the editor's floating buttons are on screen
    When I click the help button
    Then the manual is open on the "Basics" tab
    And its drawings are large enough to read

  Scenario: Pressing ? on the map opens the manual
    Given the editor's floating buttons are on screen
    When I press "?" with nothing focused
    Then the manual is open on the "Basics" tab

  Scenario: Pressing ? while typing types a question mark
    Given the editor's floating buttons are on screen
    And a text field has focus
    When I type "?"
    Then the text field contains "?"
    And the manual is closed

  Scenario: Pressing ? does nothing while another dialog is open
    Given the editor's floating buttons are on screen
    And another dialog is open
    When I press "?" inside that dialog
    Then the manual is closed

  Scenario: Escape closes the manual and returns focus to the help button
    Given the editor's floating buttons are on screen
    And I opened the manual with the help button
    When I press Escape
    Then the manual is closed
    And the help button has focus

  Scenario: A manual opened with ? returns focus to where it was
    Given the editor's floating buttons are on screen
    And a button elsewhere on the page has focus
    When I press "?"
    And I press Escape
    Then that button has focus again

  Scenario: Arrow keys move between tabs and the Releases tab shows the version
    Given the editor's floating buttons are on screen
    And I opened the manual with the help button
    When I move to the last tab with the arrow keys
    Then the "Releases" tab is selected
    And the Releases tab shows the current version

  Scenario: The two newest releases are open and earlier releases are folded
    Given the editor's floating buttons are on screen
    And I opened the manual on the Releases tab
    Then the two newest releases are visible
    And the earlier releases are folded under "Earlier releases"

  Scenario: An unseen release shows a dot until the Releases tab has been opened
    Given this browser has not seen the current release
    And the editor's floating buttons are on screen
    Then the help button shows a new-release dot
    When I open the manual on the Releases tab
    And I close the manual
    Then the help button shows no new-release dot
    And the dot stays gone after the editor is opened again

  Scenario: Search finds rows from any tab and the first Escape clears it
    Given the editor's floating buttons are on screen
    And I opened the manual with the help button
    When I search the manual for "flip"
    Then the results include "Direction" from "Basics"
    And no tab looks selected while the results show
    When I press Escape
    Then the search is empty and the manual is still open

  Scenario: A help address opens the manual on Releases
    Given the editor is opened at an address asking for the Releases help tab
    Then the manual is open on the "Releases" tab
    And the address no longer asks for help

  Scenario: Keys pressed inside the manual never act on the map
    Given a concept is open on the map with another concept selected
    And the editor's floating buttons are on screen
    And I opened the manual with the help button
    When I press Backspace on a manual tab
    Then nothing on the map is deleted
    When I press Escape
    Then the manual is closed
    And the concept is still open and the other concept still selected

  Scenario: The manual fits a phone screen
    Given the screen is as narrow as a phone
    And the editor's floating buttons are on screen
    And I opened the manual with the help button
    Then the manual has no sideways scrolling
    And only its content scrolls, so the title and tabs stay in view
    And each row puts its explanation under its name
    And the tabs stay on one line and the introduction makes room

  Scenario: Closing the manual does not leave a tooltip open
    Given the editor's floating buttons are on screen
    And I opened the manual with the help button
    When I close the manual with its close button
    Then the help button has focus
    And no tooltip is showing
    And the next Escape reaches the editor

  Scenario: After closing with Escape, Space on the map does not reopen the manual
    Given the editor's floating buttons are on screen
    When I press "?" with nothing focused
    And I press Escape
    Then the help button does not have focus
    When I press Space
    Then the manual is closed

  Scenario: One Escape closes the manual while the close button shows its tooltip
    Given the editor's floating buttons are on screen
    And I opened the manual with the help button
    When I move to the close button with Tab
    Then the close button's tooltip is showing
    When I press Escape
    Then the manual is closed

  Scenario: Without storage there is no dot that could never be dismissed
    Given this browser cannot store anything
    And the editor's floating buttons are on screen
    Then the help button shows no new-release dot
    When I open the manual on the Releases tab
    Then the Releases tab shows no new-release dot either

  Scenario: The number of search results is announced
    Given the editor's floating buttons are on screen
    And I opened the manual with the help button
    Then the manual has an empty live region for search results
    When I search the manual for "flip"
    Then the live region says how many rows match
    And no tab points at a panel that is not shown

  Scenario: Separators in headings are drawn dots with even space on both sides
    Given the editor's floating buttons are on screen
    And I opened the manual on the Releases tab
    Then every separator in the release headings is a drawn dot, not a font glyph
    And each separator has the same space on its left and its right
