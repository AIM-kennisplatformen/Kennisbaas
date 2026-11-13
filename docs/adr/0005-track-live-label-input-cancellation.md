# ADR-0005: Track cancellation of live label inputs

Date: 2026-11-09

Status: Policy selected by the user; implementation and verification in progress. Authentication, data-model and storage changes require human review before merge or release.

Extends [ADR-0004](0004-retained-changes-projection.md) for [issue #128](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/128).

Amended by [ADR-0007](0007-collaborative-undo.md): the client now implements Escape on a label input that made one undo step as an undo of that step through the graph history. It is still sent as this ADR's cancellation frame, with the lifecycle and server facts unchanged. The setter restore described here remains the path for inputs without a single step.

## Context

Canvas titles, detail-panel titles and directional arrow labels write scalar Yjs values as the user types. Enter, Tab and click-away keep those values; Escape writes the input's original value back. These collaborative writes and their existing conflict behavior must remain unchanged.

A two-minute display window cannot identify cancellation. An open input can outlive that window, and an intentional later rename back has the same values as an Escape restoration. Neither command UUIDs nor equal final strings identify an input lifetime.

The user selected live rename entries with tracked cancellation, rather than commit-only entries or treating every late Escape as an ordinary reverse rename.

## Decision

### Separate input identity from actions and grouping

Give each open label input a correlation ID and exact object/property identity. The authenticated server binds it to the current account, immutable knowledgebase and collaboration generation. The ID does not authenticate its caller. Obtain historical starting values from the server's prior-value cache, not a client-supplied before snapshot.

Use narrowly scoped start, update, commit and cancel facts on the existing collaboration socket. Ordinary updates remain independent guarded scalar transactions and command executions. Closing an input must also work when its final setter makes no effective Yjs change. Opening an untouched input creates no retained activity or durable baseline. Do not serialize binding/provider objects or introduce editing locks.

Start/completion facts participate in the bounded, ownership-fenced causal queue and durable acceptance barrier. A rejected scalar restoration cannot retract accepted activity.

### Keep only cancellation support, not a revision archive

Persist a temporary label-input record and indexed input-to-group associations. Keep a committed aggregate and aggregates for open inputs in each affected group. Aggregates contain the supported field's earliest before/target information, latest after-value, edit times and content markers. Repeated keystrokes replace aggregate state; they do not create a permanent per-keystroke archive or whole-graph snapshots.

Ordinary grouping still requires the same contributor, target/property and purpose with an edit strictly before the two-minute deadline. Input identity is not a display-group key or an undo capture boundary.

Commit folds that input's contributions into committed state without ending an otherwise eligible group or inventing a content edit. Cancel retracts only that input's provisional contribution across its associated groups. Recompute from survivors, preserve surviving group IDs, and remove unsupported zero-net details. An earlier committed `A → B` followed by provisional `B → C` must remain `A → B` after Escape.

Corrections/removals advance feed revision. Surviving group/contributor content times and markers come from surviving contributions, even if those markers are earlier than a previously presented provisional state. Stream ordering counters are not rewound.

### Preserve interference and actual restoration effects

An effective same-field write from another input records interference, including another input belonging to the same account. Unrelated properties do not. Returning to an equal string does not erase that evidence.

Cancellation must preserve other inputs' surviving contributions and other contributors' groups. If the existing Escape restoration overwrites intervening accepted content, retain its meaningful restoration effect as a fresh attributed forward mutation. A rejected or no-op write is not a successful new content action. Never construct graph inverse setters from grouped before-values.

### Bound lifetime by existing retention and generation rules

Do not add an arbitrary label-inactivity or disconnect deadline. Same-generation reconnect preserves open correlation. After definitive generation/source replacement, replay the accepted tail before compacting old input contributions as saved; this finalization creates no new content time or contributor marker. Old-generation cancellation remains fenced.

Input support expires 90 days after that input's own latest actual content edit. Reads, other contributors and lifecycle-only updates do not extend it. Commit/cancel promptly removes support that is no longer needed. Backend startup/periodic cleanup must cover inactive knowledgebases and remove support/associations in bounded transactions.

Expired groups or baselines must not be resurrected. If the existing UI later restores a scalar after its trusted cancellation correlation has expired, process that restoration as a fresh currently authorized, attributed write—not a retrospective cancellation or an indefinite history archive.

Projection delay does not change an input's edit clock. Resolve captured actions and lifecycle facts against their recorded occurrence time, so a qualifying renewal accepted before the old deadline remains correlated when TypeDB applies it later.

Before purging expired input support, establish a service-authenticated retention barrier. Hocuspocus fixes a cutoff and synchronously freezes a loaded room's pending prefix before yielding. For a genuinely unloaded room it reads journal metadata directly, without loading or recovering graph content. Loading, eviction, maintenance or uncertain identity cannot count as an empty room. The barrier waits for that fixed accepted prefix's matched TypeDB application and preserves the room generation.

Only after the drain does the backend acquire the graph-stream lock, verify the same epoch and an applied checkpoint covering that prefix, and perform bounded cleanup using the fixed cutoff. It never waits for Hocuspocus while holding a TypeDB transaction or projection lock. An unavailable barrier defers supporting-state deletion rather than losing an accepted renewal. Expired feed rows still remain hidden. This adds no archive, schema or arbitrary expiry grace period.

### Preserve durable compatibility

Order lifecycle facts with captured actions, then project content, retained presentation, temporary support and the checkpoint in the caller-owned TypeDB transaction. Lifecycle-only completions require durable acceptance too. Replay deduplicates accepted prefixes; payload retirement still requires successful matched projection.

The label-input implementation introduced activity capture capability `2` and semantic envelope `3`. Issue #129 advanced matched lifecycle support to capability `3`; #130 required capability `4` for property/type/direction capture, projection and presentation; #131 requires capability `5` for selected-position baselines and final layout intent, with bidirectional backend startup negotiation described in ADR-0004. Semantic envelope `3`, live graph record format `2` and SQLite schema `2` remain unchanged. Preserve accepted format-1/2/3 payload bytes, hashes and replay. Fence/drain writers and deploy matched images; startup rejection cannot retire already-admitted old sockets. The #128 TypeDB supporting-state upgrade still requires music, culinary and demand coverage, including populated databases. The #129/#130/#131 capability changes add no schema migration.

Format 3 keeps the sparse content arrays and requires an ordered `inputs` array instead of `actions`. Each input carries a server `capture_id`, monotonic `capture_ordinal`, verified actor snapshot and server `occurred_at`. Content inputs use `kind: action`, retain their independent action/command IDs and touched snapshots, and optionally name `label_input_id`; they do not also carry an `action_ordinal`.

Lifecycle inputs use `label-input-start`, `label-input-commit` or `label-input-cancel` with the exact input, generation, object and label-property identity. A deferred durable start includes the trusted starting value and server-derived interference evidence, including value cycles before the first effective edit. Commit remains durable even without a final content update and does not advance content markers.

Cancel records a server-derived restoration result: `applied` references the immediately preceding scoped restoration action; `unchanged` has no action; `rejected` cannot retract accepted draft activity and instead closes it as saved. The restoration value is observed after handling the existing setter, never accepted as a client historical snapshot. An applied restoration action and its cancel fact freeze and accept together; a receipt cannot split that pair.

### Carry lifecycle facts on the existing ordered connection

Use a narrow stateless `changes-label-input` frame with `operation` (`start`, `commit` or `cancel`), `request_id`, `room_generation`, `label_input_id`, `object_kind`, `object_id` and `property`. An accepted cancellation attempt carries its existing Yjs `update` and an independent `command_id`. Those fields travel together. An accepted same-value setter carries the canonical empty Yjs update and creates no content action. A refused local setter carries neither field, so its closure cannot retract accepted activity. Ordinary guarded `changes-command` updates optionally name `label_input_id`.

The server validates ownership and exact scope and derives the before-value, actor, time and restoration result. Clients cannot supply those historical facts. A `changes-label-input-result` reply correlates the request, generation and input identity and confirms processing only, never durable save.

Lifecycle frames use the same bounded, document-owned causal queue and acceptance barrier as graph commands. A completion with no effective Yjs update must still schedule durable acceptance; the content-only acceptance cache cannot declare that new input already saved. Opening an untouched input remains non-durable and does not invent a content edit.

## Consequences

The feed stays live without confusing display-window expiry with input completion. Cancellation requires bounded supporting state and explicit lifecycle transport; value-only heuristics are insufficient.

This is existing input cancellation, not local graph/wiki undo (added later by ADR-0007), historical version browsing or restoration. It does not fix the separate live-socket revocation release blocker documented in ADR-0004 and does not authorize deployment.
