@wiki @rich-text
Feature: External links and link editing popover

  As a wiki editor user
  I want to add external URL links and edit existing links
  So that I can reference web resources and manage my links inline

  Background:
    Given I am authenticated and authorized for a unique music knowledgebase
    And the graph has loaded
    And I click on the node titled "Luna Rivers"
    And the detail panel should be visible
    And the wiki editor is ready

  Scenario: Ctrl+K offers a Link to URL option that creates an external link
    When I type " external-link-alpha" in the wiki editor
    And I select the text "external-link-alpha" in the wiki link editor
    And I open the wiki link autocomplete with the keyboard shortcut Ctrl+K
    And I choose Link to URL in the autocomplete
    And I type the URL "example.com" and confirm
    Then an external link with href "https://example.com" and text "external-link-alpha" should appear in the editor

  Scenario: The toolbar external-link button opens the URL input directly
    When I type " external-link-beta" in the wiki editor
    And I select the text "external-link-beta" in the wiki link editor
    And I click the floating toolbar external-link button
    Then the URL input should be visible
    When I type the URL "https://lexical.dev" and confirm
    Then an external link with href "https://lexical.dev" and text "external-link-beta" should appear in the editor

  Scenario: The URL popover can switch to the concept picker
    When I type " external-link-picker" in the wiki editor
    And I select the text "external-link-picker" in the wiki link editor
    And I click the floating toolbar external-link button
    Then the URL input should be visible
    When I choose Link to concept in the URL popover
    Then the wiki link autocomplete search field should be visible
    And the autocomplete search field should contain "external-link-picker"

  Scenario: A mailto URL is preserved as-is
    When I type " external-link-mail" in the wiki editor
    And I select the text "external-link-mail" in the wiki link editor
    And I open the wiki link autocomplete with the keyboard shortcut Ctrl+K
    And I choose Link to URL in the autocomplete
    And I type the URL "mailto:hello@example.com" and confirm
    Then an external link with href "mailto:hello@example.com" and text "external-link-mail" should appear in the editor

  Scenario: Clicking into an external link shows the edit popover with Open and Unlink
    When I type " external-link-edit" in the wiki editor
    And I select the text "external-link-edit" in the wiki link editor
    And I open the wiki link autocomplete with the keyboard shortcut Ctrl+K
    And I choose Link to URL in the autocomplete
    And I type the URL "example.com" and confirm
    And I place the caret inside the external link with href "https://example.com" and text "external-link-edit"
    Then the link edit popover should be visible
    And the link edit popover should show an editable URL field
    And the link edit popover should offer Open and Unlink actions

  Scenario: Unlink removes the external link but keeps the text
    When I type " external-link-unlink" in the wiki editor
    And I select the text "external-link-unlink" in the wiki link editor
    And I open the wiki link autocomplete with the keyboard shortcut Ctrl+K
    And I choose Link to URL in the autocomplete
    And I type the URL "example.com" and confirm
    And I place the caret inside the external link with href "https://example.com" and text "external-link-unlink"
    And I click Unlink in the link edit popover
    Then the wiki editor is ready
    And the text "external-link-unlink" should not be inside the external link with href "https://example.com"
    And the wiki editor text should contain "external-link-unlink"

  Scenario: Clicking into a wiki link shows the internal link popover
    When I trigger the wiki link autocomplete by typing "the neon"
    And I click the autocomplete concept "The Neon Collective"
    And I place the caret inside the wiki link for concept "The Neon Collective"
    Then the link edit popover should be visible
    And the link edit popover should show the target chip "The Neon Collective"
    And the link edit popover should offer Open and Unlink actions
