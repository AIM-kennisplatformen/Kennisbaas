# React Flow Knowledge Graph Architecture

## Overview

The knowledge graph now uses structured TypeDB persistence through the backend's TypeBridge-based model layer, while retaining Y.js and Hocuspocus for real-time collaboration. The frontend edits schema-aligned graph records, Hocuspocus distributes live CRDT updates between connected clients, and the backend reconciles the graph into TypeDB on a debounced persistence cycle.

## Data Flow

```mermaid
flowchart LR
    FE[Frontend (React Flow + Jotai)] <--> YJS[Y.js (Hocuspocus)]
    YJS <--> API[Structured API (FastAPI)]
    API <--> DB[(TypeDB)]
```

### Runtime Flow

1. The frontend stores graph state in Y.js maps and mirrors it into Jotai and React Flow state.
2. Hocuspocus synchronizes Y.js updates between connected clients in real time.
3. `createTypeDBSyncExtension()` loads structured graph data from the backend when a document starts.
4. Hocuspocus extracts the full graph from Y.js on debounce.
5. The backend persists graph records through the structured graph API and writes them to TypeDB.

## Schema Architecture

The structured graph uses a two-layer schema model:

- **Domain-independent base layer**: shared `Concept` and `Arrow` models define common graph fields and behavior.
- **Domain-specific subtype layer**: concrete concept subtypes add domain attributes and display metadata.

The frontend no longer depends on hardcoded schema definitions. It discovers types, attributes, and display metadata dynamically from `GET /schema/concept-types`.

## Identity

UUIDv7-style identifiers are used throughout the graph stack:

- `concept_uuid` identifies every concept.
- `arrow_uuid` identifies every arrow.

These UUIDs are the stable identifiers used in Y.js maps, FastAPI payloads, and TypeDB persistence flows. Internal database identifiers are not exposed to clients.

## Persistence Model

Graph persistence uses debounced full-graph reconciliation instead of blob snapshots or per-change CRUD derivation.

1. A client edits the graph in the frontend.
2. The change is written to Y.js.
3. Hocuspocus syncs the change live to collaborators.
4. On debounce, Hocuspocus posts the full structured graph to `POST /teams/{slug}/graph`.
5. The backend reconciles concepts and arrows by UUID and writes them to TypeDB.

This keeps collaboration fast while making persistence explicit, schema-aligned, and recoverable from TypeDB.

## Team Isolation

Each team uses a separate TypeDB database. The `team_slug` in the API path is used to select the database name. Team isolation is enforced at the database boundary rather than through per-record team attributes.

## Frontend Schema Consumption

The frontend consumes schema metadata dynamically through the schema discovery hook and schema store helpers. Display color, background color, icons, and editable attributes all come from the backend schema response rather than hardcoded type maps.

`colorUtils.js` remains only as a thin presentation helper over schema-provided colors.

## Wiki Persistence

Wiki content is now persisted to TypeDB alongside graph concepts and arrows.

- Each concept entity has an optional `wiki_content` attribute storing full markdown with `[[wiki-link]]` syntax.
- On document load, the hocuspocus server hydrates Y.js wiki roots from TypeDB via headless Lexical serialization.
- On document store, the hocuspocus server serializes live Y.XmlElement wiki roots back to markdown and persists them to TypeDB.
- The frontend lazy-loads wiki content from the backend API (`GET /teams/{slug}/concepts/{uuid}/wiki`) when a user opens a wiki panel.
- Wiki content is NOT stored in the Y.js `entitiesMap` — it lives in separate top-level `Y.XmlElement` roots keyed as `wiki-root-{entityId}`.
- Fresh team databases are seeded with wiki content from `example-data.json`.

## Health and Operational Checks

The backend exposes lightweight health endpoints:

- `GET /health` returns a simple process liveness response.
- `GET /health/typedb` checks TypeDB connectivity and returns `503` when TypeDB is unavailable.

The structured sync layer logs load and persist failures so reconciliation issues are visible in Hocuspocus server logs.
