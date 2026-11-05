@component @tooltips
Feature: Tooltips name controls and their shortcuts

  Scenario: Pointing at a toolbar button names it after a short delay
    Given the wiki formatting toolbar is open
    When I point at the "Bold" toolbar button
    Then no tooltip shows straight away
    And the tooltip "Bold" with the bold shortcut appears shortly after

  Scenario: Reaching a toolbar button with the keyboard names it at once
    Given the wiki formatting toolbar is open
    When the "Numbered list" toolbar button gets keyboard focus
    Then the tooltip "Numbered list" with the numbered list shortcut appears at once

  Scenario: Toolbar buttons and avatars carry exactly one tooltip
    Given the wiki formatting toolbar is open
    And the presence bar shows me and one other person
    Then no toolbar button has a native title tooltip
    And no presence avatar has a native title tooltip

  Scenario: A tooltip appears above the wiki toolbar
    Given the wiki formatting toolbar is open
    When the "Bold" toolbar button gets keyboard focus
    Then the tooltip is stacked above the toolbar
