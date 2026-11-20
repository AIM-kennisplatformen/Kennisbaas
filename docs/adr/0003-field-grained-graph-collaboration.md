# ADR-0003: Field-grained graph collaboration and persistence

- Date: 2026-11-05
- Status: Selected design, implemented in the working tree. Human merge/release review and operational release gates remain required.
- Scope: Collaborative graph conflict units and field-grained semantic capture. Complements [ADR-0001](0001-journal-first-collaboration-persistence.md) and [ADR-0002](0002-retire-applied-journal-payloads.md), without changing their durability or retirement contracts.

## Context

Graph records were plain JSON values under the `entities` and `edges` Y.Maps. Updating one field replaced the record, making unrelated concurrent changes compete. Server capture also widened ordinary edits back into whole records. The existing version-1 delta interface and journal overlay already support sparse upserts, so finer collaboration does not require another durable format.

Field independence is a domain choice. Coordinates must resolve together. A node's type and subtype attributes must change together, while common fields such as label and position remain independent. Unaccepted offline history is not covered by the existing semantic durability guarantee.

## Decision

Each entity and edge has a stable nested Y.Map. Common fields live on that map. An entity stores position as one immutable JSON `{x, y}` value, serialized durably as both existing coordinate fields. A replaceable `typed` Y.Map contains `type_name` and subtype attributes. Attribute edits mutate the active group; changing type replaces that group. Stale input sessions retain the old group's identity and reject a later write even after a type A to B to A sequence.

Runtime-local record modules own construction, schema routing, type replacement and flat snapshot mapping. The frontend publishes flat immutable records into its existing atoms and preserves unrelated references. Arrays remain atomic values; labels are scalar values, not collaborative text. The full generated catalogue is mandatory. Arrow metadata separates database `persisted_required` from UI `required`, so UI optionality cannot authorize a non-nullable ownership clear.

Deep observation maintains pending logical-field versions and active-scope semantic history. Acceptance synchronously freezes values and clears only matching tokens after the SQLite receipt. A pending creation includes its full current initial value plus pending clears and replacement tombstones. Later captures may repeat those values under the existing upsert contract.

Durable patches stay flat version-1 batches. Omission preserves values, null clears optional scalars, empty lists clear collections, and deletion uses the existing arrays. Type replacements include historical removal tombstones. The backend validates their names against the generated catalogue, accepts already-absent known null removals on repeated, coalesced or missing-record upserts, and rejects unknown names or incompatible non-null values. Ordinary database updates read supplied ownerships without hydrating unrelated attributes or unchanged endpoints. Structural conversion and cascading deletion retain their broader dependency reads.

Live collaborative format `3` is independent of journal format and room generation. Startup advertises `graph_record_format`; browsers send `graphRecordFormat`. Missing/mismatching formats are rejected with `GRAPH_FORMAT_MISMATCH` before binary synchronization. The frontend blocks editing rather than treating mismatch as offline grace. Format `3` removed the `entityIds` array: entity IDs are the keys of the `entities` map, so there is a single source of truth for existence.

## Consequences

Independent field edits merge, movement transmits a coordinate pair, and ordinary acceptance remains sparse through SQLite and HTTP projection. A concurrent write to the same scalar still has one deterministic CRDT winner, not a wall-clock guarantee. Deleting a parent defeats edits to its old nested content. Replacing a type group deliberately discards old-scope attribute edits while preserving common-field edits.

More shared types add CRDT metadata. Initial memory and full-state encoding are not promised to shrink. Typed-scope/version tracking and explicit clears require focused regression coverage, especially overlapping creation and repeated type replacement. Binary CRDT history remains non-durable; acknowledged semantic values retain the existing journal guarantee.

Deployment is one coordinated maintenance release with matched frontend, Hocuspocus and backend images. There is no mixed live-format bridge, database schema migration, SQLite schema migration, data-epoch reset or automatic recovery of unaccepted old-tab edits. Fence and drain every accepted stream before cutover or application rollback; preserving a version-1 envelope is not sufficient rollback evidence.

## Verification and rollout

[The implementation record](../../plans/field-grained-graph-sync-implementation.md#completion-record) records exercised checks and distinguishes them from user-owned broad lanes, human review and production operations. The [transition plan](../../plans/field-grained-graph-sync.md#coordinated-maintenance-cutover) owns the complete maintenance, abort and rollback procedure.
