@published-site @component
Feature: Readers explore a published knowledge base

  The reader shows one published snapshot and nothing else. It groups concepts
  the way the schema says, keeps every concept findable and linkable, follows a
  republish or takedown without showing stale content, and offers the editor
  link only when the editor confirms access.

  Scenario: Subsets group the site and a shared concept counts once
    Given a published site grouped by subset where one concept belongs to two subsets
    When the reader opens the site
    Then each subset is listed with its own count
    And the site total counts the shared concept once
    When the reader expands both subsets
    Then the shared concept is listed under each subset

  Scenario: No subset appears only when some concept has none
    Given a published site grouped by subset where one concept has no subset
    When the reader opens the site
    Then a "No subset" group is listed with one concept

  Scenario: A site whose concepts all have a subset has no No subset group
    Given a published site grouped by subset where one concept belongs to two subsets
    When the reader opens the site
    Then no "No subset" group is listed

  Scenario: Sites without subsets are grouped by concept type
    Given a published site without subsets
    When the reader opens the site
    Then the groups are the concept types with their counts

  Scenario: A small site draws its concepts immediately
    Given a published site grouped by subset where one concept belongs to two subsets
    When the reader opens the site
    Then every concept is drawn in each of its groups without opening anything

  Scenario: A large group reveals a bounded page at a time
    Given a published site with a group of 160 concepts
    When the reader opens the site
    Then the large group is a single node and no concept is drawn
    When the reader expands the large group
    Then 60 concepts are listed and drawn
    When the reader shows more twice
    Then all 160 concepts are listed and no further reveal is offered

  Scenario: Search covers the whole site, not the group being browsed
    Given a published site with a group of 160 concepts
    And the reader has the large group open
    When the reader searches for text only found in another group
    Then the matching concept is listed once
    When the reader opens the result
    Then the concept is focused at its own address

  Scenario: Focus shows relationships with their stored direction across groups
    Given a published site grouped by subset where one concept belongs to two subsets
    When the reader focuses the concept "Completeness"
    Then its fields and article are shown
    And the incoming and outgoing relationships name their real neighbours with the stored labels
    And the graph shows the focused concept with its neighbours

  Scenario: A shared concept address opens the site focused
    Given a published site grouped by subset where one concept belongs to two subsets
    When the reader opens the site at the address of "Lineage"
    Then "Lineage" is focused

  Scenario: Following a link inside an article stays in the app
    Given a published site grouped by subset where one concept belongs to two subsets
    When the reader focuses the concept "Completeness"
    And the reader follows the article link to "Lineage"
    Then "Lineage" is focused at its own address without leaving the page

  Scenario: Concepts can be reached with the keyboard
    Given a published site grouped by subset where one concept belongs to two subsets
    And the reader has expanded the "Quality" subset
    When the reader tabs to the concept "Completeness" and presses Enter
    Then "Completeness" is focused

  Scenario: A concept removed by a later publish says so
    Given a published site grouped by subset where one concept belongs to two subsets
    When the reader opens the site at an address that is not in the snapshot
    Then the reader says the concept is not part of the published site

  Scenario: A republish is picked up before navigating
    Given a published site grouped by subset where one concept belongs to two subsets
    And the reader has opened the site
    When the site is republished while the page stays open
    And the reader focuses the concept "Completeness"
    Then the reader reloads the overview of the new snapshot and then shows the concept
    And later reads carry the new snapshot

  Scenario: A taken-down site clears what was on screen
    Given a published site grouped by subset where one concept belongs to two subsets
    And the reader has opened the site
    When the site is taken down while the page stays open
    And the reader focuses the concept "Completeness"
    Then nothing of the knowledge base remains on screen
    And the reader says the site is not available

  Scenario: The reader adds no heading while it loads
    Given a published site grouped by subset where one concept belongs to two subsets
    And the site is slow to answer
    When the reader opens the site
    Then the reader shows a loading status without a heading
    When the site answers
    Then the site is shown

  Scenario: A temporary failure can be retried
    Given a published site grouped by subset where one concept belongs to two subsets
    And the data store is temporarily unavailable
    When the reader opens the site
    Then the reader offers a retry
    When the data store recovers and the reader retries
    Then the site is shown

  Scenario: The reader only makes anonymous same-origin reads
    Given a published site grouped by subset where one concept belongs to two subsets
    When the reader opens the site and focuses the concept "Completeness"
    Then every request is a same-origin api path of the site without credentials carrying the snapshot

  Scenario: Open in editor needs a signed-in session
    Given a published site grouped by subset where one concept belongs to two subsets
    And the visitor has no editor session
    When the reader opens the site
    Then no editor access request is made and no Open in editor link is shown

  Scenario: Open in editor appears after the editor confirms access
    Given a published site grouped by subset where one concept belongs to two subsets
    And the visitor has an editor session that may open this site
    When the reader opens the site
    Then an Open in editor link to the knowledge base editor is shown
    When the reader focuses the concept "Completeness"
    Then the Open in editor link points at that concept

  Scenario: The session token goes only to the editor access endpoint
    Given a published site grouped by subset where one concept belongs to two subsets
    And the visitor has an editor session that may open this site
    When the reader opens the site and focuses the concept "Completeness"
    Then the token is sent only with the editor access requests, never to the api paths of the site

  Scenario: Open in editor is not shown when the editor denies access
    Given a published site grouped by subset where one concept belongs to two subsets
    And the visitor has an editor session without access to this site
    When the reader opens the site
    Then no Open in editor link is shown

  Scenario: Open in editor is not shown when the session is rejected
    Given a published site grouped by subset where one concept belongs to two subsets
    And the visitor has an expired editor session
    When the reader opens the site
    Then no Open in editor link is shown

  Scenario: An answer for a previously focused concept is ignored
    Given a published site grouped by subset where one concept belongs to two subsets
    And the visitor has an editor session whose answer for the homepage is slow
    When the reader opens the site
    And the reader focuses the concept "Completeness" and the editor says it may not be opened
    And the slow answer for the homepage arrives
    Then no Open in editor link is shown

  Scenario: Editor access is rechecked when the window regains focus
    Given a published site grouped by subset where one concept belongs to two subsets
    And the visitor has an editor session that may open this site
    When the reader opens the site
    Then an Open in editor link to the knowledge base editor is shown
    When the editor stops granting access and the window regains focus
    Then no Open in editor link is shown

  Scenario: A visitor who signs out loses the link when the window regains focus
    Given a published site grouped by subset where one concept belongs to two subsets
    And the visitor has an editor session that may open this site
    When the reader opens the site
    Then an Open in editor link to the knowledge base editor is shown
    When the visitor signs out and the window regains focus
    Then no Open in editor link is shown
