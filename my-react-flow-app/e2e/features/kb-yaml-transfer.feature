@kb-yaml-transfer
Feature: Portable knowledgebase files across browser sessions

  Scenario: Create from an exported schema, then add and undo a saved fragment
    Given I have exported the full schema of a music knowledgebase
    When I create a knowledgebase from that schema and two linked wiki pages
    Then the new knowledgebase opens with both concepts
    When I import the same data onto its existing canvas
    Then another editor can reload and export all four concepts with their wiki links
    When I undo the imported copies in the first editor
    Then the two original concepts remain in both editors
