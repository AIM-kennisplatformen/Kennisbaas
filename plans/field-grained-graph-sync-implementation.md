# Field-grained graph synchronization implementation plan

Status: Implementation steps 1 through 12, focused cross-service/UI verification, documentation and the isolated maintenance/rollback rehearsal are complete in the working tree. The unchecked step 13/14 release gates below await user-owned broad-lane results and human/production approvals. No commits, branch moves or production cutover have been performed.

Source of truth: [Field-grained graph synchronization transition](field-grained-graph-sync.md). This document breaks that design into executable steps. If implementation exposes a conflict with the source design, resolve it explicitly rather than silently weakening an invariant.

## Scope and execution rules

Preserve the selected decisions: version-1 sparse upserts, an atomic position value, a replaceable typed group, and one coordinated maintenance cutover. Keep flat public records, existing identifiers and epochs, journal ordering, and the current durability guarantee. Do not introduce strict create/patch operations, a shared package, a database or journal schema migration, or a mixed-format compatibility layer.

Follow the [repository test-first policy](../my-react-flow-app/CLAUDE.md#mandatory-test-first-at-the-lowest-proving-layer). For each small behavior, update its owning executable contract, observe the expected failure, implement the change, and verify that contract before adding the next behavior. Do not write all tests against an imagined implementation in advance.

Most verification belongs in unit and integration tests. Use real Yjs documents for merge behavior, real SQLite for durability, and real TypeDB for database behavior. Browser component tests own deterministic UI behavior. Gherkin remains mandatory for business-readable behavior, regardless of runner. Do not duplicate a business scenario across runners. Lower-layer boundary cases and a higher-layer transport journey prove different contracts.

A passing test is not the final smoke proof. Exercise each changed public operation directly at its owning layer, inspect its resulting values, and record the actual command and result. Step 13 adds the real production-build UI proof. Temporary diagnostics must not become a new telemetry subsystem.

These steps belong to one coordinated release. Intermediate combinations are not safe to deploy. Obtain language-server references before changing exported operations, migrate all callers, and remove obsolete replacement APIs without aliases or shims.

## Roadmap and dependencies

The order below is the default execution order. Dependencies show which work can be developed independently after the shared contract is fixed. They do not authorize deploying an intermediate combination.

| Step | Deliverable | Depends on | Primary verification |
| --- | --- | --- | --- |
| 1 | Schema metadata and mapping contract | None | Backend schema contracts |
| 2 | Runtime-local nested record operations | 1 | In-process tests with real Yjs |
| 3 | Field-proportional ordinary database updates | 1 | Real TypeDB integration |
| 4 | Structural type conversion and explicit clears | 3 | Real TypeDB integration and API behavior |
| 5 | Server hydration, seeding and derived metadata | 1, 2 | Server integration |
| 6 | Deep logical-change tracking and semantic cache | 5 | Server native tests |
| 7 | Frozen sparse capture and version-safe acknowledgement | 6 | Controlled acceptance races |
| 8 | Sparse journal restart and recovery equivalence | 4, 7 | Real SQLite plus database readback |
| 9 | Frontend binding, flat snapshots and save tracking | 2 | Browser component and unit tests |
| 10 | Application mutations and stale edit sessions | 9 | Browser component behavior |
| 11 | Layout, remaining readers and test helpers | 10 | Browser component and technical tests |
| 12 | Client/server live-format enforcement | 5, 9 | Runtime/provider integration and browser presentation |
| 13 | Cross-service proof and release regression checks | 8, 11, 12 | Focused E2E, UI smoke and owning lanes |
| 14 | Documentation, maintenance and rollback rehearsal | 13 | Isolated production-style rehearsal and human review |

After step 2, backend steps 3–4, server steps 5–7, and frontend steps 9–11 can have separate owners. One integration owner maintains the common shape, clear semantics and format constants. Step 8 joins persistence work; step 13 joins all runtime paths. Do not independently invent alternate type-group or clear semantics.

## Step 1: Establish schema metadata and field ownership

- [x] Complete step 1.

**Files:** [backend schema catalogue](../backend/app/models/schemas.py), the existing schema endpoint, [server backend client](../hocuspocus-server/src/backend-client.js), and the existing frontend schema consumers.

1. Confirm which fields are common, type-specific, derived, identity-only, and read-only metadata for concepts and arrows.
2. Expose generated arrow `multi_valued` and `persisted_required` metadata. The latter preserves actual database requiredness independently of UI `required`. Reuse generated value types; do not hardcode another domain schema.
3. Define the inputs consumed by both runtime-local record modules. The server must retain the full existing catalogue instead of retaining only wiki templates. Reuse one catalogue response for graph mapping and templates.
4. Preserve backend-owned aliases such as `label`/`label_value` and `duration`/`duration_value`. Keep database requiredness distinct from UI completion hints.
5. Confirm representative mapping examples for creation, optional clear, list clear and type replacement. Put executable examples in the owning tests, not a new cross-package test framework.

**Verification and exit gate:** Existing schema/API owners prove that the returned concept and arrow descriptors support correct field routing and clears. Mapping does not guess missing metadata. Startup failure when required metadata is unavailable is integrated in step 5. No TypeDB schema sources change.

## Step 2: Implement nested record operations in each runtime

- [x] Complete step 2.

**Files:** Small graph-record modules in the existing frontend and server source trees, plus existing normalizers. Module names are implementation details; no new shared package or build context is required.

1. Construct each entity/edge as a stable outer Y.Map with its complete initial typed map and, for entities, one immutable JSON `{x, y}` position value.
2. Implement common-field routing, current-typed-scope attribute edits, optional scalar removal and atomic list replacement.
3. Implement explicit type replacement. Build a fresh target typed map, preserving compatible values and existing defaults without inventing missing required values. Do not allow an in-place `typed.type_name` setter.
4. Implement flat immutable snapshot mapping. Preserve public names, optional values and read-only metadata. Do not expose Y.Map references as UI records.
5. Make existing-record setters non-creating. Reject stale typed-scope mutations and mutations to immutable identity/read-only fields through existing feedback conventions.

**Verification and exit gate:** Exercise our operations with real synchronized Y.Doc replicas and controlled update exchange. Cover independent node and edge fields, same-field convergence, complete position pairs, parent deletion versus child edits, type replacement versus common edits, and type A → B → A versus an edit targeting the original A scope. Check flat semantic values after merging, not a preferred winner for concurrent scalar writes. Ordinary setters preserve the outer map identity and cannot resurrect a missing record.

## Step 3: Narrow ordinary backend update reads and writes

- [x] Complete step 3.

**Files:** [graph service](../backend/app/services/graph_service.py), [delta integration tests](../backend/tests/test_graph_service_delta.py), and existing backend query helpers where needed.

1. Resolve existence and concrete type without hydrating the full record.
2. Read only supplied ownership values needed for validation, no-op detection and replacement. Use the pinned driver/generated metadata and existing raw-query-in-transaction convention where necessary.
3. Replace only changed ownerships and the intended `updated_at` value. Preserve no-op timestamp behavior.
4. For edge label, description and direction edits, do not hydrate or validate unchanged endpoints. Resolve roles for creation, explicit endpoint edits and structural conversions only.
5. Preserve sparse upsert behavior for missing durable records, stream checks, deduplication and the caller-owned graph/wiki/checkpoint transaction.

**Verification and exit gate:** Against real TypeDB, update one field and read back the target and unrelated attributes/roles. Cover aliases, no-op timestamps, explicit endpoint changes and invalid dependency rollback with an unchanged checkpoint. Use temporary query diagnostics to demonstrate narrow read/write scope. Do not pin exact query counts or test source text. Prove the pinned APIs before removing the broader ordinary-update path.

## Step 4: Preserve type-change clears through database conversion

- [x] Complete step 4.

**Files:** [graph service](../backend/app/services/graph_service.py), [delta API](../backend/app/routers/graph_v2.py), [delta tests](../backend/tests/test_graph_service_delta.py), and [backend graph-delta feature](../backend/tests/bdd/features/graph-delta.feature).

1. Accept target `type_name`, target typed values and explicit source-only null clears within the existing version-1 record payload.
2. Validate removal names against the generated catalogue before target construction. Historical tombstones can outlive the durable source type in repeated captures, intermediate-type round trips and missing-record upserts. Treat known null removals of an already-absent ownership as idempotent, while rejecting unknown names and incompatible non-null values. Do not feed source-only nulls into a target generated model.
3. Preserve UUIDs, common fields, compatible attributes, wiki content and incident relations through the existing broader structural conversion path.
4. Retain ordinary optional-null, empty-list and wiki-clear semantics. Keep type conversion distinct from a common-field patch.

**Verification and exit gate:** Real TypeDB readback proves that removed source attributes disappear, target attributes are valid, common values and relations survive, and invalid conversions roll back both data and checkpoint. Update the existing executable API contract for business behavior without changing the public batch version or adding lifecycle operations.

## Step 5: Convert server hydration, seeding and wiki metadata

- [x] Complete step 5.

**Files:** [TypeDB sync extension](../hocuspocus-server/src/extensions/typedb-sync.js), [backend client](../hocuspocus-server/src/backend-client.js), [seed data](../hocuspocus-server/src/seed-data.js), and [graph capacity](../hocuspocus-server/src/graph-capacity.js).

1. Obtain the required full schema catalogue and build nested records from recovered flat graph values. Omit source-only null tombstones that the resulting type cannot own; reject incompatible non-null data.
2. Fail room startup explicitly on unavailable structural metadata or invalid stored data. Do not seed over a failed load or use the optional-template fallback to guess structure.
3. Use the same runtime-local builder for seeded and normal room construction. Preserve entity IDs, wiki registry/root setup and creation capture.
4. Write derived `has_wiki` on the existing entity map instead of replacing the entity. Keep hydration and derived-only writes outside durable content tracking.
5. Count entities and edges at their root maps. Nested maps and fields must not consume the 10,000-record capacity allowance.

**Verification and exit gate:** Recovered and seeded rooms expose the new shape with unchanged flat semantic values. Existing server population/load tests prove that failed loads do not initialize replacement data, derived metadata does not clobber user values, and hydration does not produce a user-edit batch. Initial seed creation still becomes durable.

## Step 6: Track logical field changes and active scopes

- [x] Complete step 6.

**Files:** [tracking in the sync extension](../hocuspocus-server/src/extensions/typedb-sync.js), runtime-local graph-record helpers, and existing journal-sync test ownership.

1. Replace shallow graph observation with deep observation of root membership and nested field changes. Coalesce touched records per transaction.
2. Resolve changes against the active record and typed scope. Ignore deleted/superseded scope events.
3. Maintain a semantic cache initialized during hydration and updated only for touched fields/scopes. Capture prior field presence and typed values before deleted shared content becomes unreadable.
4. Track monotonic logical-field versions plus creation, deletion and type-replacement markers. Expand a position marker to both durable coordinates.
5. Preserve pending creation until a matching durable receipt. A type replacement supersedes old-scope markers while retaining the replacement values and required clears.
6. Increment content revision once per persistable transaction. Ignore hydration, derived-only changes and semantic no-ops.

**Verification and exit gate:** Native tests prove child edits, removals, root add/delete mixed with child events, multiple edits in one transaction and old-scope events produce the intended semantic changes. A plain label edit does not dirty position or untouched attributes. A removed optional value remains representable as a clear without reading a deleted map.

## Step 7: Freeze sparse captures and acknowledge matching versions

- [x] Complete step 7.

**Files:** [capture/acceptance in the sync extension](../hocuspocus-server/src/extensions/typedb-sync.js), [journal-sync tests](../hocuspocus-server/test/journal-sync.test.js), and [acceptance-operation tests](../hocuspocus-server/test/acceptance-operation.test.js).

1. Before the first asynchronous wait, freeze pending field values, clears, lifecycle/scope tokens, affected wiki values, checkpoint and content revision.
2. Include a complete initial record while creation is not durably confirmed. Ordinary captures contain identities plus pending fields, not unrelated whole-record state.
3. Retain the existing serialized acceptance queue and upsert semantics. Overlapping captures may both include a pending creation or repeat still-pending fields.
4. On success, clear only markers whose current version and scope match the captured token. On failure, leave dirty work available for a fresh capture.
5. Preserve immutable batch IDs/hash rules. Distinguish replaying frozen accepted data from freshly capturing still-unconfirmed values. Do not add accepted-ID indexes or another retry mechanism.

**Verification and exit gate:** Use controlled promises at our acceptance boundary, not sleeps or mocked Yjs behavior, to cover every row of the source plan's [acceptance race matrix](field-grained-graph-sync.md#acceptance-race-matrix): later same-field edits, another field, overlapping creation, clear during append, typed replacement, deletion after creation capture, creation/deletion before capture, rejection/backpressure, and two queued frozen values. Include the earlier-creation failure branch. A receipt never claims a later value is durable.

## Step 8: Prove sparse journal restart and recovery equivalence

- [x] Complete step 8.

**Files:** [journal coordinator](../hocuspocus-server/src/journal-coordinator.js), [journal worker](../hocuspocus-server/src/journal-worker.js), [journal tests](../hocuspocus-server/test/journal.test.js), and existing backend integration owners.

1. Feed captures from the real server path into the real SQLite journal, close/reopen it, and recover against a known backend snapshot.
2. Cover ordinary sparse fields, optional nulls, empty lists, coherent positions, type replacement with source-only tombstones, wiki changes and deletion.
3. Compare recovered semantic values with direct TypeDB projection for the same accepted history. Compare against a known snapshot that can legitimately precede the retained tail.
4. Preserve ordering, stable retry deduplication, immutable hashes, recovery pins, retirement watermarks and limits. Do not rewrite stored version-1 bytes or schema metadata.
5. Change coordinator/worker code only where a focused failing contract demonstrates a necessary gap. Existing sparse overlay support is not a reason to redesign the journal.

**Verification and exit gate:** Actual server captures survive restart without widening ordinary payloads or resurrecting removed typed attributes. Direct projection and tail recovery agree. Existing pin/retirement contracts remain intact, including rejection of a restored checkpoint below the retired watermark. A fake projector may control outage timing, but real database readback owns database correctness.

## Step 9: Migrate frontend binding, snapshots and save-state tracking

- [x] Complete step 9.

**Files:** [graph binding](../my-react-flow-app/src/hooks/useGraphYjsBinding.js), [provider](../my-react-flow-app/src/hooks/useYjsProvider.js), [normalizers](../my-react-flow-app/src/utils/graphRecordNormalizers.js), [edge index](../my-react-flow-app/src/utils/edgeRecordIndex.js), [transactions](../my-react-flow-app/src/yjs/graphTransactions.js), and [local document](../my-react-flow-app/src/yjs/ydoc.js).

1. Initialize/create with nested builders, and publish deep changes as flat immutable records into the existing state model.
2. Update only touched entity snapshots and edge-index entries. Preserve unrelated object references and existing measurement/topology caches.
3. Track nested persistable changes in provider revisions and receipt state. Exclude hydration and derived `has_wiki` updates.
4. Preserve combined entity/edge/wiki creation and cascade deletion behavior. Existing-record writes must not create missing records.
5. Apply the same representation in local-only mode. Preserve generation, identity/token switching, teardown and receipt ownership rules.

**Verification and exit gate:** Existing [binding](../my-react-flow-app/tests/component/graph-yjs-binding.browser.test.jsx) and [provider ownership](../my-react-flow-app/tests/component/yjs-provider-ownership.browser.test.jsx) owners prove that nested edits refresh the affected UI values and save state without invalidating unrelated records. Existing graph transaction/normalizer unit owners cover pure transformations and atomic creation boundaries. Observe the actual component behavior, not only atom writes or callback forwarding.

## Step 10: Migrate application mutations and stale edit sessions

- [x] Complete step 10.

**Files:** [application](../my-react-flow-app/src/App.jsx), [mutation context](../my-react-flow-app/src/contexts/YjsContext.js), commands, detail-panel/node/inline-label inputs, wiki-link creation and subset initialization.

1. Migrate all public mutation callers found through language-server references. Remove obsolete whole-record mutation operations after the callers are converted.
2. Route label/common fields, typed attributes, optional/list clears and edge labels/direction to the correct nested operations.
3. Replace type-name field writes with the explicit type operation. Apply compatible values and existing subset/default rules before publishing the fresh typed map.
4. Bind typed input sessions to their originating scope identity. Cancel or reject a stale edit after replacement, even if the type name later returns to its original value.
5. Preserve the narrow mutation context, guard return values and rejected-write feedback. Do not broaden subscriptions to cards as part of the cutover.

**Verification and exit gate:** Browser component behavior covers editing, type selection, stale drafts, clears, subset initialization, wiki-created nodes/edges and read-only/rejected updates. Technical edge cases remain native tests. A stale draft cannot enter a replacement typed group, and label/position edits remain independent of type replacement.

## Step 11: Migrate layout, remaining readers and test helpers

- [x] Complete step 11.

**Files:** [fcose animation](../my-react-flow-app/src/utils/fcoseAnimation.js), [node changes](../my-react-flow-app/src/utils/flowNodeChanges.js), related layout hooks, direct graph readers, E2E helpers and component fixtures.

1. Read coherent positions through the record/snapshot interface. Restore rejected movement from the authoritative pair.
2. Observe relevant nested geometry and topology changes during layout. Cancel on a conflicting position/topology change, not an unrelated label edit.
3. Migrate remaining raw reads in duplicate-edge checks, direction/label commands, relationship views and debugging helpers.
4. Replace fixture/helper spreads and root-map JSON replacement writes with the new operations. Keep existing flat helper return types where they represent public snapshots.
5. Complete the reference/raw-consumer inventory. Delete obsolete replacement helpers and incidental representation assertions without deleting the behavior they previously covered.

**Verification and exit gate:** The existing [flow-animation component owner](../my-react-flow-app/tests/component/flow-animation.browser.test.jsx) proves relevant cancellation, completed layout and rejected-position restoration. Existing graph-capacity ownership proves root counting still allows field edits at capacity. Drag/layout, local-only mode and edge flows work without stale snapshots. No production ordinary-update root replacement route remains.

## Step 12: Enforce the live collaborative-format boundary

- [x] Complete step 12.

**Files:** [runtime](../hocuspocus-server/src/runtime.js), [control server](../hocuspocus-server/src/control-server.js), [room registry](../hocuspocus-server/src/room-registry.js), [frontend provider](../my-react-flow-app/src/hooks/useYjsProvider.js), and their existing owners.

1. Advertise `graph_record_format: 2` on startup. Send `graphRecordFormat` from the browser connection and bind its accepted value to the server connection context.
2. Reject missing/mismatching formats with `GRAPH_FORMAT_MISMATCH` during authentication, before applying binary sync updates. Keep the room-generation fence as a separate check.
3. Validate startup format before constructing/synchronizing the frontend provider. Block editing and explain refresh/update requirements on mismatch.
4. Prevent mismatch from becoming offline grace, authentication redirects or a reconnect loop. Warn about unconfirmed local edits without silently discarding them or claiming they were saved.
5. Ensure trusted server-side construction also uses nested records. Do not retain a legacy live-document path.

**Verification and exit gate:** Runtime/provider integration proves missing and mismatching clients cannot mutate the document and matching clients connect. A deterministic browser component check proves mismatch presentation and blocked editing. Preserve ordinary same-format reconnect and identity/token transitions. This gate must pass before any production cutover.

## Step 13: Prove cross-service behavior and run release checks

- [ ] Complete step 13 release gate. Focused production-build journeys and manual UI proof are complete; user-owned broad-lane results remain outstanding.

**Files:** Existing collaboration and collaboration-safety features, their fixtures/helpers, and the owning lower-layer test lanes.

1. Add one focused serial cross-service scenario for independent edits to the same record. Establish a shared base, isolate transport within the existing offline-grace policy, make genuinely concurrent edits, reconnect, wait for acceptance/application, reload, and verify both values.
2. Adapt the existing accepted-before-projection container-replacement scenario. Do not create another durability scenario with the same ownership.
3. Keep node/edge field matrices, clears, stale-scope permutations and format failures in their lower-layer owners rather than multiplying full-stack scenarios.
4. Beyond tests, exercise the production-build UI with two clients. Edit an attribute while moving the same node; inspect visible and authoritative state after acceptance, applied checkpoint and reload. Separately exercise type replacement/stale-scope editing, optional/list clears and edge edits.
5. Observe ordinary payloads through capture, SQLite, HTTP and database mutation. Measure encoded edit traffic and initial memory/full-state cost against a representative graph. Record results without promising a speedup threshold.
6. Request the user-owned owning-lane runs and record their results. A lower-layer pass does not substitute for unperformed release checks.

**Verification and exit gate:** The actual matched browser/server/backend stack preserves independent edits, sparse durable values and the existing restart guarantee. Record the observed receipt/checkpoint distinction, UI smoke results, diagnostics and release-lane outcomes. Do not use mocks as evidence that transport or persistence works.

## Step 14: Finish documentation and rehearse maintenance/rollback

- [ ] Complete step 14 release gate. Documentation and isolated maintenance/rollback rehearsal are complete; human review and production-specific approvals remain outstanding.

**Files:** Frontend architecture/debugging guidance, [Hocuspocus README](../hocuspocus-server/README.md), [graph-persistence plan](graph-persistence-performance.md), and one new ADR for collaborative conflict units. Reference [ADR-0001](../docs/adr/0001-journal-first-collaboration-persistence.md) and [ADR-0002](../docs/adr/0002-retire-applied-journal-payloads.md); do not rewrite their accepted durability decisions.

1. After smoke proof, document the nested debug shape, field/clear/type semantics, format mismatch behavior, current persistence path and executed verification. Remove temporary diagnostic scripts and stale representation comments.
2. Prepare matching frontend, Hocuspocus and backend images and configuration. Keep implementation branches targeted at `development`; obtain Robert Holwerda's human review for the affected data-model and connection-gating work.
3. Rehearse on an isolated production-style stack using the source plan's complete [maintenance procedure](field-grained-graph-sync.md#coordinated-maintenance-cutover). Include loaded rooms and unopened streams with pending journal work.
4. Demonstrate public editing and mutation fencing, exact-owner per-KB maintenance acquisition, acceptance/projection drain, clean stop, coordinated TypeDB/journal-directory backup, matched image replacement, preserved ownership inspection, room warmup, compatible-client smoke and incompatible-client rejection.
5. Demonstrate that a drain failure aborts without force/skip-persistence shortcuts or lost accepted work. Rehearse application rollback before reopening and the fence/drain prerequisite after new edits have been accepted.
6. Preserve IDs, epochs, sequences, hashes, retirement watermarks, durable volumes and prior matching images. Do not assume a version-1 envelope makes every new structural clear safe for old code.
7. Treat paired-backup restoration as separately approved data recovery. Do not restore TypeDB alone, drop a journal tail or call unacknowledged offline-edit loss a successful migration.

**Verification and exit gate:** Rehearsal evidence covers success and safe abort, not only a written checklist. All source completion criteria and required release lanes have evidence, and human review is complete. Production deployment remains a separately authorized operation. Moving `main` triggers deployment and must not precede maintenance/drain readiness.

## Focused verification commands

These are future implementation commands, not results. Run one selected owning file or one named scenario at a time. All commands below start at repository root. The stack runner owns API/E2E preflight and lifecycle; the ordinary backend pytest runner excludes integration tests by default.

```bash
# Server capture/acceptance owner.
node --test hocuspocus-server/test/journal-sync.test.js

# Separate SQLite durability owner.
node --test hocuspocus-server/test/journal.test.js

# Separate frontend pure-operation owner.
npm --prefix my-react-flow-app run test:unit -- tests/unit/graphTransactions.test.js

# Separate browser binding owner.
npm --prefix my-react-flow-app run test:component -- tests/component/graph-yjs-binding.browser.test.jsx

# Separate provider/save-state owner.
npm --prefix my-react-flow-app run test:component -- tests/component/yjs-provider-ownership.browser.test.jsx

# Separate layout owner.
npm --prefix my-react-flow-app run test:component -- tests/component/flow-animation.browser.test.jsx

# Real TypeDB owning file through the stack owner.
node scripts/run-test-stack.mjs api-integration -- tests/test_graph_service_delta.py

# Existing single serial cross-service durability scenario.
npm --prefix my-react-flow-app run test:e2e -- -- e2e/features/collaboration-safety.feature -g "Durably accepted graph and wiki edits survive Hocuspocus container replacement before projection" --project=chromium-serial --no-deps --workers=1
```

Use the same stack-owned named-scenario form for the new concurrency scenario once its actual name/project are established. Do not invent a project or bypass generated BDD fixtures. Add a new technical test file only when the existing owner cannot cleanly own the contract.

The user owns multi-file, feature-wide and full-lane runs. At the release gate, provide the exact affected commands and request the results. Existing lane entry points include:

```bash
npm --prefix hocuspocus-server test
npm --prefix my-react-flow-app run test:unit
npm --prefix my-react-flow-app run test:component
node scripts/run-backend-pytest.mjs
node scripts/run-test-stack.mjs api-integration
npm --prefix my-react-flow-app run test:e2e
```

Do not execute these broad lanes during planning. Resolve failures without weakening assertions, hiding errors or claiming unrun checks passed.

## Source-invariant coverage

| Source invariant | Implemented/proved by steps |
| --- | --- |
| 1. Stable outer record identity | 2, 5, 9–11 |
| 2. Non-creating collaborative setters | 2, 9, 10 |
| 3. Independent edits survive; same-field edits converge | 2, 13 |
| 4. Position resolves and persists as a pair | 2, 6–8, 11 |
| 5. Type changes preserve independent common fields | 2, 4, 7, 10 |
| 6. Superseded typed scopes stay superseded | 2, 6, 7, 10 |
| 7. Complete nested dirty/save tracking with exclusions | 5–7, 9 |
| 8. Omission differs from explicit clear | 1–4, 6–8, 10 |
| 9. Capture precedes waits; old receipts cannot clear later edits | 7, 9 |
| 10. Failed acceptance retains work; accepted batches stay immutable | 7, 8 |
| 11. Graph/wiki/checkpoint transaction and distinct receipt/application states | 3, 4, 8, 13 |
| 12. Unrelated UI references survive; ordinary work is not graph-wide | 3, 6, 7, 9, 13 |
| 13. Capacity counts records | 5, 11 |
| 14. Format rejection precedes binary update application | 12–14 |

## Completion record

Implementation is uncommitted in this worktree. The user authorized subagent implementation; six implementation owners and two read-only reviewers were used. Parent verification observed the initial failing contracts before the owning production changes. All three material review findings were fixed with additional failing-before/passing-after contracts.

### Exercised focused checks

Commands in the verification section above identify the runners. These results are observed checks, not a claim that every changed fixture or broad lane passed.

| Owning check | Observed result |
| --- | --- |
| Server record operations, `graph-records.test.js` | 12 passed, including persistence-required removal and missing metadata |
| Frontend record operations, `graphRecords.test.js` | 12 passed |
| Server capture/acceptance, `journal-sync.test.js` | 26 passed, including clears/type replacement during pending creation with first-append success and failure |
| SQLite journal, `journal.test.js` | 18 passed, including actual server capture close/reopen recovery |
| Server load/client, `backend-sync.test.js` | 13 passed, including required empty-room metadata and malformed graph rejection |
| Runtime format/generation, `runtime.test.js` | 15 passed |
| Backend schema, `test_graph_subsets.py` | 3 passed |
| Real TypeDB deltas, `test_graph_service_delta.py` | 35 passed, including repeated/intermediate tombstones and missing-record upserts |
| New-arrow endpoint matrix at public `apply_delta` boundary | 3 migrated cases passed against real TypeDB; incomplete creation rolls back the preceding graph edit and checkpoint |
| Public HTTP delta validation matrix | 6 retained cases passed after obsolete private-helper coverage was removed |
| Backend executable conversion scenario | Named musician-to-band API scenario passed with real TypeDB |
| Provider ownership browser component | 44 passed |
| Graph binding browser component | 4 passed |
| Atomic graph creation unit owner | 3 passed |
| Layout unit owner | 7 passed; duplicate rollback coverage removed after the original projection contract was migrated |
| Graph projection unit owner | 16 passed, including rollback from actual nested authority while preserving selection, measurements and unrelated drags |
| Layout browser component owner | 25 passed |
| Scoped field-editing executable component owner | 10 passed |
| Format-mismatch executable component owner | 4 passed |
| Production-build concurrent-edit E2E | Named serial same-concept attribute/movement scenario passed through acceptance, application and reload |
| Production-build restart E2E | Existing named serial accepted-before-projection container-replacement scenario passed for graph and wiki values |

### Direct smoke proof

A throwaway integration program used the actual server extension, record operations, SQLite coordinator and service-authenticated backend HTTP boundary on a disposable Music KB. Projection was deliberately unavailable during 10 durable captures. The program closed/reopened SQLite, rebuilt the document, then projected all 10 batches into real TypeDB and compared the recovered and applied values. The history included sparse label/position/edge edits, optional clears, separately observed type A-to-B-to-A replacement, repeated replacement captures, a clear during pending creation, wiki content/clear and record/edge deletion. Accepted and applied sequences both reached 10. Both temporary journal directories and their disposable KBs were removed only after their accepted histories were projected.

That small synthetic document encoded 1,020 initial bytes and 78 bytes for its ordinary combined edit. These are mechanism observations, not a representative performance or memory benchmark. No production speedup threshold or full-state memory improvement is claimed.

### Production UI smoke

Two managed Chromium clients exercised the real production build on a disposable Music KB. A Birth Year edit and a native pointer drag reached both clients, journal acceptance and the applied checkpoint, then survived reload. Real context-menu type changes from musician to band and back preserved label/description/position; a delayed API edit holding the original typed-map identity returned `false`. Clearing the optional numeric input removed its typed entry. Inline relation-label editing preserved both endpoints, inverse label and direction. A separate one-concept Demand KB exercised the actual Remove DataOps control; the collaborative list and real database readback were both `[]`. That extra KB was deleted through normal maintenance after its applied checkpoint.

### Representative graph cost observation

The actual 34-concept/53-edge Music seed and current catalogue were used for equivalent plain-JSON and nested graph-root documents. Wiki roots were excluded from both. Initial state is `Y.encodeStateAsUpdate`; edit sizes are emitted Yjs updates, excluding transport framing. Retained heap is a forced-GC difference across ten independent documents per shape in Node 22, so it is approximate graph allocation, not whole-browser memory or a production benchmark.

| Representation | Initial encoded bytes | Approximate retained heap bytes/document | Label update bytes | Position update bytes |
| --- | ---: | ---: | ---: | ---: |
| Plain JSON records | 32,517 | 72,582 | 399 | 387 |
| Nested records | 41,079 | 344,546 | 43 | 38 |

Smaller edits come with larger initial CRDT state and heap in this diagnostic. Large-KB browser memory remains a release consideration; the observations do not establish a speedup threshold. Temporary measurement programs were removed after execution.

### Isolated maintenance and rollback rehearsal

The local stack used port prefix `4`; an unrelated instance on the default TypeDB port was left running. The rehearsal used only this newly created local stack and disposable fixture data, not production.

1. With the backend stopped, an actual UI edit was durably accepted at sequence 9 while application remained at 7. Both clients were closed and normal draining unload removed the room. Standard maintenance acquisition then returned HTTP 503 because the now-unloaded stream could not drain. The exact reservation remained inspectable; wrong-owner release was rejected. After restoring the backend and releasing the exact aborted owner, application reached 9 and the edited value plus complete moved position survived. No force/skip-persistence shortcut was used.
2. The complete local registry inventory contained ten immutable KB IDs/slugs/epochs. Each received a unique exact maintenance owner. A direct read-only journal inspection found five historical streams, zero unapplied streams and ten durable leases. The inventory was checked again before cleanly stopping frontend, Hocuspocus, backend and TypeDB.
3. The stopped TypeDB volume and complete journal directory were archived as a pair and restored into separately named volumes. Matching pre-transition frontend/Hocuspocus/backend images were built from the unmodified baseline `4eca81cc16b542029f14a08bcc8a55ca44d043d4`, exported without changing the working tree, and started in a separate project on port prefix `5`.
4. All ten exact maintenance leases survived the paired restore. Wrong-owner release still failed after restart; reviewed owners were released explicitly. The old matching application read checkpoint 9 with the same edited field and coordinates, reconstructed plain-JSON records, rendered the real graph, and accepted/projected a new UI edit at checkpoint 10. This demonstrated usable application rollback after drain, not just successful image startup.
5. The current-build stack was restarted on its untouched original volumes. It still had the ten original leases and checkpoint 9 with the original value, not the clone's later value. Exact owners were released, the room received a different generation, and startup advertised format 2. A live WebSocket probe queued an old-format record before connecting without the format parameter; authentication returned `GRAPH_FORMAT_MISMATCH`. A subsequent matching-format client synchronized all 34 records and confirmed that the queued marker was absent from the server document.
6. Both stacks were drained before teardown. The rollback copy, its volumes/images/source export/backups, temporary probes and owned UI KBs were removed. Original durable volumes were preserved. Final journal inspection reported no unapplied streams and no maintenance leases; the unrelated default-port instance remained running.

This proves local compatibility with that specific pre-change application baseline after complete drain. It is not certification of arbitrary deployed image versions or permission to run a production cutover. Production ingress fencing, reviewed image identities, restorable backups and human authorization must still be established for the actual release.

### User-run suite follow-up

The user's broad run stopped in the unit lane because the existing rollback scenario in `graphProjection.test.js` still supplied plain-JSON authority records. The fixture now uses a real Y.Doc and the schema-aware record builder, and passes flat snapshots into projection as production does. Selection, measurements, unrelated drag references and subsequent metadata-update assertions are retained. The duplicate rollback case added to the layout file was removed so the original projection scenario owns that contract. Both focused files passed after correction; production behavior and the strict nested-record boundary were unchanged. The complete broad lane still needs the user's rerun.

The next user run passed the frontend unit/component and collaboration-server lanes, then stopped at three parameterized backend cases in `test_graph_delta_validation.py`. Those cases called `_upsert_delta_arrow` with no database and patched a private lookup that the optimized implementation no longer used. They were retired rather than repinned to another internal method. The same missing-source/target variants now exercise public `apply_delta` against real TypeDB and verify that a preceding graph mutation and the checkpoint are rolled back. The migrated cases and remaining HTTP validation owner passed focused checks. Production validation behavior was unchanged; broader API-integration/E2E release results still await the user's run.

### Pending release gates

User-owned broad test lanes, Robert Holwerda's human merge/release review, production inventory/paired backup verification and an authorized maintenance window remain required. The focused checks and local rehearsal do not authorize deployment. Preserve exact maintenance ownership/drain and retain any accepted tail if a drain fails. Both automated reviewers re-read their corrected findings and reported no material remaining defect in those fixes; neither performed broad test lanes or human review.

For this workstation's isolated prefix, run the repository's full lane and report the result. The HTTP port setting is for host-side TypeDB migration probes; stack services retain their internal ports. These broad checks have not been run by the assistant:

```bash
PORT_PREFIX=4 TYPEDB_HTTP_PORT=41728 \
HOCUSPOCUS_SERVICE_TOKEN=local-dev-hocuspocus-service-token \
npm exec --yes --package=node@22 -- \
  npm --prefix my-react-flow-app run test:all
```
