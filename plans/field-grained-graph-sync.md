# Field-grained graph synchronization transition

Status: Implemented in the working tree, with focused unit/component, real SQLite/TypeDB and direct durability-bridge proof. Cross-service release verification is tracked in the [implementation record](field-grained-graph-sync-implementation.md). Broad user-owned lanes, human review and production cutover remain separate gates; no production deployment has been performed.

## Goal and selected decisions

Changing an existing node or edge field must preserve field granularity through the browser's collaborative document, Hocuspocus capture, the durable journal, backend transport, and TypeDB mutation. Full records remain appropriate for creation and initial hydration, not ordinary updates.

| Decision | Selected behavior |
| --- | --- |
| Durable operations | Keep version-1 sparse create-or-update batches and existing record deletion arrays. Do not introduce strict create-versus-patch operations. |
| Position conflict unit | One JSON-valued `{x, y}` entry inside each entity map. Persist it as the existing `position_x` and `position_y` fields together. |
| Type-dependent conflict unit | A replaceable nested map containing the type name and type-specific attributes. Attribute edits mutate that map; a type change replaces that map, not the record. |
| Rollout | Coordinated maintenance cutover. No mixed live record formats and no permanent compatibility layer. |

Keep the existing flat graph read responses and UI snapshots. No TypeDB schema migration, journal SQLite schema migration, semantic batch version change, or data-epoch reset is planned. The live collaborative record format does change and needs a separate client/server format gate.

This plan does not add character-level label collaboration, collection-member CRDTs, graph undo (added later by [ADR-0007](../docs/adr/0007-collaborative-undo.md)), audit history, per-field UI atoms, replicated journal storage, or a new offline-edit preservation guarantee.

## Existing constraints and evidence

- Before this transition, [graph mutations](../my-react-flow-app/src/hooks/useGraphYjsBinding.js) replaced plain JSON values under `entities[id]` and `edges[id]`.
- The original [server tracking/capture](../hocuspocus-server/src/extensions/typedb-sync.js) observed root keys and record versions. Synchronous freezing and matching-version acknowledgement were existing contracts retained at field granularity.
- [Journal recovery](../hocuspocus-server/src/journal-coordinator.js) already supported sparse overlay. The original [backend delta implementation](../backend/app/services/graph_service.py) rewrote changed ownerships but hydrated broader records and unchanged edge endpoints. The implemented ordinary path narrows those reads too.
- [ADR-0001](../docs/adr/0001-journal-first-collaboration-persistence.md) defines omission, optional null clears, empty-list clears, journal-first receipts, ordered projection, and the semantic durability guarantee. [ADR-0002](../docs/adr/0002-retire-applied-journal-payloads.md) defines immutable hashes, recovery pins, retirement, and coordinated backup requirements. Preserve those contracts.
- Server recovery rebuilds a fresh Y.Doc from a backend snapshot plus the accepted journal tail. It does not restore persisted binary Yjs history.
- In-memory experiments with Yjs 13.6.29 reproduced whole-record lost updates, independent field merging, parent deletion defeating child edits, competing child-map initialization, shallow observers missing nested edits, and independent coordinate resolution despite transaction batching.
- A subsequent in-memory experiment exercised the selected groups: replacing a musician's typed map with a band's map discarded the concurrent old-scope birth-year edit while preserving a concurrent label and position edit. A musician to band to musician sequence did not admit an edit targeting the original musician map. Concurrent position objects resolved as a complete pair, not mixed coordinates. This verifies the Yjs grouping mechanism, not the planned application integration.
- An isolated experiment using the actual SQLite journal confirmed that sparse label updates and explicit optional clears survive journal close/reopen and recovery while unrelated fields remain unchanged. Backend projection was deliberately unavailable in that experiment; it was not a TypeDB integration run.

## Invariants

1. A record's outer Y.Map has stable identity for its lifetime. Ordinary edits never call `entities.set(id, replacement)` or `edges.set(id, replacement)`.
2. Existing-record setters never recreate a deleted collaborative record. The durable backend retains its existing upsert semantics; these are different concerns.
3. Concurrent changes to independent fields survive. Concurrent scalar changes to the same field converge without a wall-clock winner promise.
4. A position resolves as a pair. Every durable position patch includes both coordinates.
5. Type changes replace only the typed group. Label, description, position, and other common fields remain independent.
6. Edits encoded against a deleted or superseded typed group do not affect its replacement, including a type A to B to A sequence.
7. Every persistable nested change participates in dirty tracking and client save-state tracking. Hydration and derived `has_wiki` changes do not.
8. Omitted durable fields preserve values. Removing an optional collaborative field produces an explicit durable clear, not omission.
9. Acceptance captures values before its first asynchronous wait. Later edits are not included in an earlier receipt and cannot be cleared by it.
10. Failed acceptance retains dirty state. Accepted patches are immutable, ordered, and recoverable under the existing failure model.
11. A graph/wiki batch and its TypeDB checkpoint commit in one write transaction. Journal acceptance and database application remain distinct.
12. Unrelated UI records retain their object references. No ordinary edit serializes the entire graph or performs a full-graph database read.
13. The 10,000 combined node-and-edge limit continues to count records, not nested maps or fields.
14. Incompatible browser formats are rejected before their binary updates are applied. A room generation is not a substitute for this format gate.

## Collaborative record model

The following is a structural sketch, not JSON serialization syntax:

```text
entities: Y.Map<entityId, Y.Map>
  entityId:
    concept_uuid: string                 # immutable identity
    label: string
    description: string
    position: JSON {x: number, y: number}
    is_unplaced: boolean
    has_wiki: boolean                    # derived, not durable graph content
    typed: Y.Map
      type_name: string                  # changed only by replacing typed
      birth_year: number                 # example type-specific field
      other type-specific fields...
    existing read-only metadata fields

edges: Y.Map<edgeId, Y.Map>
  edgeId:
    arrow_uuid: string                   # immutable identity
    source_concept_uuid: string
    target_concept_uuid: string
    label_forward: string
    label_backward: string
    description: string
    flipped_direction: boolean
    typed: Y.Map
      type_name: string
      type-specific fields...
    existing read-only metadata fields
```

Keep `entityIds`, `wikis`, Lexical wiki roots, layout claims, and awareness in their current structures. Plain arrays remain atomic field values; do not turn unordered attributes into Y.Array sequences by default. JSON-valued fields are immutable after insertion: replace a position object or list, never mutate one retrieved from Yjs.

### Schema and mapping ownership

Use the existing generated-schema catalogue through the internal knowledgebase schema endpoint. Reuse one response for templates and graph mapping rather than introducing another hardcoded domain schema. Concept descriptors supply database-aligned requiredness and multiplicity. Arrow descriptors expose `multi_valued` and mandatory `persisted_required` for database constraints while preserving the existing UI `required` flag. In particular, an optional UI description is not permission to remove a required database ownership.

Treat the full schema catalogue as required for schema-dependent mapping and type changes. Do not retain the current optional-template fallback as a fallback for an unavailable structural schema. Failure to obtain required metadata must fail startup explicitly, not discard attributes or guess a record type.

Use small graph-record modules in the existing frontend and server source trees. Each runtime has one place for construction, logical field routing, structural type replacement, and plain snapshot mapping. Keep these local to the packages; do not create a shared package or expand frontend Docker build context solely for this change. Their shared contract is the shape and behavior specified here, exercised on both sides.

The frontend continues to publish flat immutable records such as `{type_name, label, position_x, position_y, birth_year}`. Existing API-to-TypeDB aliases, including `label` to `label_value` and `duration` to `duration_value`, remain backend-owned. The collaborative representation does not rename public fields or TypeDB attributes.

### Mutation rules

- Create a record once from normalized initial values, with its position and typed group already populated. Do not lazily create missing child maps during ordinary reads or edits.
- Route common fields to the record map and type-specific fields to the current typed map. Do not expose a generic in-place setter for `typed.type_name`.
- Set position once with `{x, y}`. Skip semantically unchanged coordinate pairs.
- Clear an optional scalar by deleting its typed-map entry; clear a multi-valued attribute with the existing empty-list semantics. Required persisted fields cannot be removed. Keep database requiredness separate from the UI's completion hints.
- Change type through an explicit mutation operation. Build a fresh typed map for the target type, preserve only compatible attribute values, and apply the existing type-change defaults/subset rules before publishing it. Do not invent placeholder values for missing required data.
- Type-specific edit sessions retain the identity of the scope they started editing. If that scope is replaced, cancel/reject the stale edit instead of silently retargeting it to the new type. Ordinary offline edits already encoded against the old map remain scoped to that old map.
- Keep read-only identity and backend metadata out of ordinary persisted field mutations. Preserve the current timestamp ownership; do not add timestamp synchronization as a side project.
- Keep missing-record updates non-creating in the frontend. Preserve existing mutation-guard and rejected-write feedback conventions.

Before removing or changing exported mutation operations, obtain language-server references and migrate every real caller. Remove obsolete whole-record setters when no longer needed; do not leave replacement-based aliases behind.

## Durable patch contract

Keep `format_version: 1`, stream identity, sequence allocation, batch IDs, `concepts`, `arrows`, `wikis`, and the deletion arrays. The wire representation remains flat and independent of Yjs classes.

| Collaborative change | Durable representation |
| --- | --- |
| Existing label edit | Identity plus `label` only |
| Position edit | Identity plus both `position_x` and `position_y` |
| Existing subtype attribute edit | Identity plus that public attribute name only |
| Optional scalar removal | Identity plus that field set to `null` |
| Multi-valued attribute clear | Identity plus that field set to `[]` |
| Type-group replacement | Identity, target `type_name`, target typed values, and explicit clears for removed source-only values |
| Record creation not yet durably accepted | Complete required initial record, excluding derived graph metadata and separately captured wiki content |
| Record deletion | Its identity in the existing deletion array |
| Wiki edit or clear | Existing affected-root serialization and `wikis` entry |
| `has_wiki` projection update | No durable graph patch |

A type change can legitimately transmit the whole affected typed group. It must not transmit or overwrite unrelated common fields. Initial hydration and explicit creation are also not ordinary field edits.

### Type-change clears and recovery

This is an important extension to the current type-change implementation, not a journal format change:

1. Compare the previous active typed snapshot with the replacement.
2. Emit the target type and target attributes, with `null` clears for removed source-only attributes. Omission alone would leave those fields in the journal's flat recovered snapshot.
3. Interpret source-only nulls as removal instructions before constructing a target model. Validate historical attribute names against the generated catalogue, including types traversed while cumulative captures were pending. A repeated replacement, an A-to-B-to-A sequence, or a missing-record upsert can legitimately contain a known null tombstone that the current durable type never owned. Ignore that already-absent ownership, not arbitrary unknown names or incompatible non-null values.
4. The existing broader type-conversion path can still rebuild the TypeDB instance and incident relations. Preserve common values, UUIDs, compatible attributes, wiki content, and relationships.
5. Journal recovery may contain null tombstones for attributes not owned by the resulting type. The graph mapper omits those tombstones when building the new typed map. An incompatible non-null value is an error, not permission to silently discard stored data.

For a same-type optional clear, retain the established flat read contract, including null-valued optional attributes where applicable. Normal recovery of historical version-1 values remains supported; that is the chosen durable format, not a second live Yjs format.

## Field tracking and acceptance

### Track logical changes, not only map keys

Replace shallow graph observers with deep observation that handles both root membership events and child changes. Coalesce affected records per transaction. Resolve events against the currently active record and typed scope, ignoring events from deleted or superseded scopes.

Maintain a document-local semantic cache initialized once during hydration and updated only for touched fields/scopes. It supplies the prior typed-group values and field presence needed for replacements and clears. Do not use a deleted Y.Map as an immutable historical snapshot; deleted shared content may no longer be readable. The cache is internal state, not a second writable source of truth.

Use versions for pending logical fields, plus record creation/deletion and typed-group replacement markers. A position marker expands to two durable coordinates. A typed-group replacement supersedes dirty markers targeting the old scope and records the required target values and clears. Increment persistable document revision once per content transaction. Ignore hydration, derived-only events, and semantic no-ops.

### Capture and acknowledge

At each acceptance barrier, synchronously freeze:

- the pending logical field values and explicit clears;
- captured field/lifecycle versions and scope identities;
- a full initial value for any not-yet-accepted record creation;
- affected wiki values, stream checkpoint, and content revision.

Then use the existing serialized acceptance queue. Clear each pending marker only if its current version/scope still matches the captured token. A later label edit, another field edit, group replacement, or deletion remains pending.

Keep the selected upsert semantics. Two overlapping captures may both contain the initial record while its first acceptance is pending. That is valid; do not add accepted-ID indexes or strict lifecycle classification. Likewise, a later cumulative capture can repeat fields still pending from an earlier capture. It must not include unrelated fields that never became dirty.

Preserve the current batch-ID/hash rules. Never mutate accepted payloads or reuse an ID with changed contents. Distinguish replay of a frozen accepted batch from a fresh capture of still-unconfirmed values. Do not introduce a separate retry subsystem.

### Acceptance race matrix

These are required technical contracts at the existing acceptance/journal interface:

- A captures label; label changes while A waits: A's receipt leaves the new label pending.
- A captures label; position changes while A waits: the position remains pending.
- A captures creation; B captures creation plus an edit: both success and A-failure branches preserve the record under upsert semantics.
- A captures a value; that field is cleared while A waits: the clear remains pending.
- A captures the old typed group; a replacement arrives: only the matching old markers may clear.
- A captures creation; deletion occurs before its receipt: the deletion remains pending and wins after ordered projection.
- Creation and deletion before any capture produce no dangling graph/wiki values; idempotent deletion entries remain acceptable.
- A failed append, timeout, or backpressure rejection never acknowledges or removes newer dirty work.
- Two queued captures retain their own values even when the live map changes again.

## Backend projection work

Reuse the existing delta interface and caller-owned transaction. Make ordinary attribute paths field-proportional:

1. Resolve record existence, concrete type, and schema metadata without hydrating unrelated record contents.
2. Read current ownership values only for supplied fields needed for semantic no-op detection and replacement. Preserve existing timestamp behavior on no-ops.
3. Replace only changed ownerships, plus the intended `updated_at` change. Use the existing API-name mapping and generated field metadata.
4. For label/direction/description-only edge changes, do not hydrate or validate unchanged source and target entities.
5. Resolve role players only for creation, supplied endpoint changes, or structural conversion that actually needs them. Preserve in-place endpoint changes for unchanged relation types.
6. Keep type conversion and cascading deletion as explicit broader paths. Their dependency reads are not a regression against field-grained ordinary edits.
7. Commit all graph/wiki changes and the checkpoint in one transaction. Preserve stable retry deduplication, epoch/sequence validation, and rollback on invalid dependencies.

Prove targeted reads and mutations against the pinned TypeDB 3.12.3 and TypeBridge versions before replacing the existing hydrated paths. Reuse the existing raw-query-in-transaction approach where generated-model hydration would fetch unrelated fields. Do not upgrade TypeDB or introduce another persistence framework.

## Server and backend integration inventory

| Area | Required work |
| --- | --- |
| `hocuspocus-server/src/extensions/typedb-sync.js` | Nested hydration; active-scope semantic cache; field/lifecycle versions; synchronous sparse capture and matching-token acknowledgement; `has_wiki` field writes |
| `hocuspocus-server/src/backend-client.js` and schema-loading helpers | Retain/cache the full existing schema payload instead of discarding everything except templates; preserve the existing sparse delta transport |
| `hocuspocus-server/src/journal-coordinator.js` | Preserve ordered sparse overlay, explicit null/list clears, recovery pins and per-stream projection; no reinterpretation of old stored bytes |
| `hocuspocus-server/src/journal-worker.js` | Keep the current SQLite schema, version-1 normalization, immutable hashes, ordering, limits and retirement; change code only if a focused contract exposes a necessary gap |
| `hocuspocus-server/src/runtime.js`, `control-server.js`, `room-registry.js` | Advertise/enforce graph format at the appropriate startup/authentication interfaces; preserve existing maintenance and generation fences |
| `hocuspocus-server/src/graph-capacity.js`, `seed-data.js` | Preserve root record counting and seed values; ensure runtime seed construction uses the new record builder and journals initial creation |
| `backend/app/services/graph_service.py` | Targeted ordinary reads/writes, unchanged-role avoidance, structural clear handling, existing transaction/checkpoint guarantees |
| `backend/app/models/schemas.py` and schema endpoint | Reuse generated field metadata; expose arrow multiplicity without changing TypeDB schema sources |
| `backend/app/routers/graph_v2.py` | Preserve version-1 upsert semantics and endpoint validation; update owning tests for the new sparse producers, not the public operation format |


## Frontend publication and consumer migration

Keep immutable flat snapshots in Jotai and React Flow. Do not publish mutable Y.Map references as atom values. Update only touched entity snapshots and touched edge-index entries; preserve unrelated references and current measurement/topology caches.

Migrate these known areas:

| Area | Required work |
| --- | --- |
| `src/hooks/useGraphYjsBinding.js` | Stable-map constructors and setters; deep binding; coherent positions and type changes; cascade reads |
| `src/yjs/graphTransactions.js`, `src/yjs/ydoc.js` | Combined creation, local-only initialization, and documented shape |
| `src/utils/graphRecordNormalizers.js`, `edgeRecordIndex.js` | One flat snapshot contract and incremental nested-change publication |
| `src/hooks/useYjsProvider.js` | Nested content tracking, save revisions/receipts, preflight format validation, provider format parameter |
| `src/contexts/YjsContext.js` | Keep the narrow field-mutation context stable; expose structural operations without broadening card subscriptions |
| `src/App.jsx`, `src/commands/edgeCommands.js`, `src/components/InlineEdgeLabelInput.jsx` | Replace direct plain-property reads from raw maps and migrate type-change callers |
| `src/utils/fcoseAnimation.js`, `flowNodeChanges.js`, related layout hooks | Read coherent positions; cancel on relevant nested geometry/topology changes, not unrelated labels |
| Detail-panel/domain inputs and subset initialization | Schema-aware field routing and stale typed-scope editing policy |
| E2E helpers and direct test writers | Read flat snapshots through the helper; write through nested operations, never spread a Y.Map into a JSON replacement |

The supplied paths are the known starting inventory, not an excuse to stop after those files. Check all exported references and all raw graph-map consumers before cutover. Keep debugging access to `window.ydoc`; document that its raw shape is now nested.

## Live format gate

Introduce a graph-record format identifier separate from both room generation and durable batch format:

- New collaborative record format: `2`.
- Startup response field: `graph_record_format`.
- Browser connection parameter: `graphRecordFormat`.
- Stable mismatch reason shared by both sides: `GRAPH_FORMAT_MISMATCH`.

The server advertises its supported format and rejects a missing or mismatching browser format during authentication, before applying Yjs sync updates. Bind the accepted format to the connection context alongside its generation. Trusted server-side construction must use the same new record model, not bypass it with JSON records.

The new frontend validates startup format before constructing/synchronizing its provider. Mismatch blocks editing and presents refresh/update guidance rather than entering offline grace or an authentication redirect loop. Preserve explicit warning about unconfirmed local changes; do not automatically discard an old document and claim those edits were saved.

Old clients cannot be relied on to understand the new error screen. They must still be rejected server-side, and the maintenance announcement must require refresh. Startup readiness and schema availability must be genuine; a failed load must not seed over existing data.

## Implementation sequence and exit gates

Each work package uses test-first vertical slices at the lowest proving layer. Write one failing contract, implement that slice, then verify it before adding the next. Do not write the entire test matrix against an imagined implementation first.

These are development work packages for one coordinated release. An intermediate backend/server/frontend combination is not independently deployable merely because its own targeted checks pass.

| Order | Work package | Exit gate |
| --- | --- | --- |
| 1 | Establish record-module behavior and schema mapping in each runtime | Independent base fields merge; positions are coherent; old typed scopes cannot edit replacements; flat snapshots preserve public values |
| 2 | Extend sparse backend field paths and type-change clear semantics | Real TypeDB readback proves ordinary updates preserve other attributes/roles, clear semantics are correct, and invalid batches roll back with their checkpoint |
| 3 | Implement server nested hydration, semantic cache, field tracking, frozen capture, and derived metadata writes | Acceptance race matrix passes; captured ordinary updates contain only pending fields; accepted values survive real journal restart/recovery |
| 4 | Convert frontend binding and every consumer/writer | UI edits, drag/layout, edge labels/direction, type selection, clears, wiki/subset flows, and local-only mode work on the new model without stale snapshots |
| 5 | Add and integrate the live format gate | Missing/mismatching clients cannot apply sync updates; matching clients connect; mismatch does not start offline editing or a reconnect loop |
| 6 | Exercise cross-service journeys on a production frontend build | Concurrent same-record edits survive acceptance, TypeDB application, reload, and the existing accepted-before-projection restart journey |
| 7 | Complete release documentation and rehearse maintenance/rollback | Every KB/stream is accounted for; drain failures abort safely; paired storage and matching application images are preserved |

After the shape and mapping contract in package 1 is fixed, backend projection, server integration, and frontend migration can be developed in separate owned slices. Integration owns the common examples and format constants. Do not let different slices invent alternative clear or type-group semantics.

## Verification ownership

The following are the proposed test seams for approval with the plan. Planning does not authorize running broad suites. Update existing owning scenarios rather than duplicating the same behavior in several runners.

| Behavior | Lowest proving owner |
| --- | --- |
| Record operations under two-replica merging; coherent positions; A to B to A stale typed scope | Native technical tests through the graph-record module |
| Removed fields, type-group replacement, alias preservation, frozen capture and version clearing | Hocuspocus native acceptance/capture tests |
| Durable sparse values, immutable retries, ordering, recovery pins and retirement | Existing real SQLite journal tests |
| Attribute/role preservation, clears, type conversion, no-op timestamps, transactional checkpoint | Real TypeDB tests in `backend/tests/test_graph_service_delta.py` |
| Business-readable delta rejection/application contracts | Backend executable Gherkin in `backend/tests/bdd/features/graph-delta.feature` |
| Card/subtitle freshness, stale input sessions, layout cancellation and rejected-position restoration | Frontend component/unit owner, with business behavior expressed as executable Gherkin where required |
| Two real browsers, transport, journal, TypeDB and reload | One serial collaboration scenario for concurrent independent fields on the same record |
| Accepted graph/wiki values survive replacement before projection | Existing `collaboration-safety.feature` scenario, adapted rather than copied |
| Format mismatch and matching-format connection | Native runtime/provider contracts plus one browser-level mismatch presentation check |

Additional boundaries to cover in their owning tests: independent fields on edges, scalar same-field convergence, explicit optional/list/wiki clears, nested delete-only work, server-generated `has_wiki` updates not clobbering edits, record counts at capacity, and root add/delete events mixed with child events.

Existing focused frontend owners include `tests/component/graph-yjs-binding.browser.test.jsx` for binding publication, `tests/component/yjs-provider-ownership.browser.test.jsx` for provider/save-state ownership, and `tests/component/features/graph-capacity.browser.test.jsx` for capacity behavior. Reuse these before creating another runner for the same contract.

Do not keep permanent tests for source text, method forwarding, copied defaults, exact query counts, or merely nonempty results. Observe values, stable identities where relevant, rejected updates, and receipts/checkpoints. Use temporary diagnostics to measure traffic/read scope without creating a second observability subsystem.

### Narrow commands and broader release lanes

Run one owning file or one named browser scenario autonomously, not all of these commands as an unapproved batch. Commands are examples for the implementation phase and have not been run for this plan.

```bash
# Run each selected command from repository root.
# Hocuspocus: one existing owning file at a time
node --test hocuspocus-server/test/journal-sync.test.js
# Or, as a separate focused check:
node --test hocuspocus-server/test/journal.test.js

# Frontend: one owning file at a time
npm --prefix my-react-flow-app run test:unit -- tests/unit/graphTransactions.test.js
# Or, as a separate focused check:
npm --prefix my-react-flow-app run test:component -- tests/component/flow-animation.browser.test.jsx

# A live TypeDB must already be available to this targeted integration command.
# The ordinary pytest default excludes integration tests, hence -m integration.
node scripts/run-backend-pytest.mjs tests/test_graph_service_delta.py -m integration
```

The existing cross-service restart smoke is a single named serial scenario:

```bash
cd my-react-flow-app
npm run test:e2e -- -- e2e/features/collaboration-safety.feature -g "Durably accepted graph and wiki edits survive Hocuspocus container replacement before projection" --project=chromium-serial --no-deps --workers=1
```

Add a named concurrent-field scenario to the collaboration owner and run it the same way through the stack runner. Use controlled transport isolation to establish a common base and genuinely concurrent edits; sequential edits do not prove conflict behavior. Hold both identities stable and stay within the existing offline-grace policy.

The user owns complete feature runs, multiple-file runs, full frontend/API lanes and full suites. Supply the exact selected commands when implementation reaches that gate, including the stack-owned API lane where required. Do not launch those runs during planning.

Beyond tests, exercise a real production-build UI journey with two clients: edit an attribute while moving the same node, accept, wait for the applied checkpoint, reload, and inspect both visible and authoritative state. Separately exercise type replacement, a stale typed-scope edit, optional/list clears, and edge edits. Measure ordinary patch contents and encoded update sizes against a representative existing graph, with no promised speedup threshold. Compare initial memory/full-state cost as well as edit traffic.

## Coordinated maintenance cutover

No global quiesce-all endpoint exists. Use an explicit inventory and the existing per-KB maintenance controls. Do not assume that draining currently loaded rooms covers unopened streams with pending journal work.

1. Prepare the complete matching frontend, Hocuspocus and backend images before the window. Production frontend values are build-time configuration. Run release gates on an isolated production-style stack first.
2. Announce the interruption and require connected users to finish/confirm edits. State that unaccepted offline-tab edits cannot be migrated automatically across room generations.
3. Close public entry to editing while retaining operator/backend access needed for drain. Fence new KB creation, reset, and other mutations for the window. Do not rely on stopping the frontend container: existing tabs and WebSockets remain alive.
4. Inventory every existing immutable KB ID, slug and data epoch, including unloaded streams. Acquire a unique reviewed maintenance ownership for each through the existing service-authenticated control. Acquisition fences received writes, accepts loaded work, drains projection, and evicts the old generation. Record every tuple and receipt; if any drain fails, stop the cutover rather than discard accepted work.
5. Verify each relevant stream's accepted work is fully applied and the inventory has not changed. Keep maintenance ownership active while replacing application containers. Do not use a force/skip-persistence shortcut to make this check pass.
6. Stop Hocuspocus cleanly. Take a coordinated, restorable TypeDB and complete journal-directory backup while writes are fenced, preserving SQLite WAL state as required by the existing backup procedure. Preserve the previous matching application images and configuration.
7. Deploy the matching backend and Hocuspocus builds and the rebuilt static frontend. Keep the named TypeDB and journal volumes, existing KB IDs, epochs, sequences, hashes, and retirement watermarks. Do not rewrite old ledger rows or bump epochs for this representation-only transition.
8. Inspect surviving maintenance ownership after restart. Release only the reviewed exact tuples while external editing remains closed. Warm/read the required rooms with the new build so schema and recovered JSON are mapped into fresh format-2 documents. Do not convert independently on clients.
9. On a disposable verification KB, verify a new matching client can connect and accept/project a sparse edit, and a missing-format client is rejected before sync. Verify existing KB startup/readback without introducing unreviewed edits into production data.
10. Reopen public editing, require stale tabs to refresh, and monitor the existing acceptance failures, projection failures/lag, startup errors, and capacity signals. Do not confuse journal acceptance with an applied checkpoint.

The deployed branch is `main`; implementation and automated checks belong on a branch targeting `development`. Because this change touches backend/data-model semantics and connection gating, obtain Robert Holwerda's human review before merging/releasing the affected work. Moving `main` triggers deployment, so do not move it before the maintenance/drain preconditions are satisfied.

### Abort and rollback

- Before application replacement, any incomplete acceptance/projection drain aborts the cutover. Keep the old build and durable volumes; resolve the failure before retrying. Release acquired ownership only through the existing exact-owner procedure.
- After replacement but before reopening writes, a failed new-build smoke keeps public editing closed. Return to the previous matching application set only after confirming there is no unapplied work requiring the new type-change interpretation.
- After new edits have been accepted, keep the new implementation running long enough to fence and drain every accepted patch before rollback. Version-1 envelopes alone do not prove the old backend can interpret every new structural-clear case.
- If drain is impossible, retain the new runtime and durable data for recovery/repair. Do not roll back to code that cannot project the pending tail, delete journal entries, or restore TypeDB alone.
- Restore paired TypeDB/journal backups only as an explicit data-recovery operation. A backup restore after reopening writes can discard subsequently accepted work and needs separate approval. The normal rollback is application rollback after drain, not routine data restore.
- Original CRDT history and unacknowledged offline edits are outside the existing durability promise. Never describe their loss as a successful migration.

## Completion criteria

The transition is complete only when:

- Every production graph writer uses stable nested records, with coherent positions and typed-group replacement, and every affected reader/observer is migrated.
- An ordinary edit remains sparse through capture, SQLite payload, HTTP delta and TypeDB mutation; no ordinary-update full-record replacement route remains.
- Field clears and structural type changes produce the same semantic values after direct projection and journal-tail recovery.
- Every acceptance race above preserves later pending edits and never claims unsaved values are durable.
- Two-client independent-field edits on nodes and edges converge without losing each other, and accepted values survive reload and the agreed process/container failure model.
- UI projections preserve unrelated record references, layout cancellation reacts to relevant nested changes, and derived wiki metadata does not overwrite user edits.
- Missing/mismatching live formats cannot sync; same-format ordinary reconnect and identity/token changes retain the existing generation and receipt rules.
- All affected callers, fixtures, owning tests and docs are migrated. Remove obsolete replacement helpers and representation-specific incidental tests, not their consumer-visible contracts.
- After exercised smoke proof, update frontend architecture/debugging docs, Hocuspocus persistence/rollout docs, and the graph-persistence plan's current-path section. Add a concise ADR for the new collaborative conflict units, referencing rather than rewriting the accepted journal ADRs.
- The owning release lanes pass, human review is complete, and the maintenance/rollback rehearsal demonstrates the gates above without claiming unperformed checks.
