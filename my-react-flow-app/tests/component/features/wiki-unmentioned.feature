@wiki @component
Feature: Wiki typography and unmentioned graph relations

  Scenario: An edge with no matching wiki link appears as an unmentioned relation
    Given an isolated wiki with a related concept not mentioned in its text
    Then the unmentioned relation "The Neon Collective" is listed

  Scenario: Inserting an unmentioned relation adds the link and removes the item
    Given an isolated wiki with a related concept not mentioned in its text
    When I insert the unmentioned relation "The Neon Collective" through its visible menu
    Then a UUID-bound wiki link to "The Neon Collective" is present
    And the unmentioned relation "The Neon Collective" is no longer listed

  Scenario: Navigating from an unmentioned relation opens the related concept
    Given an isolated wiki with a related concept not mentioned in its text
    When I open the unmentioned relation "The Neon Collective" through its visible menu
    Then navigation targets UUID "entity-b"

  Scenario Outline: A relation dropped inside a word is linked at the word's nearer edge
    Given an isolated wiki whose text "Luna plays in a band." does not mention a related concept
    When I drop the unmentioned relation "The Neon Collective" between "<before>" and "<after>"
    Then only the "The Neon Collective" pill is dragged, without the relation label
    And that text reads "<result>" with a UUID-bound link to "The Neon Collective"
    And the unmentioned relation "The Neon Collective" is no longer listed

    Examples:
      | before              | after          | result                                     |
      | Luna pl             | ays in a band. | Luna The Neon Collective plays in a band.  |
      | Luna plays in a ban | d.             | Luna plays in a band The Neon Collective.  |

  Scenario: A concept already linked in the text is not listed as unmentioned
    Given an isolated wiki with a genuinely pre-existing UUID-bound link to "The Neon Collective"
    Then the unmentioned relation "The Neon Collective" is not listed

  Scenario: The open wiki switches typeface when a required field is cleared or restored
    Given the open wiki of a finished musician shows a heading and a paragraph
    When I clear the required birth place
    Then the wiki stays open and its heading and paragraph use Courier
    When I restore the birth place
    Then the wiki stays open and its heading and paragraph use the serif typeface again
