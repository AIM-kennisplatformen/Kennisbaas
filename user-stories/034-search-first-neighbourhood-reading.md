# 034: Search-First Neighbourhood Reading

> **Superseded.** This story describes the DEMAND Knowledge Cloud at `/cloud.html`, which is retired and answers `404`. The [published site](../plans/published-site-spec.md) replaces it. It keeps the search-first idea: search covers titles, descriptions, fields, and full wiki text across the whole site, and a result opens its concept with its direct relationships, with stored direction visible, at a shareable `/concepts/<uuid>` address. The depth 1 or 2 choice is not part of it. The text below is the prototype's history.

## User Story

**As a** knowledge platform user who knows roughly what I am looking for,
**I want** to search for a nugget and read it together with only its direct relations, with the direction of each relation visible,
**so that** I understand what addresses what without being overwhelmed by the full cloud of 475 nuggets.

## Description

The research report (`docs/research/graph-verkenningsview-onderzoek.md`, §2 and §4) shows that node-link diagrams stop being readable well before 475 nodes and that search-first tools (Neo4j Bloom, Linkurious, Capacities) never show the whole graph first. The exploration view follows the pattern "search, show context, expand on demand".

Behaviour:

- `/` focuses the search box; typing filters on title, id, description and the start of the wiki text. Matches light up in the cloud, everything else dims. ↑ ↓ and Enter open a result; its domain expands automatically.
- A result opens in the **neighbourhood view** ("Its relations" under the nugget's title): only the focus and its neighbours are shown, focus in the centre, neighbours on rings grouped by domain, with an arrowhead at the target of each relation. Depth can be 1 hop (direct neighbours) or 2 hops.
- In a small neighbourhood (up to 28 nuggets) every nugget is labelled unless labels are switched Off.
- Hovering a relation in the list highlights that neighbour and its edge, including the relation kind on the edge.
- Layout and domain controls do not apply in the neighbourhood view and are locked with a note saying why.
- `L` toggles between neighbourhood and cloud; Esc closes the focus and returns to the cloud.

## Acceptance Criteria

### AC-1: Search narrows and highlights

```gherkin
Given the cloud is shown
When I press "/" and type "governance"
Then a results list shows matching nuggets with domain and type
And matching nuggets light up in the cloud while the rest dims
And the line under the logo shows the number of matches
```

### AC-2: Result opens as a neighbourhood

```gherkin
Given the cloud is shown
When I choose a result with Enter
Then the focus is set to that nugget
And the view switches to the neighbourhood view at depth 1
And only the focus and its direct neighbours are drawn, with arrowheads showing direction
And the detail panel shows the nugget's wiki text and relations
```

### AC-3: Depth 2 widens the neighbourhood

```gherkin
Given a neighbourhood at depth 1 with 16 nuggets
When I choose "2 hops"
Then neighbours of neighbours are added on an outer ring
And the line under the logo reads "<n> of 475 nuggets · neighbourhood, 2 hops"
```

### AC-4: Small neighbourhoods are fully labelled

```gherkin
Given a neighbourhood with 16 nuggets and labels set to Hubs
Then every nugget in the neighbourhood shows its title
Given labels are set to Off
Then only the focus, the hovered nugget and search matches show a title
```

### AC-5: Controls that do not apply are locked

```gherkin
Given the neighbourhood view is active
Then the layout buttons, the domain list, Expand all and Collapse all are not clickable
And a note under each explains that they only apply to the cloud view
```


> Update 21 September 2026: the mode switch (Find, Browse, Follow) was removed in release 0.21; a search result always opens with only its relations, and "Its place in the cloud" / "Rings by distance" sit under the nugget's title.
