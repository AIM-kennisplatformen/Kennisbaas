# Graph persistence performance analysis

## Historical reconciliation baseline

Before journal-first persistence, the 34-concept/53-arrow music graph reconciled in one caller-owned TypeDB write transaction with bounded bulk reads and batched creates. The real-TypeDB characterization measured **183.195 ms** for the complete upsert plus its post-commit response read on this workstation. This is a historical observation, not the current save contract or a performance threshold.

The historical baseline was about **2.4 seconds per persist cycle**. During a
reload, several cycles stacked to roughly eight seconds. Lexical serialization
was not the bottleneck; the dominant cost was TypeDB transaction and query
fan-out.

## Current request path

The [field-grained transition](field-grained-graph-sync.md) keeps stable nested collaborative records, captures pending logical fields and wiki roots, durably appends one sparse version-1 batch to SQLite, and returns a journal receipt. Positions remain coherent coordinate pairs; typed-group replacements include explicit historical clears. Pending creations include their complete initial values and any pending clears. An independent worker applies the immutable batch through `POST /internal/knowledgebases/{kb_slug}/delta`; TypeDB graph/wiki mutations and the applied checkpoint commit together. Ordinary field updates resolve the concrete type and supplied ownerships without hydrating unrelated record attributes or unchanged edge endpoints. Navigation waits for acceptance, not application. The protected graph GET remains a real-read and recovery boundary.

The obsolete full-graph and wiki-bulk collaboration POST routes and reconciliation writer are removed. [Phase 6 measurements](evidence/demand-performance-phase6/measurements.json) separate journal acceptance, projection lag, crash recovery and total transition readiness. The [ADR](../docs/adr/0001-journal-first-collaboration-persistence.md) records the storage and failure model.

## Earlier transaction fix

The historical snapshot writer first switched from per-operation transactions to one caller-owned TypeDB transaction. That removed per-record transaction creation but retained per-UUID filters, concrete subclass scans, create/update readbacks and cascade scans. Later bulk prefetch and batched creation reduced those costs for full reconciliation. Neither version processed only changed records.

## Historical reconciliation shape

The removed reconciliation writer:

1. validates every arrow endpoint before the first write;
2. prefetches each concrete concept class and each concrete arrow class once;
3. builds UUID-to-instance maps in memory;
4. updates hydrated instances without UUID filters or readbacks;
5. groups new concepts and arrows by concrete class and uses `put_many()`;
6. deletes stale hydrated arrows before stale hydrated concepts; and
7. performs the unchanged post-commit `get_full_graph()` response read.

TypeBridge's polymorphic `Concept.has(connection, Label)` was characterized
against real TypeDB. It preserved subtype data on read but produced hydrated
instances that failed a subsequent update with `KeyError: '_iid'`. The safe
fallback therefore remains one `manager(...).all()` per concrete concept class.
Relations also remain concrete-class reads because relation-wide hydration does
per-row role-player lookups.

For $C$ concrete concept classes and $A$ concrete arrow classes, the bounded
terminal vector is:

- prefetch: $C + A$ reads;
- one write transaction;
- zero per-UUID filters;
- zero per-record readbacks;
- post-commit response: $C + A$ reads.

The music schema had $C=6$ and $A=1$. Its former counting test asserted six concept reads and one arrow read in each read phase, plus homogeneous `put_many()` calls for new records. That incidental implementation test was removed with the snapshot writer rather than re-pinned to the delta implementation.

## Correctness coverage

`backend/tests/test_graph_service_delta.py` uses real scratch TypeDB databases to prove affected-only coordinate saves, unchanged timestamps/arrows, optional and multi-valued clears, wiki clears, subtype and endpoint changes, delete idempotency, rollback with the applied checkpoint, stable retry deduplication, epoch/identity/sequence rejection and consistent read snapshots. Its no-scan guard forbids the full-graph read paths during a small delta. Executable API Gherkin lives in `backend/tests/bdd/features/graph-delta.feature`.

SQLite/WAL crash and ordering boundaries live in `hocuspocus-server/test/journal.test.js`; capture and later-edit ownership live in `journal-sync.test.js` and the client provider boundary. The serial collaboration-safety scenario owns the repeatable cross-service container-replacement contract. See the Phase 6 plan for which checks were actually exercised and which acceptance gates remain open.

Field-level merge, stale typed scopes and persistence requiredness are exercised through the runtime-local record modules. Capture tests cover later edits and clears during pending creation, including a failed first append. Real TypeDB tests cover repeated/intermediate-type tombstones and missing-record upserts so an accepted cumulative patch cannot become an unprojectable stream. The [implementation record](field-grained-graph-sync-implementation.md#completion-record) distinguishes the focused checks/direct bridge proof from unperformed broad release lanes.
