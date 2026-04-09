# Phase 2 Automated Tests (Structured Graph Persistence)

Phase 2 coverage now validates the structured graph persistence model instead of the removed blob-based `/teams/{slug}/ydoc` API.

## Coverage Overview

The Phase 2 suites exercise the structured concept/arrow persistence flow from both the browser and the backend API:

- [`e2e/features/phase2-api.feature`](e2e/features/phase2-api.feature) verifies health, schema discovery, full-graph retrieval, and full-graph upsert.
- [`e2e/features/phase2-persistence.feature`](e2e/features/phase2-persistence.feature) verifies that seeded graph data hydrates into Y.js and survives a reload.
- [`e2e/features/phase2-typedb.feature`](e2e/features/phase2-typedb.feature) verifies that structured concepts and arrows are readable from TypeDB-backed graph endpoints.
- [`e2e/steps/phase2.steps.ts`](e2e/steps/phase2.steps.ts) contains the structured API assertions and Y.js shape checks used by all three suites.

## Structured Persistence Model

The tests now assume the backend persists graph state as structured JSON:

```json
{
  "concepts": [
    {
      "concept_uuid": "uuid",
      "label": "Luna Rivers",
      "type_name": "musician",
      "description": "",
      "position_x": 120,
      "position_y": 220
    }
  ],
  "arrows": [
    {
      "arrow_uuid": "uuid",
      "source_concept_uuid": "uuid",
      "target_concept_uuid": "uuid",
      "label_forward": "plays",
      "label_backward": "played by"
    }
  ]
}
```

Browser assertions still inspect `window.ydoc`, but they now validate schema-aligned entity fields such as `concept_uuid`, `label`, `type_name`, `position_x`, and `position_y`.

## Endpoints Under Test

| Endpoint | What the tests validate |
| --- | --- |
| `GET /health` | Backend process is reachable and returns `{ "status": "ok" }`. |
| `GET /schema/concept-types` | Schema discovery returns concept types with `display.icon`, `display.color`, and `display.bg_color`. |
| `GET /teams/{slug}/graph` | Full graph retrieval returns `concepts` and `arrows` arrays with structured identifiers and coordinates. |
| `POST /teams/{slug}/graph` | Bulk upsert reconciles the graph and persists a newly added concept. |

The step definitions also use the Hocuspocus flush endpoint to wait for asynchronous persistence before asserting against backend graph reads.

## Scenario Mapping

| Suite | Scenario focus |
| --- | --- |
| [`phase2-api.feature`](e2e/features/phase2-api.feature) | Health, schema metadata, graph retrieval, bulk upsert |
| [`phase2-persistence.feature`](e2e/features/phase2-persistence.feature) | Seed hydration, reload persistence, backend graph visibility |
| [`phase2-typedb.feature`](e2e/features/phase2-typedb.feature) | Concept type coverage and arrow referential integrity |

## Notes

- Structured graph tests no longer parse binary Y.Doc payloads from the backend.
- Team slugs created through browser sessions may receive a per-test suffix; the step definitions resolve those effective slugs before calling backend graph endpoints.
- Phase 3 backend-isolation checks continue to use the same `/teams/{slug}/graph` endpoint, so Phase 2 and Phase 3 now validate the same persistence contract.
