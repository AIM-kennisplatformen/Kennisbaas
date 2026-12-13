# Collaborative Graph Editing — User Stories

This directory contains the collaborative-editing stories plus platform follow-up stories. Every applicable editing story includes real-time collaborative behaviour in its acceptance criteria from the outset.

## Source Documents

- [`plans/collaborative-editing-technical-design.md`](../plans/collaborative-editing-technical-design.md) — Architecture, data structures, protocol details
- [`plans/collaborative-editing-execution-plan.md`](../plans/collaborative-editing-execution-plan.md) — Phase sequencing and milestones
- [`plans/graph-editing-UX.md`](../plans/graph-editing-UX.md) — Interaction models and visual feedback

## Story Index

| # | File | Title | Summary | Dependencies |
|---|------|-------|---------|-------------|
| 001 | [001-schema-migrations-for-graph-editing.md](001-schema-migrations-for-graph-editing.md) | Schema Migrations for Graph Editing | Add `flipped_direction` on Arrow and `is_unplaced` on Concept across TypeDB, TypeBridge, Y.js, and API layers | None |
| 002 | [002-connectable-node-handles.md](002-connectable-node-handles.md) | Connectable Node Handles | Ensure node handles are fully connectable for edge creation drag-and-drop | None |
| 003 | [003-type-selector-menu.md](003-type-selector-menu.md) | Type Selector Menu | Reusable popover for choosing concept types with keyboard nav and type-ahead | None |
| 004 | [004-inline-node-title-editing.md](004-inline-node-title-editing.md) | Inline Node Title Editing on Canvas | Double-click to edit titles inline with immediate Y.js persistence | None |
| 005 | [005-graph-context-menu.md](005-graph-context-menu.md) | Graph Context Menu Infrastructure | Radix context menu with target-dependent options for canvas, node, and edge | None |
| 006 | [006-node-creation-double-click-canvas.md](006-node-creation-double-click-canvas.md) | Node Creation via Double-Click Canvas | Double-click empty canvas to create a typed node with TSM | 003, 004 |
| 007 | [007-node-creation-context-menu.md](007-node-creation-context-menu.md) | Node Creation via Context Menu | Right-click canvas and select Add Node to create a typed node | 003, 004, 005 |
| 008 | [008-inline-edge-label-input.md](008-inline-edge-label-input.md) | Inline Edge Label Input Component | Text input at edge midpoint for editing labels with pan/zoom tracking | None |
| 009 | [009-edge-creation-drop-on-existing-node.md](009-edge-creation-drop-on-existing-node.md) | Edge Creation by Dropping on Existing Node | Drag from handle to node creates edge with constraint enforcement | 002, 008 |
| 010 | [010-edge-creation-drop-on-empty-canvas.md](010-edge-creation-drop-on-empty-canvas.md) | Edge Creation by Dropping on Empty Canvas | Drag to empty canvas creates node + edge with TSM and Tab focus chain | 002, 003, 004, 008, 009 |
| 011 | [011-node-context-menu-edit-title-change-type.md](011-node-context-menu-edit-title-change-type.md) | Node Context Menu: Edit Title and Change Type | Wire up Edit Title and Change Type actions from node context menu | 003, 004, 005 |
| 012 | [012-node-deletion-with-cascade.md](012-node-deletion-with-cascade.md) | Node Deletion with Cascade | Delete node removes connected edges, updates todo, closes panel if CCN | 005 |
| 013 | [013-edge-context-menu-edit-label.md](013-edge-context-menu-edit-label.md) | Edge Context Menu: Edit Label | Wire up Edit Label action from edge context menu | 005, 008 |
| 014 | [014-edge-direction-model-and-rendering.md](014-edge-direction-model-and-rendering.md) | Edge Direction Model and Rendering | Render arrowhead and label based on flipped_direction boolean | 001 |
| 015 | [015-flip-direction-context-menu.md](015-flip-direction-context-menu.md) | Flip Direction via Context Menu | Toggle flipped_direction with automatic edit mode for empty inverse label | 005, 008, 014 |
| 016 | [016-edge-deletion-with-cascade.md](016-edge-deletion-with-cascade.md) | Edge Deletion with Cascade | Delete edge marks wiki links as broken and updates unmentioned list | 005 |
| 017 | [017-selection-model.md](017-selection-model.md) | Selection Model | Multi-select via Shift-click/drag, independent of CCN; batch move/delete; deselect via context menu | 012 |
| 018 | [018-keyboard-shortcuts-and-escape.md](018-keyboard-shortcuts-and-escape.md) | Keyboard Shortcuts and Escape Behaviour | Delete key, context-dependent Escape, keyboard wiring | 004, 008, 012, 017 |
| 019 | [019-node-drag-locking.md](019-node-drag-locking.md) | Node Drag Locking | Collaborative optimistic lock for node dragging via Y.js awareness | None |
| 020 | [020-concurrent-edge-deduplication.md](020-concurrent-edge-deduplication.md) | Concurrent Edge Deduplication | Detect and remove duplicate edges created simultaneously by different users | 009 |
| 021 | [021-edge-label-autocomplete-common-suggestions.md](021-edge-label-autocomplete-common-suggestions.md) | Edge Label Autocomplete — Common Suggestions | Pre-defined label suggestions per entity type pair in an inline popover | 008 |
| 022 | [022-llm-edge-label-suggestions.md](022-llm-edge-label-suggestions.md) | LLM Edge Label Suggestions | Async AI-generated label pairs from Nebius LLM backend endpoint | 021 |
| 023 | [023-wiki-link-autocomplete.md](023-wiki-link-autocomplete.md) | Wiki Link Autocomplete | Fuzzy-match popover triggered by `[[` in wiki editor, excludes `????` nodes | None |
| 024 | [024-create-new-entity-from-wiki.md](024-create-new-entity-from-wiki.md) | Create New Entity from Wiki Editor | Select create new from wiki autocomplete to spawn node + edge on canvas | 001, 003, 023 |
| 025 | [025-unplaced-node-visual-treatment.md](025-unplaced-node-visual-treatment.md) | Unplaced Node Visual Treatment | Yellowish bg, elevated shadow, wobble for is_unplaced nodes; cleared on drag | 001 |
| 026 | [026-unmentioned-relations-list.md](026-unmentioned-relations-list.md) | Unmentioned Relations List | Draggable list of edges not mentioned in wiki text, below concept title | 023 |
| 027 | [027-broken-link-detection-and-styling.md](027-broken-link-detection-and-styling.md) | Broken Link Detection and Styling | Strikethrough + warning styling for wiki links with deleted target or edge | None |
| 028 | [028-broken-link-repair-menu.md](028-broken-link-repair-menu.md) | Broken Link Repair Menu | Popover with create, link, recreate, and remove options for broken links | 003, 027 |
| 029 | [029-broken-wiki-links-unfinished-criterion.md](029-broken-wiki-links-unfinished-criterion.md) | Broken Wiki Links as Unfinished Criterion | Add has broken wiki links to nodeValidation and todo list | 027 |
| 030 | [030-ccn-click-logic-refinement.md](030-ccn-click-logic-refinement.md) | CCN Click Logic Refinement | Only plain single-click sets CCN; double-click and Shift-click do not | None |
| 031 | [031-email-transport-for-deployment.md](031-email-transport-for-deployment.md) | Production Email Transport | Configure reliable production delivery for invites and password resets | Auth and email module |
| 032 | [032-http-only-cookie-auth-migration.md](032-http-only-cookie-auth-migration.md) | HttpOnly Cookie Authentication | Replace browser-readable account JWT storage with revocable secure cookie sessions | KB-native authorization |
| 033 | [033-cross-domain-relations-at-a-glance.md](033-cross-domain-relations-at-a-glance.md) | Cross-Domain Relations at a Glance | **Superseded** by the [published site](../plans/published-site-spec.md). Was: exploration view at `/cloud.html` with connected-domain chips with counts, domain filter, relations grouped by domain, badges on collapsed domains | None (retired prototype) |
| 034 | [034-search-first-neighbourhood-reading.md](034-search-first-neighbourhood-reading.md) | Search-First Neighbourhood Reading | **Superseded** by the [published site](../plans/published-site-spec.md). Was: exploration view at `/cloud.html` with search, a nugget in its neighbourhood with directed relations, depth 1 or 2 | None (retired prototype) |
| 035 | [035-domain-home-view-problems-solutions.md](035-domain-home-view-problems-solutions.md) | Domain Home View: Problems ↔ Solutions | **Superseded** by the [published site](../plans/published-site-spec.md). Was: exploration view at `/cloud.html` with a per-domain start view, problems inside and addressing solutions outside, and Browse mode | None (retired prototype) |
| 036 | [036-multi-select-with-selection-summary.md](036-multi-select-with-selection-summary.md) | Multi-Select with Selection Summary | **Superseded** by the [published site](../plans/published-site-spec.md). Was: exploration view at `/cloud.html` with Miro-style selection box and Shift-click, selection summary by domain, group move, Select / Hand tools | None (retired prototype) |
| 037 | [037-data-professional-finding-knowledge.md](037-data-professional-finding-knowledge.md) | A Data Professional Finds Knowledge on the Platform | The reader persona the other stories miss: search across wiki text, combinable filters, reading with context, no dead ends | None (prototype) |
| 038 | [038-remembered-personal-arrangement.md](038-remembered-personal-arrangement.md) | My Own Arrangement, Remembered for the Next Visit | Moving nuggets and domains sticks and comes back on the next visit, per knowledge base, separate from a shared link | 037 |

## Dependency Graph

```mermaid
graph TD
    S001[001 Schema Migrations]
    S002[002 Connectable Handles]
    S003[003 Type Selector Menu]
    S004[004 Inline Title Editing]
    S005[005 Context Menu]
    S006[006 Double-Click Create Node]
    S007[007 Context Menu Add Node]
    S008[008 Inline Edge Label Input]
    S009[009 Edge: Drop on Node]
    S010[010 Edge: Drop on Canvas]
    S011[011 Edit Title / Change Type]
    S012[012 Node Deletion Cascade]
    S013[013 Edge: Edit Label]
    S014[014 Edge Direction Rendering]
    S015[015 Flip Direction]
    S016[016 Edge Deletion Cascade]
    S017[017 Selection Model]
    S018[018 Keyboard Shortcuts]
    S019[019 Node Drag Locking]
    S020[020 Edge Deduplication]
    S021[021 Common Label Suggestions]
    S022[022 LLM Label Suggestions]
    S023[023 Wiki Link Autocomplete]
    S024[024 Create Entity from Wiki]
    S025[025 Unplaced Node Visual]
    S026[026 Unmentioned List]
    S027[027 Broken Link Detection]
    S028[028 Broken Link Repair]
    S029[029 Broken Links Unfinished]
    S030[030 CCN Click Logic]

    S003 --> S006
    S004 --> S006
    S003 --> S007
    S004 --> S007
    S005 --> S007
    S002 --> S009
    S008 --> S009
    S002 --> S010
    S003 --> S010
    S004 --> S010
    S008 --> S010
    S009 --> S010
    S003 --> S011
    S004 --> S011
    S005 --> S011
    S005 --> S012
    S005 --> S013
    S008 --> S013
    S001 --> S014
    S005 --> S015
    S008 --> S015
    S014 --> S015
    S005 --> S016
    S004 --> S018
    S008 --> S018
    S012 --> S018
    S017 --> S018
    S009 --> S020
    S008 --> S021
    S021 --> S022
    S001 --> S024
    S003 --> S024
    S023 --> S024
    S001 --> S025
    S023 --> S026
    S003 --> S028
    S027 --> S028
    S027 --> S029

    classDef phase7 fill:#e1f5fe,stroke:#0277bd
    classDef phase8 fill:#f3e5f5,stroke:#7b1fa2
    classDef phase9 fill:#e8f5e9,stroke:#2e7d32
    classDef foundation fill:#fff8e1,stroke:#f57f17

    class S001 foundation
    class S002,S003,S004,S005,S006,S007,S008,S009,S010,S011,S012,S013,S014,S015,S016,S017,S018,S019,S020,S030 phase7
    class S021,S022 phase8
    class S023,S024,S025,S026,S027,S028,S029 phase9
```

### Legend

- **Yellow** — Foundation: schema migrations
- **Blue** — Phase 7: Graph Editing UI
- **Purple** — Phase 8: Edge Labels with LLM Suggestions
- **Green** — Phase 9: Wiki-Graph Bidirectional Sync

### Suggested Implementation Order

The stories can be implemented in several parallel tracks. A recommended sequencing:

**Track A — Core Graph Editing (start here):**
001 → 002 → 005 → 004 → 003 → 006 → 007 → 008 → 009 → 010 → 030

**Track B — Context Menu Actions (after 005):**
011 → 012 → 013 → 014 → 015 → 016

**Track C — Selection and Keyboard (parallel with B):**
017 → 018

**Track D — Collaborative Conflict Resolution (after 009):**
019 → 020

**Track E — Edge Label Suggestions (after 008):**
021 → 022

**Track F — Wiki-Graph Sync (after 001, 003, 023):**
023 → 024 → 025 → 026

**Track G — Broken Links (independent):**
027 → 028 → 029

## Cross-Cutting Concerns

These concerns are embedded into individual stories rather than separate stories:

- **"????" placeholder rules** (UX spec §13) — baked into stories 006, 007, 009, 010, 023, and 029
- **BDD end-to-end tests** — every story requires tests to be written before implementation
- **Real-time collaboration** — every story includes collaborative sync acceptance criteria
- **Personas** — stories 001 to 032 are written for the people who *build* a knowledge base (graph editor, wiki editor, platform operator). Stories 033 to 038 cover the people who *read* one: a domain representative and a data professional. Stories 033 to 036 described the retired Knowledge Cloud prototype; the [published site](../plans/published-site-spec.md) now serves readers. Both personas are described in [`docs/prd/goal-objective-and-context.md`](../docs/prd/goal-objective-and-context.md); what the platform owes the reader is section 12 of the functional requirements.
