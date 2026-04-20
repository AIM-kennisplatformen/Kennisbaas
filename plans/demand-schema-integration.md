# DEMAND Kennisbaas — Schema Integration Plan

Status: **implemented** — all to-dos completed on 2026-04-20.

This plan documents how the DEMAND knowledge graph (`TESTDATA/DEMAND_KG_v1.0_FINAL.tql`)
was integrated as a third schema alongside the existing `music` and `culinary`
demo schemas.  It covers the schema mapping, seed-data pipeline, layout
choices, and the visual clustering / filtering that was added to tame the
"one big cloud" feel of the 450-node graph.

---

## 1. Scope & decisions

Decisions captured from the discovery conversation with the user:

| # | Question | Decision |
|---|----------|----------|
| 1 | Scope of the new dataset | **Add** as a third schema next to `music` and `culinary`; existing schemas untouched. |
| 2 | Link modelling for `p-s` / `s-p` / `p-p` / `s-s` | Two arrow subtypes: `ProblemSolutionArrow` (with a `problem_is_source: bool` flag) + `PeerArrow` (for peer-of-peer links). |
| 3 | How to deal with the "enormous cloud" feel | Domain-based clustering & filtering: Dagre top-down layout, domain-colored nodes, and a filter/focus panel. |

Non-goals:

- Rendering auxiliary TQL attributes that do not belong to `problem` / `solution`.
- Native multi-value attributes in TypeDB — modelled as separator-joined
  strings instead (comma for `domains`, newline for `url-primary` / `url-source`).

---

## 2. Data pipeline

```
TESTDATA/DEMAND_KG_v1.0_FINAL.tql
        │  scripts/tql-to-demand-seed.mjs
        ▼
knowledge-graph/demand-seed-data.json   (450 entities, 848 edges)
        │  hocuspocus-server/src/index.js (SEED_FILES)
        ▼
Y.js room   team-<slug>  (created lazily on first connect)
        │  structured graph sync (Phase 4 Hocuspocus extension)
        ▼
FastAPI + TypeBridge + TypeDB
```

### TQL parser (`scripts/tql-to-demand-seed.mjs`)

Two-pass:

1. **Concepts pass** — parse `$var isa problem|solution …` statements,
   assigning a stable integer id.  Multi-value attributes (`domain`,
   `url-primary`, `url-source`) are joined into a single string using
   `,` / `\n` so they survive the TypeBridge single-value contract.
2. **Links pass** — for each `(origin: $A, destination: $B) isa p-s-link|…`
   statement, resolve endpoints and emit an edge.

Notes on source-data quality:

- A significant number of link statements reference concepts that are **not
  defined anywhere** in the TQL file (e.g. `$Snowflake`, `$DSD_S3w`).
  The parser auto-creates stub entities for these so that the graph stays
  connected.  Stub type (problem / solution) is inferred from the link type
  and the endpoint role (origin vs destination).
- Final seed counts: **450 entities (326 declared + 124 auto-stubs)**,
  **848 edges** (473 p→s, 69 s→p, 306 peer).  One of the 849 link lines in
  the TQL file is malformed; we accept this 1-edge discrepancy for the PoC.

### Link-type mapping

| TQL link type | `type_name` | `problem_is_source` | Layout weight |
|---------------|-------------|--------------------:|---------------|
| `p-s-link`    | `problem_solution_arrow` | `true`  | high (hierarchical) |
| `s-p-link`    | `problem_solution_arrow` | `false` | high (hierarchical) |
| `p-p-link`    | `peer_arrow`             | —       | 0 (peer, no rank pressure) |
| `s-s-link`    | `peer_arrow`             | —       | 0 (peer, no rank pressure) |

---

## 3. Backend changes

### `backend/app/models/demand_domain.py`

- `Problem(Concept)` — `story`, `domains` (comma-joined), `url_primary`,
  `url_source` (both newline-joined), `notes`.
- `Solution(Concept)` — same attributes plus `solution_kind`.
- `ProblemSolutionArrow(Arrow)` — adds `problem_is_source: Boolean`.
- `PeerArrow(Arrow)` — no extra attributes; the two endpoints carry enough
  context to distinguish p-p from s-s.

Each class carries a `DisplayMeta` so the schema-catalog endpoint can feed the
frontend without hard-coded styling.

### `backend/app/models/registry.py`

- Registered a new `demand` schema definition (alongside `music`, `culinary`).
- Added `get_arrow_class_by_name(type_name, schema_name)` helper so that
  `GraphService` can dynamically pick the correct `Arrow` subclass.

### `backend/app/services/graph_service.py`

- `create_arrow` / `update_arrow` now:
  1. resolve the `Arrow` subclass via `get_arrow_class_by_name`;
  2. wrap subtype-specific attributes (like `problem_is_source`);
  3. persist *all* of those attributes, not just the generic-arrow fields.
- `upsert_full_graph` passes the full `type_name` + `attributes` through.

---

## 4. Hocuspocus changes

`hocuspocus-server/src/index.js`:

- Added `demand: 'demand-seed-data.json'` to `SEED_FILES`.
- `transformSeedData` now threads `edge.type_name` and any extra attributes
  (e.g. `problem_is_source`, `peer_kind`) onto the seeded Y.js edges, instead
  of hard-coding the generic-arrow type.

The server logs confirm this on startup:

```
[SEED] Loaded schema "demand": 450 entities, 848 edges, 0 wikis
```

---

## 5. Frontend changes

### Dagre top-down layout (`my-react-flow-app/src/utils/dagreLayout.js`)

- Uses `dagre.graphlib.Graph` with rank direction `TB`.
- Edges of type `problem_solution_arrow` get a high weight + `minlen: 1`,
  which forces them into the vertical hierarchy (problem above solution or
  vice-versa, matching the `problem_is_source` flag via edge direction).
- `peer_arrow` edges get weight `0`, so they act as weak sibling links and
  don't fight the rank structure.

### Layout hook wiring

- `useFlowAnimation` exports `applyDagrePositions` next to `applyFcosePositions`.
- `App.jsx#handleFcoseLayout` picks the Dagre variant iff
  `schema?.schema_name === 'demand'`.  The callers (auto-seed, cleanup
  button) stay schema-agnostic.

### Domain colors (`my-react-flow-app/src/utils/domainColors.js`)

```
DEMAND_DOMAINS = [
  'Learning Communities', 'Data Modeling', 'Semantic Web',
  'Knowledge Graphs', 'FAIR', 'Linked Data', 'Open Science',
]
DEMAND_DOMAIN_COLORS = { <domain>: '#RRGGBB', ... }
parseDomains(raw)    // splits a comma-separated string
getDomainColor(d)    // lookup with neutral fallback
```

### `CustomNode` visual updates

- Primary domain colours the node (title bar + accent line).
- Additional domains render as stacked translucent outlines
  (up to 3 concentric rings).
- A row of small domain pills is rendered at the bottom of the card.
- Non-DEMAND schemas are unaffected because `parseDomains` returns `[]`
  when the entity has no `domains` attribute.

### Filter state (`my-react-flow-app/src/store/demandFilterAtoms.js`)

Jotai atoms:

- `enabledDomainsAtom: Set<string>` — visible domains.
- `enabledLinkKindsAtom: Set<'p-s' | 's-p' | 'p-p' | 's-s'>` — visible
  link categories.
- `focusDomainAtom: string | null` — when set, only that domain and its
  immediate neighbours are visible.
- `isDefaultDemandFilterAtom` — derived boolean to disable the Reset button.
- `resetDemandFilterAtom` — action atom.
- `deriveLinkKind(edge, sourceType, targetType)` — maps `type_name` +
  `problem_is_source` + endpoint concept types to `'p-s' | 's-p' | 'p-p' | 's-s'`.

### `DomainFilterPanel` (`components/DomainFilterPanel.jsx`)

Top-right panel, DEMAND-only:

- Per-domain checkbox with color dot and a per-domain **focus** button.
- Per-link-type checkbox (Problem → Solution, Solution → Problem,
  Problem ↔ Problem, Solution ↔ Solution).
- **Reset** button, disabled when at defaults.

### `DemandLegend` (`components/DemandLegend.jsx`)

Bottom-left panel, DEMAND-only:

- Two-column grid of domain colour swatches.
- Table of link-type symbols with their meaning.
- Footnote explaining that stacked outlines indicate additional domains.

### App-level filter application (`App.jsx`)

A new memo `{ displayedNodes, displayedEdges }` applies the filters:

- Computes a map of `nodeId → { domains, typeName }`.
- Derives each edge's link-kind via `deriveLinkKind`.
- **Domain toggle mode**: nodes whose every domain is disabled are marked
  `hidden: true`; domainless concepts always stay visible.
- **Focus mode**: only nodes of the focus domain and their direct
  neighbours are visible.
- Edges are hidden when their kind is disabled **or** when either endpoint
  is hidden.
- For non-DEMAND schemas the memo short-circuits to the unmodified arrays.

Using React Flow's native `hidden` flag (instead of slicing the arrays)
keeps node identity stable, so toggling filters does not retrigger layout
animations.

### Mount sites

```
App.jsx, inside the main graph container:
  {isDemandSchema && <DomainFilterPanel />}
  {isDemandSchema && <DemandLegend />}
  <ReactFlow nodes={displayedNodes} edges={displayedEdges} … />
```

---

## 6. To-do list (as executed)

All items completed.

| # | Id          | Status | Task |
|---|-------------|--------|------|
| 1 | `model`     | ✅     | Create `backend/app/models/demand_domain.py` with `Problem`, `Solution`, `ProblemSolutionArrow` (incl. `problem_is_source`), `PeerArrow`, and register the `demand` schema in `registry.py`. |
| 2 | `parser`    | ✅     | Write `scripts/tql-to-demand-seed.mjs` that parses the TQL file into `knowledge-graph/demand-seed-data.json` in the existing seed format. |
| 3 | `hocuspocus`| ✅     | Add `demand` to `SEED_FILES` in `hocuspocus-server/src/index.js` and forward `edge.type_name` / `problem_is_source` instead of hard-coding the generic arrow. |
| 4 | `layout`    | ✅     | Add a Dagre top-down layout utility that is only used for the DEMAND schema, driven by the direction of `ProblemSolutionArrow`. |
| 5 | `color`     | ✅     | Extend `CustomNode` / `colorUtils` so the primary domain colours the node, with secondary borders for multi-domain items. |
| 6 | `filter`    | ✅     | Build `DomainFilterPanel` with per-domain and per-link-type toggles plus a focus mode, driven by new Jotai atoms. |
| 7 | `legend`    | ✅     | Add a compact legend component with the domain colour mapping and link-type icons. |
| 8 | `smoke`     | ✅     | Run the seed pipeline: start backend + hocuspocus + frontend with a new team-slug; verify that all 450 entities / 848 edges load and that filters + clustering work. |

---

## 7. Verification & known gaps

**Verified**

- `npm run build` in `my-react-flow-app` succeeds, no new lint errors
  in the files added/edited by this plan.
- `uv run python -c "from app.models.registry import SCHEMA_DEFINITIONS"`
  reports the `demand` schema with `Problem`, `Solution`,
  `ProblemSolutionArrow`, `PeerArrow` registered.
- Hocuspocus startup log: `Loaded schema "demand": 450 entities, 848 edges`.
- Seed-file sanity check: 98 problems + 352 solutions = 450 entities;
  473 + 69 + 306 = 848 edges, split across p-s / s-p / peer as expected.

**Known gaps / follow-up ideas**

- One TQL link line is malformed and silently dropped (849 → 848).
  Could be fixed upstream or by extending the parser.
- The 124 auto-stub concepts have only a title and a note; they are all
  placed in the generic "no-domain" bucket and will therefore always stay
  visible regardless of the filter.  An explicit "stubs on/off" toggle
  could be added if this becomes noisy.
- No unit test yet for the `deriveLinkKind` helper or the filter memo;
  an E2E smoke test under `my-react-flow-app/e2e/` would be the natural
  place to add one.
- Peer arrows currently render with the same arrowhead as hierarchical
  arrows.  A later iteration could style them as a dashed line or use a
  double-headed marker to match the "↔" legend symbol.
