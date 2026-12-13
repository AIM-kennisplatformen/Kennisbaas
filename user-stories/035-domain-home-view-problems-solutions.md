# 035: Domain Home View — Problems ↔ Solutions

> **Superseded.** This story describes the DEMAND Knowledge Cloud at `/cloud.html`, which is retired and answers `404`. The [published site](../plans/published-site-spec.md) replaces it. It groups by subset when the schema has subsets and by concept type otherwise, for every schema. The Problems ↔ Solutions layout and Browse mode are DEMAND-only and are not part of it. The text below is the prototype's history.

## User Story

**As a** member of one DEMAND domain,
**I want** a start view of my domain that shows its problems in the middle and the solutions that address them around it, with the other domains collapsed but reachable,
**so that** I see at once what my domain is working on, what is still open, and where solutions from other domains come in.

## Description

The knowledge graph is bipartite in practice: 497 of 873 relations are "solution addresses problem". Generic force layouts hide this. The exploration view therefore has a **Problems ↔ Solutions** layout: per expanded domain, problems (open rings) sit on an inner ring and the solutions that address them (filled hexagons) on an outer ring around the domain anchor.

The **Start view** list in the control panel offers:

- Overview · all domains collapsed
- Everything · all domains, clusters
- Everything · problems ↔ solutions
- Home · `<domain>` (problems ↔ solutions), one per domain

A Home view expands only that domain at its own place on the ring (Cross-cutting stays in the middle, the other domains stay collapsed where they are), uses the Problems ↔ Solutions layout, sets no focus (so nothing is dimmed) and fits the domain on screen. Domains always open in place, so the picture does not jump. Clicking a collapsed domain expands it and zooms to it.

The Views entry **Everything · problems ↔ solutions** uses the same layout with every domain expanded and the whole cloud fitted on screen (until release 0.21 this was the Browse mode).

A hint line under the layout buttons states what the active layout arranges.

Problems and Solutions highlight one type without removing the other type or resizing its ring. Changing Node spacing or Node size recalculates the domain centres so the expanded rings remain separated.

## Acceptance Criteria

### AC-1: Home view state

```gherkin
Given any state of the cloud
When I choose "Home · Data Governance" from the start view list
Then only Data Governance is expanded and the other seven domains are collapsed
And the layout is Problems ↔ Solutions
And no nugget is in focus
And Data Governance opens at its own place on the ring, the other domains stay collapsed where they were
And the view is zoomed so the whole domain fits
```

### AC-2: Problems inside, solutions outside

```gherkin
Given the Home view of Data Governance has settled
Then the problems of Data Governance lie closer to the domain centre than its solutions
And a solution that addresses a problem is drawn on the outer ring near that problem
```

### AC-3: Other domains stay reachable

```gherkin
Given the Home view of Data Governance
When I click the collapsed "AI Engineering" hexagon
Then AI Engineering expands next to Data Governance
And the view zooms towards AI Engineering
```

### AC-4: Layout hint

```gherkin
Given the Problems ↔ Solutions layout is active
Then the line under the layout buttons reads "Per domain: problems in the inner ring, the solutions that address them in the outer ring."
```

### AC-5: Everything · problems ↔ solutions

```gherkin
When I choose "Everything · problems ↔ solutions" from the Views menu
Then every domain is expanded in the Problems ↔ Solutions layout
And the whole cloud is fitted on screen with no focus
```
