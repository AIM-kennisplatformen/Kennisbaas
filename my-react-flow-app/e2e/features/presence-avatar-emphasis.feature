@presence @avatar-emphasis
Feature: Emphasized self avatar in the presence bar

  As a collaborator
  I want my own avatar to stand out from everyone else's
  So that I can tell at a glance which one is "me" in a shared session


  @multi-user
  Scenario: The self avatar is emphasized relative to a remote avatar
    Given "Alice" and "Bob" are viewing the same shared knowledgebase
    Then "Alice" should see their own avatar rendered at about 42 pixels
    And "Alice" should see the presence avatar for "Bob" still rendered at 21 pixels
    And "Alice" should see their own avatar with a stronger drop shadow than "Bob"
    And "Bob" should see their own avatar rendered at about 42 pixels
    And "Bob" should see the presence avatar for "Alice" still rendered at 21 pixels

  @multi-user
  Scenario: The self avatar stays clickable and keyboard focusable
    Given "Alice" and "Bob" are viewing the same shared knowledgebase
    When "Alice" clicks their own avatar
    Then "Alice" should see the account menu popover
    When "Alice" presses Escape
    And "Alice" focuses their own avatar trigger with the keyboard
    Then "Alice" should see their own avatar trigger focused


  @multi-user @regression
  Scenario: Presence count, overflow alignment, and layout are unaffected by the larger self avatar
    Given "Alice" and "Bob" are viewing the same shared knowledgebase
    Then "Alice" should see 2 presence avatars
    And "Bob" should see 2 presence avatars
    And the knowledgebase label, team label, and presence bar should stay aligned at the top right for "Alice"
