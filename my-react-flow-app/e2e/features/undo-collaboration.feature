@undo @undo-collaboration @collaboration @multi-user
Feature: Collaborative undo with two clients
  Alice's undo only ever takes back Alice's own steps. When Bob changed the same thing later, her undo
  keeps Bob's work and tells her, neutrally, what it could not do. What one client undoes reaches the
  other, and the Changes feed attributes the undo to the person who made it. Single-client delete, undo
  and persistence are covered by node-deletion.feature.

  Background:
    Given "Alice" and "Bob" are viewing the same shared knowledgebase
    And the collaborative wiki seed is persisted

  @critical
  Scenario: A rename that Bob changed later is not undone
    When "Alice" renames node "Luna Rivers" to "Luna Morning" through the graph UI
    And "Bob" renames node "Luna Morning" to "Luna Evening" through the graph UI
    Then "Alice" should see node "Luna Rivers" with title "Luna Evening"
    When "Alice" clicks the Undo button
    Then "Alice" sees the undo message "Not undone: “Luna Morning” was changed by a later edit."
    And "Alice" should see node "Luna Rivers" with title "Luna Evening"
    And "Bob" should see node "Luna Rivers" with title "Luna Evening"
    And "Alice" has nothing left to undo

  @critical
  Scenario: Undoing the creation of a node is refused once Bob connected an arrow to it
    Given "Alice" moves every other node away from the node "Luna Rivers"
    And "Alice" focuses the node "Luna Rivers" at 100% zoom
    When "Alice" creates an untyped node to the right of the node "Luna Rivers"
    Then "Bob" sees the newly created node
    When "Bob" focuses the node "Luna Rivers" at 100% zoom
    And "Bob" connects an arrow from the node "Luna Rivers" to the newly created node
    Then "Alice" sees the arrow connected to the newly created node
    When "Alice" clicks the Undo button
    Then "Alice" sees the undo message "Not undone: another arrow now connects to “????”."
    And "Alice" still sees the newly created node and the arrow connected to it
    And "Bob" still sees the newly created node and the arrow connected to it
    And "Alice" has nothing left to undo

  @critical
  Scenario: Bob sees the node, its arrows and its wiki text after Alice undoes a deletion
    Given "Alice" and "Bob" have opened the wiki for node "Luna Rivers"
    When "Alice" appends " Written before the deletion." to the wiki editor
    Then "Bob" should see "Written before the deletion" in the wiki editor within 15 seconds
    When "Alice" deletes the node "Luna Rivers" with Backspace on the canvas
    Then "Bob" sees the node "Luna Rivers" and its arrows gone
    When "Alice" clicks the Undo button
    Then "Alice" sees the node "Luna Rivers" and its arrows back
    And "Bob" sees the node "Luna Rivers" and its arrows back
    When "Alice" and "Bob" have opened the wiki for node "Luna Rivers"
    Then "Bob" should see "Written before the deletion" in the wiki editor within 15 seconds
    When "Bob" reloads the page and reopens the wiki for node "Luna Rivers"
    Then "Bob" sees the node "Luna Rivers" and its arrows back
    And "Bob" should see "Written before the deletion" in the wiki editor within 15 seconds

  Scenario: Alice's undo appears in Changes attributed to Alice
    When "Alice" deletes the node "Luna Rivers" with Backspace on the canvas
    And "Alice" flushes the knowledgebase to the backend
    And "Alice" clicks the Undo button
    Then "Alice" sees the node "Luna Rivers" and its arrows back
    When "Alice" flushes the knowledgebase to the backend
    Then the Changes feed read by "Bob" holds one creation of the node "Luna Rivers" contributed only by "Alice"
    When "Bob" opens the Changes drawer
    Then "Bob" sees the Changes entry starting with "Created Luna Rivers" contributed by "Alice"
    And "Bob" sees the Changes entry starting with "Deleted Luna Rivers" contributed by "Alice"

  @smoke
  Scenario: Mod+Z on the canvas undoes a move in the real app
    Given "Alice" notes the position of the node "Luna Rivers"
    When "Alice" drags node "Luna Rivers" by 120, 80 pixels
    Then "Bob" sees the node "Luna Rivers" away from its noted position
    When "Alice" presses Mod+Z on the canvas
    Then "Alice" sees the node "Luna Rivers" at its noted position
    And "Bob" sees the node "Luna Rivers" at its noted position

  Scenario: Mod+Z inside the wiki editor undoes the wiki text and not the graph
    Given "Alice" notes the position of the node "Luna Rivers"
    When "Alice" drags node "Luna Rivers" by 120, 80 pixels
    And "Alice" and "Bob" have opened the wiki for node "Luna Rivers"
    And "Alice" notes the text of the open wiki editor
    And "Alice" appends " Words for the wiki undo." to the wiki editor
    Then "Bob" should see "Words for the wiki undo." in the wiki editor within 15 seconds
    When "Alice" presses Mod+Z in the wiki editor
    Then "Alice" sees exactly the noted text in the wiki editor
    And "Bob" sees exactly the noted text in the wiki editor
    And "Alice" sees the node "Luna Rivers" away from its noted position
    And "Bob" sees the node "Luna Rivers" away from its noted position
    And the Undo button of "Alice" still reads "Undo move of “Luna Rivers”"
