# Decisions and deviations

Three kinds of divergence between the old PRD and the POC, kept together because
they answer the same question: *why does the current system not look like the
document, and is that a problem?*

1. **Superseded approaches** — the PRD prescribed a technique, the POC chose
   another. These must never become backlog items.
2. **Source conflicts** — the PRD contradicts itself, and the POC had to pick.
3. **Open decisions** — the POC diverges and it is genuinely unclear whether that
   was deliberate. These need a human call, not a ticket.

## 1. Superseded approaches

Each row states what changed and, critically, whether the *capability* survived.
That distinction is why `coverage` and `approach` are separate columns throughout
the coverage appendices: story 3.2 is fully implemented **and** superseded.

### Real-time collaboration: Socket.io → Y.js over Hocuspocus

The PRD specified `python-socketio` on the backend with a Socket.io client, and
described collaborative editing as "operational transformation for text editing"
with conflict resolution deferred to V2.

The POC uses CRDTs: a Hocuspocus server with Y.js documents, Lexical's
experimental Y.js Collab V2 binding for the wiki, and Y.js maps for graph
entities, edges and positions.

**Capability: exceeded.** Convergence is structural rather than a V2 feature, and
it covers the graph as well as the wiki. Nine stories are marked
`superseded-equivalent` because of this decision. Reverting is not desirable and
Socket.io items must not enter the backlog.

*Consequence to stay aware of:* Lexical is pinned in lockstep at `0.45.0` across
`my-react-flow-app` and `hocuspocus-server`. Any version bump must change both,
or collaborative documents desync. This is already documented in `AGENTS.md`.

### Identity: Authentik → own JWT and bcrypt

The PRD's Epic 2 was rewritten on 19 Dec 2025 — the very commit this audit reads
— to make Authentik the identity provider, with eight stories covering Authentik
infrastructure, enrolment flows, OAuth sources and group-based RBAC.

The POC implements its own authentication: HS256 JWTs via `python-jose`, bcrypt
password hashing at 12 rounds, a user registry in TypeDB, and admin-driven
provisioning with invite emails.

**Capability: partly retained.** Login, invitations, password reset and team
membership all work. What did not carry over is genuinely absent and is recorded
as such: social login (CAP-040), per-knowledge-base role tiers (CAP-004) and
token refresh (CAP-003).

Story 2.1 (Authentik infrastructure) is `superseded-rejected` and never becomes
a ticket. The capabilities above are separate rows precisely so that rejecting
Authentik does not silently discard them.

### Testing: CodeceptJS → Playwright with playwright-bdd

The PRD named CodeceptJS for BDD end-to-end testing. The POC uses
`@playwright/test` with `playwright-bdd`, and has made test-first BDD a
non-negotiable rule in `my-react-flow-app/CLAUDE.md`.

**Capability: exceeded for E2E, unmet elsewhere.** 35 feature files exist. But
the PRD also asked for unit and integration tests, and there are none: `pytest`
is a declared dev dependency in `backend/pyproject.toml` with no configuration
and no test files. That shortfall is CAP-048, and it is not superseded.

### Schema generation: Pydantic → TypeBridge

The PRD asked for Pydantic models with TypeDB schema files generated from them.
The POC uses `type-bridge` 1.5.5, declaring entities, relations and attributes as
Python classes in `backend/app/models/` and syncing them idempotently.

**Capability: fully retained.** Story 3.2 is `implemented` with approach
`superseded-equivalent`. This is the clearest example of why a single status axis
would have produced a false gap.

*Consequence:* there is no versioned migration runner. `sync_schema` is
idempotent with `skip_if_exists`, which is adequate for a POC but will not
survive a breaking schema change.

### Stack versions

| Element | PRD | POC | Note |
|---|---|---|---|
| Python | 3.14 | 3.13 (`backend/Dockerfile:1`) | 3.14 was unreleased when the PRD was written |
| TypeDB | 3.3 | 3.11.5 (`docker-compose.yml:35`) | Moved forward, not back |
| Frontend language | JavaScript, explicitly not TypeScript | JavaScript for `src/`, TypeScript for E2E steps | Pragmatic split |
| Repository layout | `frontend/`, `backend/`, `docs/`, `scripts/`, root `package.json` | `my-react-flow-app/`, `backend/`, `hocuspocus-server/`, no root package | Tracked as issue [#76](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/76) |
| Media storage | Separate blob storage | none | Not superseded — simply absent (CAP-009) |
| Full-text search | Required in data management | none | Not superseded — absent (CAP-008) |

The last two rows matter: they were listed under technical assumptions rather
than functional requirements, which is exactly how requirements get lost. They
are recorded as real gaps, not as stack preferences.

## 2. Source conflicts

### Bidirectional versus unidirectional synchronisation

The PRD contradicts itself. Functional requirement group 5 is titled
**"Unidirectional Wiki-to-Graph Synchronization"** and states that graph changes
must *not* rewrite wiki content, instead producing todo items. Epic 6 is titled
**"Bidirectional Synchronization & Property Editing"**, and the goal statement in
`goal-objective-and-context.md` says "bidirectional synchronization between these
views will ensure consistency".

The POC follows the unidirectional reading, and the stories document agrees:
story 0.5.2 spells out todo generation.

**This audit treats unidirectional as authoritative.** It is the more specific
requirement, it is the one with acceptance criteria, and it is the one the POC
built. No backlog item is created for "bidirectional sync".

### Story count

`User-Stories-Acceptance-Criteria-Deliverables.md` summarises itself as having 61
stories. Parsing `### Story` headings yields 62, with no duplicate identifiers,
and the document's own per-epic breakdown also sums to 62. The summary is wrong.

Its version distribution is likewise inconsistent: 25 + 25 + 5 + 2 = 57, not 61
or 62. Version indicators are therefore treated as advisory only and are never
used to derive priority — see the `horizon` field in `backlog.yaml`.

### Epic numbering

`prd/epic-overview.md` lists 11 epics with stories numbered "Story 1", "Story 2"
per epic. The stories document lists 13 epics with dotted identifiers, adding
Epic 0.5 (core interface and synchronisation) and Epic 12 (user experience and
accessibility).

Using `epic-overview.md` as the inventory would silently drop 11 stories,
including the split-view and todo-generation work that is the POC's core. The
stories document is the unit of record throughout this audit.

## 3. Open decisions

These are not gaps until someone decides they are. They are excluded from
`backlog.yaml` on purpose.

### Self-service registration

The PRD (story 2.2, functional requirement 1) expects users to register
themselves with email verification. The POC has no registration route at all:
an admin creates accounts and the invitee sets a password through an emailed
link.

For a closed, team-scoped knowledge tool that may be exactly right, and it
removes a whole class of abuse. But it was never written down as a decision, so
it currently reads as a gap.

**Needs a call:** is admin-only provisioning the intended model? If yes, this
should be recorded and functional requirement 1 amended. If no, registration
with email verification becomes a backlog item.

### Social login

Related but separable. Google and GitHub sign-in were specified via Authentik.
Rejecting Authentik does not automatically reject social login — it only means a
different implementation would be needed.

**Needs a call:** is external identity wanted at all? Recorded as CAP-040 with
`ready: false`, because the mechanism must be chosen before anyone can estimate
it.

### Published site scope

Epic 9 is entirely absent, and the POC already has four issues in this area
([#37](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/37),
[#50](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/50),
[#51](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/51),
[#85](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/85)) that overlap
it from a different angle.

**Needs a call:** should the PRD's publishing model be folded into the existing
public-site epic, or kept separate? This audit records the PRD stories as gaps
and links the issues, but does not merge them, because that is a product
decision about scope rather than a documentation exercise.

### Entity importance

Functional requirement 4.8 asks for "visual indicators for entity
completeness/**importance**". Completeness is implemented; importance is not, and
`importance` appears nowhere in the source.

**Needs a call before it can be a ticket:** what makes a concept important?
Degree, betweenness centrality, a manual flag and "has a wiki page" are all
defensible and the PRD does not say. This was removed from the backlog during
review because an issue whose body asks an unanswered question is not work.

### Zoom level-of-detail

Functional requirement 4.7 (V1) asks for different detail levels at different
zoom levels. The POC solves the underlying problem — keeping a large graph
readable — a different way, by attenuating nodes and edge labels based on
distance from the currently-central node (`App.jsx:591`, `CustomNode.jsx:208`).

**Needs a call:** is zoom-based detail still wanted alongside CCN attenuation, or
did the POC's approach supersede it? Removed from the backlog during review;
recorded here rather than as a ticket.

### Visual language

The UI/UX specification prescribes Inter and Crimson Text, a specific pastel
palette, an 8px spacing base and a 320px property sidebar. The POC made its own
choices.

**No call needed unless someone wants one.** These are recorded as
`visual-token` rows in `matrix/ux-and-future.md` and deliberately generate no
backlog items. Re-litigating a 2025 palette against a working interface would be
noise.
