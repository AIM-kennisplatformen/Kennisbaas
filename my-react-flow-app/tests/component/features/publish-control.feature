@component @publishing
Feature: Publish a knowledge base for readers from the editor

  The editor shows the public address, whether the site is public, who last
  published it and whether there are unpublished changes. Anyone with access to
  the whole knowledge base can publish; only admins can take the site down.
  The server decides what is true, so the editor only reports what it was told.

  Scenario: Going public asks for confirmation first
    Given the site is still under construction
    When the editor presses Publish
    Then they are asked to confirm that the whole knowledge base becomes publicly readable
    And nothing is published until they confirm

  Scenario: Republishing a public site takes one click
    Given the site is already published and nobody took it down
    When the editor presses Publish
    Then no confirmation is asked and the site is published again

  Scenario: Unpublished changes are called out with who published and when
    Given the site was published by Ada and the knowledge base changed since
    When the editor opens the publishing details
    Then they see that Ada published it and that there are unpublished changes

  Scenario: The public address is a plain link that opens in the same tab
    Given the site is published at its public address
    When the editor opens the publishing details
    Then the address is a full-page link to the public address and not a new-tab link

  Scenario: A site that matches its snapshot is called up to date
    Given the site was published and nothing changed since
    When the editor opens the publishing details
    Then they see that the site is up to date

  Scenario: An unknown comparison is never shown as up to date
    Given the site is published but the server could not compare it with the knowledge base
    When the editor opens the publishing details
    Then they are told the changes cannot be checked and not that the site is up to date

  Scenario: Someone with access to only some subsets sees why they cannot publish
    Given the person lacks access to the whole knowledge base
    When the editor opens the publishing details
    Then Publish is disabled and the reason is shown

  Scenario: Publishing switched off is explained
    Given publishing is not enabled for this knowledge base
    When the editor opens the publishing details
    Then Publish is disabled and the reason says publishing is not available yet

  Scenario: Only admins can take a site down
    Given the person is not an admin
    When the editor opens the publishing details
    Then there is no Take down control

  Scenario: An admin takes a site down after confirming
    Given the person is an admin and the site is published
    When they press Take down and confirm
    Then the site goes back to under construction and the server was told to take it down

  Scenario: A publish that cannot reach the shared editor leaves the site as it was
    Given the site is published and the shared editor cannot confirm the pending changes
    When the editor presses Publish
    Then the failure is reported to the server and shown, and the published state is unchanged

  Scenario: A snapshot that fails to build is reported and leaves the site as it was
    Given the site is published and the server fails while building the replacement
    When the editor presses Publish
    Then the editor shows that the site was not updated

  Scenario: A publish by someone else is shown instead of started
    Given the server says Grace is publishing
    When the editor opens the publishing details
    Then it shows that Grace is publishing and Publish is disabled

  Scenario: Starting while someone else just started shows who is publishing
    Given the editor believes nobody is publishing but Grace just started
    When the editor presses Publish
    Then no capture is sent and the editor shows that Grace is publishing

  Scenario: The server can require confirmation the editor did not expect
    Given the editor believes the site is public but it was just taken down
    When the editor presses Publish
    Then the confirmation is asked before anything is captured

  Scenario: The status is refreshed on focus and, coalesced, after edits
    Given the editor has loaded the status
    When the window regains focus and several edits happen
    Then the status is fetched once more for the focus and once for the edits

  Scenario: An answer about another knowledge base is ignored
    Given the status of one knowledge base is still loading
    When the editor switches to another knowledge base before it answers
    Then the late answer is not shown
