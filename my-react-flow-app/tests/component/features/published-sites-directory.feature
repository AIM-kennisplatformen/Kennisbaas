@component @publishing
Feature: The directory of published sites on the start page

  People who are not signed in see the published knowledge bases on the start
  page and a way to sign in. The list is public: it is fetched without an
  account, and every site is a full-page link, because a published site is
  served by the backend and not by the editor.

  Scenario: Published sites are listed as links with their titles
    Given the server lists two published sites
    When a visitor who is not signed in opens the start page
    Then each site is shown with its title and last published date as a link to its address

  Scenario: The directory is fetched without an account
    Given the server lists one published site
    When a visitor who is not signed in opens the start page
    Then the only request is the public directory and it carries no authorization

  Scenario: Nothing published yet
    Given the server lists no published sites
    When a visitor who is not signed in opens the start page
    Then they are told that no knowledge bases have been published yet

  Scenario: A failed load can be retried
    Given the directory cannot be loaded at first
    When a visitor who is not signed in opens the start page
    Then they see that it could not be loaded and can try again to get the list

  Scenario: Visitors can sign in from the directory
    Given the server lists no published sites
    When a visitor who is not signed in opens the start page
    Then there is a Sign in link to the login page
