# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Any team that wants a wiki and a knowledge graph in one tool — confirmed as
deliberately domain-agnostic positioning, not a DEMAND-only tool (DEMAND,
music, and culinary are shipped schemas/seed sets, not the audience).

The PRD (`docs/prd/goal-objective-and-context.md`, "Personas", added
11 Sep 2026) names two personas:

- **The maker** — a domain expert with limited technical skill, working in a
  team, who builds a knowledgebase: creates entities and relations, writes
  wiki pages, tracks what is incomplete, and publishes. Stories 001–032 serve
  this persona.
- **The reader** — a data professional (information modeller, data steward,
  data engineer, policy adviser) who did *not* build the knowledgebase. They
  arrive through a link or a search with a concrete question, read what is
  relevant, and leave, possibly returning weeks later. They will not learn a
  graph tool first. Read-only throughout: they need search, combinable and
  reversible filters, an entry shown with its relations and neighbourhood, a
  trail, and an arrangement remembered per knowledgebase in their own browser,
  without an account. Stories 037–038 and PRD functional requirements §12
  serve this persona. The PRD also notes that readers are the route to new
  makers.

Inside a team, the account and workspace surfaces already distinguish three
situations, all of them makers or those who manage them:

- **Members** enter a knowledgebase through a team they belong to and author
  graph + wiki content collaboratively.
- **Admins** (application-wide flag) manage users, teams, knowledgebases, team
  assignments and graph subsets, and can enter any knowledgebase without
  membership (admin-context entry).
- **Invitees** arrive from an emailed link with no account yet and must set a
  password before they exist as a user.

The reader never uses the account and workspace surfaces: they need no
account. Those surfaces reach the reader only indirectly, because an admin
decides there which knowledgebases are published for them (see Public site
under Operating Context).

## Product Purpose

Combine a rich wiki and a structured knowledge graph in one interface so
non-technical domain experts can build and maintain interconnected knowledge
without learning a graph query language. Wiki text and graph structure describe
the same entities: `[[WikiLinks]]` create and select graph nodes, and graph
changes surface as todo items against the wiki rather than silently rewriting
it.

The PRD adds a second purpose: a knowledgebase has to be *read* well, by
people who did not build it, or it is only a cost. The exploration view for
readers (PRD interaction goal 8, core view 7) is read-only, starts from a
search box and a narrowed view rather than the whole graph, and runs beside
the editor, not inside it.

Current stage (confirmed): moving from proof of concept to a real product —
actual teams use it on the demo and test-server deployments. Success now means
real teams can sign in, be invited, organise themselves into teams and
knowledgebases, and work without hand-holding from the maintainer.

## Positioning

Bidirectional wiki↔graph identity backed by TypeDB: one entity is
simultaneously a wiki page and a typed graph node, kept live across users by
Y.js/Hocuspocus, with incompleteness tracked as first-class work items
(unfinished nodes, broken wiki links, unmentioned relations). A wiki with a
graph view, or a graph tool with notes attached, cannot truthfully claim the
same single-source-of-truth model.

## Operating Context

- **Entry path:** sign in with email + password → choose a knowledgebase (and,
  for members, the team to enter it as) → the split graph/wiki editor.
- **Auth & recovery surfaces:** `/login`, `/forgot-password`,
  `/reset-password?token=…`, `/accept-invite?token=…`,
  `/accept-invitation`, `/decline-invitation`.
- **Management surfaces:** panels over the app root — `?panel=users`
  (admin user registry), `?panel=teams`, `?panel=knowledgebases`; legacy
  `/admin`, `/teams`, `/knowledgebases` routes redirect into them. Rendered by
  `AdminUsersPage`, `TeamsPage`, `KnowledgebasesPage` inside
  `ManagementDrawer`/`ManagementLayer`, plus `AccountPanel`.
- **Editor surface:** single main view combining the React Flow graph canvas,
  the Lexical wiki panel, detail/properties panel, todo drawer, and presence.
- **Reader surface (prototype):** the Knowledge Cloud exploration view,
  developed on `feature/knowledge-cloud-prototype` from
  `knowledge-cloud/cloud.template.html`, built by `knowledge-cloud/build.py`
  into `my-react-flow-app/public/cloud.html` and served at `/cloud.html`.
  It has its own rules and roadmap in `knowledge-cloud/ROADMAP.md`.
- **Public site (#109):** `/public/:slug` renders `src/public/PublicGraphView.jsx`
  with a `DomainChooser` for readers without an account. It reads only through
  the `/public` API routes (`backend/app/routers/public.py`), which serve only
  knowledgebases an admin published, answer 404 for unpublished ones so they
  cannot be discovered, apply the reader's domain pick server-side, and never
  write or open a collaboration session. An admin publishes or withdraws a
  whole knowledgebase with `PUT /knowledgebases/{kb_id}/publication`
  (`is_published`). The Knowledge bases management panel has **no control for
  this yet**, so today publishing is API-only.
- **Real usage scene:** long-lived knowledgebases edited over weeks by several
  people at once; sessions are desktop, mouse + keyboard, often with the graph
  and wiki side by side.
- **Deployments:** hosted demo (`*.kennisbaas.demopreview.nl`, Dokploy,
  deploying from `main`), standalone test servers behind Caddy, and local
  Docker Compose for dev/E2E. Email (invites, password resets) goes through
  SMTP2GO on servers and MailPit locally.

## Capabilities and Constraints

**Confirmed capabilities**

- Email + password accounts in a dedicated TypeDB users registry; bcrypt
  hashes; application-wide admin flag; first-admin bootstrap from env.
- Password reset and account-invite flows delivered by email, each a
  single-use token landing on its own screen.
- Teams (owners + members), knowledgebases (one per schema-backed graph DB),
  team↔knowledgebase assignment, invitations in every status
  (pending / accepted / declined / revoked / expired), and per-team graph
  subsets.
- Graph editing: typed node and edge creation, inline title and edge-label
  editing, context menus, cascade deletion, multi-select, keyboard shortcuts,
  auto-layout (fCoSE / Cola / AVSDF).
- Wiki editing: Lexical rich text, `[[WikiLink]]` autocomplete, broken-link
  detection and repair, unmentioned-relations list, unplaced-node treatment.
- Real-time collaboration on both graph and wiki via Y.js + Hocuspocus,
  including presence and drag locking.
- Completeness tracking: unfinished-node validation and a todo drawer.

**Binding constraints**

- **Design scope (confirmed):** design work focuses on the account and
  workspace surfaces — sign-in, registration/invite acceptance, password
  recovery, account panel, and the users / teams / knowledgebases management
  screens. The graph editor canvas and the wiki panel styling are **fixed** and
  out of scope. The reader-facing views are also outside this scope: the
  public site at `/public/:slug` and the Knowledge Cloud prototype, which has
  its own visual rules in `knowledge-cloud/ROADMAP.md`. Controls that manage
  publication from the Knowledge bases panel *are* in scope.
- **Fonts are fixed:** self-hosted Overpass (`--font-sans`) for UI, Source
  Serif 4 (`--font-serif`) for user-entered content, in
  `my-react-flow-app/public/fonts`, declared in `src/index.css`. Shantell Sans
  is also bundled; `--font-handwritten` currently resolves to Courier.
- **Other design tokens may be improved** — the oklch token set in
  `src/index.css` (`:root` and `.dark`) is not frozen.
- Implementation stack is fixed by the codebase: React 19 + Vite 7, Tailwind
  CSS 4, shadcn/ui on Radix, Jotai, React Flow, Lexical 0.45 (locked in step
  with `hocuspocus-server`), FastAPI + TypeDB.
- UI language is **English only**; docs and README are partly Dutch. No i18n
  layer exists and none is required yet.
- Desktop-first: PRD targets ≥1400×900, mouse + keyboard; mobile is at most
  wiki viewing, never graph editing.
- Every editing surface must keep working under concurrent multi-user editing;
  collaborative behaviour is in each story's acceptance criteria.
- Testing is test-first at the lowest proving layer, with business-readable
  behaviour as executable Gherkin (see `my-react-flow-app/CLAUDE.md`). UI work
  has an owning lane: Vitest component (Chromium browser mode) or Playwright.
- Management screens carry stable `data-testid` contracts that E2E depends on
  (e.g. `knowledgebases-screen`, `kb-row-<slug>`, `kb-create-dialog`);
  restructuring must preserve or migrate them with their tests.

**Terminology (backend and UI use the same words — confirmed)**

Knowledgebase, team, user, admin, invitation, subset, schema, concept/node,
arrow/edge, unfinished node, broken link.

**Undecided**

- Self-service registration: accounts today are created by an admin or by
  invitation; open sign-up is not settled.
- Role-based permissions beyond the binary admin flag (PRD marks them V3).
- Dutch/English localisation timing (PRD NFR 7 wants both eventually).
- Who may publish. Publishing is admin-only today; issue #85 has not settled
  whether anyone else should be able to (`backend/app/routers/knowledgebases.py`,
  `set_knowledgebase_publication`).

## Brand Commitments

- Product name: **Kennisbaas**. UI vocabulary stays the domain vocabulary:
  knowledgebases, teams, users — no renaming to "workspace" or similar.
- Typeface pairing above is a binding commitment.
- PRD brand direction, treated as existing direction rather than a new
  decision: black-and-white base with pastel accents for data types; visuals
  that convey precision and clarity; contemporary and trustworthy.

## Evidence on Hand

- Real schemas and seed data: `knowledge-graph/` (DEMAND, music, culinary) and
  `data-stijn/` (DEMAND KG v1.5–v2.2 source).
- Example workspace generator `backend/app/services/example_data.py`
  (`SEED_EXAMPLE_DATA=true`): 11 accounts, 7 teams, 8 knowledgebases,
  invitations in every status, overlapping graph subsets — realistic data for
  every management-screen state including empty ones (`noel@example.com`
  belongs to nothing; `Onboarding Buddies` has no knowledgebase).
- Product documentation: `docs/prd/**` (personas in
  `goal-objective-and-context.md`, reader requirements in §12 of
  `functional-requirements-mvp.md`), 38 user stories in `user-stories/`,
  plans in `plans/`.
- Assets: self-hosted font files, `public/background.jpg`, `public/vite.svg`.
- **Absent — must not be fabricated:** no logo or wordmark asset, no
  customers, testimonials, case studies, press, pricing, licensing terms,
  benchmarks, or uptime figures. The hosted demo is a demo, not a referenceable
  customer deployment.

## Product Principles

1. **One entity, two views.** Wiki text and graph node are the same thing;
   never let an interface imply they can diverge.
2. **Domain experts, not graph engineers.** Structure is created by direct
   manipulation and plain text, never by query syntax.
3. **Incompleteness is visible work, not an error.** Gaps, broken links, and
   unmentioned relations are surfaced as tractable items instead of blocking
   or silently repairing.
4. **Multi-user by default.** Any surface that edits state assumes someone
   else is editing at the same moment.
5. **Get out of the content's way.** The knowledge is the subject; chrome,
   management screens included, stays quiet and precise.

## Accessibility & Inclusion

Confirmed floor: full keyboard operability and visible, unambiguous focus
states on every interactive element in scope. WCAG 2.1 AA (contrast, screen
reader, high-contrast theme) is the aspiration recorded in the PRD, not yet a
gate that fails a change.
