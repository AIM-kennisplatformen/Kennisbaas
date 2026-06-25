# E2E Tests (Playwright + playwright-bdd)

End-to-end tests for the knowledge-graph frontend, written as Gherkin
`.feature` files and run through [playwright-bdd](https://vitalets.github.io/playwright-bdd/).
The full Docker Compose stack (frontend, backend, Hocuspocus, TypeDB) is the
single source of truth — Playwright brings it up automatically via `webServer`.

## Layout

```
e2e/
├── features/          # Gherkin .feature files (one per behavior, flat)
├── steps/             # Step definitions (global across the whole suite)
├── fixtures/          # test.ts (custom fixtures) + graph-page.ts (page object)
├── support/           # helpers: yjs / react-flow / api / docker / seed-data / logging
├── global-teardown.ts # docker compose down (only if a test started the stack)
└── .features-gen/     # auto-generated specs (gitignored)
```

Folders are intentionally **flat**. Feature files are named after the
**behavior** they test (e.g. `authentication.feature`, `team-isolation.feature`),
never after the delivery phase they were built in.

> **Steps are global.** playwright-bdd resolves every `Given/When/Then` against
> all files under `steps/**`, so a step phrase may only be defined **once** across
> the whole suite (a duplicate triggers a `Multiple definitions matched` error at
> `bddgen` time). Step *files* are named to match their primary feature, but
> shared/generic steps live in `common.steps.ts`, `graph.steps.ts`,
> `entity.steps.ts`, and `wiki-formatting-shortcuts.steps.ts`.

## Running

```bash
npm run test:e2e          # all BDD tests (headless)
npm run test:e2e:headed   # visible browser (debugging)
npm run test:e2e:ui       # Playwright UI mode (interactive)
npm run test:e2e:debug    # step-through debugger
npm run test:e2e:demo     # 500ms slow-mo, separate windows per user
npm run test:e2e:smoke    # only @smoke-tagged scenarios
```

All scripts run `npx bddgen` first to regenerate `.features-gen/`. When running
Playwright directly, run `bddgen` yourself once, and again whenever a `.feature`
file or anything under `steps/**` changes:

```bash
npx bddgen
npx playwright test e2e/features/<file>.feature                 # one feature
npx playwright test e2e/features/<file>.feature -g "scenario"   # one scenario
```

To iterate faster, bring the stack up once and let tests reuse it
(`reuseExistingServer: true`):

```bash
docker compose up --build -d typedb backend hocuspocus frontend
```

## Tag taxonomy

Tags are the contract for both suite selection and project routing. Use exactly
these; do not reintroduce per-phase (`@phaseN`) or acceptance-criteria
(`@p3-2`, `@P5-1`) tags — AC/story IDs belong in `# AC: …` comments above the
scenario, traceable to `../../user-stories/`.

| Tag | Meaning |
| --- | --- |
| **Scope** | |
| `@smoke` | Fast critical-path scenario, runnable **without** the serial suite. Single-session, no long awaits. This is the `test:e2e:smoke` set. |
| `@critical` | High-value scenario guarding a core guarantee (may be multi-session). |
| `@regression` | Guards against a previously-seen break; not necessarily fast. |
| **Execution** | |
| `@serial` | Must run single-worker (shared Hocuspocus/TypeDB state). Routed to `chromium-serial`. |
| `@team-isolation` | Cross-team isolation feature; routed to its own single-worker project. |
| `@multi-user` | Uses 2+ browser sessions. Informational (not a smoke candidate). |
| `@skip` / `@manual` | Not run automatically. |
| **Domain** | |
| `@graph` | Graph rendering / editing / dragging. |
| `@wiki` | Wiki rich-text editor. |
| `@collaboration` / `@sync` | Real-time multi-user sync. |
| `@presence` | Presence awareness (avatars, carets). |
| `@auth` | Authentication. `@user-auth` (email/password login), `@admin` (users-registry management), `@email` (invite/reset email delivery), and `@password-reset-ui` (the clickable forgot-password / invite screens) are the issue #82 surface; all are `@serial` because they share the single global users-registry database, which the Background resets via `POST /auth/test-reset`. `@email` and `@password-reset-ui` scenarios additionally require the MailPit SMTP sink (docker-compose.override.yml) and read the reset/invite link via its REST API on :8025. |
| `@api` / `@persistence` / `@typedb` | Backend graph API / persistence / TypeDB storage. |
| `@schema-migrations` | Schema field defaults & cross-layer flow. |
| `@connectable-handles`, `@layout-cleanup`, `@ui`, `@routing`, `@isolation`, `@edge-case` | Narrower domain markers. |

### The `@smoke` contract

`@smoke` = a **fast, single-session, critical-path** check that can run on its
own (it must **not** be `@serial` or require multiple browser sessions). It is
the quick "is the app fundamentally working?" set. Multi-user, presence, and
serial/backend scenarios are deliberately **not** `@smoke`, even when they are
important — they belong to `@critical` / `@regression` instead.

## Project routing (selected by tag, not filename)

Defined in [`../playwright.config.ts`](../playwright.config.ts). Routing by tag
means renaming a feature never silently changes how it runs.

| Project | Selects | Workers |
| --- | --- | --- |
| `chromium` | everything **except** `@serial` and `@team-isolation` | parallel |
| `chromium-serial` | `@serial` (minus `@team-isolation`); depends on `chromium` | 1 (serial) |
| `chromium-team-isolation` | `@team-isolation` | 1 (serial) |

```bash
# Run a serial / project-scoped feature on its own:
npx playwright test e2e/features/collaboration.feature --project=chromium-serial --no-deps
npx playwright test e2e/features/team-isolation.feature --project=chromium-team-isolation
```

## Backend / API tests

Three features exercise the structured concept/arrow persistence flow from both
the browser and the backend API. They are `@serial` (they restart/seed shared
state) and run in `chromium-serial`:

- [`features/graph-api.feature`](features/graph-api.feature) — health, schema
  discovery, full-graph retrieval, and full-graph upsert.
- [`features/graph-persistence.feature`](features/graph-persistence.feature) —
  seeded graph data hydrates into Y.js and survives a reload.
- [`features/graph-typedb-storage.feature`](features/graph-typedb-storage.feature)
  — structured concepts and arrows are readable from TypeDB-backed endpoints.

Step definitions live in [`steps/graph-backend.steps.ts`](steps/graph-backend.steps.ts)
(structured API assertions and Y.js shape checks shared by all three).

The backend persists graph state as structured JSON:

```json
{
  "concepts": [
    { "concept_uuid": "uuid", "label": "Luna Rivers", "type_name": "musician",
      "description": "", "position_x": 120, "position_y": 220 }
  ],
  "arrows": [
    { "arrow_uuid": "uuid", "source_concept_uuid": "uuid", "target_concept_uuid": "uuid",
      "label_forward": "plays", "label_backward": "played by" }
  ]
}
```

| Endpoint | What the tests validate |
| --- | --- |
| `GET /health` | Backend reachable, returns `{ "status": "ok" }`. |
| `GET /schema/concept-types` | Concept types include `display.icon`, `display.color`, `display.bg_color`. |
| `GET /teams/{slug}/graph` | Retrieval returns `concepts` + `arrows` with structured ids/coords. |
| `POST /teams/{slug}/graph` | Bulk upsert reconciles the graph and persists a new concept. |

Browser assertions inspect `window.ydoc` and validate schema-aligned fields
(`concept_uuid`, `label`, `type_name`, `position_x`, `position_y`). Team slugs
created through browser sessions may get a per-test suffix; step definitions
resolve the effective slug before calling backend endpoints, and use the
Hocuspocus flush endpoint to wait for async persistence before asserting.

## Y.js state verification

`window.ydoc` (and `window.yjsProvider`) are exposed for diagnostics; helpers in
[`support/yjs-helpers.ts`](support/yjs-helpers.ts) wait for connection, entities,
and edges before asserting. Seed-data facts (titles/counts/schema) are
centralized in [`support/seed-data.ts`](support/seed-data.ts) — keep it in
lockstep with `../../knowledge-graph/music-seed-data.json`.

## Known flake

Under heavy load (full suite + Docker restarts from persistence tests), the
login `Given` can hit a transient `Failed to fetch schema catalog`, leaving the
page stuck on the auth dialog and timing out downstream waits. Re-run the
affected feature in isolation to confirm a flake before suspecting feature code;
a full `docker compose down -v && up` (fresh TypeDB) clears it.
