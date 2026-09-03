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

  Scenario: The chosen domains survive a reload
    Then entering with domains already in the URL skips the chooser and shows that projection

  Scenario: The view settles instead of reloading itself forever
    Then the loaders run once per visit rather than on every render

  Scenario: Changing the domain pick closes a wiki that is no longer in view
    Then a concept read under one pick is not left on screen after picking another
