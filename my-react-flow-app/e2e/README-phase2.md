# Phase 2 Automated Tests (Persistence)

This document summarizes the Phase 2 automated BDD coverage added under the `e2e` folder.

## Suites

- **End-to-End suite**: [`e2e/features/phase2-persistence.feature`](e2e/features/phase2-persistence.feature)
- **API suites**:
  - [`e2e/features/phase2-api.feature`](e2e/features/phase2-api.feature)
  - [`e2e/features/phase2-typedb.feature`](e2e/features/phase2-typedb.feature)

All tests are placed under [`e2e`](e2e) as requested.

## Acceptance Criteria Mapping

| Phase 2 ID | Requirement | Coverage |
| --- | --- | --- |
| P2-1 | FastAPI server starts, Swagger UI available | `phase2-api.feature` scenario “FastAPI server starts and Swagger UI is available” |
| P2-2 | GET /graph/ydoc (empty) returns empty or 404 | `phase2-api.feature` scenario “GET /teams/{team}/ydoc returns 404 when no document stored” |
| P2-3 | Create entity, restart all containers, data persists | `phase2-persistence.feature` scenario “Create entity and restart all containers” |
| P2-4 | Two clients sync via Hocuspocus | `phase2-persistence.feature` scenario “Two clients sync via Hocuspocus” |
| P2-5 | Modify entity, restart Hocuspocus only, data persists | `phase2-persistence.feature` scenario “Modify entity and restart Hocuspocus only” |
| P2-6 | TypeDB shows entity | `phase2-typedb.feature` scenario “TypeDB persists Y.Doc for a team” |

## Edge Cases & Negative Paths

- **Empty payload rejected**: `phase2-api.feature` scenario “PUT /teams/{team}/ydoc rejects empty payload”.
- **Backend unavailable**: `phase2-api.feature` scenario “API request fails when backend is stopped”.
- **Unknown team**: `phase2-typedb.feature` scenario “Unknown team returns 404 from TypeDB”.
- **Local-only change not persisted**: `phase2-persistence.feature` scenario “Restart all containers should not preserve unsaved local-only changes”.

## Assumptions

- Docker Compose is available on the test runner and can be invoked by tests.
- The backend endpoints follow the implementation in [`backend/app/routers/graph.py`](../backend/app/routers/graph.py).
- The Hocuspocus provider exposes `window.ydoc` and `window.yjsProvider` (already true in [`src/hooks/useYjsProvider.js`](../src/hooks/useYjsProvider.js)).
- The app reads team slugs from the `?team=` query parameter as in [`src/main.jsx`](../src/main.jsx).

## Notes

- The API tests hit `/teams/{team}/ydoc` which maps to the Phase 2 FastAPI routes (the execution plan’s `/graph/ydoc` path was superseded by the current router implementation).
