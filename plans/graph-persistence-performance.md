# Graph persistence performance analysis

## Summary

Persisting the knowledge graph from Hocuspocus to TypeDB takes **~2.4s per
persist cycle** for a graph of only **34 concepts + 53 arrows (87 records)**.
During a page reload — which triggers several persist cycles (disconnect flush,
seed wiki persist, reconnect persist) — this stacks up to **~8s** total, which is
what nearly tripped the old 4s `/startup-status` client timeout in the
`phase2-persistence` E2E `@reload` scenario.

**This is a backend performance problem, not a Lexical-upgrade regression.** The
Lexical `markdownToYDoc` serializer benchmarks at ~1.2 ms/entity (~41 ms for all
34), so the wiki serializer is *not* the bottleneck. The cost is in how the graph
is written to TypeDB.

## Measured timeline (single reload, timestamped hocuspocus logs)

```
24.315  [CONNECT]                      Alice connects
24.399  [SEED] 34 entities + 53 edges  (7ms — seeding is cheap)
24.560  [Persist] graph
25.051  [DISCONNECT]                    reload tears down the page
25.260  [Wiki Projection] rescan
27.692  [Persisted] graph              ← 2.4s gap
29.952  [Persisted] graph              ← 2.26s gap
30.426  [SEED WIKI] Persisted 34 wiki entries
30.477  [CONNECT]                      reconnect
30.593  [LOAD] already has 34 entities, skipping seed   (fast)
33.461  [Persisted] graph
```

The ~2.4s gaps are individual TypeDB persist cycles. Several fire per reload.

## Root cause: N+1 transactions, amplified

The flow:

```
Browser (Y.js) --WS--> Hocuspocus (Y.Doc)
  --debounced--> POST /teams/{slug}/graph  (full {concepts, arrows})
  --> FastAPI GraphService.upsert_full_graph
  --> TypeBridge ORM --> TypeDB
```

`upsert_full_graph` (`backend/app/services/graph_service.py`) is a **full-graph
reconciliation**: for every concept and every arrow it does an existence read,
then a create or update. The dominant cost is the **number of separate TypeDB
transactions/round-trips**, not the data volume:

1. **Per-operation transactions.** Each `Entity.manager(self.db).put(...)` /
   `.filter(...).first()` is called with the **`Database`** (not a shared
   transaction), so TypeBridge opens → executes → commits a **separate TypeDB
   transaction per call**. 87 records fan out into hundreds of transactions.
2. **Polymorphic existence loop.** `_get_concept_entity` / `_get_arrow_entity`
   query **every subclass** (`for cls in get_all_*_classes(): cls.manager(db).filter(...).first()`)
   until a hit — an N× multiplier on the number of schema subtypes (~10×).
3. **Double existence check on create.** `upsert_full_graph` calls
   `_get_concept_entity`, then `create_concept` calls it **again**.
4. **Full-graph rewrite every time.** Even a single-label edit re-upserts all 87
   records instead of diffing.

So `2.4s ≈ (hundreds of serial TypeDB transactions) × (per-transaction overhead)`,
dominated by transaction setup/commit, not by writing 87 rows.

## How much is TypeBridge vs. the calling code

| Aspect | TypeBridge's fault? |
| --- | --- |
| Per-call transaction open/commit overhead | **Partly** — it's the default when you pass a `Database`; TypeBridge provides `with db.transaction("write") as tx:` to batch |
| Hundreds of operations per persist | **No** — per-record calls + per-subclass loops + double checks in `graph_service.py` |
| No batching of 87 records into one tx | **No** — TypeBridge supports it; the code doesn't use it |
| Full-graph rewrite every time | **No** — persistence design |

TypeBridge sets the per-transaction price; the codebase buys hundreds of
transactions when it could buy one. Its floor (one write transaction, ~87
statements) would likely be tens of ms.

## Suggested fixes (rough order of impact)

1. **Single transaction + bulk existence read.** Wrap all of
   `upsert_full_graph` in one `with db.transaction("write") as tx:` and pass `tx`
   to every manager. Replace per-record existence reads with **one** query that
   fetches all existing `concept_uuid` / `arrow_uuid` up front, then branch
   create vs. update in memory. Eliminates the hundreds of round-trips.
2. **Query the polymorphic supertype once** (`$c isa concept, has concept_uuid $u;`)
   instead of iterating every subclass per record.
3. **Drop the double existence check** in the create path.
4. **Diff instead of full rewrite** — only upsert records that actually changed
   (the Y.Doc update already identifies changed keys).

Any one of these (especially #1) should drop the ~2.4s into the low hundreds of
ms.

## Related mitigation already applied

The client-side `/startup-status` probe in
`my-react-flow-app/src/hooks/useYjsProvider.js` had a tight **4s** abort that
raced this persist burst on a cold room. It was raised to **10s + 1 retry** so
legitimate cold-start persistence completes before the check fails. That fix
addresses the *symptom*; the items above address the *cause*.
