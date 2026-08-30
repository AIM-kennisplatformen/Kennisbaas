@zoom-bounds @ui
Feature: Dynamic zoom-out limit

  As a collaborator viewing a knowledge graph
  I want to zoom out until the complete graph is visible
  So that large graphs are never artificially capped by a fixed zoom floor

  At the zoom-out limit, the graph's complete bounding box occupies
  approximately 60% of the available graph viewport (whichever axis is the
  tighter fit). Below a certain graph size the limit stays at React Flow's
  normal default of 0.5 so small graphs are not force-zoomed-out.

  Background:
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph is visible

  @smoke
  Scenario: Zooming out with the mouse wheel stops once the graph fills about 60% of the viewport
    Given the graph has been expanded with widely spread nodes
    When I zoom out repeatedly with the mouse wheel
    Then the graph bounding box should occupy approximately 60% of the available viewport
    And no node should be clipped by the viewport

  Scenario: A large graph can zoom out below React Flow's default minimum of 0.5
    Given the graph has been expanded with many widely spread nodes
    When I zoom out repeatedly with the mouse wheel
    Then the reached zoom level should be below 0.5
    And the graph bounding box should occupy approximately 60% of the available viewport
    And no node should be clipped by the viewport

  Scenario: Panning keeps a 250 pixel strip of the graph visible at every edge
    Given the graph has been expanded with widely spread nodes
    When I zoom out repeatedly with the mouse wheel
    And I pan the graph to each horizontal and vertical limit
    Then every pan limit should retain approximately 250 pixels of visible graph

  Scenario: The zoom-out limit recalculates after more nodes are added to the graph
    Given the graph has been expanded with widely spread nodes
    When I zoom out repeatedly with the mouse wheel
    Then the graph bounding box should occupy approximately 60% of the available viewport
    When the graph has been expanded with many widely spread nodes
    And I zoom out repeatedly with the mouse wheel
    Then the graph bounding box should occupy approximately 60% of the available viewport
    And the reached zoom level should be below 0.5

  Scenario: The zoom-out limit recalculates after the browser viewport is resized
    Given the graph has been expanded with widely spread nodes
    When I zoom out repeatedly with the mouse wheel
    Then the graph bounding box should occupy approximately 60% of the available viewport
    When the browser viewport is resized to 900 by 600
    And I zoom out repeatedly with the mouse wheel
    Then the graph bounding box should occupy approximately 60% of the available viewport

  Scenario: Fit Map is not clamped by a stale zoom-out minimum on a large graph
    Given the graph has been expanded with many widely spread nodes
    When I fit the map from the toolbar
    Then no node should be clipped by the viewport
    And the reached zoom level should be below 0.5
