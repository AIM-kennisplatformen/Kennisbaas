@search-filter @serial
Feature: Search and filter on the map

  As an editor of a knowledgebase
  I want to show only the concepts that match a query, and to keep that view in the address
  So that I can reload it, step back through it and share it, without changing anyone else's map

  The filter is the `filter` parameter of the address. It is a view: it writes nothing to the shared document.

  Scenario: The filter survives a reload
    Given "Alice" is viewing the settled music map
    When "Alice" shows only "is a:musician birth_year:>=1992" from the search box
    Then "Alice" sees only these concepts
      | Luna Rivers  |
      | Jake Morrison |
      | Elena Frost  |
      | Tyler Quinn  |
      | Zara Knight  |
    And "Alice" has the filter "is a:musician birth_year:>=1992" in the address
    When "Alice" reloads the page
    Then "Alice" has the filter "is a:musician birth_year:>=1992" in the address
    And "Alice" sees the filter chips
      | is a: musician     |
      | Birth Year: >=1992 |
    And "Alice" sees only these concepts
      | Luna Rivers  |
      | Jake Morrison |
      | Elena Frost  |
      | Tyler Quinn  |
      | Zara Knight  |

  Scenario: Back returns to the previous filter, then to the previous concept
    Given "Alice" is viewing the settled music map
    When "Alice" opens the concept "Aria Chen"
    And "Alice" opens the concept "Luna Rivers"
    And "Alice" shows only "is a:musician" from the search box
    And "Alice" shows only "birth_year:>=1992" from the search box
    Then "Alice" has the filter "is a:musician birth_year:>=1992" in the address
    And "Alice" sees only these concepts
      | Luna Rivers  |
      | Jake Morrison |
      | Elena Frost  |
      | Tyler Quinn  |
      | Zara Knight  |
    When "Alice" goes back in the browser history
    Then "Alice" has the filter "is a:musician" in the address
    And "Alice" sees only these concepts
      | Luna Rivers   |
      | Max Thunder   |
      | Aria Chen     |
      | Jake Morrison |
      | Sophie Blake  |
      | Marcus Stone  |
      | Elena Frost   |
      | Tyler Quinn   |
      | Nina Santos   |
      | Oliver Webb   |
      | Zara Knight   |
    And "Alice" has the concept "Luna Rivers" open
    When "Alice" goes back in the browser history
    Then "Alice" has no filter in the address
    And "Alice" sees every concept of the map
    And "Alice" has the concept "Luna Rivers" open
    When "Alice" goes back in the browser history
    Then "Alice" has no filter in the address
    And "Alice" sees every concept of the map
    And "Alice" has the concept "Aria Chen" open

  @multi-user
  Scenario: A shared link opens with the filter applied
    Given "Alice" is viewing the settled music map
    And "Bob" is viewing the settled music map
    And "Alice" opens the concept "Luna Rivers"
    And "Alice" shows only "is a:musician birth_year:>=1992" from the search box
    When "Alice" copies the address of the map
    And "Bob" opens the copied address
    Then "Bob" has the filter "is a:musician birth_year:>=1992" in the address
    And "Bob" sees the filter chips
      | is a: musician     |
      | Birth Year: >=1992 |
    And "Bob" sees only these concepts
      | Luna Rivers  |
      | Jake Morrison |
      | Elena Frost  |
      | Tyler Quinn  |
      | Zara Knight  |
    And "Bob" has the concept "Luna Rivers" open

  Scenario: A filter combined with a team subset never shows a concept outside the subset
    Given "Alice" is viewing the Demand map with a team assigned only the subset "DataOps"
    When "Alice" shows only "accountability" from the search box
    Then "Alice" sees only these concepts
      | On-call and operational accountability model |
    And the filter row of "Alice" counts 1 shown out of the team subset "DataOps"
    And the knowledgebase of "Alice" holds "Accountability unclear (who ensures responsible use)" outside the team subset "DataOps"
    And the knowledgebase of "Alice" holds "Ops accountability playbook (you build it, you run it)" outside the team subset "DataOps"
    When "Alice" types "accountab" in the search box
    Then the search box of "Alice" offers the concept "On-call and operational accountability model"
    But the search box of "Alice" does not offer the concept "Accountability unclear (who ensures responsible use)"
    And the search box of "Alice" does not offer the concept "Ops accountability playbook (you build it, you run it)"

  @multi-user
  Scenario: A second user's map is unchanged while the first user filters
    Given "Alice" is viewing the settled music map
    And "Bob" is viewing the settled music map
    And "Bob" notes the concepts on the map
    When "Alice" shows only "is a:band" from the search box
    Then "Alice" sees only these concepts
      | The Neon Collective  |
      | Crimson Echo         |
      | Stellar Drift        |
      | The Midnight Society |
    And the map of "Bob" stays as noted for 3 seconds
    And "Bob" sees no filter row
    And "Bob" has no filter in the address
