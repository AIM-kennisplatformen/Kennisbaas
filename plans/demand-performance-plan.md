# Demand performance investigation and implementation plan

Status: Phase 0 reproduction/trace/environment gate satisfied locally. Phase 1 coherent transitions and the wait modal, plus Phase 3 refresh batching, reference-preserving projection, incident-edge geometry, incremental bounds and card subscription isolation, are implemented and exercised locally. Phase 3 viewport culling was rejected after an offscreen freshness/geometry failure. Phase 2 production static serving, build-time public endpoints and local Vite separation are implemented with matched local dev/production journey proof; hosted rollout remains unverified. Phase 6 journal-first semantic capture, durable SQLite acceptance, ordered TypeDB deltas, restart replay, recovery-pinned payload retirement and client acknowledgement cutover are implemented and exercised locally. Its owning Playwright recovery run, physical query/round-trip attribution, backup operational validation and human data-model review remain open. The current whole-transition target is at most 4 seconds for every run and an arithmetic mean below 2 seconds per journey. All six Phase 3 shipping switch journeys pass those revised limits locally; normal admin login on the current build and hosted/user-device acceptance remain unverified. Phase 4 retained-layout safety, enriched Demand seed geometry and profiling are implemented and exercised locally; residual manual overlaps were explicitly accepted, and layout responsiveness remains unresolved. Phase 5 reason-aware transport recovery and provider/Awareness lifetime fixes are implemented and exercised locally. Background socket timeouts are explained but not eliminated; human security review and hosted acceptance remain open. Initial rendering and Phase 7 work remain open. The Phase 3 mutation-guard dependency change also requires Robert Holwerda's human review.

Date: 2026-10-11

Phase identifiers remain stable for existing references. Execution priority follows the table below, not ascending phase numbers. Phase 6 now follows the completed refresh batching and precedes the main Phase 4 layout implementation.

## Problem statement

Users report severe browser freezes and shorter hiccups when using Demand knowledgebases. The reported triggers include admin login and switching teams while using Demand, not only first opening a freshly seeded graph or requesting layout.

The plan must distinguish these journeys:

- Admin login followed by entry into an existing Demand knowledgebase.
- Switching teams inside the same Demand knowledgebase.
- Switching between different knowledgebases that both use Demand.
- First opening a new, seeded Demand knowledgebase.
- Manual layout, dragging, selection, wiki editing, and remote edits.
- Long-lived foreground and background sessions, including several open tabs.

The user's wording does not yet establish whether every reported team switch stays inside one knowledgebase. Cover both switch types rather than assume they share a lifecycle.

The goal is responsive interaction and durable collaborative edits. Faster layout completion alone is not sufficient. A slow request and a blocked browser main thread are different failure modes and need separate measurements.

## Evidence and limitations

### Established from source and fixture inspection

- The Demand seed contains 475 concepts, 873 relationships, and 475 nonempty wiki entries. The music seed contains 34 concepts and 53 relationships.
- Deployment configuration runs the frontend through Vite's development server. The application uses React StrictMode.
- Same-knowledgebase team switching issues a new knowledgebase token, changes the active team context, and replaces the collaboration provider. Same-generation reconnects can reuse the Y.Doc.
- A team-context change invalidates the asynchronous schema request. While loading, schema discovery returns a null schema. Its subset helper returns a null subset field, and the canvas treats a missing subset field as an instruction to include all entities.
- The active-context Effect clears the context during cleanup before setting the next context. Phase 0 observed both atom states; an independently committed null-context canvas, separate from the loading fallback, has not been established.
- Schema and entity changes invalidate the full node projection. Position changes also invalidate full rendered-edge derivation and graph bounds.
- The application runs fCoSE synchronously with proof quality and a suggested maximum of 5,000 iterations, then performs a separate one-second position animation. This does not establish that every run performs 5,000 ticks.
- The underlying CoSE solver exposes a tick method and a mode for caller-driven iteration. The pinned fCoSE adapter does not implement a frame-by-frame scheduler around that method.
- Graph persistence reconciles full snapshots, updates existing concepts, replaces existing arrows, and reads the complete graph after commit.
- Wiki bulk persistence performs a concept lookup and update for each entry.
- The pinned Awareness implementation attaches an anonymous destroy callback to its Y.Doc and does not unregister that callback when Awareness alone is destroyed.
- Warm server rooms hold direct server connections. Server connection counts are not a browser-tab census.

### Phase 0 measured baseline

The 2026-10-08 investigation reproduced the affected journeys locally, including on a production build. This satisfies the reproduction/trace/environment exit gate, not the implementation completion criteria below. No product fix was made and no test suites were run.

Comparison environment:

- Apple M4 Pro, 24 GiB RAM, macOS 27.0.1, arm64. Docker engine 29.4.0 with 14 vCPUs and approximately 12 GiB assigned memory; TypeDB 3.11.5.
- Chromium 150, 1440×900 CSS viewport, device scale factor 1.25 for the main headless recordings. Idle capture used a separate headed profile with actual visible and hidden tabs.
- Disposable Compose project `demand-phase0`. Development frontend on localhost:5173 and a temporary real static server on localhost:5174 used the same local backend, collaboration server, fixtures, and stored positions. The static server was not Vite preview; deployment configuration was not changed.
- Production Vite 7.1.12 bundle `index-CRtoB-Of.js`, SHA256 `ab5ac36b011a83fcea461e7c2385ea18a45cb1f5cae9fb451ca906c1faaa2646`. A separate sourcemap build had the same executable bundle prefix and did not replace the served assets.
- Demand Research contained the full fixture with durable wiki contents and complete stored positions. Data Governance projected 268 nodes/435 edges; AI Engineering Guild projected 210 nodes/251 edges. The local admin was added to those teams and Music Curators. Demand Sandbox received a full graph/wiki/position copy for existing-knowledgebase switching; persistence and fresh-seed probes used separate knowledgebases.

These production measurements are the longest main-thread task in each run, not total journey time or INP:

| Journey | Runs | Median longest task | Range |
| --- | ---: | ---: | ---: |
| Authenticated direct Demand entry | 3 | 2.361 s | 1.817–2.370 s |
| Authenticated direct music entry | 3 | 0.055 s | 0.051–0.055 s |
| Data Governance → AI Engineering | 3 | 8.059 s | 7.032–8.936 s |
| AI Engineering → Data Governance | 3 | 5.974 s | 5.907–6.542 s |
| Admin-wide → Data Governance | 2 | 14.060 s | 13.346–14.774 s |
| Data Governance → admin-wide | 2 | 13.410 s | 13.241–13.579 s |
| Between existing Demand knowledgebases, either direction | 2 | 13.915 s | 13.668–14.162 s |

Normal email/password admin login and chooser entry into an existing Demand graph were exercised. One production recording had approximately 332 ms from login click to the root-route frame, followed by a separate 2.250 s graph-entry task. Login alone is not established as the blocking phase. Switching from mounted Demand to music also produced two approximately 14 s tasks before the small graph was ready; measure the outgoing graph as well as the destination.

### Confirmed transition observations

- Every repeated A↔B production run transiently mounted all 475 nodes and 873 edges before applying the correct restricted projection. Mounted DOM counts do not prove that every transient state was visibly painted. This is a projection correctness concern; unauthorized writes were not tested or established.
- Browser-only development subscriptions observed context `null`, then the next team context while schema was loading, followed by `hasData`. Full-graph and restricted-graph rebuild waves occurred. One instrumented development transition recorded 1,271 React root commits; this is not a production commit count.
- Production CPU samples mapped substantial work to React Flow store selectors, shallow comparisons, edge subscriptions, connection lookups, and React DOM updates. These are measured investigation targets, not proof that one particular optimization will remove all cost.
- No fCoSE run was recorded on the existing-graph switches. Same-knowledgebase switches preserved Y.Doc identity, clientID, and room generation while replacing the provider. Completed cross-knowledgebase transitions replaced the document and generation; early URL changes could still show the outgoing graph before destination-room synchronization.
- In one correlated admin→team switch, the backend logged schema HTTP 200 about 339 ms after recorded request start, while the client recorded 13.496 s and a browser task blocked for 13.346 s. Client request intervals cannot be treated as backend processing time. Access logs are not fine-grained internal request spans.
- A renderer Paint event occurred about 6.5 ms after one A→B click, but an 8.060 s task began about 492 ms after click; the next paint occurred about 8.538 s after click. First feedback alone does not establish a responsive transition. Renderer Paint events and rAF gaps are not compositor presentation timestamps or certified INP.
- Holding an actual older schema response for 30 seconds while selecting the other team did not override the latest 210-node projection when released. This is one controlled stale-schema exercise, not exhaustive stale-entry or failure proof; the normal switcher's busy state serializes entry choices.

### Other measured baselines

Fresh production Demand entry ran automatic layout and recorded a 2.111 s longest task and a 3.198 s auto-layout start-to-complete interval. Manual cleanup layout recorded a 1.881 s task followed by repeated 79–169 ms animation/update tasks. Solver subphases were not individually isolated. Selection, both drag modes with confirmed position changes, real remote concept/arrow edits, wiki autocomplete, and reload were exercised. The short autocomplete capture did not establish a typing/search bottleneck or rule out other wiki delays.

Three direct backend samples per category used a separate full-Demand probe; each one-field change reloaded exactly, and original positions/wiki contents were preserved and restored:

| Persistence request | Median | Range |
| --- | ---: | ---: |
| No-op full graph POST | 8.493 s | 8.074–8.988 s |
| One-field-change full graph POST | 9.029 s | 8.979–9.063 s |
| No-op bulk POST of 475 wikis | 6.609 s | 6.606–7.043 s |

Full graph GETs took approximately 416–496 ms. These request timings include response reading/decoding but exclude Hocuspocus serialization, debounce, queueing, and browser work. They justify persistence phase profiling, not a preselected query/transaction fix.

Actual visible and hidden tabs were recorded for 713,125 ms, 11.89 minutes. Foreground had no idle reconnects; background had 12 timeout/reconnect cycles, code `4408`, reason `Connection Timeout`, at approximately 60.83–61.16 s intervals. Background reconnects replaced providers while preserving document/generation. One sampled persistence state was failed and later returned to confirmed; no unsaved-edit recovery experiment was conducted.

Separate repeated-switch stress used two successful forced-GC calls at each checkpoint, always ending in team B:

| Checkpoint | Post-GC V8 heap | Live provider instances |
| --- | ---: | ---: |
| Baseline after excluded warmup | 27.167 MiB | 2 |
| After 6 switches | 28.305 MiB | 5 |
| After 12 switches | 29.780 MiB | 9 |
| After another 60 s idle | 29.709 MiB | 9 |

Heap snapshots found a strong retaining path from the current Y.Doc observer Map/Set through a closure/context to a replaced provider. The last checkpoint retained current plus eight replaced providers, while some other replaced providers had collected. This proves retention at those observations, not unbounded growth, retained-byte attribution, browser OOM, or that Awareness alone explains the path.

### Limitations and unresolved questions

- Independent cost of clear-to-null cleanup versus the loading fallback, and the exact contribution of per-node measurement batches, remain unisolated.
- Stale entry requests, failure paths, unsaved-edit safety during transitions/reconnects, and production/user-device impact require their owning correctness tests and further measurements. One successful delayed-schema exercise does not close those questions.
- Background timeout initiation and scheduling causes remain unassigned. Neither the interval nor the close reason proves which component initiated closure.
- Long-run retention plateau and retained-size attribution remain unmeasured. Server RAM and connection counts are not evidence of browser OOM.
- Multi-agent activity shared backend resources and profiler overhead affected absolute timings. A deliberate setup backend restart interrupted one request between persistence sample groups; it was not a product failure.
- The idle host run stopped at 300 s, although browser-local lifecycle/visibility listeners continued for the actual 713 s. State snapshots have a 473 s gap; continuous lifecycle events do not prove every intermediate render/persistence state.
- Fable's reported production reconnects and five-to-six-second writes remain reported observations. The local baseline does not independently validate those production timings.

### Evidence retention

Phase 0 evidence is archived in [evidence/demand-performance-phase0/](evidence/demand-performance-phase0/README.md). The [manifest](evidence/demand-performance-phase0/manifest.json) inventories every original evidence file, additional referenced recordings, archive members, and SHA256 checksums. The [trace index](evidence/demand-performance-phase0/trace-index.json) identifies the selected baseline recordings. Artifact paths in measurement JSON are relative to the archive directory, not temporary machine paths.

- [x] Archive the complete evidence directory and a compact manifest in this repository, with stable relative links. Traces/logs are losslessly compressed as `.gz`; the original production build and sourcemap directories are preserved as `.tar.gz` bundles. No evidence files were omitted.
- [x] Record the build identity, local fixture preparation, action sequence, viewport/device, instrumentation, and limitations in the archive README and this plan so the baseline can be replayed with a later build.

Start with the [measurement summary](evidence/demand-performance-phase0/measurement-summary.json), [correlated schema/server timing](evidence/demand-performance-phase0/schema-browser-server-correlation.json), [source mappings](evidence/demand-performance-phase0/production-profile-source-mappings.json), [persistence baseline](evidence/demand-performance-phase0/backend-persistence-baseline.json), [idle capture](evidence/demand-performance-phase0/production-idle-10min.json), and [retained-memory stress](evidence/demand-performance-phase0/production-repeated-switch-retained-memory.json). The README links the selected traces and explains decompression and integrity checks.

## Constraints

- Do not use graft for this work.
- Preserve team-specific projection, authentication, stale-generation recovery and offline-edit grace. Change save confirmation only through the accepted Phase 6 journal-first contract; do not describe merely synchronized or unjournaled edits as safe.
- Do not interpret loading or failure as unrestricted graph access. Do not leave the old team's editable context active under the new identity.
- Keep final layout publication atomic in Y.js. Do not persist every intermediate animation frame.
- Keep deployment and local-development configuration distinct.
- Use the existing lowest-proving-layer test-first policy. Business-readable contracts belong in executable Gherkin at their owning layer.
- Agents may run one focused native test file or one named Playwright scenario. The user owns medium and large test runs, including whole features and suites.
- Authentication, security, and data-model changes require human review by Robert Holwerda. Classify each PR by what it actually changes, not by calling it a performance fix.
- Read-only spikes do not add permanent tests or product documentation. Implementation changes update their owning tests and existing documentation after smoke proof.

## Phase 0: measured baseline and remaining discrimination

Status: the local reproduction/trace/environment exit gate is satisfied. The checkboxes below distinguish exercised work from unresolved causal questions; they do not claim an implemented fix or accepted responsiveness targets. Team switching, not layout alone, is the primary implementation priority.

### 0.1 Prepare realistic, repeatable journeys

Use an existing Demand knowledgebase with complete stored positions so that initial seeded layout is not expected. Use realistic team domain assignments and the full Demand fixture, not only two synthetic projection nodes.

- [x] Log in as admin and enter the existing Demand knowledgebase through the normal UI.
- [x] Repeat using a direct knowledgebase URL and an already authenticated session to separate login from graph entry.
- [x] Switch team A to team B and back inside that knowledgebase.
- [x] Switch admin-wide context to a restricted team and back.
- [x] Switch between two existing Demand knowledgebases.
- [x] Run a corresponding small music journey on the same device and build.

Use a disposable local or staging environment for test setup. Do not seed, change team assignments, or modify production graphs as part of diagnosis.

### 0.2 Capture one correlated transition timeline

Record these boundaries without logging tokens, wiki contents, or graph-sized object dumps:

- Click or navigation start, first feedback/paint, subsequent blocked intervals and frame gaps, and the point when the correct projection is usable.
- Knowledgebase entry request and token/context application.
- Active knowledgebase slug and team identity.
- Schema request start, loading state, response, and applied context identity.
- Total entities, projected entities, projected edges, and mounted node count.
- Provider teardown/construction, connection state, Y.Doc identity, and room generation.
- Node projection, measurement batches, React commits, and main-thread long tasks. Phase 0 recorded rebuild waves and development commits; measurement-batch cost still needs isolation.
- fCoSE start/stop, if any.
- Backend and Hocuspocus request/load spans.

Capture the browser Performance trace and network events for the same run. Timers alone cannot identify why a browser freezes.

### 0.3 Discriminate the switch-time causes

- [x] Determine whether loading transiently expands a small team subset to the entire Demand graph. Full-graph mounting was observed on every repeated A↔B production run.
- [x] Observe full-projection and restricted-projection rebuild waves as context/schema change.
- [ ] Isolate whether clear-to-null cleanup commits independently and quantify its cost separately from the loading fallback and measurement updates.
- [x] Distinguish provider replacement with the same Y.Doc/generation from document replacement on completed cross-knowledgebase transitions.
- [x] Verify whether fCoSE runs at all on the existing-graph team switch. None was recorded.
- [x] Determine whether the browser main thread is busy or mostly waiting for entry/startup requests. Multi-second browser work was recorded and one schema server completion was correlated independently.
- [x] Exercise a held older schema response after a newer team selection. The latest projection survived in the recorded case.
- [ ] Cover stale entry requests, failed transitions, and the remaining rapid-switch matrix at the owning correctness layer; the single schema exercise does not prove exhaustive safety.

Do not assume that a schema name staying equal means team-scoped metadata, token, or render dependencies stayed equal.

### 0.4 Establish broader baselines

- [x] Capture fresh seeded entry, manual layout, drag with and without an active selection, selection, one remote concept edit, one remote arrow edit, wiki autocomplete, and reload.
- [x] Capture no-op and one-field-change persistence timing separately using a full-Demand probe.
- [x] Record at least ten actual minutes in foreground and background, with real visibility evidence. Preserve the idle sampling-gap limitation.
- [x] Run separate repeated-switch stress with forced-GC checkpoints and retained-object investigation.
- [ ] Extend retention measurements to repeated ordinary reconnects and knowledgebase switches, and determine long-run plateau/retained sizes.

Exit gate: a reproducible affected journey, a trace assigning its cost to specific phases, and a documented comparison environment. Satisfied locally on 2026-10-08; production-environment impact and the unresolved discrimination items remain open. Use the archived evidence and manifest for later before/after comparisons. If a newly reported journey cannot be reproduced locally, obtain a redacted trace or access to its affected environment before attributing its cause.

## Phase 1: make team and knowledgebase transitions coherent

Dependencies: the Phase 0 evidence prerequisite is satisfied. This remains the first implementation priority, before layout optimization. The requested wait modal is implemented with the graph hidden until destination identity, projection, and document synchronization are ready. Provider-lifetime investigation was coordinated under the same integration owner; no timeout or speculative retention fix was made.

### 1.1 Define transition behavior

Separate stable knowledgebase schema metadata from team-specific subset metadata where the existing API permits it. Keeping the schema name equal must not bypass fetching or validating the new team's projection.

Selected safe view: hide the graph and editable wiki behind a non-dismissable wait modal from entry-request start until the new token, team-scoped schema, and authenticated collaboration document are ready. Loading, malformed metadata, and failure never mean unrestricted projection. The modal asks the user to wait a moment; Escape and outside interaction cannot dismiss a pending transition.

Mutation guards check the live transition, schema/context identity, and stored token, including against stale captured callbacks and IME continuation. Same-knowledgebase reauthentication preserves the same-generation Y.Doc/wiki state but replaces the authenticated transport. Cross-knowledgebase entry first flushes queued editor work and awaits confirmation covering the outgoing document; failure blocks entry and leaves the outgoing identity recoverable. The destination always owns a distinct document. Ordinary same-identity reconnect grace remains separate.

### 1.2 Apply the selected context atomically

- [x] Remove unnecessary clear-to-null-to-next invalidation for a same-knowledgebase context update.
- [x] Associate each schema result with its requested knowledgebase and team.
- [x] Reject stale schema and entry results after a newer switch; cancel obsolete route renewal results before storage application.
- [x] Retain stable schema style/subtitle definitions when unchanged, per store, without retaining team-specific attribute options or subset assignments.
- [x] Apply the new projection once the required context is ready; unfinished-node projection also fails closed.
- [x] Preserve same-generation Y.Doc/wiki state while reauthenticating with the new team's token.
- [x] Keep identity-changing reconnection separate from ordinary transport reconnection. Do not reuse an authenticated transport under an old identity merely to reduce work.
- [x] Keep outgoing and incoming knowledgebase contexts distinct until destination room and projection readiness; preserve document/generation replacement on cross-knowledgebase entry.
- [x] Replay the archived production executable and fixed executable on a matched fixture, and assign remaining switch-time work before choosing further rendering optimizations.

Exit gate: realistic same-knowledgebase team changes and cross-knowledgebase switches stay responsive throughout the transition; no transient unrestricted projection occurs while loading; the new team sees the exact expected nodes; rapid switches resolve to the last selected team; edits and wiki state remain intact; existing positions survive. Measure blocked intervals after initial feedback as well as time until the correct projection is usable.

Tests: extend the existing same-knowledgebase switching behavior at the owning layer and cover cross-knowledgebase room/context ownership. Cover delayed schema arrival, failure, rapid successive selections, admin-wide to restricted context, stale response rejection, and mismatched-identity mutation guards. Preserve the behavior already observed in the held-schema exercise rather than assume a new stale-result mechanism is required. Use a browser trace for performance proof rather than a fragile wall-clock unit assertion.

### 1.3 Exercised implementation and remaining exit gate

The [Phase 1 measurement summary](evidence/demand-performance-phase1/measurement-summary.json), [correctness smoke](evidence/demand-performance-phase1/correctness-smoke.json), [residual source attribution](evidence/demand-performance-phase1/residual-source-attribution.json), and [manifest](evidence/demand-performance-phase1/manifest.json) preserve results, limitations, compressed traces, the exercised production build/sourcemap, and the modal capture. The stack-owner correctness scenario reset the disposable examples; admin memberships and the empty Sandbox copy were restored before replaying **both** executables against identical current positions. These are new matched distributions, not a claim that original Phase 0 geometry or profiler overhead was reproduced.

Median longest browser task, measured after the destination-choice click and through authoritative destination readiness plus two animation frames:

| Journey | Runs per build | Archived executable | Fixed executable |
| --- | ---: | ---: | ---: |
| Data Governance → AI Engineering | 3 | 12.344 s | 0.453 s |
| AI Engineering → Data Governance | 3 | 9.815 s | 0.861 s |
| Data Governance → admin-wide | 2 | 14.721 s | 2.708 s |
| Admin-wide → Data Governance | 2 | 19.855 s | 0.828 s |
| Demand Research → Demand Sandbox, admin-wide | 2 | 21.180 s | 2.949 s |
| Demand Sandbox → Demand Research, admin-wide | 2 | 21.432 s | 2.771 s |

Every repeated archived restricted-team run transiently mounted 475 nodes. Fixed runs added no nodes outside the final projection, preserved all stored positions and 475 wiki entries, retained the document within a knowledgebase, and replaced it across knowledgebases. Automatic fCoSE diagnostics remained null. Wait-modal DOM insertion was 8–22 ms in matched fixed recordings; that is **not** a paint, compositor, or INP measurement.

The remaining full-graph task reached 3.030 s. Sourcemapped self samples inside that renderer task include node-internal measurement, React Flow edge/store selectors, shallow comparisons, external-store selectors, and React DOM context propagation. Native/program and garbage-collection samples remain substantial; sample counts are not CPU-time percentages. This assigns the next investigation to Phase 3, without selecting or claiming a rendering optimization.

Verification: 6 entry-boundary, 20 schema, 17 collaboration-session, 10 provider-browser, and 2 executable modal contracts passed independently. The owning same-knowledgebase Playwright scenario passed in `chromium-serial`, including a held real schema response, modal/graph exclusion, reconnection, reload, and wiki preservation. Production smoke also switched with a real unconfirmed wiki edit, read it durably afterward, verified destination isolation and return visibility, then restored the exact original fixture markdown. A failed durability confirmation preserved the outgoing token/context and prevented room replacement. Combined fault-injection/capture probes that timed out are documented as such, not counted as passes. Whole features/suites were not launched.

**The initial Phase 1 replay did not close the exit gate.** Its modal and removal of unrestricted expansion did not make the measured 0.45–3.03 s later tasks responsive. No numerical target had been accepted at that point; the subsequent under-one-second target and shipping refresh-batching results are recorded below. No user-device or deployment acceptance is claimed. Review category for the original Phase 1 identity/projection guards: security-sensitive; human review by Robert Holwerda is required.


## Phase 2: correct the deployment baseline

Dependencies: Phase 0 baseline. Independent deployment hygiene, not a sufficient switch-freeze remedy. Production static serving is now implemented and exercised locally with the real deployment image. Hosted rollout and reverse-proxy/TLS validation remain unverified; the local proof does not claim production deployment acceptance.

- [x] Build the frontend with Vite's production build and serve static output through a production static server.
- [x] Keep Vite dev serving, bind mounts, and HMR in the local override.
- [x] Choose deployment-specific build-time public endpoints or an explicit runtime configuration design. Existing container environment settings will not automatically rewrite bundled VITE values.
- [x] Verify direct route navigation and refresh, login, collaboration URLs, health checks, and asset cache behavior locally in the deployment image.
- [x] Remove deployment dependence on Vite's development host allowlist.
- [x] Replay the Phase 0 journeys on dev and production builds with the same device and data.

Do not use vite preview as the production server. Keep StrictMode in source; its development checks are absent from a production build.

Exit gate: correct routing/configuration and a measured dev-versus-production comparison. Attribute only the observed improvement to this change.

### 2.1 Exercised implementation and rollout boundary

The [Dockerfile](../my-react-flow-app/Dockerfile) has separate development and production targets. The base Compose file builds production Vite output and serves it with [Nginx](../my-react-flow-app/nginx.conf) on the existing container port 5173. The local override selects the development target with runtime Vite settings, bind mounts, dependency volume, polling and HMR. The server overlay validates public URLs as build args; endpoint changes require rebuilding the frontend. Docker excludes local `.env` files from the build context. Source StrictMode is unchanged.

The [serving smoke](evidence/demand-performance-phase2/serving-smoke.json) and [deployment checks](evidence/demand-performance-phase2/deployment-checks.json) record direct route fallback, actual browser refresh, production login, authenticated WebSocket and startup-status connectivity, healthy container probing, arbitrary deployment host handling, HTML revalidation, immutable fingerprinted assets, conditional 304 responses and missing-asset 404s. A deliberately conflicting runtime endpoint did not rewrite the bundled endpoint. The prior Vite image failed the production-serving probe; the static image passed. The development image served source modules and connected its HMR socket. No permanent source/configuration wiring tests or whole suites were added or run.

The [measurements](evidence/demand-performance-phase2/measurements.json), [actual graph capture](evidence/demand-performance-phase2/production-demand.webp), [exercised static output](evidence/demand-performance-phase2/production-dist.tar.gz) and [integrity manifest](evidence/demand-performance-phase2/manifest.json) retain 50 matched browser journeys covering Phase 0's entry/team/knowledgebase-switch matrix. Both builds used the same current backend and collaboration processes, TypeDB data, Chromium 150, 1440×900 CSS viewport and device scale 1.25. The older disposable stack remained running unchanged; isolated current-code listeners avoided its obsolete persistence protocol. Existing Research/Sandbox graphs were untouched. The original music knowledgebase was empty, so a new disposable 34-node music knowledgebase was durably seeded and positioned before comparison.

Median click/navigation-to-authoritative-readiness and median longest main-thread task, in seconds. There were three runs per build for each repeated journey; normal login/chooser had one per build.

| Journey | Dev readiness | Production readiness | Dev longest task | Production longest task |
| --- | ---: | ---: | ---: | ---: |
| Normal admin login and chooser entry | 3.992 | 2.114 | 0.620 | 0.325 |
| Authenticated direct Demand entry/refresh | 2.271 | 1.350 | 0.605 | 0.245 |
| Authenticated direct music entry/refresh | 1.293 | 1.058 | 0.119 | <0.050 |
| Data Governance → AI Engineering | 1.523 | 1.170 | 0.201 | 0.093 |
| AI Engineering → Data Governance | 1.728 | 1.186 | 0.294 | 0.125 |
| Admin-wide → Data Governance | 1.695 | 1.148 | 0.288 | 0.131 |
| Data Governance → admin-wide | 1.961 | 1.185 | 0.599 | 0.246 |
| Research → Sandbox, admin-wide | 2.363 | 1.381 | 0.600 | 0.281 |
| Sandbox → Research, admin-wide | 2.269 | 1.368 | 0.592 | 0.268 |

Completion required correct token/team/room identity, authenticated synchronization, exact projected counts, all card dimensions/eight handles/current subtitle signatures, modal absence and two following animation frames. Admin projection was 475 nodes/873 edges, Data Governance 268/435, AI Engineering 210/251, and music 34/53. Same-KB switches retained the document/generation; cross-KB switches replaced them. All Demand positions and wiki roots were checked during switches, and canonical backend graph/position/wiki checksums matched before and after. Music recorded no task at or above the observer's 50 ms threshold; this is not zero main-thread work.

**The local Phase 2 routing/configuration/comparison gate passed; hosted rollout did not occur. The original under-one-second target was unmet in these recordings and is now superseded by the verification policy below.** These are sequential current-code dev/production groups, not a replay of the archived Phase 0 executable. Server/cache warming and observer/automation overhead limit causal precision. Earlier phase improvements must not be credited to deployment hygiene. No CPU-attribution trace, INP/compositor measurement, unsaved-edit recovery, interaction or background-session acceptance is claimed. The production bundle still triggers Vite's large-chunk warning. Building the current collaboration smoke image also reported existing `uuid` and `ws` dependency advisories, including [high-severity WebSocket denial of service](https://github.com/advisories/GHSA-96hv-2xvq-fx4p); dependency upgrades were not part of this deployment change. Review category: deployment/tooling, automated review; no authentication or data-model contract changed.


## Phase 3: remove recurring graph projection and rendering work

Dependencies: production transition and interaction profiles from Phase 0, followed by a replay after the Phase 1 causal change. Prioritize remaining transition-specific subscription/render work as well as ordinary interactions. Coordinate with Phase 1 because both touch schema/projection dependencies; do not preselect every optimization below from CPU hotspots alone.

### 3.1 Separate structure, identity, selection, and geometry

- [x] Preserve object references for unchanged node data.
- [x] Avoid recreating every node for a one-entity update when its projection membership and metadata are unchanged.
- [x] Compute graph distances from topology and selection, not from every position change.
- [x] Update edge handle choices for affected incident edges during a drag rather than rebuilding all edge objects.
- [x] Avoid repeated full bounds scans during pointer movement where drag-end or incremental bounds updates preserve behavior.
- [x] Keep selection/status consumers independent of whole-array movement where possible.
- [x] Use stable React Flow nodeTypes, configuration objects, and handlers.
- [x] Profile remaining transition-time store notifications, selectors/shallow comparisons, edge subscriptions, and connection-lookup updates against the sourcemapped baseline; refresh-publication cost isolated and replayed separately.
- [x] Quantify and remove the measured repeated forced-refresh publication during transitions; one per-canvas batch replaces the singleton refresh wave. Remaining recurring projection/render work is implemented and exercised in section 3.5.

### 3.2 Batch measurement updates

Status: forced refresh publication is batched in the application, without modifying dependencies. [NodeMeasurementProvider](../my-react-flow-app/src/contexts/NodeMeasurementContext.jsx) owns one [queue](../my-react-flow-app/src/utils/nodeMeasurementQueue.js) per canvas. Cards enqueue their IDs after DOM changes; one animation-frame batch calls the supported multi-ID internals refresh. One following completion frame runs after the pinned library's actual measurement. Old requests cannot announce newer metadata as fresh, effect cleanup cancels removed cards, and canvas cleanup releases pending work. The existing per-node freshness validation remains; it was not the dominant cost and was not replaced with an unrelated state convention.

Verification: seven native boundary contracts passed (coalescing, completion ordering, removed nodes, supersession before/after scheduling, scope cleanup, StrictMode-compatible replay, and separate canvases). Executable component Gherkin moved two handles without resizing their cards and checked the actual SVG edge coordinates and measured handle geometry before completion, under StrictMode. Three existing real-card harness tests and the owning same-knowledgebase serial Playwright scenario also passed. A newly seeded full Demand graph completed automatic layout and saved its positions, proving that the measurement-freshness gate was not stranded.

The [shipping-build measurement record](evidence/demand-performance-refresh-batching/measurements.json) and [integrity manifest](evidence/demand-performance-refresh-batching/manifest.json) retain the exercised build identity, matched fixtures, observer limitations and raw repeated-run metrics. Compared with the pre-batching Phase 1 executable on identical stored positions, median full-graph transition results over three runs per build were:

| Metric | Before batching | Shipping batched build |
| --- | ---: | ---: |
| Explicit forced refresh publications | 475 | 1 |
| Browser layout events | 484 | 12 |
| Longest main-thread task | 2.469 s | 0.341 s |
| Click → authenticated, fully measured destination | 5.075 s | 2.770 s |

Both knowledgebase directions were exercised; the shipping build was measured before and after the control. All expected nodes/edges, dimensions, eight handles per card, metadata freshness, positions and 475 wiki roots were retained. Same-knowledgebase team/admin changes preserved the document and used one refresh publication; their measured total durations were 1.140–1.298 s. These local unprofiled recordings prove the batching improvement, **not** the under-one-second target or the broader Phase 3 interaction exit gate.

Token/authentication semantics and the two 600 ms persistence settling waits are unchanged by this work. Team subsets as working views versus team membership as a knowledgebase access grant remain distinct concepts; decoupling selected team from the currently team-bearing token would be a separate authorization-contract change, not an incidental rendering optimization.

### 3.3 Trial viewport rendering separately

Evaluate onlyRenderVisibleElements after defining how offscreen nodes obtain dimensions. The current auto-layout gate waits for all nodes to be measured. Culling must not strand that gate or repeatedly remeasure/remount nodes while panning.

Trial completed; culling is not enabled in the shipping source. The [browser-only production-bundle trial](evidence/demand-performance-phase3/viewport-trial.json) initially mounted and measured all 475 existing Demand cards, then culled to 40 mounted nodes/85 edges when zoomed. A real offscreen music subtitle edit retained its old 90 px footprint, eight old handles and stale completion signature until remount, when it became 136 px. The unculled shipping build updated that offscreen card to 136 px with fresh handles without requiring a pan/remount. Initial measurement alone is not a safe offscreen dimensional contract. No viewport fallback or unfinished alternate implementation remains.

### 3.4 Remove expensive routine diagnostics

Avoid full projection/position arrays and per-pointer console logging during normal use. Retain opt-in compact timings and counts for diagnosis.

Implemented: routine graph/position dumps and per-pointer console logging are removed. Opt-in development diagnostics retain compact counts. Existing compact layout/zoom/drag test observations remain; they do not dump graph or wiki contents.

Exit gate: residual transition work, one-node drag, and one remote single-field edit no longer perform measured avoidable graph-wide calculations or commits. Edge geometry, labels, selection, pan bounds, and offscreen nodes remain correct. Replay team changes and cross-knowledgebase switches, and confirm interactions on Demand with and without an open wiki panel. Report results separately from the Phase 1 improvement.

### 3.5 Exercised implementation and remaining responsiveness target

The [projection](../my-react-flow-app/src/utils/graphProjection.js) owns one cache per canvas/document. Unchanged nodes/data, topology and rendered edges retain references. Authoritative coordinates advance only when their source values change, preserving unrelated local dragging, selection, dimensions and freshness. One shared distance map depends on topology and CCN identity. Geometry-only work inspects node identities and recalculates handles only for incident edges; it copies the rendered-edge array only when a handle choice changes. Structural/selection changes still perform their required graph work.

[Controlled selection changes](../my-react-flow-app/src/utils/flowNodeChanges.js) skip redundant flags and preserve unaffected records; structural batches retain the pinned library's semantics. [Graph bounds](../my-react-flow-app/src/utils/graphGeometryIndex.js) use bounded indexed extrema with exact measured footprints and selection deltas. Immutable-array identity inspection remains necessary, but unchanged geometry is not reread and moved extrema do not require full footprint scans. Relationship observation normalizes only touched Y.Map keys. Unfinished validation uses a weak memo for immutable entity/schema pairs rather than introducing another reactive atom per concept; loading/subset filtering still fails closed.

[YjsProvider](../my-react-flow-app/src/contexts/YjsContext.js) gives cards a narrow guarded field-mutation subscription. Save receipts and awareness no longer invalidate every card's schema/measurement hooks. Editing/grace, schema/context and token changes still replace the guarded operation. The guard uses the same editing/deadline and live identity checks; no authorization, durable-acceptance or document-generation contract changed. Wiki/toolbar props, React Flow types/configuration and user-action handlers are stable across unrelated movement. Existing measurement batching is preserved.

The [measurements](evidence/demand-performance-phase3/measurements.json), [CPU attribution](evidence/demand-performance-phase3/cpu-attribution.json), [focused verification](evidence/demand-performance-phase3/verification.json) and [integrity manifest](evidence/demand-performance-phase3/manifest.json) retain the shipping executable, three intermediate diagnostic executables, lossless traces, browser probes and actual surface captures. The primary matched replay has 90 observations: 18 transitions and 27 interactions per build, three runs per group. Both builds used the same owned Chromium 150 profile, 1440×900 CSS viewport, device scale 1.25, backend/collaboration processes and fixtures. Ordinary actions had one graph DOM/provider; remote actions used a real authenticated non-DOM peer, still with one graph DOM. An older unmanaged graph outside that profile was left untouched; whole-host CPU isolation is not claimed.

Representative median gesture/remote completion intervals, in milliseconds. Drag intervals include the scripted physical gesture; these are not INP or durable TypeDB write timings. The complete distributions also cover selected single-node drag, Shift selection, and remote concept/arrow edits with the wiki open.

| Journey | Phase 2 executable | Phase 3 executable |
| --- | ---: | ---: |
| One-node drag, wiki closed | 936.1 | 507.0 |
| One-node drag, wiki open | 1084.1 | 490.4 |
| Multi-selected two-node drag | 1030.8 | 491.4 |
| Remote concept single-field edit, wiki closed | 196.2 | 65.1 |
| Remote arrow single-field edit, wiki closed | 144.9 | 64.1 |

The browser-only reference probe observed the following changes during those representative operations. Position objects still change for moved nodes; zero node-data replacements is not zero React work. With the wiki open, one incident edge rerouted during the measured drag.

| Operation | Node-data replacements before | After | Rendered-edge replacements before | After |
| --- | ---: | ---: | ---: | ---: |
| One-node drag, wiki closed | 475 | 0 | 17460 | 0 |
| Remote concept edit, wiki closed | 476 | 2 | 2619 | 0 |
| Remote arrow edit, wiki closed | 475 | 0 | 1746 | 1 |

The committed card-hook probe, unlike a count of all mounted fibers, showed four full-card status render waves in the baseline remote exercise and none in shipping; the largest shipping wave rendered only the edited card. No task at or above the observer's 50 ms threshold occurred in the shipping primary interaction groups. This is not a zero-cost main thread or a compositor/input-presentation guarantee. Supported Flow multi-selection and CCN-derived SVG emphasis/labels passed. Raw edge-click selection was already unsupported and was not added as a performance side effect.

Median click-to-authenticated, fully measured destination readiness, in seconds. Necessary incoming dimension/subtitle completion still updates the destination cards; it is not counted as an avoidable recurring wave.

| Journey | Phase 2 executable | Phase 3 executable |
| --- | ---: | ---: |
| Data Governance → AI Engineering | 1.112 | 1.111 |
| AI Engineering → Data Governance | 1.114 | 1.185 |
| Data Governance → admin-wide | 1.132 | 1.105 |
| Admin-wide → Data Governance | 1.150 | 1.136 |
| Research → Sandbox, admin-wide | 1.268 | 1.242 |
| Sandbox → Research, admin-wide | 1.280 | 1.238 |

Earlier shared-browser recordings appeared to show a slower startup tail. Three simultaneous graph/provider tabs and omission of WebSocket synchronization made that attribution invalid. Dedicated-profile interleaved controls did not reproduce the claimed regression; both builds received identical 869,727-byte full-document frames. Time after the last HTTP headers includes later WebSocket and CRDT work, not only rendering. The weak validation memo is retained for simpler cache lifetime, not as a measured startup speedup. Historical recordings, corrected source attribution and limitations remain archived rather than being counted as primary passes.

Verification: 63 focused native/component contracts passed in individually targeted files/scenarios, including reference/coordinate/selection/cache boundaries, exact heap bounds, changed-key relationships, fail-closed schema ownership, real SVG measurement and paused mutations. A deterministic throwaway parity smoke matched existing bounds/selection semantics over 5,000 updates. Actual browser proof checked SVG endpoints/labels, all 3,800 physical Demand handle rectangles, pan clamps, offscreen freshness, concurrent authoritative coordinates and supported selection. Touched editable fields, positions and wiki contents were restored exactly; expected automatic audit timestamps changed only on named touched records, while unrelated audits and Sandbox data stayed unchanged.

A new disposable full Demand knowledgebase proved the fresh layout gate. Its running claim appeared only after all 475 dimensions, eight handles per card and subtitles were fresh. Exactly one local Yjs publication changed all final positions, with no intermediate animation-frame persistence. Accepted/applied sequence 2, all 475 backend/Yjs/React Flow positions, wiki-root ownership and SVG geometry matched; reload preserved the positions without another automatic layout. This proves the measurement/atomic-publication path, not responsive solver execution or layout cancellation.

**The local Phase 3 recurring-work/geometry gate passed. Its six recorded shipping switch journeys also pass the revised 4-second maximum and below-2-second mean target.** The original under-one-second target was unmet at recording time; archived evidence retains that historical label. Initial mount/measurement, authentication/schema and WebSocket/document processing remain measurable work. No hosted deployment, certified INP, memory/OOM, long-run reconnect or unsaved-wiki recovery acceptance is claimed. Targeted lint retained two pre-existing findings on unchanged CustomNode lines: mixed helper/component exports and the measurement Effect's data dependency. The production large-chunk warning remains. Review category: security-sensitive because mutation-guard dependencies were touched; Robert Holwerda's human review is required, despite unchanged authorization behavior.


## Phase 6: journal-first, change-proportional persistence

Status: implemented locally after refresh batching, with focused native/API/component proof and real isolated browser/container fault smoke. This is not a claim that every persistence/recovery acceptance gate is closed. Current transition limits and their Phase 3 shipping-run evaluation are in the verification policy below; Phase 6 recordings used the original subsecond target. The journal, TypeDB writer, recovery and client acknowledgement contract have one integration owner. Remaining entry-request/rendering investigations, deployment hygiene and diagnosed listener fixes retain separate ownership.

### 6.1 Establish the contract and measure the complete save path

The user accepted these guarantees:

- An edit is safe after its semantic change batch is durably committed to a journal. A completed WebSocket synchronization or an in-memory queue entry is not a durable acknowledgement.
- TypeDB may lag behind accepted edits. It is the asynchronously updated projection. Distinguish "durably accepted" from "applied to TypeDB" in client state and diagnostics.
- HP/container crashes must not lose acknowledged graph or wiki values. Recovery must replay accepted changes that TypeDB has not applied. Preserving the original Yjs editing history is not required.
- Use a local SQLite journal on a persistent local volume, initially with WAL and `synchronous=FULL`. Mount the journal directory, including its WAL files, outside the disposable container filesystem. Replicated storage and survival of permanent host/disk/volume loss are outside the agreed guarantee.
- Edits that never reached the durable journal are not covered by this guarantee. Keep their client state unconfirmed and preserve the existing recovery warnings and generation guards.

The historical [persistence baseline](evidence/demand-performance-phase0/backend-persistence-baseline.json) measured a median 9.029 s for a complete backend HTTP request after changing one coordinate, versus 8.493 s for a semantic no-op snapshot. That request still contained 475 concepts and 873 relationships. Reconciliation updated every existing concept, deleted/recreated every existing arrow and read the graph after commit. The approximate 2,221 mutation calls are high-level application operations, not a measured count of physical database writes or transactions. The stack was shared with concurrent investigation; these numbers are not an isolated idle-TypeDB benchmark and exclude Hocuspocus/browser serialization and the confirmation waits.

Before this cutover, fresh confirmation incurred two unconditional 600 ms settling checks, even without an active save, and resynchronization reset persistence status without a new edit. Those timing heuristics are removed. Acceptance now covers a captured content revision through an ordered WebSocket barrier; a matching cached checkpoint survives unchanged same-generation reconnects and token replacement. New graph/wiki values and delete-only changes, including real remote edits, invalidate that checkpoint.

- [x] Record the accepted storage/failure model, message contract, schema/migration choices and ownership in an ADR before implementation. Backend/data-model changes require Robert Holwerda's review.
- [ ] Capture separate timings for change capture, changed-wiki serialization, journal append/commit/receipt, queue delay, affected-record lookup/mutation, TypeDB commit, applied-checkpoint acknowledgement and recovery replay. Record whether a transition starts with an already accepted document, new edits, or an in-flight append.
- [x] Rebaseline in a disposable environment without unrelated clients before attributing database execution, driver/ORM overhead or commit cost. Preserve the historical shared-stack limitation.

The [ADR](../docs/adr/0001-journal-first-collaboration-persistence.md) preceded implementation. Capture, wiki serialization, SQLite serialization/append/commit/receipt, queue timestamp, combined affected-record work, TypeDB commit, applied-marker acknowledgement and snapshot/tail replay spans are now recorded. Separate lookup/mutation and physical engine-query/driver-round-trip attribution remain open, so the complete timing checkbox above is not closed. The dedicated `demand-phase6` stack had one measured browser and no concurrent test runs during the save/transition samples; an older disposable stack remained running on the host.

### 6.2 Capture semantic deltas without scanning the knowledgebase

Yjs already reports changed map keys and add/update/delete actions. Hocuspocus exposes applied changes and incremental binary updates. Use those events to identify touched concepts and arrows, and extend the existing dirty-wiki-root tracking. Do not decode arbitrary binary updates into database commands or move every graph record through a new queue.

Our graph maps store plain concept/arrow objects. A changed map key identifies a record; it does not automatically produce a field-level patch. Sending the canonical current value of one affected record is change-proportional. A field patch may compare that record's old/new values. Neither requires a full-KB comparison. Serialize only changed wiki roots, preserving empty-content clears and template/visibility semantics.

- [x] Specify immutable batch fields: format/schema version, immutable knowledgebase ID, persistent data epoch, per-KB ordered sequence, stable batch ID, changed concepts/arrows/wiki values, explicit record deletions and field-clear semantics.
- [x] Track every persistable content change, including delete-only transactions. Yjs state-vector equality alone is insufficient. Clearing dirty flags after acceptance/application must not increment the content revision or trigger another save pass.
- [x] Exclude backend hydration, UI-derived fields, awareness and intermediate layout animation from change capture. Seed creation, imports and final atomic layout publication must use the same accepted write contract rather than an untracked alternate writer.
- [x] Capture an immutable batch and the revisions it covers before awaiting append or projection. Coalesce repeated changes only when the final record values, deletions and related-record dependencies remain correct. New edits during a save remain pending; clear captured dirty versions only if they still match.

Raw Yjs updates are not the selected journal format. Our TypeDB graph/wiki reload constructs a fresh Y.Doc with new internal history. Replaying old binary updates would require compatible Yjs checkpoints/history. Semantic values use stable business IDs and can restore the agreed latest values without adding CRDT-history storage.

### 6.3 Make durable journal acceptance the client save milestone

- [x] Append and allocate sequences atomically in SQLite. Send a receipt only after the durable transaction commits. Journal writes must not block the collaboration event loop with large serialization or synchronous storage work.
- [x] Make the acknowledgement cover the client's latest flushed edits, not merely the server's current document or an old state vector. An HTTP confirmation can race separately transmitted WebSocket edits; define an applied-edit acknowledgement/barrier that also covers deletions.
- [x] Cache the valid durable-acceptance checkpoint. After flushing pending editor work, an unchanged, already accepted document can leave without another append or TypeDB round trip. A reconnect or team-token replacement must not invalidate that checkpoint merely because transport state changed.
- [x] Keep a separate TypeDB-applied checkpoint. "Durably accepted" allows navigation while projection continues, but public/other direct TypeDB readers may temporarily see older values. Do not promise read-after-write consistency from the queue acknowledgement alone.
- [x] On a journal failure, disk-full condition or timeout, retain unconfirmed changes and report the failure. Bound pending work and apply backpressure rather than falsely acknowledging it or dropping it. Do not persist bearer tokens in journal entries.

### 6.4 Apply only affected records and advance the TypeDB checkpoint atomically

Implement a narrow HP-to-backend delta contract. Skipping unchanged full-snapshot writes is not a required intermediate implementation: it would retain whole-KB transfer/comparison costs. The selected target is to process the changes themselves.

- [ ] A coordinate change looks up/mutates only its affected concept as needed, with no unrelated concept or relationship writes, no full-KB existence prefetch and no full-graph response hydration. A logical update may involve more than one engine operation; measure actual queries and round trips separately.
- [x] Leave unchanged arrows untouched. Changed arrow fields/endpoints require only their affected records and endpoint validation. Avoid delete/recreate when an in-place mutation preserves the schema contract. Preserve subtype, optional/multi-valued attributes, omission-versus-clear behavior and `updated_at` for unchanged values.
- [x] Apply related concept, arrow, deletion and wiki operations together in one caller-owned TypeDB transaction. Record the durable applied batch/sequence in that same transaction so a lost response and retry cannot duplicate effects or regress state.
- [x] Serialize application per KB while allowing independent KBs to progress. Deduplicate stable batch IDs, handle missing-ID deletes idempotently, reject sequence gaps or truly obsolete data epochs, and prevent an older retry from overwriting newer values. Do not retire a failed batch or silently skip dependent work.
- [x] Return a small application acknowledgement with the applied checkpoint. Preserve full graph GETs for actual reads/room loading; do not reintroduce one HTTP wiki read per concept.

The one-coordinate no-scan contract and real Demand readback prove affected-only transfer/mutation with unrelated records, timestamps and arrows unchanged. The remaining open coordinate checkbox concerns its requested physical query/round-trip measurement, not an unfinished delta writer.

### 6.5 Recover latest accepted values and retire entries safely

- [x] On HP restart or room reopening, load a consistent TypeDB graph/wiki snapshot and its applied checkpoint, then replay the journal tail in sequence before announcing the room ready. Coordinate replay with the projection worker so the snapshot and checkpoint cannot describe different database states.
- [x] Protect initialization, knowledgebase reset/deletion, schema migration and any maintenance writer with explicit stream/epoch ownership. An immutable KB ID prevents an old batch from targeting a new KB that reused its slug. Durably accepted batches must not be discarded merely because HP restarted and the volatile room generation changed.
- [x] Rebuild a fresh Y.Doc from the recovered semantic values. Preserve stale-generation rejection and force appropriate client resynchronization; never apply an old binary Yjs delta to incompatible reconstructed history.
- [x] Retire or compact journal entries only after the matching TypeDB checkpoint is durably committed and recovery remains possible. Pin entries needed by in-flight room recovery so projection cannot retire the tail after an older base snapshot was loaded. Journal retention, backup and container recreation must preserve both the accepted tail and its ordering metadata. No replicated broker is required for the agreed HP/container failure model.

SQLite schema version 2 retires applied payloads while retaining immutable batch ID/hash/sequence/receipt metadata. Recovery pins the stream before obtaining its TypeDB snapshot and releases it only after copying and merging the tail; retirement waits for those readers. [ADR-0002](../docs/adr/0002-retire-applied-journal-payloads.md) records the migration and backup constraints. An older TypeDB backup below the retired watermark fails closed rather than losing values silently. Durable maintenance fences separately survive HP restart; a real restart/release smoke returned 503 while fenced and 200 after releasing the exact persisted lease. Interrupted maintenance must not be unfenced merely to resume writes.

### 6.6 Remove quiet-period waiting through a verified clean cutover

- [x] Route all automatic saves, explicit acceptance checks, seed/import writes and projection work through the new coordinator. Remove obsolete full-snapshot collaboration writes, duplicate queues, stale aliases and the TypeDB-before-navigation gate after the new contract passes its owning tests.
- [x] Replace both 600 ms quiet-period sleeps with explicit journal/queue/checkpoint ownership. Acceptance waits only for the required durable append; application waits only for the requested committed sequence. Later edits do not require the whole room to become idle.
- [x] Keep ordinary background-save coalescing where useful, but explicit acceptance must bypass that delay. Do not replace 600 ms with another heuristic delay or treat current "unconfirmed" session status as proof that content changed.
- [x] Migrate routes, HP/backend interfaces, client acknowledgement parsing, progress/error copy and recovery callsites together. Keep "accepted but not yet applied" observable and failures recoverable. Authentication/team-token semantics remain separate work under the provider/auth owner.

### 6.7 Prove durability, proportional work and transition performance

Write the failing contract first at the lowest proving layer. Native tests own change/version/ordering invariants; executable API/component Gherkin owns business save states; Playwright owns cross-service acknowledgement, restart and replay. Use real SQLite and TypeDB commits for durability/rollback proof, not mock echoes or wall-clock assertions alone.

- [x] Prove no-op, one-coordinate, one-concept, one-arrow, topology change, deletion, type/attribute change, wiki-only update/clear and first-seed/import behavior. Unrelated records and timestamps remain unchanged; a one-coordinate save does not read or mutate the full knowledgebase.
- [x] Prove edits arriving during append/projection are retained, delete-only edits invalidate the correct checkpoint, and duplicate/ambiguous retries apply once logically. A failed transaction rolls back graph/wiki mutations and the applied checkpoint together.
- [x] Kill HP immediately after a durable receipt and before TypeDB application. Restart from the same persistent journal volume and recover exact latest graph/wiki values and positions. Repeat with a replaced container, without deleting the volume.
- [x] Interrupt TypeDB, lose a successful commit's response, and retry projection. Restore TypeDB and prove recovery, ordering and dependency correctness. Test journal failure/full-storage behavior and stale KB epochs independently.
- [x] Exercise clean-checkpoint navigation, immediate navigation after a real edit, continuous edits, team/admin subsets and cross-KB switches. Record durable-acceptance latency, client completion, projection lag and recovery time separately; do not count journal acknowledgement as a TypeDB commit.
- [x] Replay production-build Demand journeys on matched fixtures against the original under-one-second total-transition target, now superseded by the revised verification policy. Async projection removes the write dependency only; authentication, schema and initial reads may still depend on TypeDB and must be measured under their owning phases. Do not claim an unavailable database can no longer block all navigation.

Exit gate: acknowledged changes survive HP/container crashes with the journal volume intact; restored rooms show the latest accepted values; TypeDB applies ordered batches atomically and catches up after outages; ordinary small saves perform no full-KB transfer/read/write cycle; save statuses distinguish journal acceptance from TypeDB application; the fixed settling floor is gone. Closing the whole-transition target additionally requires the measured entry/schema/rendering work to fit the remaining budget. This phase is not complete merely because a journal exists or unnecessary snapshot writes were skipped.

### 6.8 Exercised implementation and remaining acceptance

The [measurements](evidence/demand-performance-phase6/measurements.json), [real storage/response-loss smoke](evidence/demand-performance-phase6/failure-smoke.json), [fixture positions](evidence/demand-performance-phase6/fixture-positions.json) and integrity manifest retain the exercised production build, compact spans, repeated-run observations, browser trace and surface captures. The replay used Vite production output through a temporary real static server, not Vite preview; deployment configuration is unchanged except for the required durable journal mount.

150 focused native/API/component checks passed in individually targeted files, including 21 real-TypeDB delta/snapshot contracts, 13 real-SQLite journal boundaries, seven capture contracts, 14 runtime contracts and 26 client provider boundaries. Executable save-state Gherkin distinguishes journal acceptance, pending application and an already durable TypeDB baseline without inventing a receipt timestamp. No complete feature, lane or suite was launched. On 2026-10-09, the owning serial Playwright scenario, `Durably accepted graph and wiki edits survive Hocuspocus container replacement before projection`, passed through the stack owner (one scenario, 28.5 s including runner overhead). With user authorization, the conflicting `demand-phase0` stack was stopped. The recovery fixture now explicitly selects Paragraph formatting before acceptance and verifies it after recovery; exact TypeDB Markdown, graph values and applied-checkpoint assertions remain intact. The run used the service token matching the local Compose override and cleaned up its stack afterward.

Real isolated browser smoke stopped TypeDB, changed a title and coordinates through the graph UI and edited a wiki, received an accepted checkpoint ahead of application, killed HP and force-recreated its container with the same journal volume. The repeated exact-wiki receipt accepted sequence 10 while TypeDB was at 9. Reload restored the exact accepted title, coordinates and authoritative serialized markdown under a new generation; TypeDB caught up. The original music fixture values were restored and read back exactly. A separate real TypeDB probe consumed a successful commit response then injected a transport error at the HP client boundary: projection attempted sequences `1, 1, 2`, the retry changed no graph/wiki timestamp or checkpoint, and the newer values and wiki clear committed afterward.

A real small-filesystem probe exhausted SQLite storage with a 32 MiB append below the pending-payload cap. No receipt was returned; the acknowledged sequence and wiki survived reopening once space was available, and the next valid append used the next sequence. This exposed an automatic SQLite rollback masking the primary FULL error; the worker now retains the original error. The first failed probe's acknowledged WAL was preserved while enlarging its disposable image, not deleted to make the test pass.

Final retirement tests held an older base snapshot while projection committed a newer batch: the payload stayed pinned until recovery copied the exact new value, then its retired watermark advanced. Version-one journal migration preserved accepted values and immutable retry identity. A subsequent real container crash accepted Sandbox sequence 4 while both applied and retired watermarks were 3; the retained tail recovered its exact changed coordinate under a new generation, and the original fixture position was restored. The full-filesystem proof passed again on schema version 2. Deleting the last concept in the real response-loss probe left an initialized empty graph at sequence 3; room opening returned `loaded` with zero concepts/arrows rather than resurrecting the Demand seed. Two native regressions cover both an applied empty stream and an accepted-but-unapplied empty tail.

For three one-coordinate saves on full Demand, the journal append median was 5.338 ms, browser-observed edit-to-receipt median was 211.8 ms, and complete HP projection-request/marker median was 194.325 ms. Backend affected-record work and TypeDB commit are recorded separately, but lookup versus mutation and physical engine-query/driver-round-trip counts are not. The application wait after receiving the receipt was 2.190–41.301 ms because projection could already be progressing while the browser processed the receipt. These measurements are different milestones, not a claim that SQLite receipt latency is a TypeDB commit or an input-presentation metric.

Median production click-to-authoritative-destination readiness over three runs per journey:

| Journey | Total readiness | Longest task |
| --- | ---: | ---: |
| Data Governance → AI Engineering | 1.244 s | 0.134 s |
| AI Engineering → Data Governance | 1.370 s | 0.179 s |
| Admin → Data Governance | 1.336 s | 0.163 s |
| Data Governance → admin | 1.419 s | 0.358 s |
| Research → Sandbox, admin | 1.702 s | 0.317 s |
| Sandbox → Research, admin | 1.659 s | 0.314 s |

Every clean departure reused its accepted checkpoint with zero outgoing acceptance barriers. A coordinate mutation immediately before the real destination click required one barrier and completed in 1.973 s. All expected nodes/edges, dimensions, eight handles, fresh subtitle metadata and 475 wiki roots were retained; team changes preserved the document and cross-KB changes replaced it. Both KB fixtures had identical stored positions/wiki values; the save probe restored Research's original positions and left all unrelated values/timestamps/arrows unchanged.

**The original under-one-second target was unmet in these Phase 6 recordings; current acceptance uses the revised maximum/mean limits below.** The six clean distributions ranged from 1.180 to 1.817 s. Remaining recordings contain authentication/token entry, schema/startup waits and renderer work after the persistence floor is removed. There was no matched old-executable control against the incompatible new acknowledgement protocol; archived earlier timings are historical context, not a paired speedup claim. The additional traced run is retained separately because capture overhead increased its duration.

Large initial application is still slow: the Sandbox seed took 32.204 s inside TypeDB and 32.409 s for HP's complete projection/marker request; all-475-coordinate layout/copy batches took about 11 s each. A 30 s explicit application wait expired during this ordered catch-up, without losing accepted batches. Ordinary one-coordinate saves and complete seeding/layout batches must not be reported as the same workload.

Remaining gates are broader user-owned lanes, physical query/round-trip attribution, coordinated backup/restore operational validation, and Robert Holwerda's human review of backend/data-model, journal migration and maintenance changes. The owning Playwright container-recovery scenario now passes; this is not a claim that the complete cross-service test matrix or deployment acceptance has passed. Storage-full, post-commit response-loss, retirement and empty-graph proof remain real focused checks/manual fault smoke. The primary repeated distributions preceded the final retirement/empty-stream corrections; an additional final-version cross-KB transition completed in 2.183 s with the same production frontend bundle and exact measurement/handle/freshness invariants. That single observation did not close the original subsecond target and cannot establish a per-journey mean against the revised target. Current-build repeated switch evidence comes from Phase 3.


## Phase 4: retain current layout execution and validate completion

Dependencies: Phase 0 established separate fresh/manual-layout blocking, but did not isolate all solver subphases. Layout profiling and any evidence-backed implementation follow Phase 6 persistence and the remaining transition replay. Read-only profiling may proceed independently with separate geometry ownership. Layout is not the cause of the measured existing-graph switches, so it is not a prerequisite for removing persistence waits.

Decision from the 2026-10-11 discussion: retain synchronous fCoSE calculation, followed by the existing local interpolation and one final shared position publication. Do not introduce time-sliced execution, worker execution, solver-progress snapshots, or a new collaborator animation protocol. The installed solver already terminates its iteration loop when `tick()` returns `true`; this decision does not require a solver code change and does not resolve the measured synchronous browser freeze.

### 4.1 Split the current layout into measurable phases

Record conversion and dimension preparation, spectral initialization, iterative solver work, component relocation/packing, finalization, and React Flow interpolation. Record time to first movement, longest blocked task, responsiveness during calculation, rendering frame cost, and total completion time. Attribute calculation and animation separately; early solver termination is not proof of responsive execution.

- [x] Profile the retained solver on actual measured Demand geometry, and exercise browser calculation, first movement, interpolation and final publication separately. Measurements and their environment boundaries are recorded in section 4.6.

### 4.2 Retain solver-driven termination and current animation

- [x] Confirm the installed CoSE solver's synchronous loop uses `while (!layoutEnded) { layoutEnded = this.tick(); }`. Source inspection established the existing behavior; subsequent instrumented runs recorded termination before 5,000 ticks. This is not a new early-termination optimization.
- Keep `numIter: 5000` as the existing iteration-limit parameter, not a requirement to execute exactly 5,000 ticks. The solver can finish earlier through convergence; tree regrowth can require further work before `tick()` returns `true`.
- Let the existing adapter finish actual finalization, tiling and component relocation before extracting final coordinates. Iterative termination alone is not the final-position publication boundary. Optional component packing requires the `layoutUtilities` extension, which is not registered in the current application despite `packComponents: true`.
- Retain measured card dimensions and center-to-top-left conversion.
- Retain the current local interpolation toward the calculated final positions. Its configured duration is one second, with early completion when every node's remaining movement is below 0.5 flow-coordinate units. On completion it calls the final position writer and completion callback; frame scheduling can delay actual completion beyond the configured duration.
- Use the user-approved wider spacing, `nodeSeparation: 600` and `idealEdgeLength: 900`, for retained synchronous layout. It enlarges the fitted graph and reduces overlap; it does not guarantee collision-free solver output. The user explicitly chose to allow residual manual-layout overlaps rather than add a final rectangle-separation pass.

### 4.3 Retain derived edge attachments; defer scheduling alternatives

Keep the Phase 3 incident-edge geometry path during local interpolation: derive attachment choices from displayed node positions, recalculate affected incident edges, and preserve rendered-edge references when handle choices do not change. Attachment IDs remain derived presentation state, not persisted layout data. Moving a card does not require remeasuring its card-relative handles; retain the existing measurement-freshness path for actual card or handle geometry changes.

Do not add separate attachment throttling, frozen attachment choices, or hysteresis as part of this decision. Time-sliced fCoSE and dedicated-worker prototypes are deferred, not remaining implementation tasks in this phase. Reopening either requires a separate explicit decision based on measured blocking and the additional presentation, cancellation and collaboration complexity.

### 4.4 Validate the enriched seed positions

The seed data has already been enriched with positions. Precomputing initial positions is no longer an open task; this section now covers validation rather than a precomputation experiment.

- [x] Verify that a freshly seeded graph uses its stored positions without triggering unnecessary automatic layout.
- [x] Compare stored positions with current measured card sizes and handle geometry. The original Demand seed had 151 measured overlaps; coordinate-only re-enrichment removed them in the fresh corrected seed, with every canonical coordinate and handle retained. Music had no overlaps and was not changed.

The enriched Demand seed is corrected and exercised, not merely assumed valid from coordinate presence. Seed positions do not remove the manual-layout path or its synchronous blocking. Existing knowledgebase positions are not migrated or overwritten by the seed correction.

### 4.5 Validate existing publication, cancellation and ownership

Retain the current collaboration behavior: intermediate animation frames are local to the initiating client; other collaborators receive the final shared coordinates, not solver-progress snapshots. The final position writer updates coordinates in one Y.Doc transaction after exact final local nodes commit. The completion callback subsequently marks the shared claim complete in a separate update. Layout completion remains distinct from durable-save acknowledgement. Manual layout now reuses the existing `auto-seeded-layout` claim key, record shape and stale rule, so manual and automatic layout respect the same owner; no server lease or new progress protocol is introduced.

- [x] Reject obsolete document/request results and check live knowledgebase/team, schema readiness and room generation before calculation, every frame and final publication. Technical boundary contracts cover supersession/document replacement; real navigation published no outgoing layout coordinates and preserved the destination's stored positions.
- [x] Cancel on active dragging, newer authoritative coordinates, membership/endpoints and measured-footprint/freshness changes. Native pointer input and real peer coordinate/endpoint edits preserved newer edits and prevented final layout publication; unaffected local positions restore by node ID.
- Initial layout validation also compares the projected node membership, coordinates and induced edge topology with the current Y.Doc before calculation. Team subsets use the same eligibility filter as canvas projection. A rejected stale coordinate restores the authoritative position without publishing a layout.
- [x] Verify shared claim ownership, simultaneous-claim convergence, obsolete-owner release/completion rejection, the exact 15-second boundary and real expired-claim takeover. A second real client did not start layout while the first client's synchronized claim was running. The owning two-client initially unpositioned-seed scenario passed. This is not a globally exclusive lock under network partition.
- [x] Verify one final coordinate transaction, no intermediate-frame persistence, and collaborator/TypeDB/reload agreement on all final positions.
- [x] Verify reduced motion bypasses node/viewport interpolation while preserving one exact final coordinate transaction and collaborator/reload agreement.

Verification gate: profile the retained execution and animation on the same measured nodes and graphs, and exercise the enriched seed, manual-layout completion, edge geometry and existing collaboration behavior. Do not report the existing `tick()` termination loop as a newly implemented optimization or a measured timing improvement.

Exit gate: stored seed positions avoid unnecessary first-open calculation, manual layout ends with valid shared positions and correctly attached edges, newer edits are not overwritten, and collaborators and reloads agree on the final result. The local selected behavior is exercised. The user-approved exception permits residual manual card overlaps, so collision-free manual geometry is not claimed. The broader goal of remaining responsive during layout is still unresolved; retaining synchronous execution does not close that performance gate.

### 4.6 Exercised implementation and accepted limitations

The [solver phase measurements](evidence/demand-performance-phase4/solver-phases-600-900.json), [initial seed/dimension investigation](evidence/demand-performance-phase4/seed-geometry.json), [corrected first-open seed smoke](evidence/demand-performance-phase4/fixed-seed-smoke.json), [collaborative layout smoke](evidence/demand-performance-phase4/collaborative-layout-smoke.json), [cancellation smoke](evidence/demand-performance-phase4/cancellation-smoke.json), [ownership/reduced-motion proof](evidence/demand-performance-phase4/ownership-reduced-motion-smoke.json), [verification record](evidence/demand-performance-phase4/verification.json) and [integrity manifest](evidence/demand-performance-phase4/manifest.json) retain the actual results and surface captures. All fixture mutations used the isolated `demand-phase4` stack and disposable knowledgebases; no existing user/production graph was repositioned.

Three instrumented Node 24.4.0 runs used the actual 475 measured Demand cards and 873 edges with the shipping proof-quality/5,000-limit/600–900 spacing configuration. Preparation, spectral initialization, iteration, post-layout/tiling, component relocation and coordinate extraction were timed independently. These are Node timings, not browser tasks; nested preparation/solver categories must not be added together. The following medians are milliseconds except tick count.

| Boundary | Median |
| --- | ---: |
| Conversion, included in preparation | 0.191 ms |
| Cytoscape/dimension preparation | 8.201 ms |
| Spectral initialization | 32.102 ms |
| Iterative solver, including tree regrowth/bounds | 883.446 ms |
| Post-layout | 0.021 ms |
| Tiling finalization | 0.017 ms |
| Component relocation | 0.163 ms |
| Coordinate extraction | 0.182 ms |
| Whole calculation | 946.721 ms |
| Ticks before the termination signal | 987 |

Recorded tick counts were 888, 987 and 1,089, each with one termination signal and a 5,000 iteration parameter. Optional component packing was inactive because the application has no registered `layoutUtilities`. The measured dimension transfer was correct for every card, including the existing 48-unit collision-footprint inflation; missing dimensions did not explain the original overlaps.

The real development-browser manual run completed its claim in 2.534 seconds, with a 1.134-second longest task and subsequent interpolation/update tasks of 107–127 ms. Its first recorded moved frame followed the blocked calculation; all intermediate samples still had zero shared coordinate publications. Final publication changed all 475 coordinates once, and the peer agreed exactly. All 3,800 handles matched card boundaries and all 1,746 SVG endpoints matched the outward handle perimeters within 0.002 flow units. These browser recordings use Chrome 154 with a separate Chromium peer and development serving, not the archived Phase 0 production executable, a matched speedup comparison, or certified INP/compositor proof.

The corrected committed seed has zero measured card overlaps on fresh first opening, all 475 canonical coordinates, 475 wiki roots and no automatic claim/calculation. Its non-position payload SHA256 remains `581c59f023d599e8545a47a7d7aee7ff864d4c0cda27cabb8e3c45bc82d0f6f1`. The wider arrangement occupies more space at whole-map fit, as explicitly accepted. Manual output still had two overlapping pairs in the ordinary browser proof and one with reduced motion; the shipping-option Node recordings had 0–3. A wider 600–1500 experiment also left residual overlaps and was not shipped. The user selected **Allow residual overlaps**, so no deterministic collision-separation pass or solver retry was added.

Cancellation proof includes real remote coordinates, a real remote endpoint edit, native dragging and navigation to a different document. Cancelled runs did not publish layout positions; unaffected positions restored and newer changes survived. A hard navigation can leave the outgoing claim running at the peer until the retained stale rule allows takeover, because disconnect may precede transmission of claim release. That does not authorize an obsolete result to publish. The 15-second rule is retained; no heartbeat, lease, or background-session responsiveness guarantee is claimed.

Verification: 25 technical component boundary contracts, four native claim contracts, one native seed-geometry regression and the single named two-client seeded-layout Playwright scenario passed in focused runs. The initial animation contract run had 21 failures out of 22 cases; the seed regression failed on the real 151 overlaps before correction. The production build and targeted lint passed; the existing large-chunk warning remains. The stack owner stopped its isolated services afterward, and browser probes released their tabs. No whole feature/suite, hosted rollout, user-device acceptance or elimination of synchronous/rendering blocking is claimed. Review category: graph UI and seed geometry; existing authentication, data model, persistence acknowledgement and journal contracts are unchanged.

### 4.7 Small measured improvements with animation retained

The user selected two behavior-preserving changes after browser attribution: batch entity atom propagation and narrow the memoized card's props. Node and camera animation remain unchanged, as do solver execution/options, incident-edge choices, shared layout claims, final coordinate publication and durable-save acknowledgement. No worker, scheduler, cache, dependency or generic batching framework was added.

[applyEntityChangesAtom](../my-react-flow-app/src/store/knowledgeGraphAtoms.js) applies only the changed UUID/raw-record pairs in one write action, using the existing record normalizer and null for deletion. It never changes the entity ID index. The [Yjs bridge](../my-react-flow-app/src/hooks/useGraphYjsBinding.js) uses it once per entity-map notification and for initial valid-record hydration; ID and edge observers keep their existing behavior. Partial changes preserve untouched records and IDs, unlike the investigation's full-initialization shortcut.

[CustomNode](../my-react-flow-app/src/components/CustomNode.jsx) is now a thin renderer forwarding only `id`, `data` and `selected` to its memoized card. The card's entity/context subscriptions and editing behavior remain inside that boundary. Changing unused React Flow absolute-position props no longer invalidates the card; no custom comparator or ignored-prop list is maintained.

The [measurement and correctness record](evidence/demand-performance-phase4-improvements/measurements.json) and [source/evidence manifest](evidence/demand-performance-phase4-improvements/manifest.json) retain one before and two after development-browser recordings on the same disposable full-Demand knowledgebase, browser, viewport, canonical starting coordinates and seeded calculation. All node order, geometry and edge-order signatures matched, and all 475 calculated final positions matched exactly.

| Browser boundary | Before | After run 1 | After run 2 |
| --- | ---: | ---: | ---: |
| Mean ordinary animation/update task | 133.4 ms | 106.6 ms | 99.9 ms |
| Final update task | 304.4 ms | 200.8 ms | 203.2 ms |

The validated live-store probe observed one 475-entity snapshot notification, one unfinished-list notification and one 475-coordinate transaction whose synchronous duration was 4 ms. Visible intermediate animation frames remained; the synchronous initial task still ranged from 992 to 1,161 ms in these recordings. These limited development/profile recordings establish the exercised improvement, not a production timing distribution, hosted acceptance or an elimination of browser blocking.

Verification: five native state contracts and three real-card component contracts passed. The state contracts cover partial updates, untouched-reference/index preservation, deletion, key/record normalization and complete derived-subscriber snapshots. The real card moved without rereading unchanged metadata; data/selection styling, entity updates and blocked editing still worked. Actual peer edits, an incremental addition/deletion, all 475 final coordinates, 873 edges, 3,800 handles, TypeDB projection and reload parity were exercised. The single named two-client initially unpositioned-seed scenario also passed after both changes. Production build passed with the existing large-chunk warning; focused lint retained only the already-recorded CustomNode helper-export error and measurement-effect dependency warning. No whole feature/suite was launched. Browser tabs were released and the owning test runner stopped the isolated services.



## Phase 5: diagnose periodic reconnects and listener retention

Dependencies: Phase 0 socket captures and forced-GC retention evidence are available. Bring retention attribution and timeout diagnosis forward alongside Phase 1, under the same provider/auth integration owner; they need not wait for layout. Any recovery or listener fix still depends on identifying its specific cause and owning correctness contract.

Status: local diagnosis, selected lifecycle fixes and focused acceptance proof are complete. The server timeout policy is unchanged. Periodic hidden-tab socket loss remains, but ordinary recovery no longer replaces the provider or document. Human security review and hosted/device acceptance are not complete.

### 5.1 Find the actual close initiator

Start with the observed genuinely hidden-tab pattern: code `4408`, `Connection Timeout`, about 61-second cycles while the visible tab stayed stable over the same 11.89-minute interval. Record provider, server, proxy, authentication, and browser suspension causes separately; capture close direction/initiation and renewal traffic in both directions. Neither a previously reported roughly 33-second interval nor the measured hidden-tab interval proves that the provider initiated closure or that throttling caused it.

### 5.2 Make transport recovery reason-aware

For ordinary transient loss, evaluate preserving the provider and same-generation Y.Doc and using the provider's transport retry. Preserve the explicit application preflight/document replacement path for changed generations, unavailable graph data, and authentication failure.

Do not apply the ordinary-loss policy to a team/token change. Preserve offline-edit grace, mutation guards, and persistence confirmation. Confirm recovery after server room eviction as well as a short socket interruption.

Do not add forceSyncInterval as an unmeasured heartbeat shortcut. It requests document synchronization. If a keepalive fix is necessary, choose it after identifying which timeout and traffic direction are involved, and measure its traffic and background behavior.

### 5.3 Attribute and correct retained provider/listener lifetimes

The Phase 0 retaining path starts at the current Y.Doc observer Map/Set and reaches a replaced provider through a closure/context. Identify the callback and all owners before choosing the repair. The source-inspected Awareness destroy-listener defect is a candidate, not yet proof that it accounts for the retained providers.

For a confirmed Awareness lifetime defect, prefer a compatible upstream fix. Otherwise maintain a narrow dependency patch that unregisters the document destroy callback when the Awareness instance is destroyed. Do not manipulate Y.Doc private observer tables in application code. Check provider ownership before changing shared Awareness lifetime, and verify that the specific retaining path disappears after forced GC.

Exit gate: healthy foreground idle sessions do not churn providers; the diagnosed background timeout/resume behavior meets the agreed recovery contract; pending edits survive ordinary loss; stale-generation/auth failures remain safe; repeated replacement cycles do not accumulate retained obsolete providers, Awareness instances, or bindings after GC. Verify team/token replacement separately from ordinary loss, with comparable ending projections and a sufficiently long run to distinguish retention from a plateau.

### 5.4 Exercised implementation and remaining acceptance

The [measurement record](evidence/demand-performance-phase5/measurements.json),
[focused verification](evidence/demand-performance-phase5/verification.json), and
[integrity manifest](evidence/demand-performance-phase5/manifest.json) retain the
actual production executable comparison, sanitized retaining paths, browser
captures and focused stack-owner outputs.

The genuinely hidden Chrome 154 tab recorded nine socket losses over 600,518 ms.
The visible tab recorded none. Repeated intervals were 61,886 to 62,016 ms. Each
hidden loss received a server Hocuspocus CLOSE message with `Connection Timeout`,
followed by the WebSocket `4408` close. The installed server's 30-second inbound
message checker produces that sequence. A controlled debugger suspension also
received the server close, with a provider-watchdog race on resume. The exact
browser timer scheduling responsible for missing renewal traffic is not isolated.
There was no reverse proxy on the local collaboration connection, and no evidence
assigns the loss to authentication expiry. This is not hosted close-initiator proof.

All nine hidden recoveries reused the same provider, document and generation;
resynchronization followed the WebSocket close in 1,957 to 2,366 ms. Six separate
short-interruption production runs recovered in 1,210 to 1,280 ms with the same
identities and accepted checkpoint. These are synchronization intervals, not
complete graph-readiness, INP or durable-write timings. No heartbeat,
`forceSyncInterval`, timeout extension or retry-count workaround was added.

[useYjsProvider](../my-react-flow-app/src/hooks/useYjsProvider.js) now delegates
ordinary loss to the provider's authenticated transport retry. Fenced generations,
unavailable graph data and the protocol-only room-eviction close return to startup
preflight. Team/token changes still replace the authenticated provider. A rejected
token, startup HTTP 401 or authentication failure blocks editing immediately;
obsolete connect/sync callbacks cannot clear that failure. Ordinary loss retains
the existing editing grace and journal-acceptance rules.
Authentication rejection also disables the chooser's automatic single-choice entry.
Previously that path reopened the rejected knowledgebase repeatedly. The dedicated
real-server regression failed before the change and passed after it: the chooser
remained usable, a manual retry authenticated, and a graph edit reached the peer.
Rejected credentials cancel a pending acceptance without losing an older accepted
checkpoint, and never receive the ordinary offline-deadline IME exception.

Two retention causes were separated. Owned Awareness destruction left its
anonymous document-destroy listener registered. Real standalone ESM/CJS probes
retained 24 retired Awareness instances but zero retired providers. The
[hash-checked dependency patch](../my-react-flow-app/patches/y-protocols-awareness.mjs)
unregisters that exact callback through public `doc.off`, preserving live presence
and document destruction. Both exports are patched, with no new installer package.
A compatible upstream fix was unavailable in the published 1.0.7 release.

The browser retained all replaced providers even after that patch. The current
provider's `configuration.onAuthenticationFailed` callback reached its hook render
context, which held the previous provider state and linked to earlier callbacks.
Keeping owned providers/documents only in refs, with revision notifications for
rendering, removed that chain. The isolated real-hook regression failed with 13
retained providers and passed with one. Archived source maps associate a `J`
closure with the old document-update handler, but the historical heap path lacks
its source position; that name alone does not certify the exact Phase 0 callback.

Matched Chrome 150 production groups alternated the actual 268/435 and 210/251
team projections, always ending in the latter. Both provider and owned Awareness
counts followed this table after two forced-GC calls at every checkpoint. The
before build already had the Awareness patch and ordinary-recovery change, so
this comparison isolates the remaining render-context retention repair.

| Checkpoint | Live instances before, per type | After, per type |
| --- | ---: | ---: |
| Baseline | 1 | 1 |
| After 12 team switches | 13 | 1 |
| After 48 team switches | 49 | 1 |
| After another 60 seconds idle | 49 | 1 |

Twelve further Research/Sandbox switches replaced both document and provider,
authenticated the correct room, and ended with one live tracked document,
provider and Awareness after GC. Observer counts stayed constant. Twelve additional
reauthentications with a real wiki open retained one provider, one Awareness and
one BindingV2, with unchanged wiki text. An earlier wiki probe pinned DOM handles
through DevTools; disposing them removed that apparent retention without a product
change. These finite checks do not establish zero heap growth, retained-byte
attribution, every possible binding lifetime, OOM safety or an indefinite plateau.

Verification passed 21 native session/mutation contracts, 34 focused Chromium
ownership/recovery contracts, three native Awareness contracts in each export
format, and the isolated hook lifetime contract covering token and knowledgebase
replacements. The owning same-generation
Playwright scenario passed with offline graph and real wiki UI edits, the same
provider/document/generation, journal acceptance, remote wiki visibility and TypeDB
application. The evicted-generation scenario now observes the application's actual
old provider rather than constructing an alternate transport; it passed explicit
authentication rejection, new document/generation ownership and exact saved-graph
preservation. The credential-rejection/manual-retry scenario also passed, and final
production Nginx smoke independently confirmed the usable chooser and authenticated
34-node/53-edge recovery. Each scenario ran separately through the serial stack owner.

Fresh host/container installs applied identical patched bytes and repeat installation
was idempotent. The production build and focused lifecycle lint passed. Existing
dependency advisories and the TypeDB driver's Node engine warning remain; the
discarded installer dependency's advisory chain was removed. Whole features/suites
were not run. Review category: security-sensitive because authentication rejection
now blocks editing; Robert Holwerda's human review is required. No deployment or
universal background-network acceptance is claimed.


## Phase 7: memory and other affected journeys

Dependencies: specific measured retention or slow journeys. Phase 0 provider retention already qualifies; its attribution/fix belongs with the early Phase 1/5 lifecycle work, not at the end of the rendering/layout sequence. Other memory, search, and public-path changes remain evidence-dependent.

### 7.1 Browser memory

Use the existing same-final-team forced-GC checkpoints and retaining path as the starting baseline. Coordinate provider-retention attribution with Phase 5 rather than implement a second lifecycle fix here. Extend comparison to longer runs, ordinary reconnects, knowledgebase switches, one/several tabs, post-GC heap, and OS memory. Attribute retained sizes and distinguish a plateau from persistent growth; identify retained providers, Y.Docs, Lexical bindings, wiki roots, or detached DOM before choosing further fixes.

Fix actual retention first. If legitimate mounted graphs still exceed user-device limits, evaluate viewport rendering or suspending background canvas updates. Define catch-up and unconfirmed-edit behavior before suspending collaboration. Lazy wiki-root hydration is a larger collaboration change and requires its own decision and correctness proof.

No server RAM figure or connection count is accepted as proof of browser OOM.

### 7.2 Wiki search and detail panels

If typing/autocomplete is slow, measure search versus result-list rendering. Consider result limits or virtualization with complete keyboard/search behavior, and stable graph indexes for wiki-link status and related-node lookups. Avoid silently removing discoverable results merely to shorten the list.

### 7.3 Public graph reads

If public domain selection or wiki access is slow, measure the full-read-before-projection path. Consider query-side domain projection and a narrower visibility lookup, preserving the exact public publication/access contract. Treat these as separate journeys from the editor.

Exit gate: no persistent post-GC growth attributable to the changed lifecycle, and any reported public/wiki delays have their own before/after proof or an explicit measurement-based exclusion.

## Execution order and dependencies

| Order | Work | Prerequisite | Parallel work permitted |
| --- | --- | --- | --- |
| Completed baseline | Admin login, team/knowledgebase switches, interaction, persistence, idle and switch-retention captures | Local reproduction/trace/environment gate satisfied; archived evidence retained | Preserve unresolved attribution/correctness questions |
| Implemented transition/rendering work; revised switch timing passed locally, review/coverage gates open | Phase 1 coherent transitions and Phase 3 refresh batching, projection/geometry and card subscription isolation | Exact identity/projection/geometry contracts and all six shipping switch groups pass the revised maximum/mean limits locally | Current-build normal admin login and hosted/user-device acceptance remain open; Phase 3 guard dependency changes require human review |
| Persistence implementation, open acceptance gates | Phase 6 semantic deltas, durable SQLite journal, TypeDB projection, restart replay and safe payload retirement implemented locally | Focused proof, real crash/full-storage/response-loss/retirement smoke and the owning Playwright container-recovery scenario passed; broader lanes, query attribution, backup operations and human review remain open | Entry/auth/schema and initial-render profiling with separate contracts; hosted deployment hygiene |
| Implemented locally; hosted rollout unverified | Phase 2 production static deployment | Routing/config/cache and matched dev/production entry/switch proof passed locally | Other phases; deployment alone does not close the switch target |
| Implemented and exercised locally; human/hosted gates open | Phase 5 server timeout attribution, ordinary native transport recovery, owned Awareness patch and render-context retention repair | Real hidden/visible idle capture, matched 48-switch GC groups, 12 KB switches, offline graph/wiki acceptance and actual stale-generation rejection passed | Hidden sockets still time out; timeout policy is unchanged; broader binding/heap and hosted/device acceptance remain open |
| Implemented and exercised locally; responsiveness remains open | Phase 4 retained synchronous layout safety, profiling and seed-position correction | Focused contracts and two-client seeded scenario passed; browser cancellation, final publication and reduced motion exercised | Time-slicing/workers are deferred; residual manual overlaps explicitly accepted |
| Later evidence-dependent work | Phase 7 other memory, search and public-path changes | Specific retained objects or separately slow journeys; no broad search bottleneck established | Public-read consistency must account for Phase 6 projection lag |

The team-transition and reconnect work shares provider/auth context. The journal, projection worker, backend transaction/checkpoint and restart replay share one persistence integration owner; that owner coordinates client acceptance checkpoints with provider recovery. Rendering and layout share node geometry and measurement. Define shared interfaces before parallel edits.

## Verification policy

Use production-build browser recordings for performance conclusions, while retaining dev-build comparison data. Hold fixture, viewport, device, and action constant. Record graph/subset sizes and report repeated-run distributions rather than one favorable run.

Choose explicit performance targets from the recorded baseline before claiming implementation acceptance. Long-task duration, initial feedback/input-to-next-frame delay, subsequent blocked intervals and paint/frame gaps, correct-projection readiness, layout time, reconnect count and post-GC retention are separate metrics. For Phase 6, measure durable journal acceptance, TypeDB application lag and crash-recovery time independently. A quick modal or journal receipt does not certify the complete transition or a TypeDB commit. Label rAF, renderer Paint, compositor presentation and INP precisely.

The current whole-transition acceptance target, revised by the user on 2026-10-09, is:

- **Maximum: at most 4 seconds for every measured run.**
- **Average: arithmetic mean strictly below 2 seconds for each repeated journey.** Compute from individual run durations, not medians. Do not pool fast and slow journeys to hide a failing journey, or discard slow valid runs.

Completion still requires the correct authenticated room/token and expected projection, every card dimension and connection handle measured, and current subtitle freshness, followed by the existing two animation frames. Modal insertion or an early paint is not completion. These limits do not authorize main-thread freezes or weaken correctness, mutation, durability or recovery requirements. They are performance acceptance criteria, not test/request timeout settings. Archived recordings retain their original under-one-second labels for historical accuracy.

Re-evaluating all 18 shipping transition runs in the [Phase 3 measurements](evidence/demand-performance-phase3/measurements.json) gives the following results, in seconds. Each journey has three runs and passes both revised limits.

| Journey | Arithmetic mean | Maximum observed |
| --- | ---: | ---: |
| Data Governance → AI Engineering | 1.108 | 1.131 |
| AI Engineering → Data Governance | 1.181 | 1.219 |
| Data Governance → admin-wide | 1.126 | 1.184 |
| Admin-wide → Data Governance | 1.139 | 1.159 |
| Research → Sandbox, admin-wide | 1.244 | 1.259 |
| Sandbox → Research, admin-wide | 1.234 | 1.243 |

This closes the revised timing gate for those locally recorded switch journeys, not universal network/device or deployment acceptance. Normal admin login on the current shipping build has not been remeasured. The older Phase 2 login/chooser observation was 2.114 seconds from one run, so it does not establish a below-2-second mean for that journey. Human review and the remaining layout, reconnect, recovery and operational gates are unchanged.

For Phase 6, the navigation safety gate is a durable journal receipt covering the latest flushed edits, or a matching cached accepted checkpoint. It is not a fresh TypeDB save on every departure. Record the frequency and timings of clean, newly edited and already-in-flight cases rather than assuming that inactivity means acceptance. Report authentication/schema/read dependencies separately when TypeDB is unavailable.

Follow test-first at the lowest proving layer:

- Native Vitest/pytest for transformation, changed-key/deletion capture, stale-result rejection, cancellation, dirty-version retention, ordered batches and atomic transaction/checkpoint invariants.
- Executable component Gherkin for deterministic projection and transition behavior.
- Playwright for actual authentication, generation recovery, durable journal receipts, HP/container restarts, TypeDB outages/catch-up, ambiguous retry responses and multiple clients.
- Browser traces and disposable characterization probes for performance. Do not make machine-sensitive timing assertions the sole regression protection.

The existing same-knowledgebase scenario verifies identity, projection, reconnection, and wiki preservation, but does not establish Demand-scale responsiveness. Extend it only for its owning behavioral contract and add a distinct realistic performance journey.

A focused existing scenario can be run through the stack owner:

```bash
cd my-react-flow-app
npm run test:e2e -- -- e2e/features/knowledgebase-switching.feature -g "Switching teams within one knowledgebase applies each team subset" --project=chromium-serial --no-deps --workers=1
```

Before execution, check that the scenario still belongs to that project and lane in the current test configuration. For a complete feature or suite, provide the exact stack-owner command to the user rather than running it autonomously.

## Delivery and rollback

Each implementation PR contains one purpose, the owning behavior tests, the exercised smoke journey, a before/after measurement, and the review category. Spikes report findings without claiming an implemented fix.

Deploy one causal change at a time when practical. Keep artifacts sufficient to compare the prior and new build. Roll back the owning deployment/PR if access, editing safety, layout correctness, or durability regresses. Do not keep obsolete code paths indefinitely as performance fallbacks.

Phase 6 rollback must preserve every durably accepted entry. Stop/fence acceptance and projection as needed, retain the journal volume and tail, and replay or drain accepted work before returning to the old persistence path. Do not load TypeDB alone while it is behind, delete the journal, or silently abandon acknowledged batches. The migration and rollback procedure needs human review with the data-model change.

Remove temporary instrumentation and prototypes after the decision. Preserve the compact baseline here and the linked Phase 0 archive with its build/fixture/action manifest for implementation comparisons. Archive subsequent before/after recordings with stable references and checksums; do not rely on temporary machine paths. Update the owning deployment, collaboration, or persistence documentation after verified implementation.

## Completion criteria

- [ ] Admin login and both team/knowledgebase switch journeys meet the revised whole-transition limits: every run at most 4 seconds and arithmetic mean below 2 seconds per journey, with complete authoritative readiness. The six Phase 3 switch groups pass locally; current-build normal admin login and hosted/user-device acceptance remain open.
- [x] Team-context loading never temporarily removes required subset restrictions or permits edits with mismatched identity/context; covered locally at the owning layers and in held-schema smoke.
- [x] Rapid entry/schema switching, failure, and stale responses resolve safely to the latest intended context; covered by focused context/ownership contracts.
- [ ] Fresh and manual Demand layouts remain responsive, cancel safely, and publish one correct final shared layout.
- [ ] Ordinary dragging, selection, and remote edits avoid unnecessary graph-wide work and meet the measured interaction target.
- [ ] Production serves an optimized frontend without breaking local development or deployment-specific endpoints.
- [ ] Idle reconnect behavior is explained and corrected where defective; identity/generation changes remain secure. Phase 5 local server-timeout attribution, provider reuse and recovery safety passed; hosted/background policy acceptance remains open.
- [ ] Repeated lifecycle changes do not cause unbounded retained browser objects after GC. Phase 5 eliminated the measured provider/Awareness chains in 48 team and 12 KB switches; broader binding lifetimes, retained sizes and indefinite memory behavior remain unverified.
- [x] Ordinary small saves send/read/mutate only affected records and return a small acknowledgement; unchanged values, unrelated arrows and timestamps are not rewritten.
- [x] Journal acknowledgement covers the latest flushed edits, survives HP/container crashes with the persistent volume intact, and allows navigation without waiting for TypeDB application.
- [x] Restart and room-reopen recovery restores exact latest accepted graph/wiki values by replaying the unapplied tail; raw CRDT-history preservation is not required.
- [x] TypeDB projection, explicit deletes/wiki clears and applied checkpoints commit atomically, remain ordered and retry-safe, and catch up after failures without losing accepted changes.
- [x] Both 600 ms waits and obsolete full-snapshot collaboration writes are removed through the tested cutover, without weakening authentication, generation guards or accurate save status.
- [ ] Each suspected cause has an exercised before/after result or a documented evidence-based exclusion, with baseline evidence durably archived and limitations retained.
- [ ] No temporary probes, unfinished alternative implementations, or obsolete compatibility paths remain.

## Source map

Local links refer to the current checkout. Line numbers can move during implementation.

- [Team choice and token entry](../my-react-flow-app/src/components/IdentityPanel.jsx)
- [Knowledgebase entry helper](../my-react-flow-app/src/utils/kbEntry.js)
- [Context lifecycle, projection gate, and identity mutation guards](../my-react-flow-app/src/App.jsx)
- [Context-scoped schema readiness and retained presentation metadata](../my-react-flow-app/src/store/schemaAtom.js)
- [Schema discovery and fail-closed loading](../my-react-flow-app/src/hooks/useSchemaDiscovery.js)
- [Transition state](../my-react-flow-app/src/store/knowledgebaseTransitionAtom.js) and [wait modal](../my-react-flow-app/src/components/KnowledgebaseTransitionModal.jsx)
- [Visible-entity subset and full node projection](../my-react-flow-app/src/App.jsx)
- [Reference-preserving projection, topology distances and incident-edge derivation](../my-react-flow-app/src/utils/graphProjection.js)
- [Controlled selection/no-op changes](../my-react-flow-app/src/utils/flowNodeChanges.js), [incremental bounds](../my-react-flow-app/src/utils/graphGeometryIndex.js) and [bounds hook](../my-react-flow-app/src/hooks/useGraphBounds.js)
- [Auto-layout measurement and ownership gate](../my-react-flow-app/src/App.jsx)
- [Provider lifecycle and token dependencies](../my-react-flow-app/src/hooks/useYjsProvider.js)
- [Final layout position transaction](../my-react-flow-app/src/hooks/useGraphYjsBinding.js)
- [Layout computation adapter](../my-react-flow-app/src/utils/cytoscapeLayout.js)
- [Current position animation](../my-react-flow-app/src/hooks/useFlowAnimation.js)
- [Production deployment build](../docker-compose.yml), [frontend image targets](../my-react-flow-app/Dockerfile) and [static routing/cache policy](../my-react-flow-app/nginx.conf)
- [Server overlay](../docker-compose.server.yml)
- [Affected-record TypeDB transactions and applied checkpoints](../backend/app/services/graph_service.py)
- [Hocuspocus load and persistence](../hocuspocus-server/src/extensions/typedb-sync.js)
- [Delta backend route and consistent snapshot read](../backend/app/routers/graph_v2.py)
- [Captured-revision acceptance ownership](../hocuspocus-server/src/acceptance-operation.js)
- [Applied-checkpoint flush and maintenance controls](../hocuspocus-server/src/control-server.js)
- [Current runtime debounce, room initialization and store wiring](../hocuspocus-server/src/runtime.js)
- [Warm room registry](../hocuspocus-server/src/room-registry.js)
- [SQLite worker and durable sequence allocation](../hocuspocus-server/src/journal-worker.js)
- [Journal projection, recovery and durable maintenance fencing](../hocuspocus-server/src/journal-coordinator.js)
- [Owning team-switch scenario](../my-react-flow-app/e2e/features/knowledgebase-switching.feature)
- [Team-switch setup and held-schema assertions](../my-react-flow-app/e2e/steps/knowledgebase-switching.steps.ts)
- [Existing persistence characterization](graph-persistence-performance.md)
- [Actual entity-map update shape and stable UUIDs](../my-react-flow-app/src/hooks/useGraphYjsBinding.js)
- [Historical shared-stack persistence measurements and limitations](evidence/demand-performance-phase0/backend-persistence-baseline.json)

## Primary technical references

- [Vite static deployment](https://vite.dev/guide/static-deploy)
- [React StrictMode](https://react.dev/reference/react/StrictMode)
- [React Flow performance](https://reactflow.dev/learn/advanced-use/performance)
- [React Flow viewport rendering option](https://reactflow.dev/api-reference/react-flow#onlyrendervisibleelements)
- [Pinned fCoSE adapter](https://raw.githubusercontent.com/iVis-at-Bilkent/cytoscape.js-fcose/v2.2.0/src/fcose/cose.js)
- [Pinned fCoSE layout wrapper](https://raw.githubusercontent.com/iVis-at-Bilkent/cytoscape.js-fcose/v2.2.0/src/fcose/index.js)
- [Pinned CoSE tick loop](https://raw.githubusercontent.com/iVis-at-Bilkent/cose-base/v2.2.0/src/CoSELayout.js)
- [CoSE-Bilkent interleaved scheduler example](https://raw.githubusercontent.com/cytoscape/cytoscape.js-cose-bilkent/master/src/index.js)
- [Hocuspocus provider configuration](https://tiptap.dev/docs/hocuspocus/provider/configuration)
- [Pinned provider receipt watchdog](https://raw.githubusercontent.com/ueberdosis/hocuspocus/v4.6.0/packages/provider/src/HocuspocusProviderWebsocket.ts)
- [Pinned server awareness broadcasts](https://raw.githubusercontent.com/ueberdosis/hocuspocus/v4.6.0/packages/server/src/Document.ts)
- [Pinned Awareness lifecycle](https://raw.githubusercontent.com/yjs/y-protocols/v1.0.7/awareness.js)
- [Browser performance recordings](https://developer.chrome.com/docs/devtools/performance/reference)
- [Browser memory diagnosis](https://developer.chrome.com/docs/devtools/memory-problems/)
- [Yjs map-key add/update/delete events](https://docs.yjs.dev/api/shared-types/y.map)
- [Yjs incremental updates and replay](https://docs.yjs.dev/api/document-updates)
- [Yjs internal identifiers, deletions and snapshots](https://raw.githubusercontent.com/yjs/yjs/main/INTERNALS.md)
- [Hocuspocus change and persistence hooks](https://tiptap.dev/docs/hocuspocus/server/hooks)
- [Hocuspocus debounce configuration](https://tiptap.dev/docs/hocuspocus/server/configuration)
- [SQLite WAL storage and local-filesystem constraints](https://www.sqlite.org/wal.html)
- [SQLite commit durability and synchronous settings](https://www.sqlite.org/pragma.html#pragma_synchronous)

