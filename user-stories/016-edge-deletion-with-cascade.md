# 016: Edge Deletion with Cascade

## User Story

**As a** graph editor user,
**I want** to delete an edge and have related wiki links automatically marked as broken,
**so that** the graph and wiki stay consistent when relationships are removed.

## Description

Edge deletion is triggered via the "Delete Edge" context menu option. Deletion requires no confirmation.

The cascade behaviour (UX spec §8.5):
1. The edge is removed from `edgesMap` in Y.js.
2. Wiki links in the source node's wiki text that target the edge's target node become "broken" (because the relationship is gone, even though the target node still exists). The visual broken-link treatment is rendered in story 027.
3. The target is removed from the source's "unmentioned list" (since the edge no longer exists). This is handled in story 026.
4. The repair menu for the broken link gains a "Recreate relation" option (story 028).

The deletion syncs to all collaborators via Y.js.

**Source references:**
- UX spec §8.5 (Delete Edge)
- Technical design §7.11 (useGraphYjsBinding.js — edge deletion cascade)

## Acceptance Criteria

### AC-1: Delete edge via context menu

```gherkin
Given an edge from node A to node B with label "plays"
When I right-click the edge and select "Delete Edge"
Then the edge disappears from the canvas
And the edge is removed from edgesMap in Y.js
```

### AC-2: No confirmation dialog

```gherkin
Given an edge exists on the canvas
When I select "Delete Edge"
Then the deletion happens immediately without a confirmation dialog
```

### AC-3: Wiki link breakage data

```gherkin
Given node A has a wiki containing [[link to B]] and there is an edge A→B
When I delete the edge A→B
Then the wiki text retains the [[link to B]] markup
But the link is now considered "broken" because the edge no longer exists
(Visual rendering of broken state is in story 027)
```

### AC-4: Edge deletion does not delete nodes

```gherkin
Given an edge from A to B
When I delete the edge
Then both node A and node B remain on the canvas
Only the edge is removed
```

### AC-5: Collaborative sync

```gherkin
Given two clients A and B connected to the same team room
When client A deletes an edge
Then client B sees the edge disappear within 2 seconds
```

### AC-6: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **Y.js write**: `edgesMap.delete(arrowUuid)`.
- **Simple operation**: Unlike node deletion, edge deletion only removes one item from `edgesMap`. The cascade effects (broken links, unmentioned list updates) are handled reactively by observers in other components.
- **Observer-based cascades**: `useBrokenLinkDetection` (story 027) and `UnmentionedList` (story 026) both observe `edgesMap`. When an edge is removed, they detect the change and update their derived state automatically.

## Dependencies

- [005-graph-context-menu.md](005-graph-context-menu.md) — edge context menu with "Delete Edge" option
