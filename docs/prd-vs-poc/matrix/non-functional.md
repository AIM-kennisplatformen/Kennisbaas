# Coverage — non-functional requirements

All 57 bullets from `sources/prd/non-functional-requirements-mvp.md`: 52 top-level
plus the 5 nested document formats under "Support for document formats".

Many of these are measurable targets that were never measured. Those are marked
`unverified` rather than `missing`: absence of a benchmark is not evidence of
failure, and turning them into feature tickets would be misleading. They roll up
into a single benchmarking capability instead.

Status values match `stories.md`. `Story` names the story that carries this
requirement, so no requirement produces a second backlog item. `Cap` is the
canonical capability; a blank cell means no backlog item arises.


## NFR1 Performance Requirements

| # | Requirement | Status | Story | Cap | Evidence |
|---|---|---|---|---|---|
| 1 | V1 Page load time: Initial application load under 3 seconds on standard broadband connection | `unverified` | — | CAP-042 | No load-time measurement recorded |
| 2 | V1 Graph rendering: Smooth visualization and interaction with up to 500 nodes | `unverified` | 5.1 | CAP-042 | 500-node smoothness never measured; no perf scenario in the E2E suite |
| 3 | V0.7 Wiki editor responsiveness: No perceptible lag during typing or formatting | `unverified` | 4.1 | CAP-042 | No responsiveness measurement. Absence of complaint is not evidence |
| 4 | V2 Document processing: Upload and extraction processing within 60 seconds for documents up to 10MB | `missing` | 6.3 | CAP-014 | No document processing exists |
| 5 | V1 API response time: 95% of API requests complete within 500ms | `unverified` | — | CAP-042 | No API latency measurement |
| 6 | V1 Real-time collaboration: Changes propagate to all users within 2 seconds | `unverified` | 8.3 | CAP-042 | Hocuspocus debounce is 100ms/500ms max, but end-to-end propagation is unmeasured |

## NFR2 Scalability Requirements

| # | Requirement | Status | Story | Cap | Evidence |
|---|---|---|---|---|---|
| 7 | V1 Support for knowledge graphs with up to 10,000 entities in MVP | `unverified` | — | CAP-042 | Largest seeded graph is far below 10,000 entities |
| 8 | V1 Support for up to 20 concurrent users editing the same knowledge base | `unverified` | 8.1 | CAP-042 | No concurrency load test |
| 9 | V1 Support for knowledge bases up to 1GB in total size (excluding media) | `unverified` | — | CAP-042 | No size testing |

## NFR3 Security Requirements

| # | Requirement | Status | Story | Cap | Evidence |
|---|---|---|---|---|---|
| 10 | V0.7 User authentication with industry-standard protocols (OAuth 2.0) | `partial` | 2.3 | CAP-003 | Own HS256 JWT with bcrypt; OAuth 2.0 is not used (see decisions) |
| 11 | V0.7 Data encryption in transit (HTTPS/TLS) | `partial` | — | CAP-060 | TLS terminates at the Dokploy reverse proxy; TypeDB driver runs with TLS disabled (`typedb.py:12`) |
| 12 | Team-based (V0.7) and role-based (V2) access control for knowledge base editing | `partial` | 2.7 | CAP-004 | Team-based access is now enforced on reads and writes (`graph_v2.py:112`). Role-based tiers within a team still do not exist |
| 13 | V0.7 Input validation to prevent injection attacks | `partial` | 1.11 | CAP-060 | Pydantic validates request bodies; no systematic injection review |
| 14 | V0.7 Protection against common web vulnerabilities (XSS, CSRF) | `partial` | — | CAP-060 | React escapes by default and tokens travel in headers rather than cookies; no explicit CSRF/XSS hardening or headers |
| 15 | V1 Secure handling of AI service API keys | `missing` | 7.1 | CAP-016 | No AI service is integrated, so no key handling exists |

## NFR4 Usability Requirements

| # | Requirement | Status | Story | Cap | Evidence |
|---|---|---|---|---|---|
| 16 | V0.7 Intuitive interface requiring minimal training for domain experts | `unverified` | 0.5.1 |  | No usability session or domain-expert test is recorded anywhere. PRD-GAP-045 argues the opposite, that the CCN model is non-obvious |
| 17 | V1 Consistent design language throughout the application | `partial` | 1.10 |  | Radix/shadcn is used consistently, but three palettes coexist: hardcoded warm hexes, Tailwind grey, and stone/amber. `TodoDrawer.jsx` is a dark-grey panel in a cream app; `AttributeForm.jsx:125` hardcodes `#ebe4da`. Recorded, not ticketed — this is a design decision |
| 18 | V0.7 Optimized for desktop use (1280×720 minimum resolution) | `implemented` | — | — | Desktop-first layout |
| 19 | V1 Limited mobile functionality (wiki viewing/editing only, no graph editing) | `missing` | 12.2 | CAP-032 | No mobile mode |
| 20 | V0.7 Clear visual feedback for user actions | `implemented` | 5.3 | — | Inline edit states, unfinished styling, confirmation dialogs |
| 21 | V2 Optional audio feedback for important actions and notifications | `missing` | — | CAP-045 | No audio feedback |
| 22 | V0.7 Helpful error messages that suggest resolution steps | `partial` | — | CAP-045 | Inline errors on auth and admin screens; no toast system, some failures are console-only |
| 23 | V1 Tooltips and contextual help for complex features | `partial` | 12.5 | CAP-035 | Radix tooltips only |
| 24 | V1 Undo/redo functionality for both wiki and graph edits | `missing` | 12.3 | CAP-033 | No undo/redo in either surface |

## NFR5 Reliability Requirements

| # | Requirement | Status | Story | Cap | Evidence |
|---|---|---|---|---|---|
| 25 | V0.7 System availability of 99.5% during business hours | `unverified` | — | CAP-042 | No uptime measurement or SLA monitoring |
| 26 | V0.7 Automatic saving of user changes to prevent data loss | `implemented` | 4.1 | — | Every keystroke persists through Y.js |
| 27 | V2 Graceful handling of network interruptions with offline editing capability where possible | `partial` | 12.8 | CAP-038 | CRDT buffers offline edits and connection state is tracked; no offline UX |
| 28 | V2 Automatic recovery from temporary TypeDB connection issues | `partial` | 12.8 | CAP-038 | Health probe exists, but there is no reconnection strategy for a dropped TypeDB connection. Belongs with connection-loss handling, not observability |
| 29 | V0.7 Comprehensive error logging for troubleshooting | `partial` | — | CAP-025 | Python `logging` is used but never configured; no structured logging or aggregation |

## NFR6 Compatibility Requirements

| # | Requirement | Status | Story | Cap | Evidence |
|---|---|---|---|---|---|
| 30 | V0.7 Support for modern web browsers: Chrome (latest 2 versions), Firefox (latest 2 versions), Safari (latest 2 versions), Edge (latest 2 versions) | `unverified` | — | CAP-048 | `playwright.config.ts` defines three chromium projects; `firefox` and `webkit` are commented out under "Uncomment for cross-browser testing". Nothing has ever run on Firefox or Safari |
| 31 | V0.7 No dependency on browser plugins or extensions | `implemented` | — | — | No plugin dependency |
| 32 | V0.7 Support for standard image formats (JPG, PNG, GIF, SVG) | `missing` | 4.2 | CAP-009 | No image support |
| 33 | V1 Support for standard video formats (MP4, WebM) | `missing` | 4.2 | CAP-009 | No video support |
| 34 | V0.7 Support for standard audio formats (MP3, WAV) | `missing` | 4.2 | CAP-009 | No audio support |
| 35 | Support for document formats: | `missing` | 6.3 | CAP-014 | Parent bullet for the document formats below |
| 36 | &nbsp;&nbsp;↳ V0.7 PDF | `missing` | 6.3 | CAP-014 |  |
| 37 | &nbsp;&nbsp;↳ V1 DOCX | `missing` | 6.3 | CAP-014 |  |
| 38 | &nbsp;&nbsp;↳ V0.7 TXT | `missing` | 6.3 | CAP-014 |  |
| 39 | &nbsp;&nbsp;↳ V1 EPUB | `missing` | 6.3 | CAP-014 |  |
| 40 | &nbsp;&nbsp;↳ V0.7 Markdown (.md, .markdown) | `partial` | 6.3 | CAP-014 | Markdown is the internal wiki format, but there is no file import |

## NFR7 Localization Requirements

| # | Requirement | Status | Story | Cap | Evidence |
|---|---|---|---|---|---|
| 41 | V1 Support for English and Dutch languages | `missing` | 12.6 | CAP-036 | English only |
| 42 | V0.7 UTF-8 encoding for proper handling of special characters | `implemented` | — | — | UTF-8 throughout |
| 43 | V0.7 Design accommodates future localization (string externalization, flexible layouts) | `missing` | 12.6 | CAP-036 | Strings are hard-coded inline, not externalised |

## NFR8 Compliance Requirements

| # | Requirement | Status | Story | Cap | Evidence |
|---|---|---|---|---|---|
| 44 | V0.7 GDPR compliance for user data handling | `partial` | — | CAP-046 | Users and teams can be deleted; no export, erasure record or retention policy. Story 10.2 does not carry this — its criteria cover account actions and audit logging, not GDPR |
| 45 | V1 WCAG 2.1 AA level accessibility compliance | `partial` | 12.7 | CAP-037 | Partial ARIA and reduced-motion support; no audit |
| 46 | V0.7 Proper attribution for open-source components | `missing` | — | CAP-047 | No LICENSE or NOTICE file in the repository |
| 47 | V0.7 Compliance with TypeDB licensing requirements | `unverified` | — | CAP-047 | TypeDB licence obligations never assessed |

## NFR9 Maintainability Requirements

| # | Requirement | Status | Story | Cap | Evidence |
|---|---|---|---|---|---|
| 48 | V0.7 Well-documented codebase following industry best practices | `partial` | — | — | `AGENTS.md`, `CLAUDE.md`, `plans/` and `user-stories/` are strong; no API reference |
| 49 | V0.7 Modular architecture allowing for component updates | `implemented` | — | — | Clear separation of frontend, backend, collaboration server and schema |
| 50 | V0.7 Comprehensive test coverage (unit, integration, E2E with CodeceptJS) | `partial` | — | CAP-048 | 35 BDD E2E features exist; no unit tests and zero backend tests. CodeceptJS superseded by Playwright |
| 51 | V0.7 Consistent code style and formatting | `partial` | 1.8 | CAP-002 | ESLint only; no Prettier, no Python linters, no pre-commit hooks |
| 52 | V0.7 Dependency management with clear versioning | `implemented` | — | — | `package-lock.json` and `uv.lock` both committed; Lexical pinned in lockstep |

## NFR10 Deployment Requirements

| # | Requirement | Status | Story | Cap | Evidence |
|---|---|---|---|---|---|
| 53 | V0.7 Containerized application components for consistent deployment | `implemented` | — | — | Four Docker services with healthchecks |
| 54 | V0.7 Configuration via environment variables | `partial` | — | CAP-044 | All configuration flows through environment variables, but the deployed `docker-compose.yml` commits `JWT_SECRET: dev-secret-key` (line 58) and `ALLOWED_ORIGINS: "*"` (line 57) |
| 55 | V0.7 Automated build and deployment pipeline | `missing` | 1.9 | CAP-001 | No CI/CD pipeline at all |
| 56 | V1 Minimal downtime during updates | `unverified` | — | CAP-001 | Deployment is manual through Dokploy |
| 57 | V1 Ability to roll back to previous versions if issues are detected | `unverified` | — | CAP-001 | No documented rollback procedure |

## Totals

| Status | Count |
|---|---|
| `implemented` | 13 |
| `partial` | 16 |
| `missing` | 17 |
| `unverified` | 11 |
| **Total** | **57** |

## Derived requirement

One backlog item does not correspond to a source bullet and is recorded here so
that every manifest item remains traceable.

| Cap | Item | Derived from | Why it is not a quoted bullet |
|---|---|---|---|
| CAP-051 | Backup and restore for TypeDB | NFR5.2 "Automatic saving of user changes to prevent data loss", plus the technical assumptions naming TypeDB as the store of record | The PRD states the *goal* (no data loss) and assumes durable storage, but never asks for backups explicitly. Row 26 above is `implemented` because per-keystroke persistence genuinely works — yet all of it lives in one Docker volume with no backup or restore path, so the stated goal is not actually met |

This is the only derived item in `backlog.yaml`. Everything else quotes a story,
a functional bullet, a non-functional bullet or a normative UX requirement.

