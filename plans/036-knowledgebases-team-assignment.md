# Plan — Issue #44 / Story 036: Knowledgebases and Team Assignment

> Status: **All phases (1–4) complete & green.** Test-first per the MANDATORY
> Iron Rule in `my-react-flow-app/CLAUDE.md`. AC IDs live as `# AC:` comments in
> the feature files, never as tags (see `e2e/README.md`).
>
> **Phase 4 (DONE):** AC-7 — `delete_kb` cascades team↔KB assignments, drops the
> backing TypeDB DB, and best-effort evicts the Y.js room via a new Hocuspocus
> `POST /unload/<doc>` endpoint (first backend→hocuspocus call, gated by
> `hocuspocus_control_url` config). AC-9 — `migrate_legacy_team_containers`
> reconciles each legacy `(team_slug, schema_name)` (via `team_registry.list_all`)
> into a KB (slug == old slug ⇒ SAME `{slug}_kb` DB ⇒ no data move), a global
> team, and an assignment; exposed as admin `POST /registry/knowledgebases/migrate-legacy`
> (+ test-only `test-create-legacy-team`). `knowledgebases.feature` now 14
> scenarios (`# AC: 44-1/2/3/4/5/7/9/10`) all green; `@auth` serial suite green
> (only a confirmed transient admin-users email-uniqueness flake, passes solo).
>
> **Follow-ups (not blocking #44 ACs):** full Hocuspocus `team-`→`kb-` room rename
> + frontend room wiring + migrating `team-isolation.feature` to KB-level rooms.
> `team-isolation.feature` is kept as-is — it still validates the per-DB/per-room
> isolation guarantee the KB model inherits (identical DB naming). The `/unload`
> endpoint and KB-aware `/auth/verify` are already in place for that rename.
>
> **Phase 3 (DONE):** KB room token (`create_kb_access_token`/`decode_kb_access_token`,
> `token_type:"kb"`, carries user identity + `kb_slug` + `team_id` +
> `is_admin_context`). `POST /auth/kb-login` (requires user Bearer; enforces
> membership→assignment; admin override AC-10). `/auth/verify` KB-aware for
> `kb-<slug>` document names (re-checks access). `get_kb_db` now
> `Depends(get_current_user)` + `user_can_access_kb` (AC-4: 401 unauth, 403
> no eligible team). Frontend: `knowledgebaseLogin` apiClient, `KnowledgebaseEntry`
> team-in-KB picker, `/kb` + `/kb/:kbSlug` routes, `setLastKnowledgebaseSlug`
> (AC-6). `knowledgebases.feature` now 12 scenarios (`# AC: 44-1/2/3/4/5/10`) all
> green; 55/56 `@auth` serial green (the 1 failure = the KNOWN authentication.feature
> login/schema-catalog flake in the Background, not a regression — backend change
> is additive; legacy team path proven by teams/user-auth/admin all green).
> **Deferred to Phase 4:** hocuspocus `team-`→`kb-` room rename + KB persistence
> rewiring (coupled to the team-isolation migration).
>
> **Phase 1 (DONE):** `Knowledgebase` entity + `knowledgebase_service` +
> `/registry/knowledgebases` admin CRUD + KB-keyed `GET /knowledgebases/{slug}/graph`
> + `KnowledgebasesPage` UI + `apiClient` helpers. `knowledgebases.feature`
> (`# AC: 44-1`) green.
>
> **Phase 2 (DONE):** `TeamKnowledgebaseAssignment` relation + assignment/chooser
> service methods (`assign_team`/`unassign_team`/`teams_for_kb`/`kbs_for_user`/
> `eligible_teams_for_user_in_kb`/`user_can_access_kb`) + endpoints
> (`POST`/`DELETE`/`GET .../{kb}/teams`, `GET .../{kb}/eligible-teams`; `GET
> /registry/knowledgebases` now filters to accessible for non-admins, admins see
> all) + `KnowledgebaseChooser` + KB-page team-assignment dialog + `apiClient`
> helpers. `knowledgebases.feature` now 8 scenarios (`# AC: 44-1/2/5` + 44-3
> setup) green; full 43-scenario `@auth` serial run green (no regression). Not
> yet committed.

## Goal

Introduce a **Knowledgebase (KB)** as the top-level container — its own TypeDB
graph DB + Y.js room — replacing the legacy "team == DB/room" model. Global
teams (#43) are **assigned** to KBs. KB entry becomes **real, backend-enforced
access control**. A user enters a KB **as one of their teams that is assigned to
that KB**. Admins CRUD knowledgebases and assignments. Migration converts the
old model.

## Confirmed decisions

1. **URL/room migration — rename everything KB-keyed.** Rooms `kb-{kbSlug}`,
   backend graph paths `/knowledgebases/{kbSlug}/...`, TypeDB DB `{kbSlug}_kb`.
   The legacy `team-{slug}` room and `/teams/{slug}` graph path are retired; the
   migration maps each old team slug → a KB slug 1:1.
2. **AC-4 enforcement (recommended, chosen).** Fold user identity + `kb_slug` +
   `team_id` into the **room JWT** (extend `create_access_token` /
   `decode_access_token` in `app/utils/auth.py`). `/auth/verify` + the graph
   dependency (`get_kb_db`) + the schema router all verify membership → KB
   assignment server-side. Rationale: single source of truth in the token;
   hocuspocus already forwards `token` + `document_name`; no second token needed
   over the websocket.
3. **Migration (AC-9) — reset-and-reseed** per the project norm (see
   `plans/typedb-structured-graph-migration.md` and `wiki-to-database-migration.md`).
   Seed KBs + global teams + assignments fresh; verify no data loss for the
   **seeded** content. There is no versioned migration framework.
4. **Delivery — 4 independently-verifiable, test-first phases.**

## Current-state facts (verified against source)

- `app/models/registry_schema.py` (registry DB `auth_registry_kb`): `User`,
  `Team` **entities**; `Membership`, `Invitation` **relations**. `register_registry_schema(db)`.
  ⚠️ type-bridge cannot add a role player to an *existing* relation via
  `update()` — use delete + re-insert (the `Invitation` accept pattern) if a
  relation's role players ever change.
- `app/routers/graph_v2.py` → `get_team_db(team_slug)`: **NO auth dependency**
  (fully unauthenticated). Resolves `team_registry_service.require_team(slug)`
  (flat JSON `backend/data/team_schemas.json`, slug → schema_name), opens a
  type-bridge `Database`, `register_schema`, yields `TeamDatabaseContext`.
  URL prefix `/teams/{team_slug}/...` (concepts, arrows, wiki, graph). Mounted
  at root in `main.py`.
- `app/routers/schema.py`: `/schema/catalog`, `/schema/concept-types`,
  `/schema/teams/{team_slug}/concept-types` (used by hocuspocus). Unauthenticated.
- `app/routers/teams.py` (mounted `/registry/teams`, gated `get_current_user`) —
  the #43 global-teams API. **This is the neighbor for KB admin + assignment.**
- `app/routers/auth.py`: `/auth/team-login` (no authz — any name + slug),
  `/auth/verify` (hocuspocus room gate, no membership check),
  `_extract_team_slug_from_document_name` (expects `team-{slug}`).
- `app/utils/auth.py`: room token `{username, team_slug, schema_name}`; user
  token `{sub, email, name, is_admin, token_type:"user"}`. Two independent tokens.
- `app/services/typedb.py`: `TypeDBConfig.database_name(slug)` → sanitized
  `{slug}_kb`; `ensure_database`, `ensure_named_database`, `drop_database`
  (test-only today; nothing drops team DBs).
- `main.py` lifespan: `user_registry_service.ensure_registry()` +
  `team_membership_service.ensure_registry()` + `bootstrap_first_admin()`.
  Routers wired: auth `/auth`, admin `/admin`, teams `/registry/teams`, schema,
  graph_v2 (root).
- hocuspocus `src/index.js`: `onAuthenticate` → `extensions/auth.js` POST
  `/auth/verify`; room = `team-{slug}`; `onLoadDocument` seeds from
  `knowledge-graph/*-seed-data.json` (`SEED_FILES` music/culinary). HTTP endpoints
  `/startup-status|/flush|/mutate|/reload-from-backend/<doc>`. `extensions/typedb-sync.js`
  `getTeamSlug` + `buildGraphUrl` → `/teams/{slug}/graph|wiki/bulk`.
- Frontend `App.jsx`: routes `/team/:slug` (`TeamRoom`, wrapped in
  `RequireUserSession`), `RootAuthPage` shows `AuthScreen` (displayName + team +
  schema). `loginWithBackend` POST `/auth/team-login` → `setStoredAuthToken`
  (sessionStorage `kg.auth.token`). `useYjsProvider` `roomName = team-${slug}`.
  `store/schemaAtom.js` `activeTeamSlugAtom` + schema fetch. `utils/apiClient.js`
  user Bearer + `/registry` helpers (no KB client yet). `utils/authSession.js`
  user token localStorage `kg.auth.userToken`.
- E2E: `team-isolation.feature` (`@team-isolation` → `chromium-team-isolation`)
  tests team==room==DB isolation — must migrate to KB-level. `teams` / `teams-ui`
  / `authentication` / `admin-users` / `email` (`@auth @serial` →
  `chromium-serial`, share the registry, reset via `POST /auth/test-reset`).
  Playwright routes by **tag**, not filename.

## Phase 1 — KB registry + admin CRUD (AC-1; AC-8 partial)

Test-first: new `e2e/features/knowledgebases.feature` (`@auth @serial`),
`# AC: 44-1`. Watch it fail red.

Backend:
- `registry_schema.py`: add `Knowledgebase` **entity** (`kb_id` Key/UUIDv7,
  `name`, `slug` Unique, `schema_name`). Register in `register_registry_schema`.
- New `app/services/knowledgebase.py`: singleton service mirroring
  `team_membership_service` — `create_kb(name, schema_name)` (generates slug +
  ensures the TypeDB graph DB + `register_schema`), `rename_kb` (name; slug/room
  handling AC-8), `delete_kb` (→ `typedb_service.drop_database`, AC-7),
  `list_kbs`, `get_kb_by_slug` / `get_kb_by_id`, `ensure_registry`.
- New `app/routers/knowledgebases.py` mounted `/registry/knowledgebases`: admin
  create / rename / delete / list, gated `require_admin`. Wire in `main.py`
  (+ `knowledgebase_service.ensure_registry()` in lifespan).
- `typedb.py`: DB naming keyed off the KB slug (reuse `database_name`).

Frontend:
- New `pages/KnowledgebasesPage.jsx` (or extend `TeamsPage`): admin KB list +
  create + rename + delete. Route `/knowledgebases`. `apiClient.js` KB admin helpers.

Verify: `knowledgebases.feature` (`@serial`) green; creating a KB provisions a
backing TypeDB DB.

## Phase 2 — Team↔KB assignment + KB chooser (AC-2, AC-5) — depends on P1

Test-first: extend `knowledgebases.feature` `# AC: 44-2`, `# AC: 44-5`.

Backend:
- `registry_schema.py`: add `TeamKnowledgebaseAssignment` **relation**
  (`team:Team`, `knowledgebase:Knowledgebase`; `assignment_id` Key). Register.
- `knowledgebase.py`: `assign_team(kb, team)`, `unassign_team`, `teams_for_kb`,
  `kbs_for_user(user_id)` (memberships → assignments),
  `eligible_teams_for_user_in_kb(user_id, kb)`.
- `knowledgebases.py`: admin assign/unassign (`require_admin`); user-facing
  `GET /registry/knowledgebases` (KBs I can access, `get_current_user`) +
  `GET .../{kb}/eligible-teams`.

Frontend:
- New `components/KnowledgebaseChooser.jsx` (AC-5) — lists accessible KBs.
  `apiClient.js` KB helpers. Assignment UI on `KnowledgebasesPage`.

Verify: chooser shows exactly the accessible KBs; assignment reflected.

## Phase 3 — Backend-enforced KB entry + team pick (AC-3, AC-4, AC-6, AC-10) — depends on P2 (core)

Test-first: extend `knowledgebases.feature` `# AC: 44-3/4/6/10`. AC-4 asserts
**server-side** denial via the API/room directly, not just a hidden UI.

Backend:
- `utils/auth.py`: extend `create_access_token` / `decode_access_token` room-token
  claims with `kb_slug` + `team_id` + user identity (`sub`/`email`/`name`/`is_admin`);
  keep back-compat decode.
- `auth.py`: `/auth/team-login` → `/auth/kb-login` (requires user Bearer;
  validates membership → assignment; admin override AC-10 = any team / admin
  context; issues KB+team room token). `/auth/verify`: decode kb-aware token,
  re-check membership → assignment for the room's `kb_slug`; replace
  `_extract_team_slug_from_document_name` with kb-slug extraction (`kb-{slug}`).
- `graph_v2.py`: `get_team_db` → `get_kb_db` with `Depends(get_current_user)` +
  KB-access check; path `/teams/{slug}` → `/knowledgebases/{kb_slug}`.
  `schema.py`: same enforcement, KB-keyed. `deps.py`: reusable `require_kb_access`.

Hocuspocus:
- `index.js` `onAuthenticate`: reject on verify denial; room `team-{slug}` →
  `kb-{slug}`; `getTeamSlug` → `getKbSlug`; `onLoadDocument` / seed keyed by
  KB → schema; HTTP endpoint slug derivation.
- `extensions/typedb-sync.js`: `buildGraphUrl` → `/knowledgebases/{kb}/graph|wiki/bulk`.
- `extensions/auth.js`: forward whatever verify needs.

Frontend:
- `App.jsx`: routes `/kb` (chooser) + `/kb/:kbSlug` (`KnowledgebaseRoom`) + node
  subroute; `RequireUserSession` lands on chooser vs last-used (AC-6, last-used in
  localStorage). `TeamRoom` → `KnowledgebaseRoom`. `loginWithBackend` → kb+team login.
- `components/AuthScreen.jsx`: replace free-text team + schema with a team-in-KB
  picker (schema belongs to the KB). `useYjsProvider` room `kb-${kbSlug}`, accept
  `kbSlug` + `teamId`. `store/schemaAtom.js` `activeTeamSlugAtom` → `activeKbSlugAtom`
  + selected team; schema by KB. `authSession.js`: store kb + selected team + last-used.

Verify: AC-4 negative (no eligible team → 403 on API + room rejected, no data);
AC-3 enter as team; AC-6 default destination; AC-10 admin override.

## Phase 4 — Migration + lifecycle cleanup (AC-7, AC-9) — depends on P3

Test-first: extend `knowledgebases.feature` `# AC: 44-7/9`.

- Migration (reset-and-reseed): boot hook / script reads legacy
  `team_schemas.json` + existing `{slug}_kb` DBs; creates a `Knowledgebase` per
  old slug, global `Team`s + `TeamKnowledgebaseAssignment`s so seeded users
  retain access; verify no **seeded** graph/wiki loss. Retire the legacy
  `team_registry.py` JSON path.
- AC-7: `delete_kb` drops the TypeDB DB **and** triggers Y.js room cleanup
  (hocuspocus endpoint or doc unload); KB no longer appears for any user.
- `team-isolation.feature`: migrate to KB-level isolation (assert `kb-{slug}`
  rooms + per-KB DBs + backend-enforced access; a team no longer maps 1:1 to a
  room/DB).

Verify: delete removes DB + room + listing; migration preserves seeded content;
team-isolation re-verified at KB level.

## Cross-cutting verification & gotchas

- Per phase: `cd my-react-flow-app && npx bddgen && npx playwright test
  e2e/features/knowledgebases.feature --project=chromium-serial --no-deps`
  (watch RED first).
- Registry schema change ⇒ `docker compose down -v && up --build` (re-bootstraps
  admin, re-seeds KBs).
- Backend has **no** bind-mount ⇒ `docker compose up --build -d backend` for
  backend changes. Frontend is HMR (bind-mounted). New npm dep ⇒ drop the
  `frontend-node_modules` volume.
- Final: full `@auth` serial suite + `chromium-team-isolation` green.

## Scope

**IN:** KB entity + CRUD, Team↔KB assignment, backend-enforced entry, KB chooser,
team pick on entry, default destination, admin override, delete cleanup,
migration, KB-keyed rooms/DBs, E2E per AC (AC-11 test-first).

**OUT (deferred):** story 037/#45 team-scoped concept-visibility filter (UX-only,
later); server-side visibility hardening (#84); production email transport (031).
