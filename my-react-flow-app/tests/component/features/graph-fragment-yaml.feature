@component @clipboard @yaml
Feature: Transfer graph content and schema as YAML

  Scenario: Export a selection and add copies from a legacy fragment
    Given two related concepts are selected and their neighbour is not selected
    When I export the selected concepts as YAML from their menu
    Then the download contains the selection and its arrow with the full schema
    When I choose a YAML fragment from the blank canvas import menu
    Then I can preview the import without changing the graph
    When I confirm the fragment import
    Then copies of the concepts, arrow and wiki link appear and are saved
    When I undo the import once
    Then one undo restores the original graph and redo brings back the copied wiki

  Scenario: Download the schema without graph content while editing is paused
    Given editing is paused
    When I export the schema as YAML from the blank canvas menu
    Then the file describes the full schema without including graph content or waiting for saving

  Scenario: No download when the selected edits are not saved
    Given I have a selection but no save receipt
    When I export a selected concept
    Then I am told the edits are not saved and no export is requested

  Scenario: A file error gives its location without changing the graph
    Given the importer will reject an unknown type
    When I choose a YAML fragment from the blank canvas import menu
    Then the import identifies the type error without adding anything

  Scenario: A team change discards an in-flight preview
    Given a fragment upload has not yet returned
    When I switch teams in the same graph and the preview arrives
    Then the old preview cannot be used and the graph is unchanged

  Scenario: Observed title changes require reviewing the new copy titles
    Given a fragment preview is open
    When another writer takes a planned title before I confirm
    Then I must review the revised name before anything is added
    When I confirm the fragment import
    Then the copies use the revised title and wiki target

  Scenario: A writer uses the last available capacity before confirmation
    Given a fragment preview is open
    When another writer fills the room before I confirm
    Then nothing from the fragment is inserted and I see the capacity limit

  Scenario: A missing save receipt does not repeat the local import
    Given a fragment preview is open and saving will not be confirmed
    When I confirm the fragment import
    Then the copies remain local with a save warning and are not submitted again
