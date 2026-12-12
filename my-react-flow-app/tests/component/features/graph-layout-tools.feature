@component @layout
Feature: Arranging selected concepts and snapping while dragging
  Layout tools move only my selected concepts and keep that selection.
  The optional grid uses graph coordinates; alignment guides use screen-pixel tolerances.

  Scenario: Layout choices require enough selected concepts
    Given the layout workspace has no selected concepts
    When I open the selection layout menu
    Then every selection layout command is unavailable
    When I select one concept
    Then only Snap to grid is available

  Scenario Outline: Arranging a selection preserves its members and is one undo step
    Given three selected concepts and one unselected concept
    When I choose "<arrangement>" from the layout menu
    Then the selected concepts form "<shape>" with 36-unit gaps
    And the unselected concept stays put and the same three concepts remain selected
    When I undo the arrangement
    Then all four concepts have their original positions

    Examples:
      | arrangement | shape  |
      | Make row    | row    |
      | 1 column    | column |
      | 2 columns   | grid   |

  Scenario: Snapping a single selected concept works with the grid hidden
    Given one selected concept away from the grid
    When I choose "Snap to grid" from the layout menu
    Then the grid pulses for 500 ms and only that concept snaps at its peak
    And only that concept moves to its nearest 12-unit grid point
    And that concept remains selected
    And the temporary grid disappears

  Scenario: Snapping with the grid already visible does not pulse
    Given one selected concept away from the grid and the grid already visible
    When I choose "Snap to grid" from the layout menu
    Then the selected concept snaps immediately without changing the visible grid

  Scenario: Reduced motion skips the grid feedback
    Given one selected concept away from the grid and reduced motion enabled
    When I choose "Snap to grid" from the layout menu
    Then the selected concept snaps immediately without revealing the grid
    When I turn on the grid
    Then the grid is visible without pulsing

  Scenario: Undo cancels a snap before the pulse peaks
    Given one selected concept away from the grid
    When I start snapping the selection but the grid has not peaked
    And I undo the unfinished arrangement
    Then the temporary grid disappears without moving the concept

  Scenario Outline: Circle and network commands work on the selection only
    Given three selected concepts and one unselected concept
    When I choose "<arrangement>" from the layout menu
    Then selected concepts form the requested arrangement
    And the unselected concept stays put and the same three concepts remain selected
    When I undo the arrangement
    Then all four concepts have their original positions

    Examples:
      | arrangement  |
      | Make circle  |
      | Make network |

  Scenario: Show Grid controls a canvas-anchored 12-unit grid
    Given three selected concepts and one unselected concept
    When I turn on the grid
    Then a 12-unit dotted grid is visible and no concept has moved
    And the dots pulse for 500 ms to twice their usual darkness and settle
    When I turn off the grid
    Then the dotted grid is hidden

  Scenario: Normal card dimensions are multiples of twelve
    Given three selected concepts and one unselected concept
    Then every normal card width and height is a positive multiple of twelve

  Scenario: Dragging a selection onto the grid keeps its relative spacing
    Given three selected concepts and one unselected concept
    And I turn on the grid
    When I drag the selection away from other concepts
    Then the selection origin is on the grid and its relative positions are unchanged
    And the final dragged positions are stored as one undoable move

  Scenario: A visible border guide attracts a dragged node and releases it
    Given a dragged concept and a nearby visible alignment target
    When I drag within six screen pixels of the target border
    Then a vertical snap line appears and the concept snaps to it immediately
    When I move the pointer beyond the snapping distance
    Then the concept leaves the border

  Scenario: Smart Guides can be turned off independently of the grid
    Given a dragged concept and a nearby visible alignment target
    When I turn off Smart Guides
    And I drag within six screen pixels of the target border
    Then the concept follows the pointer without showing guides
    When I turn on the grid
    And I drag near the same border with the grid on
    Then the concept snaps to the grid without showing guides
    When I turn Smart Guides back on
    And I drag near the same border with both options on
    Then a vertical guide appears and takes precedence over the grid

  Scenario: Snap lines override the enabled grid
    Given a dragged concept and a nearby visible alignment target
    And I turn on the grid
    When I drag within six screen pixels of that border
    Then the concept snaps to the target border

  Scenario: Alignment uses the outer bounds of a dragged selection
    Given a dragged selection and a nearby visible alignment target
    When I drag within six screen pixels of that border
    Then the selection bounding box snaps to the border without changing its internal spacing

  Scenario: Hidden and distant concepts do not provide snap lines
    Given a dragged concept with only offscreen or distant alignment targets
    When I drag within six screen pixels of those borders
    Then no snap lines appear and no border attraction occurs

  Scenario: Keyboard movement snaps the selection without getting stuck
    Given three selected concepts and one unselected concept
    And I turn on the grid
    When I press the right arrow twice on a selected concept
    Then the selection moves right on the grid without changing its relative positions
    And each key press is an undoable move

  Scenario Outline: Snap lines align concept centers on either axis
    Given a dragged concept and a nearby visible alignment target
    When I drag close to the "<axis>" center alignment
    Then the concept centers share the "<axis>" coordinate

    Examples:
      | axis       |
      | vertical   |
      | horizontal |

  Scenario: Dashed snap lines use the grid-dot color
    Given a dragged concept and a nearby visible alignment target
    And I turn on the grid
    When I drag within six screen pixels of that border
    Then the visible guide has six-pixel dashes and three-pixel gaps in the grid-dot color

  Scenario: Dense grid dots hide without turning off snapping
    Given three selected concepts and one unselected concept
    And I turn on the grid
    When I zoom out until grid dots are less than three screen pixels apart
    Then the dots are hidden but the grid toggle stays on
    When I zoom in until grid dots are three screen pixels apart
    Then the dotted grid is visible again

  Scenario: Undo cancels an unfinished arrangement without consuming an earlier step
    Given three selected concepts and one unselected concept
    And I snapped the selection to the grid
    When I start a row arrangement
    And I undo the unfinished arrangement
    Then the canvas and shared positions return to the state before the animation
    When I undo once more
    Then the earlier snap is undone

  Scenario: An unselected collaborator move does not cancel my arrangement
    Given three selected concepts and one unselected concept
    When I start a row arrangement
    And a collaborator moves the unselected concept
    Then the arrangement is still pending and has not been shared
    When my arrangement finishes
    Then the selection forms a row and the collaborator position is kept
