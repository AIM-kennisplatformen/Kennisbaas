# Plan — KB-native live collaboration (follow-up to #44)

> Follow-up to **issue #44 / story 036** (Knowledgebases and Team Assignment).
> #44 delivered the *authorization* half of the "team == DB/room → Knowledgebase"
> inversion (KB registry, Team↔KB assignment, backend-enforced entry, migration,
> delete cleanup) — all green. This plan covers the deferred *live-collaboration
> plumbing* half: renaming the Y.js rooms to be KB-keyed and rewiring the
> frontend + Hocuspocus persistence accordingly.
>
> **None of this is required by a #44 acceptance criterion.** It is a cohesive
> infrastructure work item best done as one story. Test-first per the MANDATORY
> Iron Rule in `my-react-flow-app/CLAUDE.md`.

## Why this is a separate story

Every existing auth/KB issue is about *authorization and visibility semantics*:
- #44 — KB container + team assignment + backend-enforced entry (DONE).
- #45 / #84 — team-scoped *concept visibility* inside a KB (Schema-Stijn; UX filter
  + its server-side hardening). Different concern (which cells a team sees), not
  the room/DB transport layer.

The Y.js/Hocuspocus room transport is uncovered by any issue. This story fills
that gap.

## Current state (post-#44)

- **Rooms are still `team-{slug}`.** Frontend `useYjsProvider.js` builds
  `roomName = \`team-${teamSlug}\``; Hocuspocus derives the persistence key via
  `getTeamSlug(documentName)` (strips `team-`) and posts to the **unauthenticated**
  `/teams/{slug}/graph` (+ wiki) endpoints.
- **KB entry hops through the legacy room.** `KnowledgebaseEntryPage` records the
  last-used KB (AC-6) then navigates to `/team/{kbSlug}`. This works *only* because
  a KB slug and a team slug produce the **same** backing DB name (`{slug}_kb`), so
  the proven `team-{slug}` room path already serves the KB's data.
- **Already in place for the rename** (built ahead in #44):
  - `/auth/verify` is **KB-aware**: for a `kb-<slug>` document name it decodes the
    KB room token and re-checks membership→assignment.
  - Hocuspocus `POST /unload/<doc>` (evicts a room) exists; `delete_kb` already
    calls `/unload/kb-{slug}` and `/unload/team-{slug}` best-effort.
  - `hocuspocus_control_url` backend setting exists.

## Scope

### 1. Hocuspocus: `team-` → `kb-` rooms + KB persistence path
- `hocuspocus-server/src/extensions/typedb-sync.js`:
  - `getTeamSlug` → prefix-agnostic room-slug parse (accept both `kb-` and
    legacy `team-`).
  - `buildGraphUrl` + the two wiki URL builders (single ~L206, bulk ~L369): route
    KB rooms to the KB persistence path instead of `/teams/{slug}/...`.
- `hocuspocus-server/src/index.js`: update the inline `docName.replace(/^team-/, '')`
  derivations in `/flush` and `/reload-from-backend`, plus `onLoadDocument`/`SEED_FILES`
  seeding, to be prefix-agnostic.
- **New server-to-server KB persistence endpoint** on the backend. Hocuspocus
  persists without a user token, but `get_kb_db` is now *authenticated*. Add an
  internal path — e.g. `POST/GET /internal/knowledgebases/{slug}/graph` (+ wiki
  single/bulk) — guarded by a shared secret (new setting), NOT a user token.
  Mirrors the existing team persistence handlers in `graph_v2.py`.

### 2. Frontend: KB room wiring
- `hooks/useYjsProvider.js`: accept `kbSlug` (+ entering `teamId`); build
  `roomName = \`kb-${kbSlug}\``; present the **KB room token** from `/auth/kb-login`
  instead of the legacy team token.
- `store/schemaAtom.js`: `activeTeamSlugAtom` → `activeKbSlugAtom`; schema fetch by KB.
- New `KnowledgebaseRoom` component (mirror `TeamRoom`) mounted at `/kb/:kbSlug` so
  the graph opens the `kb-` room directly instead of hopping through `/team/:slug`.
  Update `KnowledgebaseEntryPage.onEntered` to navigate to `/kb/{kbSlug}`.
- Retire the legacy free-text `AuthScreen` team+schema entry for the primary flow
  (the team-in-KB picker `KnowledgebaseEntry` replaces it).

### 3. Test: migrate `team-isolation.feature` to KB-level
- `my-react-flow-app/e2e/features/team-isolation.feature` currently asserts
  `team-{slug}` room names + per-team DBs + cross-team invisibility, and **still
  passes** (the KB model inherits the identical per-DB/per-room isolation). Migrate
  it to assert `kb-{slug}` rooms, drive entry via `/auth/kb-login`, and **add a
  backend-enforced negative**: a user with no assigned team is rejected at the room
  layer (not just hidden) — strengthening what today's UI-only test can prove.

## Acceptance criteria (test-first, BDD-E2E)

- **AC-1** A KB room opens as `kb-{kbSlug}` (frontend + Hocuspocus agree).
- **AC-2** Graph/wiki edits in a KB room persist to that KB's `{slug}_kb` DB via
  the server-to-server KB persistence path (no reliance on `/teams/{slug}`).
- **AC-3** Entering a KB navigates to `/kb/{kbSlug}` and loads that KB's graph.
- **AC-4** A user with no eligible team is rejected at the Hocuspocus room layer
  (WS `onAuthenticate` denial), verified server-side.
- **AC-5** `team-isolation.feature` re-expressed at KB level stays green, incl. the
  new backend-enforced negative.
- **AC-6** No graph/wiki data loss for existing KBs across the room rename
  (same DB naming; verified by seeded-content round-trip).

## Risks / sequencing

- The room name must change on **both** ends simultaneously, or live documents
  desync/corrupt — do the Hocuspocus + frontend rename in one change.
- Touches the collaboration hot path, which has documented flakes (collaboration/
  presence). Verify with clean `docker compose down -v && up --build` + isolated
  `--project=chromium-team-isolation` runs.
- The Lexical/Y.js Collab-V2 version lockstep between `my-react-flow-app` and
  `hocuspocus-server` is unaffected (no Lexical bump), but confirm no serializer
  change sneaks in.

## Dependencies

- **Depends on #44** being merged (this branch: `auth-users-bases-admin-teams`).
- Epic: **Admin & Authentication (#38)**.
- Independent of #45 / #84 (Schema-Stijn concept visibility).
