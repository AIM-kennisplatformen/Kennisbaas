@component @admin @yaml
Feature: Create knowledgebases from .kb.yaml files and export a whole knowledgebase

  Scenario: Creating from a file defaults to schema only and shows what is skipped
    Given an admin has chosen From .kb.yaml in the New knowledgebase dialog
    When they name the knowledgebase and choose a file with a schema and a graph
    Then Schema only is selected and the preview shows the schema name, types, fields and vocabulary
    And the preview says the file's concepts and arrows will be skipped
    And the file was uploaded unchanged with the typed name and the schema_only mode

  Scenario: Schema and data is chosen explicitly and needs its own preview
    Given an admin has previewed a combined file as schema only
    When they choose Schema and data
    Then the earlier preview is withdrawn and cannot be confirmed
    When they preview the file again
    Then the preview shows the concept, arrow and wiki counts that will be created

  Scenario: A rejected file shows where it is wrong and offers no creation
    Given a team chooser with the create form open on From .kb.yaml
    When an admin previews a file the server rejects
    Then the problems are listed with their path and line and nothing can be confirmed

  Scenario: A lost confirmation response is retried on the same preview until the knowledgebase is ready
    Given an admin has a valid preview and the first confirmation response is lost
    When they confirm creation
    Then they are told creation may not have started and can try again with the same preview
    When they try again and the job is still provisioning
    Then the form shows progress and no ready message
    When the job becomes ready
    Then the new knowledgebase is listed and announced once and polling stops
    And both confirmations named the same preview

  Scenario: A double click confirms once
    Given a team chooser create form with a valid preview and a slow confirmation
    When an admin double-clicks Create knowledgebase
    Then exactly one confirmation request is sent and the new option appears when ready

  Scenario: Closing the form during provisioning ignores a late status
    Given an admin has confirmed creation and the job is still provisioning
    When they close the dialog while a slow status says ready
    Then no ready message appears, the list is not reloaded and polling has stopped

  Scenario: A delayed preview is dropped when the account changes
    Given an admin is waiting for a slow preview
    When the signed-in account changes before it arrives
    Then the late preview is not shown to the new account

  Scenario: Exporting the whole knowledgebase from a row downloads one file and reports warnings
    Given an admin page whose open knowledgebase is Jazz Archive
    When they export Jazz Archive and then Demand Research
    Then the open knowledgebase's export carries its save receipt and the other carries none
    And the page lists the warnings from the export

  Scenario: An export that cannot confirm the open knowledgebase is saved requests nothing
    Given an admin page whose save receipt cannot be confirmed for the open knowledgebase
    When they export it
    Then they are told nothing was exported and no export request is sent

  Scenario: Leaving the page abandons a pending export
    Given an admin has started a slow export
    When they press Export again and the page is closed before the file arrives
    Then only one export request was sent and nothing is downloaded
