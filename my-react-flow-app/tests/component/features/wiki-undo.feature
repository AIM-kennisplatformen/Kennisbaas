@wiki @undo @component
Feature: Undo and redo in the wiki editor

  Background:
    Given the wiki article "Saved starting text." is open for editing

  Scenario: Mod+Z undoes my last typing
    When I type " My own words." at the end of the article
    And I undo with the keyboard shortcut
    Then the article reads exactly "Saved starting text."

  Scenario: Mod+Shift+Z redoes what I undid
    When I type " My own words." at the end of the article
    And I undo with the keyboard shortcut
    Then the article reads exactly "Saved starting text."
    When I redo with the shifted undo shortcut
    Then the article reads exactly "Saved starting text. My own words."

  Scenario: Mod+Y redoes what I undid
    When I type " My own words." at the end of the article
    And I undo with the keyboard shortcut
    Then the article reads exactly "Saved starting text."
    When I redo with the dedicated redo shortcut
    Then the article reads exactly "Saved starting text. My own words."

  Scenario: Undo and redo walk back and forth through separate edits
    When I type " Alpha." at the end of the article
    And I pause for over half a second
    And I type " Beta." at the end of the article
    And I undo with the keyboard shortcut
    Then the article reads exactly "Saved starting text. Alpha."
    When I undo once more
    Then the article reads exactly "Saved starting text."
    When I redo with the dedicated redo shortcut
    Then the article is back to "Saved starting text. Alpha."
    When I redo once more
    Then the article is back to "Saved starting text. Alpha. Beta."

  Scenario: A collaborator's concurrent edit survives my undo
    Given a collaborator has the same article open
    When I type " My own words." at the end of the article
    And the collaborator, who has not seen my typing, appends the paragraph "Collaborator note."
    Then the collaborator's change reached me from the real sync provider
    When I undo with the keyboard shortcut
    Then the article reads exactly "Saved starting text.Collaborator note."

  Scenario: Undo does nothing when only a collaborator has edited
    Given a collaborator has the same article open
    When the collaborator appends the paragraph "Collaborator note."
    And I undo with the keyboard shortcut
    Then the article reads exactly "Saved starting text.Collaborator note."

  Scenario: Loading the article is not an undoable step
    When I undo with the keyboard shortcut
    Then the article reads exactly "Saved starting text."

  Scenario: Seeding the wiki registry is not an undoable step
    Given the wiki registry has no entries yet
    When I type " My own words." at the end of the article
    And all concepts get their wiki registered in bulk and one more concept registers its wiki
    And I undo with the keyboard shortcut
    Then the article reads exactly "Saved starting text."
    And the wiki registry still holds exactly the registered wikis

  Scenario: Closing the article ends its undo history
    When I type " My own words." at the end of the article
    And I undo with the keyboard shortcut
    Then the article reads exactly "Saved starting text."
    When I redo with the dedicated redo shortcut
    Then the article is back to "Saved starting text. My own words."
    When I close the article panel
    Then the article editor is gone
    When I reopen the article for the same concept
    And I undo right after reopening
    Then the article still reads exactly "Saved starting text. My own words."
    When I type " Fresh ending." at the end of the article
    And I undo once more
    Then the article lost only the fresh ending and reads "Saved starting text. My own words."

  Scenario: Undo and redo shortcuts stay inside the article editor
    When I type " My own words." at the end of the article
    And I press every undo and redo shortcut in the article
    Then the editor handled each shortcut and none reached the graph canvas

  Scenario: Creating a concept from a link is one undo step
    When I start a link to a brand new concept "Jazz Fusion"
    And I pause for over half a second
    And I create the concept from the link and keep it untyped
    And I undo with the keyboard shortcut
    Then the article reads exactly "Saved starting text."
    And the new concept and its arrow still exist in the graph
    When I redo with the dedicated redo shortcut
    Then the article contains the link "Jazz Fusion"
