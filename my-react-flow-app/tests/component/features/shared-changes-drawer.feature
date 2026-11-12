Feature: One shared Todo and Changes drawer
  Members can read retained movements even when their knowledgebase has no unfinished concepts.

  Scenario: Read a retained movement when Todo is empty and close Changes with either control
    Given Bob Jansen is viewing Music with no unfinished concepts
    When I open Changes
    Then only the Changes drawer panel is open
    And the movement shows historical contributor Alice Vermeer and her captured avatar
    When I expand the retained movement of Miles Davis
    Then its historical target and stored positions show a net movement of (25, -9)
    When I activate the Changes handle again
    Then the Changes handle closes the shared drawer
    When I reopen Changes
    And I activate the drawer backdrop
    Then the backdrop closes the shared drawer

  Scenario: Switch the single drawer between Changes and Todo without breaking Todo selection
    Given Bob Jansen is viewing Music with unfinished concept Nina Simone
    When I open Todo
    Then Nina Simone needs a wiki article in Todo
    When I switch to Changes
    Then only the Changes drawer panel is open
    When I switch back to Todo
    Then only the Todo drawer panel is open
    When I select Nina Simone from Todo
    Then the existing Todo selection receives Nina Simone and her missing wiki field
    And the shared drawer is closed

  Scenario: Stored direction and edit times
    Given Alice's grouped movement goes from (12, 34) to (37, 25) over two content edits
    When I open Changes
    Then the collapsed movement conveys right 25 and up 9 stored units
    When I expand the retained movement of Miles Davis
    Then expanded details show both actual edit times and exact saved coordinates

  Scenario: Opposite stored directions
    Given Alice's retained movement goes from (20, 40) to (12, 51)
    When I open Changes
    Then the collapsed movement conveys left 8 and down 11 stored units

  Scenario: Readable fractional movement
    Given Alice has a retained movement with fractional saved coordinates
    When I open Changes
    Then the collapsed movement shows concise fractional amounts with their directions
    When I expand the retained movement of Miles Davis
    Then the inline details preserve the full saved fractional coordinates

  Scenario: Readable small nonzero movement
    Given Alice has a retained movement smaller than one thousandth of a canvas unit
    When I open Changes
    Then the concise movement amounts still convey the small nonzero result

  Scenario: Short concept rename
    Given Bob has Alice's retained short concept rename
    When I open Changes
    Then the saved old and new labels are readable without expanding

  Scenario: Long concept rename
    Given Bob has Alice's retained long concept rename
    When I open Changes
    Then long labels are summarized while the row is collapsed
    When I expand the retained label change
    Then both full label values appear beneath the row without a modal

  Scenario: Forward arrow rename
    Given Bob has Alice's retained forward arrow rename
    When I open Changes
    Then the forward label field and saved values are readable

  Scenario: Backward arrow rename
    Given Bob has Alice's retained backward arrow rename
    When I open Changes
    Then the backward label field and saved values are readable

  Scenario: Cleared backward label
    Given Bob has Alice's retained cleared backward label
    When I open Changes
    Then the cleared label is explicit without expanding

  Scenario: Retained labels remain clear of the drawer handles
    Given Bob has an unfinished concept and a retained directional rename
    When I open Changes
    Then the compact rename stays outside both drawer handles
    When I expand the directional rename
    Then its full saved values stay outside both drawer handles

  Scenario: Inspect one related concept and arrow creation without a record dump
    Given Bob has Alice's retained wiki-assisted concept and arrow creation
    When I open Changes
    Then one compact creation identifies both affected object kinds
    When I expand the retained creation
    Then the recorded concept and arrow values are readable inline with their exact identities
    And expanding history does not select an object or offer restoration

  Scenario: Inspect deleted concept arrow and wiki content as one historical cascade
    Given Bob has Alice's retained concept deletion with its arrow and dependent wiki
    When I open Changes
    Then one compact deletion summarizes its cascade without showing full graph details
    When I expand the retained deletion
    Then its historical concept arrow and wiki identities remain readable and unavailable
    And no deleted wiki text comparison or broken object link is offered

  Scenario: A removed creation does not navigate to a surviving namesake
    Given Bob has a removed creation named Nina Simone and a different live namesake
    When I open Changes
    And I expand the retained creation
    Then the historical identity is unavailable despite the surviving matching label
    And expanding history does not select the live namesake or offer restoration

  Scenario Outline: Refresh target availability without rewriting an older history entry
    Given Bob has a loaded "<category>" entry for an available concept
    When I open Changes
    And I expand the available history entry
    Then its recorded target is not presented as unavailable
    When a deletion invalidation refreshes the same group without changing its content revision
    Then the expanded historical target becomes unavailable without losing its recorded values or first and latest edit times

    Examples:
      | category |
      | creation |
      | movement |
      | rename   |

  Scenario: Read a short saved concept property without expansion
    Given Bob has Alice's retained birth-year correction
    When I open Changes
    Then the property row identifies Miles Davis and shows Birth Year from 1970 to 1971

  Scenario: Inspect several long saved properties inline
    Given Bob has one retained command changing two long concept properties
    When I open Changes
    Then one compact property summary does not expose the long values
    When I expand the retained property command
    Then both schema-labelled properties show their complete old and new values inline
    And expanding history does not select an object or offer restoration

  Scenario: Distinguish scalar and collection clearing from omitted properties
    Given Bob has one retained command clearing an optional scalar and a collection
    When I open Changes
    And I expand the retained property command
    Then the scalar and collection clears are explicit without invented unchanged fields

  Scenario: Inspect the actual saved arrow direction without invented endpoint changes
    Given Bob has Alice's retained arrow direction flip
    When I open Changes
    Then the compact direction row identifies the arrow and its saved direction change
    When I expand the retained direction command
    Then its actual false-to-true values are readable without an endpoint swap

  Scenario: Inspect one type replacement with its removed and added subtype properties
    Given Bob has Alice's retained musician-to-band replacement
    When I open Changes
    Then one compact type-change summary identifies Miles Davis and both types
    When I expand the retained type-change command
    Then Birth Year is removed and Formed Year is added with both exact saved values
    And expanding history does not select an object or offer restoration

  Scenario Outline: Inspect a compact selected movement or final layout inline
    Given Bob has Alice's retained "<action>" of two concepts with individual net positions
    When I open Changes
    Then one collapsed "<action>" row shows the affected count without flooding individual movement details
    When I expand the retained two-concept position action
    Then both historical concept identities and their exact before after and net positions appear inline
    And expanding history does not select an object or offer restoration
    When I collapse the retained two-concept position action
    Then the individual position details are hidden again

    Examples:
      | action   |
      | movement |
      | layout   |

  Scenario: A partially canceled selection shows only its meaningful resulting member
    Given Bob has a retained selected movement with only Nina's net displacement remaining
    When I open Changes
    Then the compact row identifies Nina rather than counting the original two-concept selection
    When I expand Nina's retained movement
    Then only Nina's exact net positions appear without a zero-distance Miles detail

  Scenario: Read shared wiki activity without session or text-comparison controls
    Given Bob has shared wiki writing by two actual contributors for historical Miles Davis
    When I open Changes
    Then one generic wiki row identifies the historical concept and both recorded participants
    And the wiki row offers no session state word counts or text-comparison controls
    When I expand the shared wiki activity
    Then only attached-concept identity and readable first and latest edit metadata are added
    And expanding history does not select an object or offer restoration
    When I collapse the shared wiki activity
    Then the wiki summary and participants remain while expanded metadata is hidden

  Scenario: A new collaborator updates the existing generic wiki row live
    Given Bob has Alice's earlier generic wiki writing for Miles Davis
    When I open Changes
    Then the earlier wiki row names only Alice and shows no session state
    When Bob's saved contribution refreshes that same wiki group
    Then the one existing row names Alice and Bob and shows the latest writing time
    And the wiki row offers no session state word counts or text-comparison controls

  Scenario Outline: Separate current-object navigation returns to the established surface
    Given Bob has retained "<kind>" history and its current graph object
    When I open Changes
    And I expand that navigation entry inline
    Then expansion keeps the drawer open without selecting or installing historical values
    When I use the separate Go to object action
    Then Changes closes and the exact current "<kind>" is revealed
    And browsing and revealing have not changed graph or wiki content

    Examples:
      | kind    |
      | concept |
      | wiki    |
      | arrow   |

  Scenario Outline: Navigate a surviving identity after live projection replacement
    Given Bob has retained concept history and its current graph object
    When I open Changes
    And I expand that navigation entry inline
    And the current graph receives "<replacement>"
    Then the inline values still describe the recorded historical edit
    When I use the separate Go to object action
    Then Changes closes and the exact current concept is revealed
    And browsing and revealing have not changed graph or wiki content

    Examples:
      | replacement          |
      | a typed-map replacement |
      | a reconstructed room |

  Scenario: Bulk details navigate each surviving target independently
    Given Bob has one retained bulk movement with two surviving current concepts
    When I open Changes
    And I expand that navigation entry inline
    Then each surviving affected concept offers its own Go to object action
    When I go to the second affected concept
    Then Changes closes and only the second current concept is selected
    And browsing and revealing have not changed graph or wiki content

  Scenario Outline: Current availability and projection both fence navigation
    Given Bob has retained history whose target is "<state>" despite a live namesake
    When I open Changes
    And I expand that navigation entry inline
    Then historical details remain readable without an enabled Go to object action
    And browsing and revealing have not changed graph or wiki content

    Examples:
      | state             |
      | deleted           |
      | inaccessible      |
      | outside the visible projection |

  Scenario: Read-only current inspection does not unblock editing
    Given Bob has retained concept history in a format-blocked current graph
    When I open Changes
    And I expand that navigation entry inline
    And I use the separate Go to object action
    Then Changes closes and the exact current concept is revealed
    When I try to delete the revealed current concept
    Then the blocked concept and wiki remain unchanged

  Scenario: Filtering shared activity does not mutate a format-blocked current graph
    Given Bob has shared wiki history in a format-blocked current graph
    When I open Changes
    And I narrow shared activity to Bob and wiki changes
    Then the same shared group remains readable with both historical contributors
    When I clear both shared activity filters
    Then the shared wiki returns without changing selection graph or wiki content

