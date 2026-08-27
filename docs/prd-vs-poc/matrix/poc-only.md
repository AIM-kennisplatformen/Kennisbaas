# Coverage — capabilities the POC has that the PRD never described

A gap analysis that only lists what is missing gives a misleading picture. A
large part of the POC's value sits in behaviour the 2025 PRD never imagined,
mostly around the graph and wiki editing model that the team designed while
building.

These rows are recorded so that a future reader does not mistake them for scope
creep, and so that nobody "aligns to the PRD" by removing them. Nothing here
produces a backlog item.

## Graph editing model

| Capability | Evidence | Why it matters |
|---|---|---|
| Directional arrow model with separate forward and backward labels | `backend/app/models/graph_base.py` `LabelForward` / `LabelBackward`; `flipped_direction` | A relation reads correctly from either end; the PRD only had a single edge label |
| Flip direction from the context menu | `GraphContextMenu.jsx:129`; `edgeCommands.js` | Lets a modeller fix direction without deleting and redrawing |
| Currently-central-node (CCN) navigation | `App.jsx:792` onwards | A focus concept drives the wiki panel and distance-based styling; this is the POC's core interaction idiom |
| Distance-based visual attenuation | `graphTraversal.js` BFS; `App.jsx:591` | Keeps large graphs readable around the focus |
| Unplaced-node treatment | `is_unplaced` attribute; `CustomNode.jsx:249` | Concepts created from wiki text are visibly awaiting placement |
| Command layer with a registry | `src/commands/registry.js`, `nodeCommands.js`, `edgeCommands.js` | Single dispatch point for keyboard, menu and programmatic actions; the foundation undo/redo would build on |
| Animated layout transitions | `useFlowAnimation.js` cubic ease-out | Layout changes stay comprehensible |
| Delete confirmation with a re-enablable "don't ask again" | `App.jsx:1687`, `App.jsx:2526` | Respects power users without making destruction silent |

## Wiki and knowledge quality

| Capability | Evidence | Why it matters |
|---|---|---|
| Broken wiki-link detection and repair | `WikiLinkStatusPlugin.jsx` with `broken` / `orphaned` / `healthy` states | The PRD had wiki-links but no notion of them decaying |
| Unmentioned relations list | `UnmentionedRelations.jsx` | Surfaces graph edges the wiki text has not yet explained — the practical heart of the unidirectional sync |
| Wiki templates per concept type | `wiki_template` on domain classes, served via `/schema/teams/{slug}/concept-types` | New concepts start with the right structure |
| Wiki-link hover preview and type colouring | `WikiLinkHoverPlugin.js`, `WikiLinkColorPlugin.js` | Type information without leaving the text |
| `????` placeholder convention | Applied on node and edge creation | Makes incompleteness explicit and searchable |

## Platform

| Capability | Evidence | Why it matters |
|---|---|---|
| CRDT collaboration on the graph, not just the wiki | `useGraphYjsBinding.js` | The PRD scoped real-time editing as V1 with operational transformation; the POC ships convergent editing on both surfaces |
| Server-side headless Lexical serializer | `hocuspocus-server/src/lexical/wiki-serializer.js` | Markdown and Y.js round-trip on the server, so TypeDB stays the durable store |
| Per-knowledge-base TypeDB database isolation | `services/typedb.py:35` | Stronger tenancy boundary than the PRD's row-level thinking |
| Multi-domain schema registry | `models/registry.py` with music, culinary and demand | Schema selection is real, not hypothetical |
| Hocuspocus HTTP control surface | `/flush`, `/mutate`, `/unload`, `/startup-status` | Makes deterministic E2E testing of a realtime system possible |
| 35 BDD end-to-end feature files | `my-react-flow-app/e2e/features/` | The PRD asked for E2E tests; the POC made them the specification |

## How this changes the reading of the audit

Two of these deserve emphasis when judging whether the POC is on track.

The **unmentioned-relations list plus broken-link detection** together implement
the PRD's own Epic 0.5 intent — "graph modifications generate todo items for
manual wiki review" — more concretely than the PRD described it. That is the
clearest evidence that the POC understood the product idea rather than merely
following a specification.

The **CRDT collaboration model** replaced a V1 plan built on Socket.io and
operational transformation. It is not a shortcut; it is a harder problem solved
earlier, and it is why nine stories carry `superseded-equivalent` rather than
`missing`.
