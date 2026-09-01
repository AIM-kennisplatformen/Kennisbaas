@layout-controls @ui
Feature: Collaborative subtitle rendering

  @node-subtitles @graph @collaboration @sync @multi-user @critical
  Scenario: A collaborator sees subtitle changes through Y.js
    Given "Alice" and "Bob" are viewing the same newly seeded music knowledgebase
    When "Alice" sets these attributes on node "Midnight Dreams":
      | album        | Shared Sessions |
      | release_year | 2042            |
    Then "Bob" should see these subtitle lines on node "Midnight Dreams":
      | 2042            |
      | Shared Sessions |
