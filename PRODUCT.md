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
account. Those surfaces reach the reader only indirectly, because people with
full access to a knowledgebase decide there when it is published (see
Published site under Operating Context).

## Product Purpose

Combine a rich wiki and a structured knowledge graph in one interface so
non-technical domain experts can build and maintain interconnected knowledge
without learning a graph query language. Wiki text and graph structure describe
the same entities: `[[WikiLinks]]` create and select graph nodes, and graph
changes surface as todo items against the wiki rather than silently rewriting
it.

The PRD adds a second purpose: a knowledgebase has to be *read* well, by
people who did not build it, or it is only a cost. The published site is that
reader surface. It is read-only, starts from a search box and a grouped view
rather than the whole graph, and runs on its own address, apart from the
editor.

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
- **Published site:** every knowledgebase has a public address,
  `https://kennisbaas.demopreview.nl/<public-slug>`, assigned from its name
  when it is created. Its editor is `/<public-slug>/editor`, on the same site.
  The root page is the knowledgebase chooser for a signed-in user and a
  directory of published sites for everyone else. Renaming the knowledgebase does not change it, and a
  deleted knowledgebase's address is never reused. Until someone publishes,
  the address shows the knowledgebase name and **Under construction**, with
  no content and no search engine indexing. Nothing is published
  automatically, including knowledgebases that were public in the old reader.
  - **Publish:** anyone with full access publishes from the editor: an admin,
    or a team member whose subset grants cover the whole knowledgebase. A
    member who can open only some subsets cannot. The backend enforces this.
    The first publish, and the first one after a takedown, asks for
    confirmation that the whole knowledgebase becomes publicly readable.
    Updating a published site takes one click.
  - **Snapshot:** a publish captures a point in time, not a live view. It
    includes the publisher's pending editor changes and everything already
    shared in the room, and nothing made after that point. If the publisher's
    changes cannot be confirmed, nothing is published and the previous version
    stays online. One publish runs at a time per knowledgebase.
  - **Takedown:** only admins take a site down. It goes back to
    **Under construction**, cancels any publish in progress, and keeps no old
    version. Publishing again brings the site back.
  - **Reading:** readers need no account. Concepts are grouped by subset when
    the schema has subsets and by concept type otherwise. A concept shows in
    every subset it belongs to and counts once in the totals. Small graphs
    show every concept at once; large ones start with an overview and page
    each group. Search covers titles, descriptions, fields, and the full wiki
    text of the whole site, whatever subset is open. Every concept has a
    shareable `/<public-slug>/concepts/<uuid>` link that survives renames.
    Published concept pages carry readable HTML for search engines and are
    listed in the sitemap; the root `/sitemap.xml` indexes every published site and
    `/robots.txt` keeps the editor paths out of search engines. A concept
    that a later publish removes answers `404`.
  - **Open in editor:** shown only to a visitor who is signed in to the
    editor and has access to the knowledgebase. The page asks the API
    directly with the visitor's own session; the link opens the same
    concept in the editor, and nothing is shown to anyone else.
  - **Old addresses:** `/public/:slug` redirects to the published site of
    that knowledgebase, and `/kb/:slug` and `/kb/:slug/node/:uuid` redirect
    to its editor. `/cloud.html` and the DEMAND
    Knowledge Cloud prototype are retired and answer `404`.
  - **Rollout:** `PUBLISHING_MODE` limits who can publish during a pilot; see
    the README's deployment section. The specification is
    [plans/published-site-spec.md](plans/published-site-spec.md).
- **Real usage scene:** long-lived knowledgebases edited over weeks by several
  people at once; sessions are desktop, mouse + keyboard, often with the graph
  and wiki side by side.
- **Deployments:** hosted demo (`kennisbaas.demopreview.nl`, Dokploy,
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
  published site, which has its own rules in
  [plans/published-site-spec.md](plans/published-site-spec.md). Controls that
  manage publication from the editor *are* in scope.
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
- Who may publish beyond full access. Publishing needs full access to the
  whole knowledgebase and takedown needs an admin. Whether to widen or narrow
  either rule has not been decided.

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
