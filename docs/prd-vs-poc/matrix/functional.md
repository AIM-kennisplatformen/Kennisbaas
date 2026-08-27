# Coverage — functional requirements

All 53 requirement bullets from `sources/prd/functional-requirements-mvp.md`,
across 11 groups. Group headings alone would hide requirements such as FR10
(TypeDB integration), which has no dedicated story, so every bullet is listed.

A requirement bullet and the story that carries it can legitimately differ: a
story is `partial` if *any* of its criteria is unmet, while a single bullet may be
fully met. `Story` names the carrying story; `Cap` is the canonical capability, so
one gap named in several places still produces one backlog item. A blank `Cap`
means no backlog item arises from this row.

Only Coverage is shown here. Where a prescribed technique was replaced rather
than skipped, the Evidence column says so and `stories.md` carries the full
Approach axis.


## FR1 User Authentication and Management

| # | Requirement | Status | Story | Cap | Evidence |
|---|---|---|---|---|---|
| 1 | V0.7 User registration and authentication system | `partial` | 2.3 | CAP-003 | Login and JWT sessions work; no self-service registration (see story 2.2 decision) |
| 2 | V1 User profile management | `missing` | — | CAP-050 | No profile screen; users can only change their own password |
| 3 | V1 Team/workspace creation and management | `implemented` | 2.6 | — | Teams with membership, ownership and invitations |
| 4 | V3 Role-based permissions for collaborative editing | `partial` | 2.5 | CAP-004 | Global admin and team owner only; no per-knowledge-base roles |

## FR2 Knowledge Graph Schema Management

| # | Requirement | Status | Story | Cap | Evidence |
|---|---|---|---|---|---|
| 5 | V0.7 Pre-defined schema loading and visualization | `implemented` | 3.3 | — | `/schema/catalog` plus `/schema/concept-types` drive the UI |
| 6 | V0.7 Entity and relationship types defined by the schema | `implemented` | 3.2 | — | Three domains registered via TypeBridge: music, culinary, demand |
| 7 | V0.7 Property definition for entities and relationships based on schema | `partial` | 6.2 | CAP-058 | Entity attributes are schema-driven (`AttributeForm.jsx:68`); relationship attributes are not. The backend introspects them (`schema.py:86`) but the frontend never reads `arrow_types` (`schemaAtom.js:39` initialises it to `[]` and nothing else touches it) |

## FR3 Wiki Content Management

| # | Requirement | Status | Story | Cap | Evidence |
|---|---|---|---|---|---|
| 8 | V0.7 Rich text editing with Lexical editor | `implemented` | 4.1 | — | Lexical editor mounted in `MarkdownEditor.jsx` |
| 9 | V0.7 Support for formatting (headings, lists, bold, italic, etc.) | `implemented` | 4.1 | — | Floating toolbar plus markdown shortcuts |
| 10 | V0.7 Media embedding (images, videos) | `missing` | 4.2 | CAP-009 | No media nodes registered |
| 11 | V0.7 Hyperlink support (internal and external) | `implemented` | 4.3 | — | `LinkNode` for external URLs, `WikiLinkNode` for internal |
| 12 | V0.7 Wiki page creation, editing, and deletion | `implemented` | 0.5.2 | — | Wiki content is created and edited per concept; deletion cascades with the node |
| 13 | V0.7 Automatic saving of content changes | `implemented` | 4.1 | — | Continuous CRDT persistence, no explicit save action |

## FR4 Knowledge Graph Visualization and Editing

| # | Requirement | Status | Story | Cap | Evidence |
|---|---|---|---|---|---|
| 14 | V0.7 Interactive graph visualization using React Flow | `implemented` | 5.1 | — | `@xyflow/react` canvas |
| 15 | V0.7 Entity creation through direct graph manipulation | `implemented` | 5.2 | — | Double-click canvas and context menu both create nodes |
| 16 | V0.7 Relationship creation through connecting entities | `implemented` | 5.2 | — | Drag from handle to node, or to empty canvas |
| 17 | V0.7 Entity and relationship property editing via form interface | `partial` | 6.2 | CAP-056 | Entity form works. There is no arrow update endpoint at all — `graph_v2.py` exposes POST, GET and DELETE for arrows and no PATCH — and edge editing is a label-only inline input |
| 18 | V? Support for extra fields on entities presented as forms in the UI | `implemented` | 6.2 | — | `AttributeForm` renders declared extra fields |
| 19 | V0.7 Zooming and panning navigation | `implemented` | 5.1 | — | React Flow pan and zoom, plus fit-map and 100% commands |
| 20 | V1 Different detail levels at different zoom levels | `missing` | 5.1 | — | No zoom-threshold level-of-detail switching |
| 21 | V0.7 Visual indicators for entity completeness/importance | `partial` | 5.1 | — | Completeness is implemented (`CustomNode.jsx:313` animated border). No importance indicator exists; `importance` appears nowhere in the source |

## FR5 Unidirectional Wiki-to-Graph Synchronization

| # | Requirement | Status | Story | Cap | Evidence |
|---|---|---|---|---|---|
| 22 | V0.7 Entity creation through wiki-links in text | `implemented` | 6.1 | — | `handleCreateEntityFromWiki` at `App.jsx:2135` |
| 23 | V0.7 Automatic graph updates when wiki content changes | `implemented` | 6.1 | — | Wiki edits propagate through Y.js into the graph projection |
| 24 | V0.7 No automatic wiki content updates when graph changes (one-way synchronization only): graph changes result in todo-items for checking/updating the wiki content | `partial` | 0.5.2 | CAP-053 | One-way by design, and node/edge creation raise review signals. Renames, type changes and attribute edits raise no wiki todo |
| 25 | V0.7 Consistent entity reference maintenance between views | `implemented` | 6.1 | — | Concept UUID is the shared key across wiki links and graph nodes |

## FR6 AI Assistance Features

| # | Requirement | Status | Story | Cap | Evidence |
|---|---|---|---|---|---|
| 26 | V1 Relationship suggestion system (displayed as dotted lines) | `missing` | 7.1 | CAP-016 | No suggestion engine |
| 27 | V1 Entity type suggestion for new entities | `missing` | 7.1 | CAP-016 | No type suggestion |
| 28 | V1 Summary/description generation suggestions | `missing` | 7.2 | CAP-016 | No generation endpoint |
| 29 | V1 Explicit user approval required for all AI suggestions | `missing` | 7.1 | CAP-016 | No suggestion surface, so no approval control |

## FR7 Document Processing

| # | Requirement | Status | Story | Cap | Evidence |
|---|---|---|---|---|---|
| 30 | V0.7 Document upload functionality (PDF, DOCX, TXT, EPUB, Markdown) | `missing` | 6.3 | CAP-061 | No upload endpoint or file input |
| 31 | V2 knowledge extraction from text documents | `missing` | 6.3 | CAP-014 |  |
| 32 | V2 Image and audio file upload for knowledge extraction | `missing` | 6.3 | CAP-014 |  |
| 33 | V2 Entity and relationship extraction from documents | `missing` | 6.3 | CAP-014 |  |
| 34 | V2 User review and approval interface for extracted knowledge | `missing` | 6.3 | CAP-014 |  |
| 35 | V2 Source document reference maintenance | `missing` | 6.3 | CAP-014 |  |

## FR8 Knowledge Completeness Tracking

| # | Requirement | Status | Story | Cap | Evidence |
|---|---|---|---|---|---|
| 36 | V0.7 To-do list generation for incomplete entities/relationships | `partial` | 7.3 | CAP-018 | `unfinishedNodesAtom` iterates `entityIdsAtom` only (`knowledgeGraphAtoms.js:50`); no edge is ever validated. Issue #72 is the missing half |
| 37 | V0.7 Completeness criteria based on schema definitions | `implemented` | 7.3 | — | `needed_attributes` from the schema drive the criteria |
| 38 | V0.7 Visual indicators for completeness status | `implemented` | 7.3 | — | Handwritten font and animated border for unfinished nodes |
| 39 | V1 Filtering and sorting of to-do items | `missing` | 7.3 | CAP-018 | No filter or sort controls on the todo list |

## FR9 Real-time Collaboration

| # | Requirement | Status | Story | Cap | Evidence |
|---|---|---|---|---|---|
| 40 | V1 Concurrent editing of wiki content | `implemented` | 8.2 | — | Lexical Y.js V2 binding |
| 41 | V1 Concurrent editing of graph structure | `implemented` | 8.3 | — | Entities, edges and positions all sync |
| 42 | V1 User presence indicators | `implemented` | 8.1 | — | `UserPresence.jsx` avatars and wiki cursors |
| 43 | V2 Change attribution to specific users | `missing` | 8.2 | CAP-020 | No per-change attribution surfaced |
| 44 | V2 Conflict resolution mechanisms | `implemented` | 8.3 |  | CRDT convergence removes the class of conflict the PRD deferred to V2. This is a replaced technique, not the explicit resolution UI the PRD imagined — see `stories.md` 8.3, approach `superseded-equivalent` |

## FR10 TypeDB Integration

| # | Requirement | Status | Story | Cap | Evidence |
|---|---|---|---|---|---|
| 45 | V0.7 TypeDB connection and query management | `implemented` | 1.11 | — | `services/typedb.py` driver singleton with health probe |
| 46 | V0.7 Schema-compliant data storage and retrieval | `implemented` | 3.2 | — | TypeBridge managers enforce the schema on read and write |
| 47 | V2 Support for complex relationship types with properties | `partial` | 3.2 | CAP-054 | One concrete arrow type exists: `COMMON_ARROW_TYPES = (GenericArrow,)` (`registry.py:22`), shared by all three domains, whose docstring says edge subtyping can come later (`graph_base.py:174`). Its four fields are presentation metadata, not domain properties |
| 48 | V2 Efficient query patterns for graph visualization and navigation | `partial` | 5.1 | CAP-042 | Full-graph reads iterate all concept classes; no pagination or query tuning, unmeasured |

## FR11 Commenting and Discussion

| # | Requirement | Status | Story | Cap | Evidence |
|---|---|---|---|---|---|
| 49 | V1 Comment creation on entities and relationships | `missing` | 11.1 | CAP-027 | No comment model anywhere |
| 50 | V1 Threaded discussions | `missing` | 11.2 | CAP-027 |  |
| 51 | V2 Notification system for new comments | `missing` | 11.1 | CAP-027 |  |
| 52 | V1 Comment editing and deletion | `missing` | 11.1 | CAP-027 |  |
| 53 | V1 @mentions to reference users in comments | `missing` | 11.3 | CAP-027 |  |

## Totals

| Status | Count |
|---|---|
| `implemented` | 30 |
| `partial` | 3 |
| `missing` | 20 |
| **Total** | **53** |

