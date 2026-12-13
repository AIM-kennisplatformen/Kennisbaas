# 033: Cross-Domain Relations at a Glance

> **Superseded.** This story describes the DEMAND Knowledge Cloud at `/cloud.html`, which is retired and answers `404`. The [published site](../plans/published-site-spec.md) replaces it. In the published site, browsing a subset shows its connections to closed subsets as grouped counts, and focusing a concept shows its direct relationships across all subsets. The connected-domains strip, the domain filter, and the collapsed-domain badges are not part of it. The text below is the prototype's history.

## User Story

**As a** domain representative exploring the DEMAND knowledge cloud,
**I want** to see, for any nugget I open, which other domains it is connected to and how many relations go there,
**so that** I can spot where my domain depends on, or contributes to, other domains and know whom to involve in a federated collaboration.

## Description

The exploration view (`knowledge-cloud/`, served as `/cloud.html`) is a read-only visualisation next to the graph and wiki editor. Its purpose is federated collaboration between domains: the graph is only useful for that if cross-domain relations are visible without reading every relation one by one.

When a nugget is in focus, the detail panel shows a **connected domains** strip under the title:

- one chip per connected domain, own domain first, then by number of relations, each with the domain colour and the count;
- a summary line: `<n> of <total> relations cross into other domains`;
- clicking a chip filters the relations list and the cloud to that domain; clicking it again, or the "clear" link, removes the filter. The filter is cleared when a different nugget is opened.

The relations list is grouped by domain (own domain marked) instead of by relation kind; each row shows the kind (`addresses`, `is addressed by`, `is related to`) as a small tag before the title.

In the cloud, collapsed domains that share relations with the focus carry an amber badge `<n> ↔` and the aggregated edge to them is drawn thicker in proportion to the number of relations.

**Source references:**
- Research report `docs/research/graph-verkenningsview-onderzoek.md` §4 (search-then-expand) and §7 (proposal)
- HAN prototype "De Architect" (relationship materialisation)

## Acceptance Criteria

### AC-1: Connected domains strip

```gherkin
Given nugget AIENG P1i is in focus
And it has 15 relations: 6 within AI Engineering, 3 to Data Semantics Description, 2 to Data Governance, 2 to DataOps, 1 to Responsible Data, 1 to Data Spaces
Then the strip shows six chips in that order, each with its domain colour and count
And the summary reads "9 of 15 relations cross into other domains"
```

### AC-2: Chip filters list and cloud

```gherkin
Given the strip for AIENG P1i is shown
When I click the "Data Governance" chip
Then the relations list shows only the two Data Governance relations
And in the cloud only neighbours in Data Governance stay highlighted; other neighbours dim
And the heading offers "Data Governance only, clear"
When I click the chip again
Then the filter is removed and all 15 relations are listed
```

### AC-3: Filter does not survive a focus change

```gherkin
Given the Data Governance chip filter is active for AIENG P1i
When I open a different nugget
Then no domain filter is active for the new nugget
```

### AC-4: Relations grouped by domain

```gherkin
Given a nugget is in focus
Then the relations list has one header per connected domain with the domain colour and count
And the own domain is listed first and marked "own domain"
And every row shows the kind of relation before the target title
```

### AC-5: Collapsed domains show a badge

```gherkin
Given a nugget is in focus in the cloud view
And the domain "Data Governance" is collapsed
And the focus has 2 relations with nuggets in Data Governance
Then the collapsed Data Governance hexagon carries an amber badge "2 ↔"
And the edge from the focus to that hexagon is thicker than edges to domains with 1 relation
```
