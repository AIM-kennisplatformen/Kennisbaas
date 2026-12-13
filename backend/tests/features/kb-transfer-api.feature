@api_bdd
Feature: Knowledgebase transfer API

  Administrators create knowledgebases from a `.kb.yaml` file, members add copies of a file's records to a canvas, and authorized members export the schema, a selection or the whole knowledgebase. Access is decided before any file is read.

  Scenario: A member cannot create a knowledgebase from a file
    When "member" uploads a file to preview a new knowledgebase
    Then the response status is 403
    And no import service was called

  Scenario: An invalid file is shown inline and nothing is created
    Given the file will be rejected with an unknown field issue
    When "admin" uploads a file to preview a new knowledgebase
    Then the response status is 422
    And the response lists the issue "unknown_field" at "/graph/concepts/2/attributes/tempo"
    And the response is not truncated

  Scenario: An administrator confirms a preview and a lost response is harmless
    Given "admin" has a valid creation preview
    When "admin" confirms the preview twice
    Then both confirmations answer 202 with the same operation
    And the operation reports "queued" without a knowledgebase

  Scenario: A finished operation hands over the new knowledgebase
    Given the operation of "admin" is ready
    When "admin" checks the operation
    Then the response status is 200
    And the operation reports "ready" with the new knowledgebase

  Scenario: A failed operation says what went wrong and whether cleanup finished
    Given the operation of "admin" has failed with code "provisioning_failed"
    When "admin" checks the operation
    Then the operation reports "failed" with failure code "provisioning_failed" and cleanup "pending"

  Scenario: Another administrator cannot read the operation
    Given the operation of "admin" is ready
    When "other-admin" checks the operation
    Then the response status is 404

  Scenario: A member of another team cannot upload a file to the canvas
    When "outsider" uploads a file to add copies to the music knowledgebase as team "team-a"
    Then the response status is 403
    And no import service was called

  Scenario: A team member previews a file for the canvas
    When "member" uploads a file to add copies to the music knowledgebase as team "team-a"
    Then the response status is 200
    And the preview was prepared for team "team-a"

  Scenario: A changed destination requires a fresh canvas preview
    Given the destination changed since the canvas preview
    When "member" rechecks the canvas preview
    Then the response status is 409

  Scenario: A member exports the schema as a file
    When "member" exports the schema of the music knowledgebase
    Then the response is a "application/yaml" attachment named "music-schema.kb.yaml"
    And the export warning summary carries counts but no details

  Scenario: Only an authenticated caller can ask for an export
    When an anonymous caller exports the music knowledgebase with an unreadable request
    Then the response status is 401
    And no import service was called
