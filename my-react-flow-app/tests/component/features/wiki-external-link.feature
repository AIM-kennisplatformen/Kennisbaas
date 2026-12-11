@wiki @component
Feature: External links in the wiki editor

  Background:
    Given an isolated editable wiki

  Scenario: Platform modifier K offers a Link to URL option that creates an external link
    When I type and select "external-link-alpha"
    And I open the link picker with the platform modifier K shortcut
    And I choose Link to URL
    And I submit URL "https://example.com/alpha"
    Then an editable external link "external-link-alpha" points to "https://example.com/alpha"

  Scenario: The toolbar external-link button opens the URL input directly
    When I type and select "external-link-beta"
    And I open the external-link tool from the visible toolbar
    Then the URL input is editable and its confirm action is enabled after a valid URL

  Scenario: The URL popover can switch to the concept picker
    When I type and select "external-link-picker"
    And I open the external-link tool from the visible toolbar
    And I switch to the concept picker
    Then the concept search field is editable

  Scenario: A mailto URL is preserved as-is
    When I type and select "external-link-mail"
    And I open the link picker with the platform modifier K shortcut
    And I choose Link to URL
    And I submit URL "mailto:hello@example.com"
    Then an editable external link "external-link-mail" points to "mailto:hello@example.com"

  Scenario: Collaborative URL changes keep the appropriate browsing behavior
    Given a mailto link in the shared wiki
    When the shared link changes to a web address with same-window metadata
    Then the web link opens safely in a new tab
    When the shared link changes back to a mailto address
    Then the mailto link keeps its shared browsing metadata
    When the shared browsing metadata is removed
    Then the mailto link has no target or rel attributes

  Scenario: Clicking into an external link shows the edit popover with Open and Unlink
    Given an external link "external-link-edit" points to "https://example.com/edit"
    When I place a real caret inside external link "external-link-edit"
    Then the link popover has an editable URL and enabled Open and Unlink actions

  Scenario: Unlink removes the external link but keeps the text
    Given an external link "external-link-unlink" points to "https://example.com/unlink"
    When I place a real caret inside external link "external-link-unlink"
    And I activate Unlink
    Then no anchor wraps exact text "external-link-unlink"
    And exact text "external-link-unlink" remains in the editor

  Scenario: A platform-modifier click on a web link opens it in a new tab
    Given an external link "external-link-follow" points to "https://example.com/follow"
    When I click external link "external-link-follow" while holding the platform modifier
    Then "https://example.com/follow" opens in a new tab

  Scenario: Clicking into a wiki link shows the internal link popover
    Given the wiki contains a UUID-bound link to "The Neon Collective"
    When I place a real caret inside the wiki link
    Then the internal link popover shows target "The Neon Collective" and enabled actions
