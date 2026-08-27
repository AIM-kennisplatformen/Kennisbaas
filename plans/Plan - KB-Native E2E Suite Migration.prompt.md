## Plan: KB-Native E2E Suite Migration

Migrate the entire Playwright-BDD suite from the removed team-as-workspace model to the current account → authorized knowledgebase context model, then correct scenarios and step definitions whose implementation does not prove what its wording promises. The implementation should preserve production behavior except for one guarded E2E-only database-existence inspection endpoint. Work is divided into independently verifiable phases and designed for execution by multiple sub-agents with exclusive file ownership.

**Current failure and target architecture**

- The current full-suite failure begins in `GraphPage.goto()`: it navigates to `/team/:slug`, lands on the KB chooser, and waits forever for `.react-flow`.
- Canonical browser routes are `/kb/:slug` and `/kb/:slug/node/:conceptUuid`; Hocuspocus documents are `kb-<slug>`.
- Account identity uses `kg.auth.userToken` in local storage. KB entry uses the token from `POST /auth/kb-login` in `kg.auth.token` in session storage plus `kg.kb.currentEntry`.
- KBs own TypeDB graph databases and Y.js rooms. Teams are membership/authorization contexts and may share a KB.
- Browser graph reads use the user-authorized `/knowledgebases/:slug/...` boundary. Hocuspocus persistence uses service-authenticated `/internal/knowledgebases/:slug/...` endpoints.

**Execution model for a new session**

- Start by reading `AGENTS.md`, `my-react-flow-app/CLAUDE.md`, the prior handoff, this plan, and the current working-tree diff. Never reset, checkout, or discard the large uncommitted tree.
- Use one coordinating agent for shared fixtures, generated-test regeneration, and final integration. Use sub-agents only after file ownership is assigned; playwright-bdd step phrases are global, so sub-agents must search for an existing phrase before adding one.
- Do not edit `e2e/.features-gen/**`; regenerate it with `npx bddgen` after feature or step changes.
- Follow BDD-first for changed behavior: update the Gherkin contract first, run `bddgen`, demonstrate the relevant old step/scenario fails or is undefined, then implement the step/helper migration. Existing red failures satisfy RED only when they exercise the intended revised contract.
- Each sub-agent reports changed files, exact tests run, results, and unresolved risks. The coordinator reviews all changes before proceeding to a dependent phase.

**Steps**

### Phase 0 — Baseline, inventory, and ownership map

1. Capture the exact working-tree baseline without modifying it: list changed/untracked files, run `git diff --check`, and record current generated scenario count with `npx bddgen` plus `npx playwright test --list`.
2. Reconfirm the current first failure using only the first back-navigation scenario. Preserve its screenshot/error context as evidence that the chooser, not React Flow, is displayed.
3. Search non-generated `e2e/**` for every legacy contract: `/team/`, `team-`, `/teams/{slug}/graph`, deleted `auth-screen`/team-entry selectors, Stage-2 wording, `teamSlug`, and stale phase tags. Produce a checklist mapped to owner files before dispatching sub-agents.
4. Assign exclusive work lanes:
  - Coordinator: `fixtures/**`, `support/auth-helpers.ts`, shared workspace factory, global fixture types, and final integration.
  - Graph/navigation agent: back-navigation, graph rendering/editing, dragging, selection, deletion, handles, layout.
  - Collaboration agent: collaboration, presence, selection collaboration, wiki collaboration, and the rewritten isolation feature.
  - Backend/persistence agent: API helpers, graph API/persistence/TypeDB/schema/role-inheritance features and steps, plus the guarded backend endpoint.
  - Auth/management agent: account auth, admin users, KB chooser/management, teams UI/API, email/reset scenarios.
  - Wiki agent: single-client wiki feature/step files and direct-mutation fidelity fixes.
5. Verification gate: no production or test source changed; `bddgen` still succeeds; the baseline failure is documented; every legacy match has an assigned phase/owner.

### Phase 1 — Rewrite the executable specification

*Depends on Phase 0. Feature files may be split among sub-agents in parallel because ownership is disjoint; the coordinator resolves global wording before step implementation.*

1. Rename `e2e/features/team-isolation.feature` to `e2e/features/knowledgebase-isolation.feature` and replace the team-as-container rules with KB-native rules:
  - canonical KB URL connects to `kb-<slug>`;
  - different KBs have isolated Y.js state and backing TypeDB databases;
  - users entering the same KB through different assigned teams share one graph;
  - two users in the same KB synchronize;
  - grouped switcher changes KB/team context;
  - KB and team labels are distinct in the identity panel;
  - hyphenated KB slugs work;
  - graph CRUD remains functional in a KB.
2. Update every graph/wiki background so “I am on the knowledge graph” means an authenticated, authorized, uniquely isolated music KB—not legacy team onboarding. Keep the high-level phrase reusable; change only scenarios where the old team terminology is part of the promised behavior.
3. Convert route wording in `back-navigation.feature`: “team root” becomes “knowledgebase root,” and all expected paths are KB-native. Strengthen the final Back scenario to assert the expected route/central node as well as retained edits.
4. Rewrite API/persistence/schema/role scenarios around KB resources and explicitly distinguish:
  - user-authorized KB reads;
  - service-authenticated internal persistence writes;
  - Hocuspocus flush of a `kb-*` document.
5. Rewrite the pre-collaboration presence scenario to assert: signed-in account on the KB chooser, no KB entered, no provider/Y.Doc started, and no presence avatars. Update “team panel” wording to the integrated identity panel with separate KB/team labels.
6. Update teams/admin management wording from standalone screens to route-backed drawers where that is the behavior under test. Compatibility redirects `/teams`, `/admin`, and `/knowledgebases` may still be exercised, but scenarios must assert their canonical `panel=` result.
7. Apply scenario-accuracy changes:
  - legacy `/team/music` rejection must assert exact root/chooser state and absence of a provider, not `URL contains "/"`;
  - grouped switcher must assert expected team group and KB option, not merely popover visibility;
  - “seeded data appears in UI” must assert rendered representative nodes or be renamed to Y.js hydration;
  - unknown-email “no enumeration” must compare public response semantics as well as no email;
  - session persistence must prove `/auth/me` or protected navigation still accepts the token;
  - remove “when supported” from the remote selection scenario because its assertion is unconditional;
  - rename setup-oriented direct mutations so they do not claim user UI actions.
8. Retain the user-selected broadened `@smoke` definition: smoke means a representative critical-path subset and may include serial/project-scoped scenarios. Update documentation later rather than removing `@smoke` from serial scenarios.
9. Remove obsolete `@phase5`, `@phase6`, and `@phase7` tags.
10. Verification gate: `npx bddgen` succeeds with no duplicate/undefined steps after temporary stubs are accounted for; `npx playwright test --list` includes the renamed isolation feature and no generated reference to the deleted filename; grep finds no legacy route/room/API wording except explicit rejection/migration scenarios.

### Phase 2 — Build the KB-native fixture and workspace factory

*Depends on Phase 1. This is the blocking foundation; keep it under one owner.*

1. Add a test workspace factory under `e2e/support/` that provisions unique resources through current APIs without resetting the registry:
  - unique real user accounts for named collaborators;
  - one or more teams and membership records when team context matters;
  - unique music-schema KBs;
  - team↔KB assignments;
  - account tokens from `/auth/login` and KB entry tokens from `/auth/kb-login`;
  - explicit admin-context entry only for single-user scenarios that do not test team identity or membership.
2. Make logical workspace names scenario-scoped. Reusing the same logical KB key in a test returns the same physical KB; different logical keys create distinct KBs. Reusing a user name returns that user’s session. Use UUID-suffixed emails/names/slugs to survive interrupted prior runs.
3. Centralize browser storage installation matching `src/utils/authSession.js`: set `kg.auth.userToken`, `kg.auth.token`, `kg.kb.lastSlug`, and `kg.kb.currentEntry` before navigating to `/kb/:slug`.
4. Refactor `GraphPage`:
  - replace `teamSlug` with `kbSlug` and explicit workspace metadata;
  - make `goto()` provision/enter the standard isolated KB;
  - remove deleted display-name/team/schema form logic;
  - make reload/deep-link helpers preserve the current KB token rather than reauthenticate through a deleted screen;
  - keep existing React Flow interaction methods unchanged unless required by the migration.
5. Refactor `UserSession` and `createUserSession` in `fixtures/test.ts`:
  - provision distinct account identities for Alice/Bob/etc.;
  - accept a logical KB key and optional logical team key;
  - place users in the same physical KB for collaboration and in different KBs for isolation;
  - expose `kbSlug`, `kbId`, `teamId`, `teamName`, and tokens instead of ambiguous `teamSlug`.
6. Update `support/auth-helpers.ts` settling selectors to current states: login, KB chooser, collaboration loading/error state, and React Flow. Remove Stage-2/team-entry comments and branches.
7. Add best-effort fixture cleanup only after pages/providers are closed: delete created KBs and optional disposable teams/users where safe. Cleanup must not mask test failures and must tolerate resources already removed by a scenario. Unique naming remains the fallback for interrupted runs.
8. Add fail-closed diagnostics when graph entry fails: include current URL, visible shell state, KB slug, token-presence booleans, and collaboration startup state—never token values.
9. Verification gate:
  - run `entity-editing.feature` and `graph-rendering.feature` in the default project;
  - run one two-user scenario from `collaboration.feature` in `chromium-serial --no-deps`;
  - assert URLs are `/kb/...`, providers are `kb-*`, Alice/Bob awareness identities are distinct, and no deleted selector is referenced by fixture/support code.

### Phase 3 — Migrate single-client graph, navigation, and layout tests

*Depends on Phase 2. Can run in parallel with Phases 4 and 5 after the shared fixture is stable; graph/navigation agent owns all files in this phase.*

1. Update `back-navigation.steps.ts` path builders and terminology to `/kb/:slug`; remove swallowed `goBack`/`goForward` failures. Make focus Whens perform actions/readiness only and leave route/CCN assertions to Then steps.
2. Strengthen navigation assertions:
  - exact KB root and node paths;
  - Back/Forward returns the expected CCN;
  - invalid deep links return to the KB root without any defined application error surface;
  - legacy route rejection remains separate from canonical back-navigation.
3. Make “no application error” precise: either rename it to the exact collaboration error it checks or inspect captured page errors, significant console errors, collaboration/session-expiry error UI, and React Flow visibility.
4. Update node deletion reload behavior to reuse the KB session. Preserve the existing confirmation, opt-out, re-enable, Y.js deletion, and refresh assertions.
5. Fix handle fidelity:
  - cardinal handle steps assert computed visibility and actual top/right/bottom/left geometry relative to the node;
  - style assertion remains targeted to size, shape, and nontransparent color;
  - collaborative handle setup uses a shared KB rather than a team room.
6. Keep graph-selection and drag behaviors but rename any remaining team fields and ensure all scenario state is fixture/test scoped rather than module-global where parallel execution could leak.
7. Migrate layout setup to a newly seeded KB. Assert the cleanup control is available in an entered workspace and that initial fCoSE completes for that KB.
8. Verification gate: individually run `back-navigation`, `graph-rendering`, `entity-editing`, `node-dragging`, `node-deletion`, `selection-model`, `connectable-node-handles`, and `layout-controls`; then run them together in the default project. No scenario may reach the chooser unless it explicitly tests the chooser.

### Phase 4 — Migrate multi-user collaboration, presence, and isolation

*Depends on Phase 2. Parallel with Phases 3 and 5; collaboration agent owns these files.*

1. Convert `collaboration.feature` and steps to distinct real accounts in one shared KB. For steps worded as user edits, use real UI controls (select node, edit the appropriate detail field, commit/blur). Retain direct Y.js mutations only where the step explicitly says it writes/sets a shared-document field.
2. Ensure sync timing assertions measure propagation after both providers are connected and after the source mutation is committed. Do not inflate a promised two/three/five-second propagation bound with hidden slack.
3. Replace fixed sleeps for disconnect/reconnect with observable provider/awareness state transitions where possible. Verify the reconnecting account receives missed changes.
4. Migrate `selection-model-collaboration.feature` and collaborative handle scenarios to a shared KB. Preserve local-only selection and synchronized batch mutation assertions.
5. Migrate `wiki-collaboration.feature` to shared-KB sessions with distinct accounts. Make negative isolation assertions stable over an observation window after source sync, so absence cannot pass before a delayed incorrect update.
6. Migrate `presence.feature`:
  - real account names drive awareness names;
  - same logical KB shares presence;
  - reconnect recreates entry into the same KB;
  - top-right layout assertion targets `identity-panel`, `identity-kb-name`, `identity-team-name`, and `presence-bar`;
  - pre-entry chooser scenario proves no provider/Y.Doc exists;
  - graph-creation regression drives the real UI creation command, or is explicitly renamed to a transport mutation if UI creation is outside that scenario’s purpose.
7. Implement the renamed `knowledgebase-isolation.feature`:
  - different KB state never crosses;
  - same KB entered via different assigned teams does synchronize;
  - backend reads show separate KB data;
  - exact `kb-*` rooms and `/kb/*` routes are asserted;
  - grouped switching asserts the selected KB and team context.
8. Update project routing/tag references from `@team-isolation` to a KB-oriented execution tag such as `@knowledgebase-isolation`, including `playwright.config.ts` and `e2e/README.md`. Keep it in its own single-worker project.
9. Verification gate: run `collaboration`, `selection-model-collaboration`, `wiki-collaboration`, and `presence` under `chromium-serial --no-deps`; run `knowledgebase-isolation.feature` under its dedicated project. Confirm distinct users, same-KB convergence, different-KB isolation, and no `team-*` room names.

### Phase 5 — Migrate backend API, persistence, schema, and TypeDB tests

*Depends on Phase 2. Parallel with Phases 3 and 4; backend/persistence agent owns these files and the guarded endpoint.*

1. Replace `support/api-helpers.ts` team helpers with explicitly named boundaries:
  - user-authorized KB graph/schema/wiki reads that require a user bearer token;
  - service-authenticated internal KB graph reads/writes that require the Hocuspocus service bearer token;
  - no helper may silently choose an internal endpoint or omit required authorization.
2. Resolve the service token from the test environment with the same local-only fallback configured for Compose; never log it. Keep production/demo configuration unchanged.
3. Update Hocuspocus flush/mutate helpers to `kb-${kbSlug}` and KB terminology. Positive persistence waits must fail closed on non-200 responses.
4. Rewrite `graph-api.feature` implementation:
  - health and public schema catalog remain as applicable;
  - authorized KB graph read validates concepts/arrows shape;
  - internal full-graph upsert appends a concept and verifies it through the authorized KB read;
  - preserve a negative unauthenticated read assertion.
5. Migrate `graph-persistence` and `graph-typedb-storage` to KB setup. Drive promised user edits through UI; use explicit document mutations only for transport-level setup. Assert representative rendered nodes when the scenario says UI.
6. Migrate role-inheritance tests by reading the existing full graph, appending two concepts and an arrow, posting through the internal full-graph endpoint, then reading through the authorized KB endpoint. Capture the exact GET response named in the scenario and assert it rather than issuing an unrelated second GET in Then steps.
7. Migrate schema-migration scenarios similarly. Store the response from the preceding GET and assert that object. Keep direct Y.js field-set steps because their wording explicitly targets Y.js synchronization.
8. Add a guarded E2E-only DB existence capability:
  - add `TypeDBService.database_exists(db_name)` (or equivalent non-mutating helper);
  - add a knowledgebase test-inspection route guarded by `Settings.allow_test_reset`, returning 404 when disabled and only an existence boolean when enabled;
  - assert database existence before KB deletion and nonexistence after deletion, rather than treating a registry-derived graph 404 as proof;
  - add a backend-level test that the route is unavailable when the guard is off if the repository has an appropriate backend test layer; otherwise cover guard behavior through E2E configuration.
9. Update stale backend comments that still claim KB writes use legacy unauthenticated team endpoints, but avoid unrelated production refactors.
10. Verification gate: run `graph-api`, `graph-persistence`, `graph-typedb-storage`, `schema-migrations`, and `relation-role-inheritance` in `chromium-serial --no-deps`; run the KB deletion lifecycle scenario; grep confirms no public `/teams/:slug/graph`, `/teams/:slug/concepts`, or `/teams/:slug/arrows` calls remain.

### Phase 6 — Correct single-client wiki fidelity

*Depends on Phases 2 and 3. Can run in parallel with Phase 7; wiki agent owns these files.*

1. Keep editor-formatting/link interactions UI-driven. Change generic external-link caret placement to target the link created in the scenario by recorded href/text rather than the first `<a>`.
2. For broken-link scenarios, use the real graph deletion/edge deletion command where the wording says the user deletes from the graph. If a direct Y.js mutation is intentionally retained as setup, move it to a Given and rename it to “the shared graph document no longer contains …”.
3. For UUID link rename scenarios, use the real inline/detail rename interaction because the scenario promises a concept rename action; continue verifying target UUID continuity.
4. For unmentioned relations, treat direct Y.js creation as setup rather than the behavior under test: use a Given such as “an unmentioned relation exists…” and keep insertion/navigation behavior UI-driven.
5. Fix `I note the current entity and edge counts` to actually record both counts and assert both expected increments, or rename it and all usages to entity count only. Recommended implementation: record both because “Create new” promises a concept and relation.
6. Ensure wiki negative assertions are fail-closed: editor/panel must be ready before absence is checked, and remote absence uses a bounded stability window.
7. Verification gate: run all single-client wiki features together: formatting shortcuts, floating toolbar, autocomplete, UUID links, external links, broken links, and unmentioned relations. Confirm no scenario action that says “rename/delete/create through the graph” mutates `window.ydoc` directly.

### Phase 7 — Correct auth, admin, teams, chooser, and email fidelity

*Depends on Phase 1; mostly independent of graph fixture, so it can run parallel with Phase 6 after shared wording is settled. Auth/management agent owns these files.*

1. Delete or replace obsolete functions in `authentication.steps.ts`: team-entry form navigation/submission, `/auth/team-login` interception, remembered display-name/team-slug claims, legacy JWT claims, form prefill, and normalized `/team` paths. Retain current account login/storage helpers and identity-menu assertions in a clearly named shared auth module.
2. Preserve explicit legacy rejection coverage only in `authentication.feature`/`knowledgebases.feature`, with exact outcomes.
3. Fix admin selected-user restoration by recording the selected user per scenario and asserting the same user after reload. Tighten non-admin denial to the intended canonical root/drawer state, not any URL lacking `/admin`.
4. Fix teams UI ownership by locating the “You” member row/container and asserting “Owner” inside that same row.
5. Make API membership-list scenarios capture and assert the exact response returned to the acting user rather than refetching through the bootstrap admin.
6. Update management scenarios to assert canonical query state (`panel=teams|users|knowledgebases|account`), drawer visibility, selected-record query parameters where relevant, and preservation of the underlying workspace for in-KB drawers.
7. Strengthen KB chooser/grouping tests with actual `kb-team-group-*` and `kb-team-option-*` assertions. Keep schema selection absent until create mode.
8. Strengthen session persistence with an accepted `/auth/me` call or protected-screen navigation after reload.
9. Resolve the “locked-out reset flow” duplication: rename the direct-token API scenario to describe backend reset-token redemption, while `email.feature` and `password-reset-ui.feature` remain the verified-channel/UI coverage. Do not claim email verification when reading a test-only token directly.
10. Strengthen unknown-email no-enumeration coverage by comparing status and public response body with a known-account reset request, then polling MailPit for a stable no-delivery interval comparable to normal delivery timeout.
11. Where “user changes their password” is intended as user-facing account management, drive the Account drawer form; retain direct API password-change coverage only under explicit API wording.
12. Verification gate: run `authentication`, `user-authentication`, `admin-users`, `teams`, `teams-ui`, `knowledgebases`, `kb-chooser-landing`, `email`, and `password-reset-ui` in `chromium-serial --no-deps`. Confirm selected-record reload, exact ownership row, exact legacy-route rejection, and no obsolete auth selector in active steps.

### Phase 8 — Global assertion hygiene, state isolation, and dead-code removal

*Depends on Phases 3–7. Coordinator integrates; sub-agents may audit disjoint lanes but only the coordinator edits shared files.*

1. Audit every step phrase against its body and classify it as UI action, API action, direct document setup, or assertion. Enforce the chosen hybrid rule:
  - real UI when wording promises user-visible behavior;
  - direct API/Y.js only when wording explicitly says API/document/transport or when expressed as setup.
2. Remove assertions hidden inside When steps except readiness/precondition checks required to complete the action. Move observable outcome checks to Then steps.
3. Replace permissive negative assertions with fail-closed prerequisites: relevant screen/provider/editor must first be present and settled before asserting absence.
4. Replace module-global mutable state with fixture-keyed `WeakMap` or scenario fixture state wherever concurrent/retried scenarios could leak. Pay special attention to collaboration UUID/position maps, handle state, email token state, and KB/admin selection state.
5. Remove obsolete step functions and imports made unused by the migration. Search generated bindings before deletion to ensure no scenario still uses a phrase.
6. Remove stale comments/docs referring to Stage 2, team rooms, public team graph APIs, or team-owned databases except historical migration/rejection context.
7. Verification gate: `npx bddgen`, changed-file ESLint, and `npx playwright test --list` all pass; grep has zero unintended legacy matches; no duplicate step definitions; no generated files are manually changed.

### Phase 9 — Tags, project routing, documentation, and smoke behavior

*Depends on Phase 8.*

1. Update `playwright.config.ts` project routing for the renamed KB-isolation tag/project and retain single-worker sequencing for shared infrastructure.
2. Broaden the documented smoke contract per user decision:
  - `@smoke` is a representative high-value subset, not necessarily non-serial;
  - the smoke command may invoke default, serial, and dedicated isolation projects and may therefore bring up shared infrastructure;
  - document expected runtime and project dependencies;
  - retain `@critical`, `@serial`, and `@multi-user` as orthogonal tags.
3. Update `e2e/README.md` endpoint tables, examples, terminology, project commands, fixture behavior, auth/token layers, and remove the obsolete known flake about the deleted auth form.
4. Update `AGENTS.md` only if command examples or test gotchas changed; keep it concise and link to `e2e/README.md` for details.
5. Update `plans/login-management-ui-implementation.md` verification notes only after the suite results are known.
6. Verification gate: `npm run test:e2e:smoke` selects the intended cross-project subset and exits successfully; README commands match actual project names and routes.

### Phase 10 — Layered acceptance and final full-suite proof

*Depends on all previous phases. Run sequentially; do not modify production code until failure evidence is classified.*

1. Bring the stack up once and verify health for TypeDB, backend, Hocuspocus, and frontend. If dependencies changed, apply the documented `frontend-node-modules` volume reset; otherwise do not wipe volumes unnecessarily.
2. Regenerate once with `npx bddgen`.
3. Run acceptance layers in order:
  - default single-client graph/navigation/layout bundle;
  - default single-client wiki bundle;
  - serial multi-user collaboration/presence bundle;
  - dedicated KB-isolation project;
  - serial backend/persistence/schema/role bundle;
  - serial auth/admin/team/KB/email bundle;
  - smoke command;
  - full `npm run test:e2e`.
4. For any failure, collect screenshot, error context, browser/page errors, backend logs, Hocuspocus logs, current URL, provider room, and relevant registry/KB identity before editing. Distinguish product defects, migrated-test defects, and infrastructure/reset races.
5. Apply the repository’s four-strike debugging rule per genuine behavior failure. Do not hide failures with larger arbitrary sleeps, permissive catch blocks, broad selectors, or weakened assertions.
6. Run final static checks: `git diff --check`, production build, changed-file ESLint, and backend diagnostics/tests for the guarded DB-inspection addition.
7. Update the implementation plan’s verification record with exact command results and scenario counts. Completion requires the final full-suite command to exit 0; otherwise document exact remaining failures and do not claim success.

**Relevant files**

- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/e2e/fixtures/graph-page.ts` — replace legacy team navigation/authentication with KB workspace metadata and token-preserving navigation.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/e2e/fixtures/test.ts` — redesign `UserSession` and `createUserSession` for distinct accounts and shared/different KB contexts.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/e2e/support/auth-helpers.ts` — current shell settling and account authentication only.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/e2e/support/api-helpers.ts` — explicit authorized KB and internal service API helpers.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/e2e/support/seed-data.ts` — retain music seed facts; use them in UI and persistence assertions.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/e2e/steps/common.steps.ts` — standard KB-native graph entry/readiness contract.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/e2e/steps/back-navigation.steps.ts` — canonical KB paths and honest action/assertion separation.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/e2e/steps/team-isolation.steps.ts` — replace with KB-isolation steps; do not preserve the legacy branching implementation.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/e2e/steps/graph-backend.steps.ts` — KB persistence, flush, and response capture.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/e2e/steps/schema-migrations.steps.ts` — KB endpoints and exact-response assertions.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/e2e/steps/relation-role-inheritance.steps.ts` — internal full-graph upsert plus authorized readback.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/e2e/steps/authentication.steps.ts` — remove deleted second-login behavior; preserve only current auth utilities and explicit legacy rejection.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/e2e/steps/collaboration.steps.ts` — distinct-account shared-KB setup and UI-driven edits.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/e2e/steps/presence.steps.ts` — current identity panel and pre-entry behavior.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/e2e/steps/knowledgebases.steps.ts` — exact authorization identity, drawer state, and actual DB deletion proof.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/e2e/steps/admin-users.steps.ts` — parameterized selected-user refresh and exact denial destination.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/e2e/steps/teams.steps.ts` — capture acting user’s membership response.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/e2e/steps/teams-ui.steps.ts` — owner assertion scoped to the current user row and drawer routing.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/e2e/steps/email.steps.ts` — stable non-delivery/no-enumeration assertions.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/e2e/steps/wiki-*.steps.ts` — UI/direct-setup fidelity and targeted assertions.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/e2e/features/*.feature` — executable contracts; rename isolation and remove stale terminology/tags.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/playwright.config.ts` — dedicated KB-isolation project and tag routing.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/e2e/README.md` — authoritative test architecture, tags, routes, endpoints, and commands.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/backend/app/services/typedb.py` — non-mutating database-existence helper.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/backend/app/routers/knowledgebases.py` — guarded E2E database-existence inspection endpoint.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/backend/app/routers/graph_v2.py` — current authorized/internal boundaries; update stale comments only if needed.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/src/utils/authSession.js` — storage contract to mirror; production behavior should not change.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/src/components/KnowledgebaseTeamChooser.jsx` — current group/option test IDs and auto-entry behavior to exercise.
- `/Users/robert/repos/lecters/POC-Robert-react-flow-WT2/my-react-flow-app/src/components/IdentityPanel.jsx` — current KB/team labels, switcher groups, presence, and management entry points.

**Verification summary**

1. Phase gates use focused feature commands and must pass before dependent phases begin.
2. `npx bddgen` and `npx playwright test --list` run after every feature/step-definition phase.
3. Grep gates ensure no unintended `/team`, `team-*`, public team graph API, deleted auth selector, Stage-2 wording, or phase tags remain.
4. Security gates verify unauthenticated KB reads fail, user-authorized reads succeed only for eligible/admin users, and internal writes require the service credential.
5. Final acceptance is `npm run test:e2e` exiting 0, followed by build, diff, lint, and backend checks.

**Decisions**

- Use a hybrid fidelity rule: UI-driven actions where scenarios promise user behavior; explicitly named API/Y.js mutations only for setup, transport, schema, or storage behavior.
- Rename and rewrite team isolation as knowledgebase isolation; add same-KB/different-team sharing coverage.
- Add a guarded E2E-only database-existence endpoint to prove backing DB deletion; do not infer it from a registry 404.
- Broaden the `@smoke` contract to permit serial/project-scoped representative scenarios and update docs accordingly.
- Preserve explicit legacy rejection and migration coverage; remove legacy helpers from all canonical paths.
- Do not alter graph/wiki product UX as part of this migration. Product changes are in scope only if a corrected, honest scenario exposes a genuine regression, and then must follow BDD-first.
- Do not migrate account tokens to HttpOnly cookies; that remains deferred to user story 032.
- Do not edit generated specs or commit `dogfood-output/`/handoff artifacts accidentally.

**Scope boundaries**

- Included: all E2E feature/step/fixture/support migrations, assertion-fidelity corrections, project/tag/docs updates, and the guarded database inspection support.
- Excluded: general frontend redesign, graph/wiki feature expansion, production auth storage migration, new application roles, production email transport, and unrelated lint cleanup.
