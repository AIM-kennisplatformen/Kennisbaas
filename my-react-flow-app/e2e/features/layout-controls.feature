@layout-controls @ui
Feature: Layout controls

  As a collaborator
  I want predictable layout actions for a new or messy graph
  So that the graph is organized without choosing from multiple layout modes

  @layout-cleanup @smoke
  Scenario: Clean-up layout action is available as a single fcose button
    Given I am authenticated and authorized for a unique music knowledgebase
    Then the clean-up layout button should be visible
    And the clean-up layout button should contain text "Clean-up layout"

  @layout-seeded
  Scenario: Newly seeded knowledgebase performs an initial fcose clean-up layout
    Given "Alice" is viewing a newly seeded music knowledgebase
    Then the graph layout should eventually stabilize for "Alice"

  @layout-spacing @regression
  Scenario: Clean-up layout leaves comfortable space between node cards
    Given "Alice" is viewing a newly seeded music knowledgebase
    Then the graph layout should eventually stabilize for "Alice"
    And every node card should have at least 24 flow units of clearance for "Alice"

  @node-subtitles @graph
  Scenario: Empty and missing configured attributes do not render subtitle lines
    Given "Alice" is viewing a newly seeded music knowledgebase
    When "Alice" sets these attributes on node "Midnight Dreams":
      | release_year | [missing] |
      | album        | [empty]   |
    Then "Alice" should see no subtitle lines on node "Midnight Dreams"
    And "Alice" should see no subtitle lines on node "Luna Rivers"

  @node-subtitles @graph
  Scenario: One configured non-empty attribute renders one subtitle line
    Given "Alice" is viewing a newly seeded music knowledgebase
    When "Alice" sets these attributes on node "Midnight Dreams":
      | album        | [empty] |
      | release_year | 2034    |
    Then "Alice" should see these subtitle lines on node "Midnight Dreams":
      | 2034 |

  @node-subtitles @graph @regression
  Scenario: Several configured attributes expand the card in schema order
    Given "Alice" is viewing a newly seeded music knowledgebase
    When "Alice" sets these attributes on node "Midnight Dreams":
      | release_year | [missing] |
      | album        | [empty]   |
    Then "Alice" should see no subtitle lines on node "Midnight Dreams"
    When "Alice" notes the rendered geometry of node "Midnight Dreams"
    And "Alice" sets these attributes on node "Midnight Dreams":
      | album        | Future Echoes |
      | release_year | 2034          |
    Then "Alice" should see these subtitle lines on node "Midnight Dreams":
      | 2034          |
      | Future Echoes |
    And "Alice" should see a visually distinct title above the subtitle lines on node "Midnight Dreams"
    And "Alice" should see node "Midnight Dreams" remeasured around its subtitle lines

  @node-subtitles @graph @regression
  Scenario: Subtitle line order follows the active schema response
    Given "Alice" is viewing a newly seeded music knowledgebase
    When "Alice" reloads with subtitle attributes for "song" ordered as:
      | album        |
      | release_year |
    Then "Alice" should see these subtitle lines on node "Midnight Dreams":
      | Neon Nights |
      | 2018        |

  @node-subtitles @graph @collaboration @sync @multi-user @critical
  Scenario: A collaborator sees subtitle changes through Y.js
    Given "Alice" and "Bob" are viewing the same newly seeded music knowledgebase
    When "Alice" sets these attributes on node "Midnight Dreams":
      | album        | Shared Sessions |
      | release_year | 2042            |
    Then "Bob" should see these subtitle lines on node "Midnight Dreams":
      | 2042            |
      | Shared Sessions |
