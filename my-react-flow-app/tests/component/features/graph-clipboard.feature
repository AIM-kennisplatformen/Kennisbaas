@component @clipboard
Feature: Copy, cut, paste and duplicate concepts on the canvas

  Scenario: The toolbar copies and pastes the whole canvas selection
    Given the clipboard toolbar with both concepts selected
    Then Paste is unavailable until a concept has been copied
    When I click Copy and then Paste on the toolbar
    Then selected copies of both concepts and their relation exist

  Scenario: The toolbar cuts the focused concept and restores it from memory
    Given the clipboard toolbar with only "Luna Rivers" focused
    When I click Cut on the toolbar
    Then the focused concept is gone and Cut and Copy are unavailable
    When I click Paste on the toolbar
    Then "Luna Rivers" is restored with its original identity and relation

  Scenario: The clipboard toolbar respects paused editing without losing keyboard focus
    Given the clipboard toolbar while editing is paused with "The Neon Collective" selected
    When I click Copy on the toolbar
    Then Copy is available but Cut and Paste are unavailable and remain focusable
    When I activate unavailable Cut and Paste
    Then the graph and its clipboard are unchanged

  Scenario: Help-only chrome does not invent clipboard controls
    Given floating editor chrome without a clipboard
    Then the help button is visible but no clipboard toolbar is shown

  Scenario: Copy and paste creates selected copies with new identities
    Given a canvas where "Luna Rivers" and "The Neon Collective" are selected
    When I copy and paste with the keyboard over empty canvas
    Then copies titled "Luna Rivers (copy)" and "The Neon Collective (copy)" exist under new UUIDs, joined by a copy of their relation
    And only the copies are selected while the focused concept stays "entity-a"

  Scenario: A pasted wiki links to the pasted copy, not the original
    Given a canvas where the wiki of "Luna Rivers" links to "The Neon Collective" and both are selected
    When I copy and paste with the keyboard over empty canvas
    Then the wiki of "Luna Rivers (copy)" links to "The Neon Collective (copy)" by its new UUID

  Scenario: A paste lands on the pointer and a second paste cascades
    Given a canvas where "The Neon Collective" is selected
    When I copy it and paste twice with the pointer over empty canvas
    Then the first copy is centred on the pointer and the second sits 24 screen pixels further down and right

  Scenario: Cut removes concepts at once and the first paste restores them
    Given a canvas where "The Neon Collective" is selected
    When I cut it with the keyboard
    Then "entity-b" and its relation "edge-a-b" are gone
    When I paste with the keyboard over empty canvas
    Then "The Neon Collective" is back under UUID "entity-b" with its relation "edge-a-b"
    When I paste once more with the keyboard
    Then a copy titled "The Neon Collective (copy)" is added

  Scenario: Duplicate places a selected copy beside the original and keeps the clipboard
    Given a canvas where "The Neon Collective" is selected
    When I press the duplicate shortcut on the canvas
    Then a selected copy titled "The Neon Collective (copy)" sits 24 screen pixels down and right of the original
    And the clipboard is still empty

  Scenario: Select all selects every concept on the canvas
    Given a canvas with nothing selected
    When I press the select-all shortcut on the canvas
    Then every concept is selected

  Scenario: Select all in a rename field selects its text only
    Given a canvas where "Luna Rivers" is being renamed
    When I press the select-all shortcut in the rename field
    Then no concept is selected and the rename field's text is selected

  Scenario: Copying selected wiki text copies the text, not concepts
    Given a canvas where "The Neon Collective" was copied and the wiki text is then selected
    When I copy with the keyboard
    Then the clipboard holds the text "Luna Rivers" and no concepts

  Scenario: Copying in a rename field copies the text, not concepts
    Given a canvas where "The Neon Collective" is being renamed with its title selected
    When I copy with the keyboard
    Then the clipboard holds the text "The Neon Collective" and no concepts

  Scenario: Nothing is pasted while editing is paused
    Given a canvas where editing is paused and "The Neon Collective" is selected
    When I copy and paste with the keyboard over empty canvas
    Then no concept is added
    And the node menu on "The Neon Collective" offers Copy but disables Cut and Duplicate

  Scenario: A paste beyond the capacity creates nothing and explains why
    Given a knowledgebase that is full, with "The Neon Collective" selected
    When I copy and paste with the keyboard over empty canvas
    Then no concept is added and the message reads "Pasting 1 concept would exceed this knowledgebase's limit of 10,000 nodes and edges combined. Nothing was pasted."

  Scenario: The node menu acts on the whole selection with platform shortcut hints
    Given a canvas where "Luna Rivers" and "The Neon Collective" are selected
    When I open the node menu on "Luna Rivers"
    Then it offers "Copy 2 concepts", "Cut 2 concepts", "Duplicate 2 concepts" and "Delete 2 concepts" with platform shortcut hints and no rename
    When I choose "Delete 2 concepts"
    Then both concepts and their relation "edge-a-b" are deleted

  Scenario: The node menu acts on the clicked concept when it is not selected
    Given a canvas with nothing selected
    When I open the node menu on "Luna Rivers"
    Then it offers "Copy", "Cut", "Duplicate", "Edit title" and "Delete concept"

  Scenario: Paste here pastes at the clicked point and waits for something to paste
    Given a canvas where "The Neon Collective" is selected
    When I open the canvas menu
    Then "Paste here" is disabled
    When I copy with the keyboard and choose "Paste here" at a point on the canvas
    Then the copy is centred on that point

  Scenario: A concept from another knowledgebase without a matching type becomes unidentified and I am told
    Given the clipboard holds an "album" concept "Kind of Blue" copied in another knowledgebase
    When I choose "Paste here" at a point on the canvas
    Then "Kind of Blue" is pasted as an unidentified concept
    And the message names the type "album" as left out

  Scenario: Clipboard content that is not from Kennisbaas is ignored
    Given a canvas where the system clipboard holds plain text
    When I paste with the keyboard over empty canvas
    Then no concept is added and no message is shown

  Scenario: Delete still works right after a copy
    Given a canvas where "The Neon Collective" was shift-selected
    When I copy with the keyboard and then press Backspace
    Then "entity-b" is deleted

  Scenario: Backspace on a focused dialog button does not delete the open concept
    Given a canvas with "Luna Rivers" open behind an open dialog
    When I press Backspace on the dialog's button
    Then "entity-a" still exists

  Scenario: Delete and Backspace in an open dialog do not delete the selected concepts
    Given a canvas with "Luna Rivers" and "The Neon Collective" selected behind an open dialog
    When I press Delete and then Backspace on the dialog's button
    Then both concepts and their relation "edge-a-b" still exist

  Scenario: Delete and Backspace in an open dialog do not delete a selected relation
    Given a canvas with only the relation "edge-a-b" selected behind an open dialog
    When I press Delete and then Backspace on the dialog's button
    Then both concepts and their relation "edge-a-b" still exist

  Scenario: A cut whose clipboard write fails can still be put back with Paste here
    Given a canvas where the system clipboard refuses writes
    When I cut "The Neon Collective" from its node menu
    Then "entity-b" is gone and the message says to use Paste here in this tab
    When I paste plain text with the keyboard over empty canvas
    Then no concept is added
    When I choose "Paste here" at a point on the canvas
    Then "The Neon Collective" is back under UUID "entity-b" with its relation "edge-a-b"

  Scenario: Pasting other concepts keeps a cut that never reached the system clipboard
    Given a canvas where "Luna Rivers" was copied with the keyboard and the system clipboard then refuses writes
    When I cut "The Neon Collective" from its node menu
    And I paste with the keyboard
    Then a copy titled "Luna Rivers (copy)" is added
    When I choose "Paste here" at a point on the canvas
    Then "The Neon Collective" is back under UUID "entity-b" with its relation "edge-a-b"

  Scenario: A paste of other concepts that does not fit keeps a cut that never reached the system clipboard
    Given a canvas where "Luna Rivers" was copied with the keyboard and the system clipboard then refuses writes
    When I cut "The Neon Collective" from its node menu
    And I paste with the keyboard while the knowledgebase is full
    Then nothing is pasted and the message explains the limit
    When there is room again and I choose "Paste here" at a point on the canvas
    Then "The Neon Collective" is back under UUID "entity-b" with its relation "edge-a-b"

  Scenario: A paste that could not be written keeps the cut for the next paste
    Given a canvas where "The Neon Collective" was cut with the keyboard
    When I paste with the keyboard but the paste cannot be written
    Then nothing is pasted and the message says the clipboard content could not be pasted
    When I paste with the keyboard again
    Then "The Neon Collective" is back under UUID "entity-b" with its relation "edge-a-b"

  Scenario: A cut is called off when its concepts change while the clipboard is written
    Given a canvas where a collaborator adds a relation to "The Neon Collective" while the system clipboard is written
    When I cut "The Neon Collective" from its node menu
    Then "entity-b" and the new relation are still there and the message says nothing was cut
    When I choose "Paste here" at a point on the canvas
    Then a copy titled "The Neon Collective (copy)" is added

  Scenario: A cut that could not be pasted back is refused
    Given a canvas where a selected concept has a title too long for the clipboard
    When I cut it with the keyboard
    Then the concept is still there and the message says nothing was cut

  Scenario: A copy too large for other tabs still pastes in the tab that copied it after the browser rewrote it
    Given a canvas where a selected concept has a title too long for the clipboard and was copied with the keyboard
    When the canvas receives that copy as a paste whose HTML the browser rewrote
    Then a copy of the concept is added and no message is shown

  Scenario: Duplicating right after a click keeps the copy selected and the focus where it was
    Given a canvas with nothing selected
    When I click "The Neon Collective" and press the duplicate shortcut at once
    Then the copy stays selected and the focused concept stays "entity-a"

  Scenario: Restoring focus after a paste does not move the canvas
    Given a canvas where "Luna Rivers" was clicked and copied, and then zoomed out of view
    When I paste with the keyboard over the middle of the canvas
    Then the canvas has not moved and the copy sits under the pointer

  Scenario: A copy whose clipboard write fails stays available for Paste here
    Given a canvas where the system clipboard refuses writes
    When I copy "The Neon Collective" from its node menu
    Then the message says the copy is only available in this tab
    When I paste plain text with the keyboard over empty canvas
    And I choose "Paste here" at a point on the canvas
    Then a copy titled "The Neon Collective (copy)" is added

  Scenario: A copy that fails leaves the system clipboard as it was and says so
    Given the system clipboard holds the text "before" and copying the selected concept fails
    When I copy with the keyboard
    Then the message says the concepts could not be copied and the clipboard still holds "before"

  Scenario: Pressing Delete with concepts selected deletes them
    Given a canvas where "Luna Rivers" and "The Neon Collective" are selected
    When I press the Delete key
    Then both concepts and their relation "edge-a-b" are deleted

  Scenario: Undo takes a paste back as one step
    Given a canvas with the undo toolbar where "Luna Rivers" and "The Neon Collective" are selected
    When I copy and paste with the keyboard over empty canvas
    And I press the undo shortcut on the canvas
    Then both copies and the copy of their relation are gone

  Scenario: Undo brings cut concepts back
    Given a canvas with the undo toolbar where "The Neon Collective" is selected
    When I cut it with the keyboard
    And I press the undo shortcut on the canvas
    Then "The Neon Collective" is back under UUID "entity-b" with its relation "edge-a-b"

  Scenario: Repeated copies are announced each time
    Given a canvas where "The Neon Collective" is selected
    When I copy with the keyboard twice
    Then the screen-reader announcement changed both times

  Scenario: Copying and pasting from a focused button does not reopen its tooltip
    Given a canvas with "The Neon Collective" selected and the "?" button focused from the keyboard, its tooltip open
    When I copy and then paste with the keyboard
    Then each time focus is back on the "?" button and no tooltip is open
