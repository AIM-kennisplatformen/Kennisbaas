# Coverage — user stories

All 13 epics and all 62 stories from
`sources/User-Stories-Acceptance-Criteria-Deliverables.md`. This is the primary
unit of record: `epic-overview.md` in the PRD folder lists only 11 epics with
different numbering and must never be used as the story inventory.

- POC assessed at: `AIM-kennisplatformen/Kennisbaas` branch `editing`, commit `e2625a9`
- Sources at: `k-baas-2` commit `a523fd6`
- Assessed: 27 Aug 2026 — this is a dated snapshot and is not updated afterwards

## How to read the columns

**Coverage** is about the capability, **Approach** about the prescribed technique.
They are independent: story 3.2 is fully `implemented` while its approach is
`superseded-equivalent`, because schema generation works but uses TypeBridge
rather than the Pydantic codegen the PRD prescribed.

| Coverage | Meaning |
|---|---|
| `implemented` | Reachable, wired-up code delivers the capability |
| `partial` | Some acceptance criteria met; the remainder is named in Evidence |
| `missing` | Targeted absence search found no implementation |
| `decision` | Product choice diverges; needs a human call, not a ticket |
| `unverified` | Measurable target with no current measurement |

| Approach | Meaning |
|---|---|
| `aligned` | Same technique as the PRD, or the PRD prescribed none |
| `superseded-equivalent` | Different technique, capability equally served |
| `superseded-partial` | Different technique, some intent not carried over |
| `superseded-rejected` | Technique deliberately abandoned; never becomes backlog |

| Verification | Strength |
|---|---|
| `passing-e2e` | A BDD scenario exists that exercises this (suite not re-run for this audit) |
| `test-present` | Test exists but was not executed here |
| `reachable-code` | Code path is wired into the running app |
| `absence-search` | Targeted search across frontend, backend, server, tests and config found nothing |

`Cap` links a story to a canonical capability ID so that the same gap named by a
story, a functional requirement and the UX spec produces exactly one backlog item.
A blank `Cap` means no backlog item arises from this row.

## Epic 0.5: Core Interface & Synchronization (V0.7)

| Story | Title | Ver | Coverage | Approach | Verification | Cap | Issues | Evidence |
|---|---|---|---|---|---|---|---|---|
| 0.5.1 | Split-View Interface | — | `partial` | `aligned` | `reachable-code` | CAP-052 | — | Split view with drag-to-resize (`DetailPanel.jsx:361`), mounted beside the canvas (`App.jsx:2419`). No focus-mode toggle, and the layout is desktop-only |
| 0.5.2 | Unidirectional Wiki-to-Graph Synchronization with Todo Generation | — | `partial` | `aligned` | `test-present` | CAP-053 | — | Node creation raises a wiki todo (`nodeValidation.js:56` `has_wiki`) and new edges surface in `UnmentionedRelations.jsx`. Renames and attribute changes raise no wiki-review todo |

## Epic 1: Project Foundation & Infrastructure (V0.7)

| Story | Title | Ver | Coverage | Approach | Verification | Cap | Issues | Evidence |
|---|---|---|---|---|---|---|---|---|
| 1.1 | Monorepo Root Structure Setup | — | `partial` | `superseded-partial` | `reachable-code` | CAP-039 | #76 | `scripts/` and a root `README.md` exist, but the frontend sits in `my-react-flow-app/` rather than `frontend/` and there is no root `package.json` |
| 1.2 | Frontend/Backend Project Separation | — | `implemented` | `superseded-partial` | `reachable-code` | — | — | Builds independently, but the PRD's `frontend/` and `requirements.txt` layout was replaced by `my-react-flow-app/` and `pyproject.toml` |
| 1.3 | Documentation Organization Structure | — | `partial` | `superseded-partial` | `reachable-code` | CAP-039 | #76 | No `docs/architecture/` or `docs/qa/`; guidance lives in `plans/`, `user-stories/`, `AGENTS.md` |
| 1.4 | Configuration File Organization | — | `implemented` | `aligned` | `reachable-code` | — | — | Compose split base/override; per-project configs in their own directories |
| 1.5 | Git Ignore Configuration | — | `implemented` | `aligned` | `reachable-code` | — | — | Root `.gitignore` covers Node, Python, IDE and secrets |
| 1.6 | Frontend Development Environment Setup | — | `implemented` | `aligned` | `passing-e2e` | — | — | Vite 7 + npm scripts; E2E harness boots the dev server |
| 1.7 | Backend Development Environment Setup | — | `partial` | `superseded-equivalent` | `reachable-code` | CAP-054 | — | `pyproject.toml` with `uv`; Python 3.13 not 3.14. No migrate script and no schema migration runner — `sync_schema` is idempotent only |
| 1.8 | Code Quality Tools Configuration | — | `partial` | `superseded-partial` | `absence-search` | CAP-002 | — | `eslint.config.js` present; no Prettier config, no ruff/black/flake8/mypy, no `.pre-commit-config.yaml` |
| 1.9 | CI/CD Pipeline Setup | — | `missing` | `aligned` | `absence-search` | CAP-001 | — | No `.github/` directory anywhere in the repository |
| 1.10 | Frontend Application Shell | — | `implemented` | `aligned` | `reachable-code` | — | — | React 19 + Tailwind 4 + shadcn + Jotai (`package.json:49`), store wired at `App.jsx:3485`, layout components in place. All five acceptance criteria met; the theme system is a *deliverable* of this story but an acceptance criterion of 12.1 |
| 1.11 | Backend API Foundation | — | `partial` | `aligned` | `passing-e2e` | CAP-044 | — | FastAPI app, `/health` and `/health/typedb`, CORS at `main.py:72`. No security-headers middleware anywhere in `backend/` |
| 1.12 | Real-time Communication Setup | — | `implemented` | `superseded-equivalent` | `passing-e2e` | — | — | Y.js over Hocuspocus instead of Socket.io (`useYjsProvider.js`), now talking to the backend over authenticated internal endpoints; `collaboration.feature` |

## Epic 2: User Authentication & Management (V0.7-V3)

| Story | Title | Ver | Coverage | Approach | Verification | Cap | Issues | Evidence |
|---|---|---|---|---|---|---|---|---|
| 2.1 | Authentik Infrastructure Setup | V0.7 | `missing` | `superseded-rejected` | `absence-search` | — | — | No Authentik anywhere; own JWT + bcrypt stack in `backend/app/utils/auth.py` |
| 2.2 | User Registration via Authentik | V0.7 | `decision` | `superseded-rejected` | `absence-search` | — | — | No self-service registration; accounts are admin-provisioned with invite email (`admin.py:63`) |
| 2.3 | User Authentication via Authentik | V0.7 | `partial` | `superseded-equivalent` | `passing-e2e` | CAP-003 | — | `/auth/login` issues HS256 JWT; `user-authentication.feature`. Expiry is now handled gracefully (`useUserSession.js` `SESSION_EXPIRED_EVENT`, `SessionExpiredDialog.jsx`), but there is still no refresh token or silent renewal |
| 2.4 | Social Login Integration | V0.7 | `missing` | `aligned` | `absence-search` | — | — | No OAuth/social provider in backend or frontend |
| 2.5 | Role-Based Access Control via Authentik Groups | V0.7 | `partial` | `superseded-equivalent` | `reachable-code` | CAP-004 | — | `require_admin` in `utils/deps.py`; team ownership flag. No viewer/editor/admin tiering per knowledge base |
| 2.6 | Team Management via Authentik | V1 | `implemented` | `superseded-equivalent` | `passing-e2e` | — | — | Teams, ownership and invitations (`teams.feature`). Membership is now visible in the profile (`management/AccountPanel.jsx` via `listTeams`), and revocation is re-verified on every KB entry (`auth.py:509`) rather than trusted from a stale token |
| 2.7 | Knowledge Base Access Control | V1 | `implemented` | `aligned` | `passing-e2e` | — | #84 | `get_kb_db` (`graph_v2.py:112`) requires authentication and a team assigned to the KB, returning 401/403. The unauthenticated `/teams/{slug}/...` routes are gone; persistence runs over `/internal/knowledgebases/...` behind `require_hocuspocus_service`. Covered by `knowledgebase-isolation.feature` |
| 2.8 | Invitation-based Access Levels | V2 | `partial` | `aligned` | `passing-e2e` | CAP-006 | — | Team invitations exist (`teams.py:365`); no viewer/commenter/editor permission levels |

## Epic 3: Knowledge Base Creation & Schema Management (V0.7-V2)

| Story | Title | Ver | Coverage | Approach | Verification | Cap | Issues | Evidence |
|---|---|---|---|---|---|---|---|---|
| 3.1 | Knowledge Base Creation | V1 | `partial` | `aligned` | `reachable-code` | CAP-007 | — | `POST /registry/knowledgebases` requires `require_admin`; ordinary users cannot create a knowledge base |
| 3.2 | Schema Definition System | V0.7 | `implemented` | `superseded-equivalent` | `reachable-code` | — | — | TypeBridge generates the TypeDB schema from Python classes (`models/graph_base.py:4`), not Pydantic |
| 3.3 | Schema Selection | V0.7 | `partial` | `aligned` | `reachable-code` | CAP-041 | — | Schema dropdown from `/schema/catalog` (`KnowledgebasesPage.jsx:324`); no preview of entity and relation types before applying |
| 3.4 | Knowledge Base Discovery | V1 | `partial` | `aligned` | `reachable-code` | CAP-008 | — | Listing and `/my-access` exist; no search, no metadata filtering, no recent-access tracking |

## Epic 4: Wiki Content Management (V0.7-V1)

| Story | Title | Ver | Coverage | Approach | Verification | Cap | Issues | Evidence |
|---|---|---|---|---|---|---|---|---|
| 4.1 | Rich Text Wiki Editor | V0.7 | `implemented` | `aligned` | `passing-e2e` | — | — | Lexical editor with headings, lists, bold/italic, quote, code; `wiki-formatting-shortcuts.feature` |
| 4.2 | Media Embedding | V0.7 | `missing` | `aligned` | `absence-search` | CAP-009 | — | No image, video or audio node registered in `MarkdownEditor.jsx`; no upload endpoint in the backend |
| 4.3 | Wiki-link Entity Creation | V0.7 | `partial` | `aligned` | `passing-e2e` | CAP-010 | — | `[[Name]]` parsing, autocomplete and create-from-wiki all work; the `[[type:Name]]` typed syntax is absent |
| 4.4 | Media Browser and Reuse | V1 | `missing` | `aligned` | `absence-search` | CAP-009 | — | No media storage, therefore no browser or reuse |

## Epic 5: Knowledge Graph Visualization & Editing (V0.7-V1)

| Story | Title | Ver | Coverage | Approach | Verification | Cap | Issues | Evidence |
|---|---|---|---|---|---|---|---|---|
| 5.1 | Interactive Graph Visualization | V0.7 | `partial` | `aligned` | `passing-e2e` | — | — | React Flow canvas, zoom/pan, completeness styling (`graph-rendering.feature`). No importance indicator distinct from completeness; the 500-node target is unmeasured (CAP-042) |
| 5.2 | Direct Graph Manipulation | V0.7 | `partial` | `aligned` | `reachable-code` | CAP-012 | — | Drag, connect and multi-select all work and are E2E-covered (`node-dragging.feature`, `selection-model.feature`). Grid snapping is absent — no `snapToGrid` or `snapGrid` anywhere |
| 5.3 | In-graph Property Editing | V0.7 | `partial` | `aligned` | `passing-e2e` | CAP-056 | — | Inline title and edge-label editing work (`entity-editing.feature`). Description is editable **nowhere**: `AttributeForm` renders only domain attributes for the concept type, and `description` is a base field (`graph_base.py:138`) |
| 5.4 | Auto-layout Functionality | V1 | `partial` | `aligned` | `reachable-code` | CAP-013 | #62 | fCoSE exposed via the layout button; cola and avsdf implemented but unwired; no customisation, no selection-only layout |

## Epic 6: Bidirectional Synchronization & Property Editing (V0.7-V2)

| Story | Title | Ver | Coverage | Approach | Verification | Cap | Issues | Evidence |
|---|---|---|---|---|---|---|---|---|
| 6.1 | Wiki-to-Graph Synchronization | V0.7 | `partial` | `aligned` | `passing-e2e` | CAP-049 | — | `handleCreateEntityFromWiki` (`App.jsx:2135`) and `handleEnsureRelationFromWiki` (`App.jsx:2229`). Wiki-created nodes are marked unplaced, but wiki-created relations carry no indicator |
| 6.2 | Property Editing Panel | V0.7 | `partial` | `aligned` | `reachable-code` | CAP-058 | — | `AttributeForm.jsx:68` generates fields from the schema and is mounted at `DetailPanel.jsx:350`. Required fields render an asterisk only (`AttributeForm.jsx:17`); nothing blocks or flags invalid values |
| 6.3 | Document Processing | V2 | `missing` | `aligned` | `absence-search` | CAP-014 | — | No upload endpoint, no extraction pipeline, no document references |
| 6.4 | Property Change History | V1 | `missing` | `aligned` | `absence-search` | CAP-015 | — | No property history, no attribution of value changes |

## Epic 7: AI Assistance & Knowledge Quality (V0.7-V1)

| Story | Title | Ver | Coverage | Approach | Verification | Cap | Issues | Evidence |
|---|---|---|---|---|---|---|---|---|
| 7.1 | AI Relationship Suggestions | V1 | `missing` | `aligned` | `absence-search` | CAP-016 | — | No LLM client in frontend, backend or the Hocuspocus server |
| 7.2 | AI Content Generation | V1 | `missing` | `aligned` | `absence-search` | CAP-016 | — | Same absence search; no generation endpoint |
| 7.3 | Knowledge Completeness Tracking | V0.7 | `partial` | `aligned` | `passing-e2e` | CAP-018 | #71 #72 #73 | Todo list derives from schema completeness; no prioritisation, filtering or sorting |

## Epic 8: Real-time Collaboration (V1-V2)

| Story | Title | Ver | Coverage | Approach | Verification | Cap | Issues | Evidence |
|---|---|---|---|---|---|---|---|---|
| 8.1 | User Presence and Activity | V1 | `partial` | `superseded-equivalent` | `passing-e2e` | CAP-019 | #68 #69 #70 | Presence avatars and wiki cursors (`presence.feature`); no activity feed, no change notifications, no graph cursors |
| 8.2 | Collaborative Wiki Editing | V1 | `partial` | `superseded-equivalent` | `passing-e2e` | CAP-020 | — | CRDT collaboration via Lexical Y.js V2 (`MarkdownEditor.jsx:162`); no per-change edit attribution |
| 8.3 | Collaborative Graph Editing | V1 | `partial` | `superseded-equivalent` | `passing-e2e` | CAP-019 | — | Entities, edges and positions sync via Y.js (`selection-model-collaboration.feature`). No graph-side indicator of what another user is doing — issues #68, #69 and #70 are open for exactly this |

## Epic 9: Publishing & Sharing (V0.7-V3)

| Story | Title | Ver | Coverage | Approach | Verification | Cap | Issues | Evidence |
|---|---|---|---|---|---|---|---|---|
| 9.1 | Interactive Web Publishing | V0.7-V1 | `missing` | `aligned` | `absence-search` | CAP-021 | #37 #50 | All routes sit behind `RequireUserSession`; no publishing configuration |
| 9.2 | Access Control for Published Content | V3 | `missing` | `aligned` | `absence-search` | CAP-021 | #85 | No published artefact exists, so no access control over it |
| 9.3 | Published Content Exploration | V1 | `missing` | `aligned` | `absence-search` | CAP-021 | #51 | No read-only viewer experience |
| 9.4 | Invited Contributor Access | V2 | `missing` | `aligned` | `absence-search` | CAP-021 | — | No contributor role between viewer and editor |

## Epic 10: System Administration & Monitoring (V1-V2)

| Story | Title | Ver | Coverage | Approach | Verification | Cap | Issues | Evidence |
|---|---|---|---|---|---|---|---|---|
| 10.1 | Performance Monitoring | V1 | `missing` | `aligned` | `absence-search` | CAP-025 | — | Only liveness probes `/health` and `/health/typedb`; no metrics, dashboard or alerting |
| 10.2 | User and Team Management | V2 | `partial` | `aligned` | `passing-e2e` | CAP-026 | #83 | Admin user and team management exist (`admin-users.feature`); no suspend/deactivate and no admin audit log |

## Epic 11: Commenting and Discussion (V1-V2)

| Story | Title | Ver | Coverage | Approach | Verification | Cap | Issues | Evidence |
|---|---|---|---|---|---|---|---|---|
| 11.1 | Entity and Relationship Comments | V1 | `missing` | `aligned` | `absence-search` | CAP-027 | #40 | Zero matches for `comment` across frontend, backend and server sources |
| 11.2 | Threaded Discussions | V1 | `missing` | `aligned` | `absence-search` | CAP-027 | — | No threading model |
| 11.3 | User Mentions | V1 | `missing` | `aligned` | `absence-search` | CAP-027 | — | No mention parsing or notification |
| 11.4 | Viewer Comments and Feedback | V1 | `missing` | `aligned` | `absence-search` | CAP-027 | — | Depends on both commenting and publishing, neither of which exists |

## Epic 12: User Experience & Accessibility (V0.7-V2)

| Story | Title | Ver | Coverage | Approach | Verification | Cap | Issues | Evidence |
|---|---|---|---|---|---|---|---|---|
| 12.1 | Theme Management | V1 | `partial` | `aligned` | `reachable-code` | CAP-031 | — | A complete `.dark` token palette ships (`index.css:4` custom variant, `index.css:166` palette) with 22 `dark:` utilities across 11 files, but nothing ever adds the `.dark` class — the toggle is missing. High contrast is genuinely absent |
| 12.2 | Mobile Functionality | V1 | `missing` | `aligned` | `absence-search` | CAP-032 | — | No mobile breakpoints or touch-optimised graph mode |
| 12.3 | Undo/Redo System | V1 | `missing` | `aligned` | `absence-search` | CAP-033 | #33 #60 | `commands/types.js:7` states undo metadata is intentionally omitted; Lexical runs without `HistoryPlugin` |
| 12.4 | Settings & Configuration | V1 | `missing` | `aligned` | `absence-search` | CAP-034 | — | No settings screen or preference storage |
| 12.5 | Contextual Help System | V1 | `partial` | `aligned` | `reachable-code` | CAP-035 | — | Radix tooltips on nodes and toolbar; no contextual help system or progressive disclosure |
| 12.6 | Localization Support | V1 | `missing` | `aligned` | `absence-search` | CAP-036 | — | No i18n library; all strings are hard-coded English |
| 12.7 | Accessibility Compliance | V1 | `partial` | `aligned` | `reachable-code` | CAP-037 | — | `aria-label`s on nodes, todo and toolbar. The only `prefers-reduced-motion` rule (`App.css:25`) gates a leftover Vite template animation; 18 other animations are ungated. No WCAG 2.1 AA audit, no graph keyboard navigation |
| 12.8 | Offline Capabilities | V2 | `partial` | `aligned` | `reachable-code` | CAP-038 | — | Connection states in `useYjsProvider.js:34`; CRDT buffers offline edits. No explicit offline UX or unsaved-change warning |

## Totals

62 stories across 13 epics.

| Coverage | Count |
|---|---|
| `implemented` | 10 |
| `partial` | 29 |
| `missing` | 22 |
| `decision` | 1 |

| Approach | Count |
|---|---|
| `aligned` | 47 |
| `superseded-equivalent` | 9 |
| `superseded-partial` | 4 |
| `superseded-rejected` | 2 |
