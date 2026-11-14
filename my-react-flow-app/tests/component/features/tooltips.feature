@component @tooltips
Feature: Tooltips name controls and their shortcuts

  Scenario: Pointing at a toolbar button names it after a short delay
    Given the wiki formatting toolbar is open
    When I point at the "Bold" toolbar button
    Then no tooltip shows straight away
    And the tooltip "Bold" with the bold shortcut appears shortly after

  Scenario: Reaching a button with the keyboard names it at once
    Given the editor's floating buttons are on screen
    When I press Tab until the help button has focus
    Then the tooltip "Help and manual" with the help shortcut appears at once

  Scenario: Toolbar buttons and avatars carry exactly one tooltip
    Given the wiki formatting toolbar is open
    And the presence bar shows me and one other person
    Then no toolbar button has a native title tooltip
    And no presence avatar has a native title tooltip

  Scenario: A tooltip appears above the wiki toolbar
    Given the wiki formatting toolbar is open
    When I point at the "Bold" toolbar button
    Then the tooltip is stacked above the toolbar

  Scenario: A read-only domain tag explains why it cannot be changed
    Given a concept's domain tag while my team works in one domain
    When I reach the tag with the keyboard
    Then a tooltip says my team works in one domain and new concepts get it automatically

  Scenario: Make owner explains what it does
    Given the Teams panel shows a member who is not an owner
    When I point at "Make owner" for that member
    Then a tooltip says owners can rename and delete the team and manage its members

  Scenario: A consequence is announced without its tooltip
    Given the Teams panel shows a member who is not an owner
    Then "Make owner" for that member is described as making them an owner who can rename and delete the team
    And no tooltip is open

  Scenario: Focus moved by code after a Tab opens no tooltip
    Given the editor's floating buttons are on screen
    When I press Tab until Fit Map has focus
    And the help button receives focus from code
    Then no tooltip is open for the help button

  Scenario: The presence bar names everyone, including those behind the count
    Given the presence bar shows me and nine other people
    Then the group of others is named with all nine people
    And the count is named with the two people it hides
    And the other people's avatars are not tab stops

  Scenario: The open to-do list's button is not described as opening it
    Given the editor shows the to-do list button
    When I open the to-do list
    Then its button is named "Hide todo list" without a description of the list
