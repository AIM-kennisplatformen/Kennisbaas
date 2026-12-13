@api_bdd @api @integration @typedb @published-site
Feature: Published site for anonymous readers

  Every knowledge base has a fixed public slug. Readers see only the active
  published snapshot of the knowledge base that slug names: never live editor
  data and never another knowledge base. The frontend web server forwards
  `/<slug>/...` to the backend as `/published/<slug>/...`; every link the
  backend renders is a browser path (`/<slug>/...`).

  Background:
    Given the published-site stack is available
    And the knowledge bases "Music" and "Movies" each hold shared concepts

  Scenario: A slug nobody owns is not found
    When a reader opens the homepage of an unassigned slug
    Then the response is a 404 page that names no knowledge base
    And the response is never cached

  Scenario: A knowledge base that was never published shows an under construction page
    When a reader opens the homepage of "Music"
    Then the page is named "Music" and says "Under construction"
    And the page asks search engines not to index it
    And the response is never cached
    And none of the knowledge base content is available to the reader

  Scenario: A published homepage lists the knowledge base by group
    Given "Music" is published
    When a reader opens the homepage of "Music"
    Then the page shows the title "Music" and links to the concepts "Miles Davis" and "Kind of Blue"
    And the page names the canonical address of "Music"
    And the page embeds the reader configuration for the published snapshot
    And the page loads the reader bundle from same-origin asset paths

  Scenario: A concept page shows its fields and a sanitized article
    Given "Music" is published
    When a reader opens the concept page of "Miles Davis"
    Then the page shows the title "Miles Davis", the field "Birth Year" with value "1926" and a link to "Kind of Blue"
    And the article text is readable and no authored script survives
    And the page declares its canonical concept address
    And the response is never cached

  Scenario: Wiki links and every other link point at browser paths
    Given "Music" is published
    When a reader opens the concept page of "Miles Davis"
    Then the article links "Kind of Blue" to its concept path under "/music"
    And the page contains no link into the backend's "/published" prefix
    And the concept data carries the same wiki link

  Scenario: A concept label cannot inject markup into a page
    Given "Music" is published
    When a reader opens the concept page of "Spoofed <b>name</b>"
    Then the heading shows the label as text rather than markup

  Scenario: The sitemap lists the homepage and every concept of the snapshot
    Given "Music" is published
    When a reader opens the sitemap of "Music"
    Then it lists the homepage and the concept addresses of "Miles Davis" and "Kind of Blue"
    And it lists no concept of "Movies"

  Scenario: The root robots file keeps crawlers out of editors
    When a crawler opens the root robots file
    Then it disallows "/*/editor" and names the sitemap index

  Scenario: The sitemap index lists published sites only
    Given "Music" is published
    When a crawler opens the sitemap index
    Then it lists the sitemap of "Music" and no sitemap of "Movies"

  Scenario: The directory lists published sites only
    Given "Music" is published
    When a visitor opens the directory of published sites
    Then the directory lists exactly "Music" with its snapshot title and public address
    And the response is never cached

  Scenario: The directory keeps the snapshot title after a rename
    Given "Music" is published
    When the knowledge base "Music" is renamed to "Jazz Archive"
    And a visitor opens the directory of published sites
    Then the directory lists exactly "Music" with its snapshot title and public address

  Scenario: Taking a site down removes it from the directory and the sitemap index
    Given "Music" is published
    When an admin takes "Music" down
    And a visitor opens the directory of published sites
    Then the directory lists no sites
    When a crawler opens the sitemap index
    Then the sitemap index lists no sites

  Scenario: A slug path cannot read the concepts of another knowledge base
    Given "Music" is published
    And "Movies" is published
    When a reader of "Movies" asks for the concept "Miles Davis" of "Music"
    Then both the page and the data answer that the concept does not exist

  Scenario: A reader holding an old snapshot is told to reload
    Given "Music" is published
    And the reader loaded the overview of "Music"
    And "Music" is published again
    When the reader asks for a concept while naming the old snapshot
    Then the answer says the snapshot changed and names the active one
    And asking without naming a snapshot returns the active data

  Scenario: Edits after the capture stay invisible until the next publish
    Given "Music" is published
    And a concept "Late Addition" is added to the shared "Music" graph afterwards
    When a reader searches "Music" for "Late Addition"
    Then the search finds nothing
    When "Music" is published again
    And a reader searches "Music" for "Late Addition"
    Then the search finds "Late Addition" once

  Scenario: Taking the site down returns the under construction page everywhere
    Given "Music" is published
    When an admin takes "Music" down
    Then the homepage of "Music" is under construction again
    And the concept page, the sitemap and every data route of "Music" are unavailable
    And the unavailable data routes report the site as unpublished

  Scenario: Search finds a word that only appears in the wiki article
    Given "Music" is published
    When a reader searches "Music" for "embouchure"
    Then the search finds "Miles Davis" once with a snippet containing "embouchure"
    And the search ranks a title match before a wiki-only match for "Davis"

  Scenario: Search covers every group of the snapshot
    Given "Music" is published
    When a reader searches "Music" for "jazz"
    Then the results include concepts of more than one group, each listed once

  Scenario: Reading a group is paged in a stable, bounded order
    Given "Music" is published
    When a reader pages through the group "Musician" two concepts at a time
    Then every concept of the group is seen exactly once in label order
    And a page size above the limit is reduced to the maximum

  Scenario: Other paths under a published slug are not found
    Given "Music" is published
    When a reader requests other paths under the slug of "Music"
    Then every one of them answers 404 and none exposes knowledge base content

  Scenario Outline: Only well-formed, unreserved slugs select a site
    Given "Music" is published
    When a reader requests the homepage with the slug "<slug>"
    Then the response status is <status>

    Examples:
      | slug       | status |
      | music      | 200    |
      | movies     | 200    |
      | MUSIC      | 404    |
      | -music     | 404    |
      | music-     | 404    |
      | mu_sic     | 404    |
      | unknown    | 404    |
      | login      | 404    |
      | editor     | 404    |
      | published  | 404    |
      | assets     | 404    |
      | sitemap    | 404    |

  Scenario: A trailing slash redirects to the canonical homepage path
    Given "Music" is published
    When a reader opens the homepage of "Music" with a trailing slash
    Then the answer is a permanent redirect to "/music"
    And the response is never cached
    And the response carries a strict content security policy

  Scenario: Published pages and data carry a strict content security policy
    Given "Music" is published
    When a reader opens the homepage of "Music"
    Then the response carries a strict content security policy
    When a reader loads the overview of "Music"
    Then the response carries a strict content security policy

  Scenario: Error answers carry the security headers too
    Given "Music" is published
    When a reader opens the homepage of an unassigned slug
    Then the response carries a strict content security policy
    When a reader requests other paths under the slug of "Music"
    Then every answer carries a strict content security policy

  Scenario: Neither headers nor query parameters select another site
    Given "Music" is published
    When a reader of "Movies" sends a forwarded host, a host header and a query parameter naming "Music"
    Then the reader sees "Movies" and not "Music"

  Scenario: An old editor slug maps to the canonical public address
    When the legacy address of the editor slug "music" is requested
    Then it returns the canonical address of "Music" and is never cached
    And the legacy address of the editor slug "no-such-base" is not found

  Scenario: The old anonymous live routes are gone
    When the old anonymous routes are requested
    Then each of them answers 404
