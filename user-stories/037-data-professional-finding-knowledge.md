# 037: A Data Professional Finds Knowledge on the Platform

## User Story

**As a** data professional who did not build this knowledge base and comes to it with a question,
**I want** to search it, narrow it down with filters that match how I think about my work, and read what I find with its context,
**so that** I can answer my question and see who else in the community works on it, without having to learn the graph first.

## Description

Every other story in this directory is written from the maker's side: someone who builds the graph and the wiki. This story adds the persona that consumes it. That reader is a data professional, an information modeller, a data steward, an engineer, who arrives through a link or a search and has a concrete question. They are not looking for a picture of everything; they are looking for the few nuggets that matter to them, and for the people and domains behind them.

What this persona needs, in order of importance:

1. **A search that finds things by how they are phrased in practice.** Search covers title, id, description and wiki text. Results say which domain a nugget belongs to, whether it is a problem or a solution, and how many relations it has, so the reader can judge relevance before opening anything.
2. **Filters that match the reader's frame, combinable and always visible.** Domain, problem or solution, relation kind (*addresses*, *is related to*), and "only nuggets that cross into another domain". The line under the logo always states what is left after filtering, and a single control clears everything.
3. **Reading with context, not in isolation.** Opening a result shows the wiki text, the relations grouped by domain, and the neighbourhood as a picture. From there, every relation is one click to the next nugget, and the trail records where the reader has been.
4. **No dead ends.** A search with no results offers the nearest matches. A nugget with no wiki text says so and still shows its relations.

This story does not cover arranging the view and having it remembered; that is [038](038-remembered-personal-arrangement.md).

## Acceptance Criteria

### AC-1: Search covers more than titles

```gherkin
Given the exploration view is open
When I search for a word that only appears in the wiki text of a nugget
Then that nugget is listed in the results
And the result row shows its domain, its type and its number of relations
```

### AC-2: Filters combine and are reversible

```gherkin
Given 475 nuggets are shown
When I filter on the domain "Data Governance" and on problems
Then only the problems of Data Governance stay highlighted
And the line under the logo states how many nuggets that leaves
When I clear the filters with one control
Then all 475 nuggets are shown again
```

### AC-3: Only what crosses domains

```gherkin
Given no filter is active
When I choose "crosses into another domain"
Then only nuggets with at least one relation to another domain are shown
And the count of those nuggets is stated
```

### AC-4: Reading with context

```gherkin
Given I open a result
Then I see its wiki text, its relations grouped by domain, and its neighbourhood
When I click a relation
Then that nugget opens the same way and the trail grows by one step
```

### AC-5: No dead ends

```gherkin
Given I search for a term with no exact match
Then the view says nothing matched and offers the closest titles
Given I open a nugget without wiki text
Then the panel says there is no wiki text yet and still lists its relations
```

## Notes

Until September 2026 the product requirements document (`docs/prd/`) described the platform entirely from the maker's perspective: domain experts who build knowledge bases, with filtering the to-do list as its only search-like requirement. This persona now has a place there: see the personas in `docs/prd/goal-objective-and-context.md` and section 12 of `docs/prd/functional-requirements-mvp.md`. The exploration view already covers part of this story (search across title, id, description and wiki text; domain filter; problems or solutions; reading with relations and neighbourhood); what is open is the relation-kind filter, the cross-domain filter, one control that clears everything, and the empty-result suggestions.
