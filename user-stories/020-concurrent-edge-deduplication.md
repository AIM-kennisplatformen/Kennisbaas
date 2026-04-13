# 020: Concurrent Edge Deduplication

## User Story

**As a** collaborating graph editor user,
**I want** the system to automatically resolve the conflict when two users simultaneously create the same edge,
**so that** the "no duplicate edges" constraint is enforced even under concurrent edits.

## Description

When two users simultaneously create an edge between the same pair of nodes, both edges initially appear in `edgesMap`. Since only one edge is allowed between any two nodes (UX spec §3.5), a Y.js `observe` handler on `edgesMap` detects duplicates after every remote update and removes the later-timestamped one. The user whose edge was removed sees it disappear with a brief flash animation indicating the dedup occurred.

**Source references:**
- UX spec §16.2 (Concurrent Edge Creation), §3.5 (constraints)
- Technical design §7.10 (Concurrent edge dedup)

## Acceptance Criteria

### AC-1: Dedup detects duplicate edges

```gherkin
Given two edges exist in edgesMap between node A and node B
(created nearly simultaneously by two different clients)
When the edgesMap observer fires after receiving the remote update
Then it identifies the two edges as duplicates (same node pair in either direction)
```

### AC-2: Later-timestamped duplicate is removed

```gherkin
Given duplicate edges E1 (earlier) and E2 (later) between nodes A and B
When the dedup handler runs
Then E2 is removed from edgesMap
And E1 remains as the canonical edge
```

### AC-3: Losing user sees visual feedback

```gherkin
Given client A created edge E2 which was deduped
When E2 is removed from Y.js
Then client A sees edge E2 disappear with a brief flash animation
And only the surviving edge E1 remains visible
```

### AC-4: Bidirectional duplicate detection

```gherkin
Given edge E1 from A→B and edge E2 from B→A were created concurrently
When the dedup handler runs
Then it detects them as duplicates (same pair regardless of direction)
And removes the later-timestamped one
```

### AC-5: No dedup for different node pairs

```gherkin
Given edge E1 between A and B and edge E2 between A and C
When the dedup handler runs
Then no deduplication occurs
And both edges remain
```

### AC-6: Dedup syncs to all clients

```gherkin
Given clients A, B, and C are connected
And clients A and B created duplicate edges simultaneously
When the dedup removes one edge
Then client C sees only one edge between the node pair
```

### AC-7: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **Observer placement**: Add dedup logic in the `observeEdges` handler in `useGraphYjsBinding.js`. After processing edge changes, scan for any node pairs with more than one edge.
- **Timestamp comparison**: Use the `arrow_uuid` field (UUIDv7 encodes timestamp) or add an explicit `created_at` timestamp. UUIDv7 comparison is simpler since it naturally sorts by time.
- **Dedup algorithm**:
  ```javascript
  // Build map of node pairs to edge lists
  const pairMap = new Map();
  for (const [id, edge] of edgesMap.entries()) {
    const pairKey = [edge.source_concept_uuid, edge.target_concept_uuid].sort().join(':');
    if (!pairMap.has(pairKey)) pairMap.set(pairKey, []);
    pairMap.get(pairKey).push({ id, edge });
  }
  // Remove duplicates (keep earliest by UUID sort)
  for (const edges of pairMap.values()) {
    if (edges.length > 1) {
      edges.sort((a, b) => a.id.localeCompare(b.id));
      for (let i = 1; i < edges.length; i++) {
        edgesMap.delete(edges[i].id);
      }
    }
  }
  ```
- **Flash animation**: Use a CSS animation class applied to the edge wrapper before removal. Animate opacity or background colour briefly (200ms) before the edge is deleted from the DOM.
- **Guard against loops**: The dedup delete triggers another `observe` event. Ensure the handler is idempotent — if no duplicates are found, it does nothing.

## Dependencies

- [009-edge-creation-drop-on-existing-node.md](009-edge-creation-drop-on-existing-node.md) — edge creation mechanism that dedup operates on
