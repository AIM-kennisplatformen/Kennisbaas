Feature: A visitor without an account reads a published graph

  The public view is a reader. A visitor picks the domains they want on the way
  in, clicks through the graph, and reads wiki pages — and finds none of the
  editing affordances the signed-in app has, because they are not rendered at
  all rather than disabled (#109).

  Scenario: The visitor chooses domains before seeing any graph
    Then no graph is shown until a domain is chosen, and choosing one reveals only that domain

  Scenario: Clicking a node opens its wiki page read-only
    Then clicking concept "c-jazz" shows its wiki text with no editor and no toolbar

  Scenario: The visitor walks from a node to its neighbour
    Then following the neighbour link from "c-jazz" makes "c-bebop" the read concept

  Scenario: Editing affordances are absent, not merely disabled
    Then the public view renders no context menu, no rename input, and no delete control

  Scenario: A knowledgebase that is not published tells the visitor plainly
    Then an unreadable knowledgebase shows a not-found notice instead of an empty graph

  Scenario: Chosen domains supplied by the route restore the projection
    Then entering with route domains skips the chooser and shows that projection

  Scenario: The view settles instead of reloading itself forever
    Then the loaders run once per visit rather than on every render

  Scenario: Changing the domain pick closes a wiki that is no longer in view
    Then a concept read under one pick is not left on screen after picking another

  Scenario: A new domain projection replaces the old one atomically
    Then the old graph is hidden while the newly chosen domain loads

  Scenario: Late wiki responses cannot replace the current article
    Then a slow earlier article cannot overwrite the neighbour selected afterward

  Scenario: Changing knowledgebases clears the previous article
    Then an article from the previous knowledgebase disappears immediately

  Scenario: Empty graph projections explain the result
    Then an empty projection is distinct from a pending graph

  Scenario: Failed wiki reads explain the error
    Then a failed article load is not presented as an empty article

  Scenario: Public concepts work from the keyboard
    Then pressing Enter on a public concept opens its article

  Scenario: Failed graph reads offer a recovery path
    Then a failed projection can return to the domain chooser
