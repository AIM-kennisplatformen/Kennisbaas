Feature: Bounded knowledgebase graphs
  Nodes and edges share a capacity of 10,000 records in each knowledgebase.

  Scenario: The final slot is shared by nodes and edges
    Given a graph with 5000 nodes and 4999 edges
    When I add a node
    Then the graph contains 5001 nodes and 4999 edges
    When I try to add an edge
    Then the edge is not created and the graph still contains 5001 nodes and 4999 edges
    And the capacity message tells me to delete a node or edge

  Scenario: A related node and edge must both fit
    Given a graph with 5000 nodes and 4999 edges
    When I try to add a related node and edge
    Then neither the related node nor its edge or wiki is created
    And the capacity message tells me to delete a node or edge
    When I delete an edge and add the related node and edge
    Then the graph contains 5001 nodes and 4999 edges
    And the related node and edge exist together

  Scenario: Existing records remain editable at capacity
    Given a graph with 5000 nodes and 5000 edges
    When I rename an existing node
    Then the existing node has the new title
    And the graph contains 5000 nodes and 5000 edges
