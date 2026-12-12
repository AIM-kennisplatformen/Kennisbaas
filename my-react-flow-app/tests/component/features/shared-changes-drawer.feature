Feature: One shared Todo and Changes drawer
  Members can read retained movements even when their knowledgebase has no unfinished concepts.

  Scenario: Drawer actions show a hand pointer, unlike the backdrop and query field
    Given all three drawer tabs are available with unfinished concepts and retained changes
    When I open Todo
    Then the tabs and Todo actions show a hand pointer, but the backdrop does not
    When I switch to Changes
    Then the Changes filters and detail control show a hand pointer
    When I search for "Nina"
    Then the Search actions and result show a hand pointer, but the query field shows an I-beam

  Scenario Outline: Hovering the tab-side third reveals an overlapped item
    Given Bob Jansen is viewing Music with unfinished concept Nina Simone
    When I open "<panel>" with a tall item beneath both tabs
    And I hover the middle third of the item
    Then the item stays full width and both tabs stay opaque
    When I hover the right third of the item
    Then the covered right edge animates clear of the right tab
    When I hover the right tab itself
    Then the item remains clear of the right tab
    When I hover the left third of the item
    Then the covered left edge animates clear of the left tab
    When I hover the left tab itself
    Then the item remains clear of the left tab
    When I move within the revealed left third
    Then the item remains revealed without moving its hover region
    When I return to the middle third
    Then the item animates back to its original width
    When I scroll the hovered item above both tabs
    Then the old item is no longer displaced
    When I hover an item that does not overlap either tab
    Then that item stays full width

    Examples:
      | panel   |
      | Todo    |
      | Changes |

  Scenario Outline: Switching panels slides both surfaces with the incoming one on top
    Given Bob is reading "<from>" with both panel tabs available
    When I switch directly to "<to>"
    Then both panel surfaces are moving and the incoming panel is on top
    And the outgoing panel retains its content but cannot receive interaction
    When the switch finishes
    Then only "<to>" is open and the outgoing panel is offscreen
    When I reverse the switch before the next opening finishes
    Then the most recently selected panel finishes open above the other panel

    Examples:
      | from    | to      |
      | Todo    | Changes |
      | Changes | Todo    |

  Scenario: Only the active panel tab moves away from the window edge
    Given Bob Jansen is viewing Music with unfinished concept Nina Simone
    When I open Changes
    Then the Changes tab says Hide and the Todo tab stays at the window edge
    When I switch to Todo from the window edge
    Then Todo replaces Changes while the Changes tab returns to the window edge
    When I switch back to Changes from the window edge
    Then Changes replaces Todo with its own panel and tab colors

  Scenario: Main description links navigate without expanding details
    Given Bob has retained concept history and its current graph object
    When I open Changes
    Then the collapsed description contains a type-colored title link without an underline
    When I follow the collapsed title link
    Then Changes closes and the exact current concept is revealed
    And browsing and revealing have not changed graph or wiki content

  Scenario: Compact retained activity keeps details behind expansion
    Given Bob has a recent fractional movement with no unfinished concepts
    When I open Changes
    Then contributor and change filters share one compact row
    And the movement combines its contributor and quoted subject above a relative timestamp
    When I expand the compact movement
    Then rounded coordinates are shown without technical identities or edit metadata
    When I open the empty Todo tab
    Then Todo shows that no unfinished items remain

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

  Scenario: Long concept rename
    Given Bob has Alice's retained long concept rename
    When I open Changes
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
    When I expand the cleared label change
    Then the cleared label is explicit in its details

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
    Then the expanded historical target becomes unavailable without losing its recorded values

    Examples:
      | category |
      | creation |
      | movement |
      | rename   |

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
    And I inspect that navigation entry
    Then expansion keeps the drawer open without selecting or installing historical values
    When I follow the object title link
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
    And I inspect that navigation entry
    And the current graph receives "<replacement>"
    Then the inline values still describe the recorded historical edit
    When I follow the object title link
    Then Changes closes and the exact current concept is revealed
    And browsing and revealing have not changed graph or wiki content

    Examples:
      | replacement          |
      | a typed-map replacement |
      | a reconstructed room |

  Scenario: Bulk details navigate each surviving target independently
    Given Bob has one retained bulk movement with two surviving current concepts
    When I open Changes
    And I inspect that navigation entry
    Then each surviving affected concept has its own title link
    When I go to the second affected concept
    Then Changes closes and only the second current concept is selected
    And browsing and revealing have not changed graph or wiki content

  Scenario Outline: Current availability and projection both fence navigation
    Given Bob has retained history whose target is "<state>" despite a live namesake
    When I open Changes
    And I inspect that navigation entry
    Then historical details remain readable without an enabled title link
    And browsing and revealing have not changed graph or wiki content

    Examples:
      | state             |
      | deleted           |
      | inaccessible      |
      | outside the visible projection |

  Scenario: Read-only current inspection does not unblock editing
    Given Bob has retained concept history in a format-blocked current graph
    When I open Changes
    And I inspect that navigation entry
    And I follow the object title link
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


  Scenario Outline: Large grouped movements show names instead of coordinates in their details
    Given Bob has a retained "<action>" moving three concepts together
    When I open Changes
    Then the collapsed entry shows the affected count without any concept names
    When I expand the three-concept movement
    Then all three historical names appear without before after or net coordinates

    Examples:
      | action   |
      | movement |
      | layout   |

  Scenario Outline: Large edits count affected graph objects instead of listing their names
    Given Bob has a retained "<category>" affecting "<concepts>" concepts and "<arrows>" arrows
    When I open Changes
    Then the collapsed title reports "<count>" without any affected names
    When I expand the large edit
    Then every affected historical name is available in its details

    Examples:
      | category    | concepts | arrows | count                  |
      | creation    | 2        | 1      | 2 concepts and 1 arrow |
      | deletion    | 35       | 0      | 35 concepts            |
      | property    | 3        | 0      | 3 concepts             |
      | type-change | 3        | 0      | 3 concepts             |
      | direction   | 0        | 3      | 3 arrows               |
      | rename      | 0        | 3      | 3 arrows               |

  Scenario Outline: Rename titles show the old and new saved label without expansion
    Given Bob has a retained "<field>" rename from "<before>" to "<after>"
    When I open Changes
    Then the collapsed rename title shows "<before>" followed by "<after>"

    Examples:
      | field          | before      | after             |
      | label          | Miles Davis | Miles Dewey Davis |
      | label_forward  | works with  | collaborates with |
      | label_backward | works with  | collaborates with |
      | label_backward | works with  | (empty)           |
      | label_forward  | (empty)     | works with        |

  Scenario Outline: Movement titles use directions with a twenty-degree cardinal tolerance
    Given Bob has a retained move by "<x>" horizontally and "<y>" vertically
    When I open Changes
    Then the collapsed movement title says "<direction>" without numerical movement details

    Examples:
      | x                   | y                   | direction      |
      | 1000                | 0                   | right          |
      | -1000               | 0                   | left           |
      | 0                   | -1000               | up             |
      | 0                   | 1000                | down           |
      | 1000                | 363.97023426620234  | right          |
      | 1000                | -363.97023426620234 | right          |
      | -1000               | 363.97023426620234  | left           |
      | -1000               | -363.97023426620234 | left           |
      | 363.97023426620234   | -1000               | up             |
      | -363.97023426620234  | -1000               | up             |
      | 363.97023426620234   | 1000                | down           |
      | -363.97023426620234  | 1000                | down           |
      | 1000                | -364                | up and right   |
      | -364                | 1000                | down and left  |
      | 1000                | -1000               | up and right   |
      | -1000               | -1000               | up and left    |
      | 1000                | 1000                | down and right |
      | -1000               | 1000                | down and left  |

  Scenario Outline: Grouped movement titles distinguish shared and differing directions
    Given Bob has a retained movement of "<count>" concepts with "<pattern>" directions
    When I open Changes
    Then the collapsed grouped movement says "<direction>"

    Examples:
      | count | pattern   | direction               |
      | 3     | shared    | right                   |
      | 2     | differing | in different directions |
