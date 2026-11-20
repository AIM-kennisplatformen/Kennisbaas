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
    Then only that concept moves to its nearest 12-unit grid point
    And that concept remains selected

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

  Scenario: The grid toggle controls a canvas-anchored 12-unit grid
    Given three selected concepts and one unselected concept
    When I turn on the grid
    Then a 12-unit dotted grid is visible and no concept has moved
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

  Scenario Outline: Selected layouts animate locally and publish once
    Given three selected concepts and one unselected concept
    When I start the "<arrangement>" arrangement
    And the animation is partway through
    Then only the selection has intermediate positions and no positions have been shared yet
    When the selection animation finishes
    Then the final selection positions are shared as one undoable layout

    Examples:
      | arrangement |
      | Make row    |
      | 1 column    |
      | 2 columns   |
      | Make circle  |
      | Make network |

  Scenario: Undo cancels an unfinished arrangement without consuming an earlier step
    Given three selected concepts and one unselected concept
    And I snapped the selection to the grid
    When I start a row arrangement and let it move partway
    And I undo the unfinished arrangement
    Then the canvas and shared positions return to the state before the animation
    When I undo once more
    Then the earlier snap is undone

  Scenario: An unselected collaborator move does not cancel my arrangement
    Given three selected concepts and one unselected concept
    When I start a row arrangement and let it move partway
    And a collaborator moves the unselected concept
    Then the selection is still animating without sharing intermediate positions
    When my arrangement finishes
    Then the selection forms a row and the collaborator position is kept
