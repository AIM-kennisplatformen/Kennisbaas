# 029: Broken Wiki Links as Unfinished Criterion

## User Story

**As a** graph editor user,
**I want** nodes with broken wiki links to appear in the unfinished todo list,
**so that** I am reminded to repair broken references and keep the knowledge graph consistent.

## Description

A node is now additionally considered "unfinished" if its wiki text contains broken links (to deleted entities or deleted edges). This criterion must be added to `nodeValidation.js` and reflected in both the todo panel and beneath the concept title in the editor panel.

The detection uses the same logic as story 027 (broken link detection) but applied across all entities, not just the currently viewed one.

**Source references:**
- UX spec §12 (Unfinished Nodes & Todo List — broken wiki links criterion)
- Technical design §9.7 (Unfinished Nodes Update)

## Acceptance Criteria

### AC-1: Node with broken links marked unfinished

```gherkin
Given node A's wiki text contains a [[link to B]]
And node B has been deleted
Then node A is marked as "unfinished" in the todo list
And the reason "Has broken wiki links" is shown
```

### AC-2: Broken link from deleted edge also triggers

```gherkin
Given node A's wiki contains [[link to B]] and the edge A→B was deleted
Then node A is marked as "unfinished" with reason "Has broken wiki links"
```

### AC-3: Reason shown in editor panel

```gherkin
Given node A has broken wiki links and is the CCN
When the editor panel is open for node A
Then "Has broken wiki links" appears in the validation reasons beneath the concept title
```

### AC-4: Reason shown in todo panel

```gherkin
Given node A has broken wiki links
When I open the todo drawer
Then node A appears in the list
And "Has broken wiki links" is among its issues
```

### AC-5: Repairing link clears criterion

```gherkin
Given node A was marked unfinished due to broken wiki links
When I repair all broken links in A's wiki (via repair menu or by manually recreating edges)
Then node A is no longer marked "Has broken wiki links"
If no other issues exist, node A is removed from the todo list
```

### AC-6: Collaborative sync

```gherkin
Given two clients A and B connected to the same team room
When client A deletes a node causing wiki links in multiple other nodes to break
Then client B's todo list updates within 2 seconds to show those nodes as unfinished
With reason "Has broken wiki links"
```

### AC-7: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **nodeValidation.js**: Add a new validation check in `validateNode()`. The function needs access to `entitiesMap`, `edgesMap`, and `wikisMap` from Y.js (or their Jotai-derived equivalents) to check for broken links.
- **Broken link check algorithm**: For each entity:
  1. Parse its wiki content (from `wikisMap`) for `WikiLinkNode` references.
  2. For each wiki link target UUID:
     a. Check if the target exists in `entitiesMap`. If not → broken.
     b. Check if an edge connects the entity to the target in `edgesMap`. If not → broken.
  3. If any broken link found, add issue `{ field: 'wiki_links', label: 'Wiki Links', message: 'Has broken wiki links', severity: 'warning' }`.
- **Performance concern**: This check runs for every entity in the todo list derivation. For large graphs, consider caching broken link state per entity and invalidating only when `entitiesMap`, `edgesMap`, or `wikisMap` change.
- **Wiki parsing**: Traverse the `Y.XmlFragment` to extract `WikiLinkNode` target UUIDs without mounting a Lexical editor. Use Y.js XML traversal APIs.
- **Existing validation**: The current `validateNode` checks type, label, attributes, and `has_wiki`. This adds one more check. The function signature may need to accept additional parameters (edgesMap, entitiesMap, wikisMap) or a context object.

## Dependencies

- [027-broken-link-detection-and-styling.md](027-broken-link-detection-and-styling.md) — broken link detection logic (reuse or share the detection algorithm)
