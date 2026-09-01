# Graph persistence performance analysis

## Result

The 34-concept/53-arrow music graph now reconciles in one caller-owned TypeDB
write transaction with bounded bulk reads and batched creates. The real-TypeDB
characterization measured **183.195 ms** for the complete upsert plus the
post-commit response read on this workstation. This is an observation, not a
performance threshold.

The historical baseline was about **2.4 seconds per persist cycle**. During a
reload, several cycles stacked to roughly eight seconds. Lexical serialization
was not the bottleneck; the dominant cost was TypeDB transaction and query
fan-out.

## Request path

```text
Browser Y.Doc
  -> Hocuspocus durable snapshot
  -> POST /internal/knowledgebases/{kb_slug}/graph
  -> GraphService.upsert_full_graph
  -> TypeBridge 1.5.5
  -> TypeDB
```

The internal route is `/internal/knowledgebases/{kb_slug}/graph`. Older notes
that named `/teams/{slug}/graph` described the pre-knowledgebase model and were
wrong for the current system.

## Partial fix that had already landed

Before this rearchitecture, `upsert_full_graph()` already swapped `self._conn`
to the `TransactionContext` returned by:

```python
with self.db.transaction("write") as tx:
    self._conn = tx
```

That removed per-record transaction creation and correctly left commit/rollback
to the context manager. It did not remove per-record UUID lookups, concrete
subclass scans, create/update readbacks, or the cascade scan performed by
`delete_concept()`.

## Completed reconciliation shape

The reconciliation now:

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

The music schema currently has $C=6$ and $A=1$, so the counting regression test
requires six concept reads and one arrow read in each read phase. It also
requires one homogeneous `put_many()` call for each newly created concrete
class.

## Correctness coverage

`backend/tests/test_graph_service_full_graph.py` uses unique scratch databases
and proves subtype attributes, wiki omission versus explicit clearing,
cross-subtype role players, mixed create/update, stale deletion, duplicate UUID
rejection, missing-endpoint rollback, and connection restoration. A forced
failure on the second real update proves the first write rolls back when the
transaction exits. `backend/tests/test_graph_service_query_count.py` owns the
bounded-terminal invariant independently of wall-time variance.
