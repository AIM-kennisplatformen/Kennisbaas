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
