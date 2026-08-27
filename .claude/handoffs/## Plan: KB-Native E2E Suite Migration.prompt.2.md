# Handoff: finish the KB-native E2E suite migration

## Goal

Finish migrating the Playwright-BDD suite from the removed team-as-workspace model to account login plus an authorized knowledgebase context. Completion requires the full suite to generate and pass against Docker Compose.

## Repository state

- Current branch: `editing`
- Current commit: `d5f7933 feat: restructure KB authorization and management UI`
- `editing`, `origin/editing`, `UI-restructuring`, and `origin/UI-restructuring` point to `d5f7933`.
- The working tree was clean before this handoff was refreshed. Afterward, only this handoff file was modified.
- A safety backup still exists as `stash@{0}: UI-restructuring before fast-forward to editing 2026-08-27`. Keep it until final acceptance is complete.
- Commit `d5f7933` already includes the KB authorization and management implementation, the KB database safeguards, the current fixture migration, and the earlier `editing` changes for keyboard shortcuts and selection-box removal.

Always inspect `git status`, `git log -3`, and `git stash list` at the start. Treat this handoff as a status snapshot, not a substitute for the current files.

## Target architecture

- Browser routes: `/kb/:slug` and `/kb/:slug/node/:conceptUuid`.
- Collaboration documents: `kb-<slug>`.
- Account token: `kg.auth.userToken` in local storage.
- Active KB token: `kg.auth.token` in session storage.
- Active entry metadata: `kg.kb.currentEntry` in session storage.
- KBs own TypeDB graph databases and Y.js rooms.
- Teams provide membership and authorization context. Different teams may enter the same KB.
- Browser reads use authenticated `/knowledgebases/:slug/...` APIs.
- Hocuspocus persistence uses service-authenticated `/internal/knowledgebases/:slug/...` APIs.

## Verified progress

### Product and security work

The main implementation is committed in `d5f7933`:

- Canonical KB routing and `kb-*` collaboration rooms.
- KB-bound entry tokens with live membership, assignment, and admin-role revalidation.
- Service-authenticated internal graph, schema, wiki, and Hocuspocus control operations.
- Route-backed Teams, Knowledge bases, Users, and Account drawers.
- Session-expiry and invitation flows.
- Physical KB database deletion checks.
- Orphaned TypeDB database collision avoidance.

`knowledgebases.feature` last passed all 20 scenarios before the commit. The frontend production build, Python compilation, Hocuspocus syntax check, and `git diff --check` also passed.

### Shared test foundation

The core KB-native fixture work exists:

- `e2e/support/test-workspace.ts` provisions scenario-specific users, teams, KBs, assignments, account tokens, and KB tokens.
- `e2e/fixtures/graph-page.ts` uses `kbSlug`, `/kb/:slug`, token-preserving navigation, and fail-closed entry diagnostics.
- `e2e/fixtures/test.ts` exposes KB metadata and tokens through `UserSession` and supports shared or isolated logical KBs.
- `e2e/support/auth-helpers.ts` recognizes the current login, chooser, loading, error, and graph states.

### Feature files that currently generate independently

These 14 features generated successfully in the last audit:

- `back-navigation`
- `connectable-node-handles`
- `entity-editing`
- `graph-rendering`
- `keyboard-shortcuts`
- `knowledgebases`
- `layout-controls`
- `node-deletion`
- `node-dragging`
- `password-reset-ui`
- `selection-model`
- `wiki-floating-toolbar`
- `wiki-formatting-shortcuts`
- `wiki-link-uuid`

Fifteen graph/wiki features already use the KB-native background phrase `I am authenticated and authorized for a unique music knowledgebase`. Generation alone is not proof that each feature passes.

## Current blocker

The whole suite does not generate.

Last measured baseline:

- 35 feature files
- 229 scenarios
- 21 feature files fail independent BDD generation
- Global `npx bddgen` reports 112 missing step definitions
- Independent per-feature runs total 131 missing usages and 99 distinct generated snippet signatures
- `npx bddgen` exits 1

Because generation fails, `npm run test:e2e`, the smoke command, and a trustworthy full `playwright test --list` are blocked.

Undefined step usages by feature at the last audit:

| Feature | Missing usages |
| --- | ---: |
| `knowledgebase-isolation` | 19 |
| `presence` | 13 |
| `graph-api` | 12 |
| `schema-migrations` | 12 |
| `relation-role-inheritance` | 10 |
| `admin-users` | 9 |
| `graph-typedb-storage` | 9 |
| `graph-persistence` | 8 |
| `teams-ui` | 7 |
| `user-authentication` | 6 |
| `collaboration` | 4 |
| `email` | 4 |
| `wiki-broken-links` | 4 |
| `wiki-external-link` | 3 |
| `authentication` | 2 |
| `kb-chooser-landing` | 2 |
| `teams` | 2 |
| `wiki-unmentioned` | 2 |
| `selection-model-collaboration` | 1 |
| `wiki-collaboration` | 1 |
| `wiki-link-autocomplete` | 1 |

Recount before editing. Step phrases are global, and one implementation can resolve usages in several features.

## Remaining legacy code

The fixture foundation is KB-native, but active step code still contains team-workspace assumptions. The last audit found legacy references in:

- `e2e/features/authentication.feature`
- `e2e/steps/authentication.steps.ts`
- `e2e/steps/graph-backend.steps.ts`
- `e2e/steps/kb-chooser-landing.steps.ts`
- `e2e/steps/presence.steps.ts`
- `e2e/steps/relation-role-inheritance.steps.ts`
- `e2e/steps/schema-migrations.steps.ts`
- `e2e/steps/team-isolation.steps.ts`
- `e2e/steps/teams-ui.steps.ts`
- `e2e/support/api-helpers.ts`

Remove or rewrite unintended uses of:

- `/team/:slug`
- `team-*` document names
- `teamSlug` as the workspace identifier
- `/teams/:slug/graph`, `/concepts`, and `/arrows`
- `auth-team-input`, `team-name-input`, and `team-join-button`
- Stage-2 login language

Keep legacy terms only in explicit migration or rejection scenarios.

## Work order

### 1. Restore global generation

Implement current feature phrases rather than adding temporary stubs. Start with the auth/management lane because its missing phrases are mostly direct UI and API steps:

- `admin-users`
- `authentication`
- `user-authentication`
- `teams`
- `teams-ui`
- `kb-chooser-landing`
- `email`

After each feature or small group:

1. Generate only that feature with `E2E_FEATURES=e2e/features/<name>.feature npx bddgen`.
2. Run its intended project.
3. Run global `npx bddgen` and recount undefined phrases.

Completion criterion: all auth/management features generate and their focused runs pass.

### 2. Finish collaboration and KB isolation

Replace `team-isolation.steps.ts` with KB-oriented steps. Rename the file when its legacy implementation is gone.

Cover:

- Distinct real accounts in one shared KB.
- Different KBs using separate rooms and databases.
- The same KB entered through different teams sharing one graph.
- Exact `/kb/*` routes and `kb-*` rooms.
- Grouped KB/team switching.
- Presence before KB entry, reconnect behavior, and separate KB/team labels.
- Stable negative assertions after synchronization.

Completion criterion: `collaboration`, `presence`, `selection-model-collaboration`, `wiki-collaboration`, and `knowledgebase-isolation` generate and pass in serial or dedicated projects.

### 3. Finish backend persistence and schema tests

Replace team-oriented helpers with explicit boundaries:

- User-authorized KB reads.
- Service-authenticated internal KB reads and writes.
- Hocuspocus flushes for `kb-*` documents.

Update:

- `e2e/support/api-helpers.ts`
- `e2e/steps/graph-backend.steps.ts`
- `e2e/steps/schema-migrations.steps.ts`
- `e2e/steps/relation-role-inheritance.steps.ts`

Make assertions inspect the response produced by the preceding action. Do not issue a second request in a Then step and accidentally test different state.

The guarded database-existence endpoint and deletion proof are already implemented. Preserve them.

Completion criterion: `graph-api`, `graph-persistence`, `graph-typedb-storage`, `schema-migrations`, and `relation-role-inheritance` generate and pass in `chromium-serial`.

### 4. Finish wiki fidelity

Resolve the remaining undefined phrases in broken links, external links, autocomplete, collaboration, and unmentioned relations.

Use UI actions when the scenario says the user edits, creates, renames, or deletes through the UI. Use direct Y.js or API mutations only when the step names document, transport, schema, or setup behavior. Make negative assertions wait for the editor or provider before observing absence.

Completion criterion: all single-client wiki features pass together, and `wiki-collaboration` passes in serial mode.

### 5. Clean project routing and documentation

Update `playwright.config.ts` and `e2e/README.md` from `@team-isolation` and `chromium-team-isolation` to KB-oriented names. The source feature is already `knowledgebase-isolation.feature`, but the project config and README are stale.

Update smoke documentation and commands. Smoke may include default, serial, and dedicated isolation projects.

Completion criterion: project names, tags, README commands, and source feature names agree.

### 6. Final audit and acceptance

Run these gates in order:

1. `npx bddgen`
2. `npx playwright test --list`
3. Grep active sources for unintended `/team/`, `team-*`, public team graph APIs, deleted auth selectors, Stage-2 language, and obsolete phase tags.
4. Default single-client graph/navigation bundle.
5. Single-client wiki bundle.
6. Serial collaboration/presence bundle.
7. Dedicated KB-isolation project.
8. Serial backend/persistence/schema bundle.
9. Serial auth/admin/team/KB/email bundle.
10. `npm run test:e2e:smoke`
11. `npm run test:e2e`
12. Frontend build, changed-file lint, backend checks, Hocuspocus syntax check, and `git diff --check`.

Completion requires `npm run test:e2e` to exit 0. Record exact scenario counts and commands in `plans/login-management-ui-implementation.md`.

## Working rules

- Follow `AGENTS.md` and `my-react-flow-app/CLAUDE.md`.
- Edit source feature and step files. Regenerate `e2e/.features-gen/**`.
- Work in small vertical slices. One revised contract, one implementation, one focused pass.
- Search globally before adding a step phrase. `playwright-bdd` registers phrases across the suite.
- Preserve the current product behavior unless a corrected BDD scenario proves a product defect.
- Capture URL, shell state, room name, provider state, browser errors, backend logs, and Hocuspocus logs before changing code for a failure.
- Prefer observable readiness and `expect.poll` over fixed sleeps.
- Keep tokens and service credentials out of logs.
- Keep `dogfood-output/` and `.claude/handoffs/` out of product commits unless explicitly requested.

## Out of scope

- HttpOnly-cookie account sessions. Tracked by user story 032.
- Production email transport.
- New application roles.
- General graph or wiki feature work.
- Unrelated lint cleanup.
