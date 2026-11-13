# Comparison with the original PRD

## Scope and method

This report compares three sources:

1. The original PRD under [`docs/prd/`](prd/index.md).
2. The current production code and executable tests.
3. The issues on the private [`kennisbaas` GitHub project board](https://github.com/orgs/AIM-kennisplatformen/projects/2).

The PRD is treated as a historical source of requirements and ideas, not as the current authority. Differences are recorded without treating the PRD or the current implementation as inherently correct.

Production code is the evidence for implementation status. Executable tests corroborate behavior. Closed issues, `plans/`, `user-stories/`, and generated artifacts are not implementation evidence by themselves.

The requirement catalogue includes these PRD chapters:

- [`goal-objective-and-context.md`](prd/goal-objective-and-context.md)
- [`functional-requirements-mvp.md`](prd/functional-requirements-mvp.md)
- [`non-functional-requirements-mvp.md`](prd/non-functional-requirements-mvp.md)
- [`user-interaction-and-design-goals.md`](prd/user-interaction-and-design-goals.md)
- [`technical-assumptions.md`](prd/technical-assumptions.md)
- [`epic-overview.md`](prd/epic-overview.md)
- [`out-of-scope-ideas-post-mvp.md`](prd/out-of-scope-ideas-post-mvp.md)
- [`optional-for-simplified-pm-to-development-workflow-only-core-technical-decisions-application-structure.md`](prd/optional-for-simplified-pm-to-development-workflow-only-core-technical-decisions-application-structure.md)

`prd-combined.md` duplicates the chapter files. The architect prompts, reference placeholder, change log, and checklist report do not add source requirements and were excluded from the catalogue.

## Summary

The current project preserves the PRD's central idea: an integrated wiki and editable knowledge graph for collaborative domain work. The implementation and board then moved in a more specific direction:

- The code goes much further than the PRD on graph-editing interactions, UUID-based wiki links, real-time collaboration, knowledgebase isolation, and team-specific graph subsets.
- The PRD is broader on document ingestion, media, AI assistance, search, publishing, comments, accessibility, localization, and measurable operational requirements.
- The board mostly tracks immediate product behavior and defects. It does not represent several broader PRD themes.
- Some board statuses lag behind the code.

## GitHub board snapshot

Authenticated retrieval identified organization Project 2, `kennisbaas`, with 95 issues.

| Board status | Count |
| --- | ---: |
| Done | 39 |
| Backlog | 39 |
| Ready | 11 |
| Review | 3 |
| In Progress | 2 |
| AI Review | 1 |

Of those 95 issues, 39 are closed in the repository and 56 remain open.

Six current repository issues are not on the board: [#33](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/33), [#74](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/74), [#94](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/94), [#95](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/95), [#106](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/106), and [#107](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/107).

## Three-way crosswalk

| Domain | Original PRD | Current code | Board coverage | Comparison |
| --- | --- | --- | --- | --- |
| Product concept | Integrated wiki and graph for nontechnical domain experts, collaboration, completeness, and publishing (`goal-objective-and-context.md:3-20`) | Interactive React Flow graph with a per-concept Lexical wiki, TypeDB persistence, and collaboration | Editor work dominates issues [#2](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/2) through [#30](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/30); publishing is deferred under [#37](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/37) | Core concept implemented. Sharing and publication remain planned. |
| Authentication and users | Registration, login, profiles, teams/workspaces, OAuth2, and later RBAC (`functional-requirements-mvp.md:3-7`; `non-functional-requirements-mvp.md:16-22`) | Email/password accounts, bcrypt, password reset, invitations, global admin, teams, owners, KB assignment, and protected KB entry (`backend/app/routers/auth.py:107-568`; `teams.py:212-599`; `knowledgebases.py:91-357`) | [#38](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/38), [#41](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/41) through [#44](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/44), [#82](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/82), [#83](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/83), and [#90](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/90) through [#92](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/92) | Substantial overlap, but the account and authorization model differs. No self-service registration, conventional profile management, OAuth2, or general RBAC. |
| Knowledgebases and teams | Team/workspace management and team access; the exact container model was vague | A knowledgebase is the top-level TypeDB database and Y.js room. Teams are global groups assigned to KBs. Team choice selects a graph subset (`knowledgebases.py:91-357`; `auth.py:360-568`) | [#43](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/43), [#44](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/44), [#45](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/45) through [#47](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/47), and [#96](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/96) | Current domain model is much more explicit than the PRD. Team-specific subsets are new requirements. |
| Schema management | Predefined schema selection, visualization, Pydantic definitions, TypeDB generation, versioning, and migrations (`functional-requirements-mvp.md:9-12`; `epic-overview.md:56-75`) | Static Python/TypeBridge schemas for music, culinary, and Demand; schema discovery; schema choice during KB creation; runtime subset values. No user-facing schema authoring (`backend/app/routers/schema.py:48-98`) | Migration [#1](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/1) is Done. Schema Stijn remains [#36](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/36). Subsets are [#96](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/96) | Predefined schemas and migrations overlap. End-user schema management and Pydantic-to-TypeDB generation were replaced by source-defined TypeBridge models. |
| Wiki editing | Lexical rich text, formatting, internal/external links, media, page CRUD, and autosave (`functional-requirements-mvp.md:14-20`) | Rich text, headings, lists, code, external links, UUID wiki links, autocomplete, broken/orphaned-link handling, and real-time autosave (`my-react-flow-app/src/components/MarkdownEditor.jsx:531-727`) | [#23](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/23), [#24](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/24), [#27](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/27) through [#29](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/29), [#34](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/34), and [#77](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/77) | Text and link editing are well represented. Media, attachments, draft/publish state, and standalone page management are absent. A wiki is currently attached to a concept. |
| Graph editing | Node/edge creation, property forms, direct manipulation, grid snapping, zoom/pan, layouts, multi-selection, and undo (`functional-requirements-mvp.md:22-30`; `epic-overview.md:98-123`) | Node and edge CRUD, inline labels, type changes, direction flipping, cascade deletion, selection, batch movement, context menus, multiple layouts, and animated transitions (`my-react-flow-app/src/App.jsx:1116-1992`, `2734-2758`) | Most issues from [#2](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/2) through [#18](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/18) are Done. Undo [#60](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/60) was open when this report was written; local graph and wiki undo has since been built in [epic #141](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/141) (see [ADR-0007](adr/0007-collaborative-undo.md)). Copy/paste [#61](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/61) and selected-node layout [#62](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/62) remain open | This is the strongest overlap. Current behavior is more detailed than the PRD. |
| Wiki and graph synchronization | PRD alternates between bidirectional synchronization and explicit wiki-to-graph-only synchronization (`goal-objective-and-context.md:20`; `functional-requirements-mvp.md:32-36`) | Graph state synchronizes bidirectionally through Y.js. Wiki links create or restore graph relations. Graph deletions mark wiki links broken or orphaned. Unmentioned relations are offered for insertion (`useGraphYjsBinding.js:25-33`; `UnmentionedRelations.jsx:134-152`) | [#24](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/24), [#26](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/26) through [#29](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/29), [#35](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/35), [#86](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/86), and [#105](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/105) | Current behavior is neither the strict one-way model nor simple automatic bidirectional content derivation. It uses explicit links, status transitions, and repair actions. |
| Collaboration | Concurrent wiki and graph edits, presence, cursors, attribution, and conflict resolution (`functional-requirements-mvp.md:58-63`) | Yjs and Hocuspocus synchronize graph/wiki state; presence avatars and wiki cursors exist. Reconnection and simultaneous wiki edits are covered by executable scenarios (`my-react-flow-app/e2e/features/collaboration.feature:20-45`; `wiki-collaboration.feature:39-112`) | Locking [#19](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/19), concurrent edge deduplication [#20](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/20), and richer presence [#68](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/68) through [#70](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/70) remain open | Collaboration is implemented earlier and more deeply than the PRD versioning implied. Attribution history, activity feeds and distributed drag locking remain absent. Multi-user undo was absent when this report was written; per-user undo in the shared document has since been added ([ADR-0007](adr/0007-collaborative-undo.md)). |
| Completeness | Schema-based incomplete entities and relationships, visual indicators, filtering, and sorting (`functional-requirements-mvp.md:52-56`) | Schema-driven node validation, `has_wiki`, TodoDrawer, and unfinished visual treatment (`my-react-flow-app/src/utils/nodeValidation.js:32-157`; `TodoDrawer.jsx:106-173`) | [#29](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/29), [#54](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/54), [#58](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/58), [#67](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/67), and [#71](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/71) through [#73](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/73) | Node completeness is implemented. Relation completeness, filtering, sorting, prioritization, and several additional criteria remain fragmented across issues. |
| Comments and discussion | Entity/relation comments, threads, editing, deletion, mentions, and notifications (`functional-requirements-mvp.md:71-76`) | No comment persistence or UI | [#40](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/40) defines inline comments, author labels, mentions, resolution, and todo integration | Planned issue narrows the PRD's discussion system into inline review comments. Threads and notifications are not covered. |
| AI | Relationship suggestions, entity-type suggestions, summaries/descriptions, and explicit approval (`functional-requirements-mvp.md:38-42`) | No production AI integration | [#22](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/22) covers LLM-generated edge-label suggestions only | The board carries one narrow AI use case. The PRD's relationship discovery, type suggestion, and content generation are absent. |
| Documents and media | Contextual document upload, extraction, review, provenance, and image/video/audio embedding (`functional-requirements-mvp.md:44-50`) | No upload, extraction, OCR, media store, or provenance subsystem | No dedicated board issue | Entire PRD area is omitted from both implementation and board. |
| Search and querying | Full-text search assumption; post-MVP query builder, saved queries, and result visualization (`technical-assumptions.md:31-36`; `out-of-scope-ideas-post-mvp.md:5-8`) | Fuzzy wiki-link autocomplete and team-subset filtering only | Public-site filters are mentioned in [#50](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/50); OKF export in [#79](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/79) | No general full-text or graph query capability is represented. |
| Publishing | Publishing configuration, public interactive KB, completed-entity policy, permalinks, and later access control (`epic-overview.md:188-201`) | No publication application | [#37](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/37), [#50](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/50), [#51](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/51), and [#85](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/85) | Same broad direction, but current policy is still undecided. The board has decided that publication is per knowledgebase. |
| Non-functional requirements | Numeric performance and scale targets, browser matrix, security, availability, localization, WCAG, GDPR, CI/CD, and rollback (`non-functional-requirements-mvp.md:3-78`) | Some query-count, responsiveness, and two-user collaboration coverage; Docker Compose; partial accessibility markup. No systematic load/SLO/browser/compliance/localization evidence | Security [#90](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/90), testing [#75](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/75), and process issues cover isolated parts | Most measurable non-functional requirements have neither current proof nor board representation. |

## Areas of strong overlap

### Integrated wiki and graph

The PRD's main proposition is visible in the current application: users navigate a graph, open a concept's wiki content, edit structured properties, and follow or create wiki links. This is the most direct continuity between the original concept and the current code.

### Direct graph manipulation

The board and implementation substantially elaborate the PRD's graph interaction requirements. The current behavior includes node creation by double-click and context menu, edge creation by dropping on nodes or empty canvas, inline titles and labels, type changes, direction flipping, cascade deletion, multi-selection, keyboard behavior, and animated layouts.

### Schema-driven UI and completeness

The exact schema architecture changed, but the product behavior remains recognizable. Schemas determine concept types, forms, subtitles, wiki templates, subset values, and completeness criteria. Incomplete concepts feed a dedicated todo drawer and receive visual treatment.

### Real-time collaboration

The current Y.js/Hocuspocus implementation covers concurrent graph and wiki editing, awareness, presence, remote wiki cursors, reconnection, and durable graph/wiki snapshots. This exceeds several capabilities the PRD postponed to V1 or V2.

### Authentication and collaborative organization

The PRD's accounts, teams, invitations, access control, and knowledgebase dashboard themes appear in the current implementation and board. The concrete model differs, but the business capability substantially overlaps.

## PRD requirements omitted from both code and board

### Document ingestion and source provenance

There is no current issue or implementation for contextual PDF, DOCX, TXT, EPUB, or Markdown upload; extracting entities and relations; reviewing extracted knowledge; or retaining source-document references.

### Rich media management

The current editor does not provide image, audio, or video upload, embedding, resizing, reuse, metadata, or separate blob storage.

### Broad AI assistance

Only LLM edge-label suggestions have a board issue. Entity-type suggestions, relationship discovery, summaries, descriptions, knowledge-gap identification, and document extraction have no current implementation.

### General search and graph queries

The application has fuzzy wiki-link autocomplete and subset filtering, but no full-text search across wiki/property content, query builder, saved query, or general query-result visualization.

### Maintained operational targets

The PRD gives measurable targets for graph size, API latency, concurrent editors, page load, availability, and collaboration propagation. Most are not represented as current board items or maintained executable budgets.

### Localization and compliance

There is no English/Dutch localization system, GDPR workstream, explicit open-source attribution process, or maintained WCAG compliance target.

### Mobile and offline operation

No current issue owns limited mobile wiki editing, offline editing, network interruption recovery, or mobile graph behavior.

## Current and board requirements not present in the PRD

### Global teams, knowledgebases, and graph subsets

The current distinction between a knowledgebase, a global team assigned to it, and a team-specific view over schema-defined graph subsets is a later domain model. The original PRD did not describe this separation.

This has produced additional requirements for:

- Many-to-many team-to-knowledgebase assignment.
- Team-specific subset values.
- Concepts that belong to multiple subsets.
- Hidden-neighbor treatment.
- Switching teams while remaining in the same knowledgebase.
- Team-specific graph layouts and positions.

### UUID-bound wiki links

Current wiki links target stable concept UUIDs, survive title changes, distinguish broken, orphaned, and subset-filtered states, and offer repair actions. The PRD asked for consistent references but did not define these semantics.

### Detailed graph editing mechanics

The `????` unresolved placeholder, Unfinished Concept state, node-to-empty-canvas compound creation, inverse edge labels, direction flipping, CCN versus selection, exact Escape behavior, and unmentioned-relation workflow are later interaction designs.

### Open Knowledge Format export

The PRD generically mentioned additional import/export formats after MVP. [#79](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/79) makes this concrete as an Open Knowledge Format bundle, downloadable ZIP, and static visualizer input.

### Operational security follow-ups

The board now tracks concrete risks around deployment secrets, reusable credential tokens, HttpOnly sessions, production email, and server-side team visibility. These are more specific than the PRD's general security requirements.

## Design and architecture deviations

These are changes in approach, not necessarily missing product behavior.

### Collaboration technology

The PRD prescribed Socket.IO and described operational transformation. The current application uses Yjs CRDT documents plus Hocuspocus and a separate collaboration service.

### Authentication

The PRD alternates between OAuth2 and JWT. The application uses local email/password accounts and JWTs. The account token remains in `localStorage`; a future HttpOnly-cookie migration is documented separately. Deployment defaults remain tracked in [#90](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/90).

### Schema definition

The PRD proposed Pydantic-generated TypeDB schemas. The project now uses Python TypeBridge classes, a static registry, and runtime introspection.

### Knowledgebase and team semantics

The PRD treated teams/workspaces conventionally. Current code separates global teams from knowledgebases and lets a team select a graph subset inside a shared KB. [#96](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/96), [#106](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/106), and [#107](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/107) continue that model.

### Wiki model

The PRD speaks about wiki pages as first-class objects. Current wiki content belongs to graph concepts and uses `wiki-root-{concept UUID}` collaboration roots.

### Synchronization model

The PRD itself is inconsistent. The goal chapter promises bidirectional synchronization, while the functional requirements explicitly prescribe wiki-to-graph synchronization and graph-to-wiki todo items. The current implementation instead uses explicit wiki-link operations, shared graph state, link-status transitions, repair menus, and an unmentioned-relations list.

### Testing stack

CodeceptJS was replaced by Playwright-BDD, Vitest Browser Mode, pytest-bdd, and unit tests (`my-react-flow-app/package.json:6-19`; `backend/pyproject.toml:30-64`).

### Deployment shape

Docker and environment configuration match the PRD, but the deployment Compose file still runs the Vite development server and contains development secrets/defaults (`docker-compose.yml:49-66`, `110-122`). There is no `.github/` CI configuration.

## Internal inconsistencies in the PRD

Some apparent deviations cannot be classified against one unambiguous original requirement:

- `goal-objective-and-context.md` and the Epic 6 title say bidirectional synchronization; the functional requirement says wiki-to-graph only.
- The security NFR specifies OAuth2 while the architecture and epic prescribe JWT.
- The minimum desktop resolution is 1280 by 720 in one chapter and 1400 by 900 in others.
- DOCX and EPUB upload are V0.7 in the functional requirements but V1 in compatibility requirements.
- Role-based access appears as V2 in one chapter and V3 in others.
- Limited mobile support appears as V1 in one chapter and V2 in another.
- Files titled “MVP” contain requirements labelled through V3 and `V?`.

## Board state that lags behind the code

Several open board items describe behavior now present in the checkout:

- [#87](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/87) remains Backlog, but the code already uses `kb-{slug}` rooms, authenticated internal KB persistence routes, and `/kb/:slug`.
- [#91](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/91) remains Ready, but reset and invite tokens now pass through `consume_credential_token` and reject reuse (`backend/app/routers/auth.py:251-313`).
- [#92](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/92) remains Ready, but the Account drawer now changes passwords and the admin user UI supports invite creation and resend (`my-react-flow-app/src/components/management/AccountPanel.jsx:7-35`; `AdminUsersPage.jsx:71-108`, `279-326`).
- [#24](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/24), [#26](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/26), and [#28](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/28) are in Review while corresponding production code and browser tests already exist. This may reflect the review workflow rather than stale status.
- [#106](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/106) and [#107](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/107) are current open requirements but are not yet on the board.

A prior PRD comparison exists in [#94](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/94). It targets an earlier commit and is itself not on the project board. Some of its observations, such as the lack of backend tests, no longer describe this checkout.

## PRD ideas worth retaining for future discovery

These ideas are least represented by current code and issues.

### Document ingestion with provenance

Contextual uploads, extracted entities and relations, human review, and durable source references form one coherent capability. There is currently no issue that owns it.

### AI as proposals, not mutations

The PRD's explicit accept/reject rule is reusable beyond [#22](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/22). It could cover suggested relations, types, summaries, and extracted document knowledge without allowing an LLM to write canonical graph state directly.

### Relation-level completeness

The current todo system is node-focused. The PRD adds incomplete relations, filtering, sorting, and prioritization. This could consolidate [#29](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/29) and [#71](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/71) through [#73](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/73) into an explicit completeness model.

### Publication of completed knowledge

The PRD's “completed entities only” rule is a concrete policy option for the unresolved questions in [#85](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/85), especially its interaction with team-hidden content and snapshots.

### Full-text search and saved graph queries

At the planned 10,000-entity scale, wiki-link autocomplete is not a replacement for knowledge discovery. Neither implementation nor board currently owns this.

### Measurable operating constraints

The PRD contains specific budgets such as 500 smoothly rendered nodes, 95 percent of API requests below 500 milliseconds, 20 concurrent editors, and collaboration propagation within two seconds. The last target appears in tests, but the others are not maintained as executable budgets.

### Accessibility and localization

The source contains individual ARIA affordances, but no WCAG, keyboard-completeness, Dutch/English localization, high-contrast, or browser-compatibility workstream exists.

### Content history and recovery

PRD ideas around property history, undo/redo, drafts, and publication snapshots complement the current snapshot persistence model. [#60](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/60) asked for undo/redo; [epic #141](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/141) has since added local, per-tab graph and wiki undo ([ADR-0007](adr/0007-collaborative-undo.md)). There is still no broader revision or recovery model: the history is not persisted, and Changes is not a revision archive.

## Conclusion

The original PRD remains useful as a source of unowned product areas and measurable constraints. It is less applicable as a technical blueprint because the collaboration, schema, identity, and knowledgebase models have materially changed.
