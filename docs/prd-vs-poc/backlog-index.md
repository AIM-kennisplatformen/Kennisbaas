# Backlog index

The whole backlog on one page. Full evidence, acceptance criteria and
dependencies live in `backlog.yaml`.

- **Import** `create` means make a GitHub issue; `skip` means do not — an
  existing issue owns it or a decision is pending.
- **Ready** `no` means it needs splitting or a decision before anyone starts.
- **Review** `human` waits for Robert per `AGENTS.md` (auth, security, data model).
- Every item names the `.feature` file to extend or create; see `backlog.yaml`.

**47 items — 42 to create, 31 startable on day one.**

Assessed against `editing` @ `e2625a9`. One item was resolved since the previous
round and is listed at the bottom.


## now — 4 items, 3 to create

*Protects the core against security, data-loss or delivery risk.*

| Id | Kind | Ready | Review | Import | Title | Issues |
|---|---|---|---|---|---|---|
| 001 | task | yes | automated | create | CI/CD pipeline for frontend, backend and E2E | — |
| 002 | story | yes | human | skip | Unit and integration test coverage beyond E2E | #75 |
| 006 | task | yes | human | create | Remove insecure defaults from the deployed configuration | #90 #91 |
| 051 | task | yes | automated | create | Backup and restore for TypeDB | — |

## next — 21 items, 20 to create

*Completes a workflow the POC already has.*

| Id | Kind | Ready | Review | Import | Title | Issues |
|---|---|---|---|---|---|---|
| 003 | task | yes | automated | create | Code quality tooling: formatter, Python linters, pre-commit hooks | — |
| 007 | story | yes | human | create | Role tiers per knowledge base (admin, editor, viewer) | — |
| 012 | story | yes | human | create | Account lifecycle actions and administrative audit log | #83 |
| 014 | story | yes | human | create | Non-admin knowledge base creation | — |
| 019 | task | yes | automated | create | Typed wiki-link syntax [[type:Entity Name]] | — |
| 020 | task | yes | automated | create | Grid snapping when positioning entities | — |
| 021 | story | yes | automated | create | Layout options: expose alternatives and customisation | #62 |
| 024 | story | yes | automated | create | To-do list prioritisation, filtering and sorting | — |
| 026 | story | yes | automated | skip | Undo and redo for wiki and graph | #33 #60 |
| 030 | story | yes | automated | create | Activity feed and change notifications | #68 #70 |
| 046 | story | yes | automated | create | Explicit offline and connection-loss experience | — |
| 047 | task | yes | automated | create | Consistent user feedback for actions and failures | — |
| 048 | story | yes | automated | create | Observability: structured logging, metrics and alerting | — |
| 049 | task | yes | automated | create | Establish performance and scalability baselines | — |
| 052 | task | yes | automated | create | Focus mode: temporarily maximise wiki or graph | — |
| 053 | story | yes | automated | create | Wiki-review todos for graph edits beyond creation | #71 |
| 054 | story | yes | human | create | Schema versioning and migration path | — |
| 056 | story | yes | automated | create | Editing a concept description — missing from the whole UI | — |
| 058 | story | yes | automated | create | Enforce schema rules in the property editor | — |
| 059 | story | yes | human | create | Baseline hardening: TypeDB credentials, TLS, security headers, rate limiting | — |
| 060 | story | yes | automated | create | Attach a document to a concept | — |

## later — 22 items, 19 to create

*Opens a product area that does not exist yet.*

| Id | Kind | Ready | Review | Import | Title | Issues |
|---|---|---|---|---|---|---|
| 004 | task | no | automated | skip | Repository and documentation layout | #76 |
| 008 | task | yes | human | create | Session renewal without forcing re-login | — |
| 009 | story | no | human | create | Invitations with explicit permission levels | — |
| 011 | task | yes | human | skip | User profile management | #92 |
| 013 | story | no | human | create | GDPR data handling: export, erasure and retention | — |
| 015 | story | yes | automated | create | Knowledge base discovery: search, filtering and recent access | — |
| 016 | task | yes | automated | create | Schema preview before applying it to a knowledge base | — |
| 017 | epic | no | automated | create | Media embedding in wiki pages | — |
| 023 | story | yes | automated | create | Graph element visual states: untyped relations and wiki origin | #67 |
| 025 | story | no | automated | create | Property change history with attribution | — |
| 027 | epic | no | automated | create | AI relationship and entity-type suggestions | #21 #22 |
| 029 | epic | no | automated | create | Knowledge extraction from uploaded documents | — |
| 031 | story | no | automated | create | Edit attribution: who changed what | — |
| 032 | epic | no | automated | skip | Publish a knowledge base as interactive web content | #37 #50 #51 #85 |
| 036 | epic | no | automated | create | Comments on entities and relationships | #40 |
| 040 | story | yes | automated | create | Theme management: light, dark and high contrast | — |
| 041 | epic | no | automated | create | WCAG 2.1 AA accessibility compliance | — |
| 042 | story | no | automated | create | Mobile and tablet support for wiki reading and editing | — |
| 043 | story | yes | automated | create | English and Dutch localisation | — |
| 044 | story | no | automated | create | User settings and preferences screen | — |
| 045 | story | yes | automated | create | Contextual help for complex interactions | — |
| 050 | task | yes | automated | create | Licensing and open-source attribution | — |

## Resolved since the previous round

| Id | Title | Resolved by |
|---|---|---|
| 005 | Authenticated write path for knowledge-base graph and wiki | `d5f7933` |

## Not imported

| Id | Title | Why |
|---|---|---|
| 002 | Unit and integration test coverage beyond E2E | Issue #75 already asks for backend API tests; extend it rather than creating a parallel item |
| 026 | Undo and redo for wiki and graph | Issues #33 and #60 already cover undo/redo (and duplicate each other); consolidate those |
| 004 | Repository and documentation layout | Issue #76 already owns the repository reorganisation; link, do not duplicate |
| 011 | User profile management | Issue #92 covers the password-change UI, which has now shipped; reopen only for editable name and email |
| 032 | Publish a knowledge base as interactive web content | Blocked on a product decision: fold into the existing public-site epic (#37) or keep separate |

## Retired during review

Ids merged into a parent item, kept so older references still resolve.

| Retired | Merged into |
|---|---|
| 018 | 017 Media embedding in wiki pages |
| 057 | 023 Graph element visual states: untyped relations and wiki origin |
| 028 | 027 AI relationship and entity-type suggestions |
| 033 | 032 Publish a knowledge base as interactive web content |
| 034 | 032 Publish a knowledge base as interactive web content |
| 035 | 032 Publish a knowledge base as interactive web content |
| 037 | 036 Comments on entities and relationships |
| 038 | 036 Comments on entities and relationships |
| 039 | 036 Comments on entities and relationships |

Three items were dropped rather than merged, because they are decisions rather
than work: social login, zoom level-of-detail, and an entity importance
indicator. See `decisions-and-deviations.md`.

