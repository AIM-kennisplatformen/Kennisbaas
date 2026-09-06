@public-site @serial
Feature: The public site serves a published knowledgebase to anonymous visitors

  A visitor without an account opens a published knowledgebase, picks the
  domains they want, clicks through the graph and reads wiki pages — while a
  knowledgebase nobody published stays out of reach entirely (#109).

  Background:
    Given the users registry is reset to the bootstrap admin

  Scenario: A visitor without a session opens a published knowledgebase
    Given a knowledgebase named "Public Research" with schema "demand" exists
    And the knowledgebase "Public Research" is published
    And auth storage is cleared for the test browser
    When the visitor opens the public site for "Public Research"
    Then the visitor is not redirected to the login screen
    And the visitor is offered a domain choice
    And the page title names "Public Research"

  Scenario: A visitor picks a domain and clicks through the graph
    Given a knowledgebase named "Public Research" with schema "demand" exists
    And the knowledgebase "Public Research" holds linked concepts in the domain "Data Quality"
    And the knowledgebase "Public Research" is published
    And auth storage is cleared for the test browser
    When the visitor opens the public site for "Public Research"
    And the visitor chooses the domain "Data Quality"
    Then the visitor sees the public graph
    And opening the first concept shows its stored wiki and linked neighbour

  Scenario: A visitor's chosen domains survive a real reload
    Given a knowledgebase named "Public Research" with schema "demand" exists
    And the knowledgebase "Public Research" holds linked concepts in the domain "Data Quality"
    And the knowledgebase "Public Research" is published
    And auth storage is cleared for the test browser
    When the visitor opens the public site for "Public Research"
    And the visitor chooses the domain "Data Quality"
    And the visitor reloads the public page
    Then the visitor sees the public graph
    And the visitor is not offered a domain choice

  Scenario: An unpublished knowledgebase is out of reach for a visitor
    Given a knowledgebase named "Private Research" with schema "demand" exists
    And auth storage is cleared for the test browser
    When the visitor opens the public site for "Private Research"
    Then the visitor is told the graph is not available
    And the public API refuses the graph of "Private Research"

  Scenario: Withdrawing a knowledgebase closes the public site for it
    Given a knowledgebase named "Public Research" with schema "demand" exists
    And the knowledgebase "Public Research" is published
    And the knowledgebase "Public Research" is withdrawn from the public site
    And auth storage is cleared for the test browser
    When the visitor opens the public site for "Public Research"
    Then the visitor is told the graph is not available

  Scenario: A signed-in user keeps the collaborative experience
    Given a knowledgebase named "Public Research" with schema "demand" exists
    And the knowledgebase "Public Research" is published
    And auth storage is cleared for the test browser
    And the account is signed in as the bootstrap admin
    When the user enters the knowledgebase "Public Research"
    Then the graph should be rendered from the collaborative document
