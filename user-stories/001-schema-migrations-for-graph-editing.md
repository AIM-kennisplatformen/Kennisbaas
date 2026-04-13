# 001: Schema Migrations for Graph Editing

## User Story

**As a** developer,
**I want** the backend data model and Y.js document structure to include `flipped_direction` on edges and `is_unplaced` on nodes,
**so that** all subsequent graph-editing features have the required data fields available end-to-end.

## Description

This foundational story adds two new boolean attributes to the persistent data model and the real-time synchronisation layer. `flipped_direction` (on `Arrow`) controls whether an edge visually renders its arrowhead toward the source and displays the inverse label. `is_unplaced` (on `Concept`) marks nodes created from the wiki editor that have not yet been manually positioned by any user.

Both fields must flow through four layers: TypeDB schema → TypeBridge model (`graph_base.py`) → Y.js document maps → API serialisation. Existing data must remain unaffected (both fields default to `false`).

**Source references:**
- Technical design §Phase 2 "Schema Migrations", §Phase 7.11 (`graph_base.py` changes)
- UX spec §3.4 (edge direction), §15 (unplaced nodes)
- Execution plan §Phase 7 task list, §Phase 9 task list

## Acceptance Criteria

### AC-1: flipped_direction attribute on Arrow

```gherkin
Given the TypeDB schema for any team database
When I query the schema for the "arrow" relation type
Then it owns a "flipped_direction" boolean attribute that defaults to false
```

### AC-2: is_unplaced attribute on Concept

```gherkin
Given the TypeDB schema for any team database
When I query the schema for the "concept" entity type
Then it owns an "is_unplaced" boolean attribute that defaults to false
```

### AC-3: TypeBridge model fields

```gherkin
Given the Arrow class in graph_base.py
When I inspect its field declarations
Then it includes a flipped_direction field of type Boolean with default false

Given the Concept class in graph_base.py
When I inspect its field declarations
Then it includes an is_unplaced field of type Boolean with default false
```

### AC-4: normalizeEdgeRecord includes flipped_direction

```gherkin
Given an edge record synced from Y.js that has no flipped_direction key
When normalizeEdgeRecord processes it
Then the resulting object has flipped_direction set to false
```

### AC-5: normalizeEntityRecord includes is_unplaced

```gherkin
Given an entity record synced from Y.js that has no is_unplaced key
When normalizeEntityRecord processes it
Then the resulting object has is_unplaced set to false
```

### AC-6: Existing data backward compatibility

```gherkin
Given a team database containing edges and entities created before this migration
When the application loads and syncs via Y.js
Then all existing edges have flipped_direction equal to false
And all existing entities have is_unplaced equal to false
And the application renders without errors
```

### AC-7: Collaborative sync of new fields

```gherkin
Given two clients (A and B) connected to the same team room
When client A sets flipped_direction to true on an edge in Y.js
Then client B receives the update and its local edge record shows flipped_direction as true within 2 seconds

When client A sets is_unplaced to true on a node in Y.js
Then client B receives the update and its local entity record shows is_unplaced as true within 2 seconds
```

### AC-8: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **TypeDB schema change**: Add `attribute flipped_direction, value boolean;` owned by `arrow`, and `attribute is_unplaced, value boolean;` owned by `concept`. Both use `@default(false)` if supported, otherwise handle defaults in the application layer.
- **TypeBridge model** (`backend/app/models/graph_base.py`): Add `FlippedDirection(Boolean)` and `IsUnplaced(Boolean)` attribute classes. Add fields to `Arrow` and `Concept` respectively.
- **Normalizer updates** (`my-react-flow-app/src/hooks/useGraphYjsBinding.js`): Extend `normalizeEdgeRecord` to include `flipped_direction: edgeData.flipped_direction ?? false` and `normalizeEntityRecord` to include `is_unplaced: entityData.is_unplaced ?? false`.
- **API serialisation**: The graph read/write endpoints in `backend/app/routers/graph_v2.py` must include the new fields when serialising entities and edges to/from the Y.Doc binary.
- **Y.js document structure**: No structural change — the fields are simply additional keys within the existing `entitiesMap` and `edgesMap` entries.

## Dependencies

None — this is a foundational story with no prerequisites within this scope (phases 0–6 are already complete).
