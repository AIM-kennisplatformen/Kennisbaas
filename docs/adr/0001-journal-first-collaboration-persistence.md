# ADR-0001: Journal-first collaboration persistence

Date: 2026-10-08

Status: Accepted storage and durability contract. Backend and data-model implementation requires review by Robert Holwerda before merge.

## Context

[Phase 6](../../plans/demand-performance-plan.md#phase-6-journal-first-change-proportional-persistence) accepts durable semantic values rather than original CRDT history. Full graph reconciliation takes seconds for one coordinate change. Navigation currently waits for TypeDB and two 600 ms quiet periods. A Yjs state vector does not cover delete-only changes.

## Decision

Hocuspocus owns one semantic journal coordinator. A worker thread owns a local SQLite database with WAL and `synchronous=FULL`. Compose mounts the complete journal directory on a persistent named volume. A receipt is sent only after SQLite commits. HP or container replacement with the volume intact must preserve acknowledged graph, wiki and position values. Permanent host, disk or volume loss is outside this guarantee. Bearer tokens are never journal payloads.

A version-1 immutable batch contains `format_version`, immutable `kb_id`, `data_epoch`, `sequence`, stable `batch_id`, changed canonical `concepts` and `arrows`, changed `wikis`, `deleted_concepts` and `deleted_arrows`. SQLite allocates each stream's sequence in the append transaction. An omitted field preserves an existing value; explicit null clears an optional field and an empty attribute list clears a multi-valued field. Wiki empty strings clear content. Graph record values exclude derived `has_wiki`. Captured dirty versions are cleared only if unchanged after acceptance. Hydration and derived metadata do not advance persistable content revision.

The backend returns a graph and stream checkpoint from one read transaction. The stream is keyed by immutable KB ID and a persisted data epoch, independent of room generation. Existing databases acquire stream metadata through schema registration and lazy initialization before use. Reset or schema replacement changes the data epoch under maintenance ownership. Deletion and slug reuse cannot redirect an old stream to a new KB.

The TypeDB delta endpoint applies only affected records, related deletions and wiki values in one caller-owned write transaction. It advances the applied sequence and batch ID in that same transaction. It rejects sequence gaps and epoch mismatches; a retry at an applied checkpoint cannot rewrite newer values. HP serializes projection per stream while independent streams progress separately. Failed batches stay queued. SQLite retains accepted entries, including ordering metadata, until safe retirement can be established. Initial implementation retains entries instead of risking recovery with premature compaction.

Room loading reads the consistent TypeDB snapshot then overlays the journal tail in sequence before building a fresh Y.Doc or declaring readiness. Entries remain pinned by retention while recovery and projection overlap. Volatile room generation still protects incompatible Yjs history.

Clients send an acceptance barrier on their authenticated collaboration WebSocket after flushing editor work. Ordered messages cover both insertions and deletions without an HTTP/WebSocket race. The server captures the revision at the barrier and acknowledges that capture after durable append. Later edits remain pending and do not force the whole room idle. Receipts identify the request, room generation, accepted sequence and TypeDB-applied sequence. An unchanged accepted document retains its checkpoint across same-generation reconnects and token replacement. Journal acceptance allows navigation; TypeDB application remains separately observable. Direct TypeDB readers can lag.

Explicit acceptance bypasses background debounce. Journal failure, capacity exhaustion and timeout leave changes unconfirmed. Bounded pending work rejects additional acceptance rather than dropping or falsely acknowledging edits. Initialization, seeds, imports and maintenance must use the coordinator or acquire exclusive stream ownership before replacing stored data. No full-snapshot collaboration writer remains after cutover.

## Consequences

SQLite adds local disk ownership and recovery operations. Acknowledged values survive the agreed process/container failures, but not volume deletion. Database outages can delay projection and entry reads. The journal is not a promise that all navigation works while TypeDB is unavailable. Retained entries require disk monitoring and backups of the directory with SQLite-aware snapshot procedures.

Raw Yjs updates are rejected as the journal format because TypeDB reload creates new CRDT history. Full-snapshot no-op comparison is rejected because it keeps graph-wide transfer and scan cost. Replicated storage is unnecessary for the accepted failure model.

## References

- [SQLite WAL](https://www.sqlite.org/wal.html)
- [SQLite synchronous](https://www.sqlite.org/pragma.html#pragma_synchronous)
- [Node SQLite](https://nodejs.org/api/sqlite.html)
- [Hocuspocus server hooks](https://tiptap.dev/docs/hocuspocus/server/hooks)
