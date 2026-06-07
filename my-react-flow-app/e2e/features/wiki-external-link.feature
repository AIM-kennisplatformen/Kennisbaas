@wiki @rich-text @phase5
Feature: External links and link editing popover

  As a wiki editor user
  I want to add external URL links and edit existing links
  So that I can reference web resources and manage my links inline

  Background:
    Given I am on the knowledge graph
    And the graph has loaded
    And I click on the node titled "Luna Rivers"
    And the detail panel should be visible
    And the wiki editor is ready

  Scenario: Ctrl+K offers a Link to URL option that creates an external link
    When I type " phase5-url-link-a" in the wiki editor
    And I select the text "phase5-url-link-a" in the wiki link editor
    And I open the wiki link autocomplete with the keyboard shortcut Ctrl+K
    And I choose Link to URL in the autocomplete
    And I type the URL "example.com" and confirm
    Then an external link with href "https://example.com" should appear in the editor
    And the external link should wrap the text "phase5-url-link-a"

  Scenario: The toolbar external-link button opens the URL input directly
    When I type " phase5-url-link-b" in the wiki editor
    And I select the text "phase5-url-link-b" in the wiki link editor
    And I click the floating toolbar external-link button
    Then the URL input should be visible
    When I type the URL "https://lexical.dev" and confirm
    Then an external link with href "https://lexical.dev" should appear in the editor

  Scenario: The URL popover can switch to the concept picker
    When I type " phase5-url-link-f" in the wiki editor
    And I select the text "phase5-url-link-f" in the wiki link editor
    And I click the floating toolbar external-link button
    Then the URL input should be visible
    When I choose Link to concept in the URL popover
    Then the wiki link autocomplete search field should be visible
    And the autocomplete search field should contain "phase5-url-link-f"

  Scenario: A mailto URL is preserved as-is
    When I type " phase5-url-link-c" in the wiki editor
    And I select the text "phase5-url-link-c" in the wiki link editor
    And I open the wiki link autocomplete with the keyboard shortcut Ctrl+K
    And I choose Link to URL in the autocomplete
    And I type the URL "mailto:hello@example.com" and confirm
    Then an external link with href "mailto:hello@example.com" should appear in the editor

  # Dedicated normalization contract (src/utils/urlUtils.js normalizeExternalUrl):
  # http(s)/mailto/tel kept as-is; a bare domain (incl. path) is prefixed https://.
  Scenario Outline: External URL normalization contract
    When I type " <marker>" in the wiki editor
    And I select the text "<marker>" in the wiki link editor
    And I open the wiki link autocomplete with the keyboard shortcut Ctrl+K
    And I choose Link to URL in the autocomplete
    And I type the URL "<input>" and confirm
    Then an external link with href "<href>" should appear in the editor

    Examples:
      | marker            | input                   | href                     |
      | phase5-norm-a     | example.com             | https://example.com      |
      | phase5-norm-b     | example.com/path        | https://example.com/path |
      | phase5-norm-c     | https://lexical.dev     | https://lexical.dev      |
      | phase5-norm-d     | http://example.org      | http://example.org       |
      | phase5-norm-e     | tel:+15551234567        | tel:+15551234567         |

  Scenario: Clicking into an external link shows the edit popover with Open and Unlink
    When I type " phase5-url-link-d" in the wiki editor
    And I select the text "phase5-url-link-d" in the wiki link editor
    And I open the wiki link autocomplete with the keyboard shortcut Ctrl+K
    And I choose Link to URL in the autocomplete
    And I type the URL "example.com" and confirm
    And I place the caret inside the external link
    Then the link edit popover should be visible
    And the link edit popover should show an editable URL field
    And the link edit popover should offer Open and Unlink actions

  Scenario: Unlink removes the external link but keeps the text
    When I type " phase5-url-link-e" in the wiki editor
    And I select the text "phase5-url-link-e" in the wiki link editor
    And I open the wiki link autocomplete with the keyboard shortcut Ctrl+K
    And I choose Link to URL in the autocomplete
    And I type the URL "example.com" and confirm
    And I place the caret inside the external link
    And I click Unlink in the link edit popover
    Then the text "phase5-url-link-e" should not be inside an external link
    And the wiki editor text should contain "phase5-url-link-e"

  Scenario: Clicking into a wiki link shows the internal link popover
    When I trigger the wiki link autocomplete by typing "the neon"
    And I click the autocomplete concept "The Neon Collective"
    And I place the caret inside the wiki link for concept "The Neon Collective"
    Then the link edit popover should be visible
    And the link edit popover should show the target chip "The Neon Collective"
    And the link edit popover should offer Open and Unlink actions
