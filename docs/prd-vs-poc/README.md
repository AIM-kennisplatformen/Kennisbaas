# PRD versus POC

A complete comparison between the product requirements written for the abandoned
`k-baas-2` project and what this POC actually does today, plus a manifest of the
gaps worth turning into work.

|  |  |
|---|---|
| Old PRD | `AIM-kennisplatformen/k-baas-2` @ `a523fd6` (branch `main`, 19 Dec 2025) |
| This POC | `AIM-kennisplatformen/Kennisbaas` @ `e2625a9` (branch `editing`) |
| Assessed | 27 Aug 2026, second round |
| Scope | 15 PRD files, 62 stories, 53 functional and 57 non-functional requirements, the UI/UX specification, 31 post-MVP ideas |

## Verdict

**The POC is on track, and on the part that matters it went further than the PRD
asked.**

The PRD's central idea is Epic 0.5: a split view where wiki text and a knowledge
graph are two views of the same thing, synchronised one way, with graph changes
producing todo items instead of silently rewriting prose. That is precisely the
part of this POC that is most developed. The unmentioned-relations list and
broken-link detection implement that intent more concretely than the PRD managed
to describe it.

Real-time collaboration is the clearest overshoot. The PRD planned it as a V1
feature built on Socket.io with operational transformation, and deferred conflict
resolution to V2. The POC ships CRDT collaboration on **both** the wiki and the
graph, with presence and cursors. That is a harder problem solved earlier.

Of the 62 stories: 10 fully meet every acceptance criterion, 29 are partial, 22
missing and 1 is an open product decision. The bar for `implemented` is strict —
one unmet criterion is enough to demote — so `partial` is where most of the core
loop sits, usually missing one refinement rather than the substance. The missing
22 cluster in areas the team simply has not started: media, documents, AI,
comments, publishing and the whole user-experience epic.

**Three things genuinely need attention, and only one of them is a feature.**

First, and worst: **the deployed configuration commits its secrets**.
`docker-compose.yml` — which per `AGENTS.md` is the file Dokploy reads — sets
`JWT_SECRET: dev-secret-key` on line 58. Every session, invite, password-reset
and knowledge-base token is signed with it, so anyone who can read this
repository can forge an admin token against the public demo. It is the one secret
written as a literal rather than `${VAR:-default}`, so it cannot even be
overridden by environment. Line 62 now adds `HOCUSPOCUS_SERVICE_TOKEN` with the
default `dev-hocuspocus-service-token`, and that token guards every internal
write path — so a default there re-opens exactly the hole the August restructure
closed. Issue #90 knows about the first half.

Second, **there is no CI**. No `.github/` directory exists at all, while
`my-react-flow-app/CLAUDE.md` declares test-first BDD non-negotiable. 35 feature
files only protect the product if something runs them. Backend testing is worse:
`pytest` is a declared dependency with zero test files, and `playwright.config.ts`
has Firefox and WebKit commented out, so nothing has ever run outside Chromium.

Third, **there is no backup**. All knowledge lives in one Docker volume with no
backup or restore procedure. The PRD required preventing data loss; this is the
one manifest item not quoted literally from the sources, because the requirement
cannot be met without it.

Everything else is a normal product backlog.

## What changed since round one

Round one assessed `editing` @ `79bbf3e` on 27 Aug 2026. Commit `d5f7933`
("restructure KB authorization and management UI") landed the same day and moved
`editing` to `e2625a9`. This is round two against that commit; round one's
numbers are kept in `backlog.yaml` under `meta.previous_round`.

**Closed.** PRD-GAP-005, the unauthenticated write path, is fully resolved. Every
`/teams/{slug}/...` route is gone; reads run through `get_kb_db` which requires
authentication plus a team assigned to the knowledge base, and persistence runs
over `/internal/knowledgebases/...` behind a bearer token compared with
`secrets.compare_digest`. Hocuspocus parses `kb-` rooms, and a new
`knowledgebase-isolation.feature` covers the boundary. Two stories moved to
`implemented`: 2.7 (knowledge base access control) and 2.6 (team management, now
that membership shows in the account panel and revocation is re-verified on every
entry rather than trusted from a stale token).

**Improved but not closed.** Session expiry is now handled gracefully through
`SESSION_EXPIRED_EVENT` and a dialog, so PRD-GAP-008 drops from `next` to
`later` — there is still no refresh token. The account panel added the
change-password UI that issue #92 asked for; only editable name and email remain.

**Newly introduced.** `HOCUSPOCUS_SERVICE_TOKEN` has a working default and now
guards every internal write path. Folded into PRD-GAP-006 rather than filed
separately, because it is the same defect as the JWT key.

**Unchanged.** No CI, no backend tests, no backup, TypeDB credentials still
hardcoded with TLS off, and `JWT_SECRET` still committed.

**A methodological note worth keeping.** The branch flagged in round one,
`auth-users-bases-admin-teams`, was never merged — `git merge-base
--is-ancestor` still returns false. The capability was re-implemented under a
different commit with a much wider blast radius. Testing for a merge by ancestry
alone would have reported "not landed" while the code was in fact live. Check
behaviour first, history second. Details in `matrix/pending-branches.md`.

**Issue hygiene.** All 29 referenced issues are still open, including #84 and
#87, which this work addresses. `AGENTS.md` explains why: merges land on
`editing`, not the default branch, so GitHub does not auto-close them. Closing
those by hand would be worth doing before the next round.

## What is deliberately *not* a gap

A large part of the PRD describes techniques this project consciously replaced.
Treating those as missing work would fill the backlog with things nobody wants:

- Authentik as identity provider → own JWT and bcrypt
- Socket.io and operational transformation → Y.js and Hocuspocus
- CodeceptJS → Playwright with `playwright-bdd`
- Pydantic schema codegen → TypeBridge

`decisions-and-deviations.md` records each one, whether the *capability* survived
the change, and what did not carry over. That last part matters: rejecting
Authentik is fine, but it silently dropped social login, per-knowledge-base role
tiers and token refresh. Those are recorded as real gaps.

## The documents

| File | What it answers |
|---|---|
| `matrix/source-register.md` | Which sources were read, with blob SHAs and verified counts |
| `matrix/stories.md` | All 13 epics and 62 stories, with evidence |
| `matrix/functional.md` | All 53 functional requirement bullets |
| `matrix/non-functional.md` | All 57 non-functional bullets |
| `matrix/ux-and-future.md` | 35 normative UX requirements and 31 post-MVP ideas |
| `matrix/poc-only.md` | What the POC has that the PRD never described |
| `matrix/pending-branches.md` | Unmerged work, and why it is not counted as delivered |
| `decisions-and-deviations.md` | Superseded approaches, source conflicts, open decisions |
| `backlog-index.md` | The whole backlog on one page, sorted by horizon |
| `backlog.yaml` | 47 gaps with full evidence, plus a `resolved` record |
| `verify.py` | Re-runs all four verification gates |
| `sources/` | Byte-identical copies of all 17 source files |

## How judgements were made

Three independent axes, because collapsing them produces false results.

**Coverage** is about the capability: `implemented`, `partial`, `missing`,
`decision` or `unverified`. **Approach** is about the prescribed technique:
`aligned`, `superseded-equivalent`, `superseded-partial` or
`superseded-rejected`. **Verification** is about evidence strength, from
`passing-e2e` down to `absence-search`.

Story 3.2 shows why this matters: schema generation works fully, but through
TypeBridge rather than the Pydantic codegen the PRD prescribed. On a single axis
it would have been recorded either as a gap or as unremarkable. It is neither.

Evidence rules that were applied throughout:

- A closed issue never proves something is implemented. Only current code does.
- `plans/`, `user-stories/`, `graphify-out/`, `data-stijn/` and generated
  `e2e/.features-gen/` are never implementation evidence. They are intent.
- An open issue with no code means `missing`, with the issue recorded as tracking.
- Unwired code, unused exports and installed dependencies count as `partial` at
  best. `applyColaLayout` exists but no button reaches it.
- Measurable targets with no measurement are `unverified`, not `missing`. The
  absence of a benchmark is not a failure.
- Security claims were checked server-side. A hidden button is not authorisation.

The E2E suite was not executed for this audit. Where a scenario exists but was
not run, verification says `test-present` or `passing-e2e` as an existence claim,
never as a fresh result.

## Unmerged work

`auth-users-bases-admin-teams` @ `3483582` is **not** merged into `editing`. It
carries the single newest commit in the repository, which makes it look current,
but `editing` has 22 commits the branch lacks. Neither is a superset.

It matters here because it addresses two recorded findings: it adds an internal
shared-secret dependency for server-to-server knowledge-base writes, and it teaches
the collaboration server to parse `kb-` rooms. So `PRD-GAP-005` carries a
`pending_work` block and **must not be imported while the branch is unmerged**.

Details and a post-merge checklist are in `matrix/pending-branches.md`.

## Turning this into a GitHub backlog

Nothing has been created in GitHub. `backlog.yaml` is a manifest, and `gh` cannot
import YAML directly, so this section is the contract an importer must follow.

### Where the issues should live

Repository issues currently sit in the org project
[kennisbaas](https://github.com/orgs/AIM-kennisplatformen/projects/2). Its
columns are options of a single `Status` field: Backlog, Ready, In Progress, AI
Review, Review, Done. It has one view with no filter.

Adding a seventh `Status` option would put a new column on the shared board for
everyone, holding items that are neither Backlog nor Ready. That is exactly the
interference to avoid.

**Recommended: a separate project.** Create `Kennisbaas — PRD gaps`, label the
issues `prd-gap`, and add them only there. Verified: project 2 has no workflow
that auto-adds new repository issues, so it stays untouched. Parent and
sub-issue links are repository-level and keep working across projects.

**Alternative: label plus a filtered view.** Add the issues to project 2, create
a second view filtered on `label:prd-gap`, and change the existing view to
`-label:prd-gap`. Workable, but it modifies the board everyone uses.

### Importer contract

1. Default to `--dry-run`; require an explicit `--apply`.
2. Validate the manifest first: unique `id` and `capability_id`, and every
   `parent_id` and `depends_on` resolving to an item whose `import` is `create`.
   Resolving to a *known* id is not enough — a reference to a skipped item would
   leave the second pass with nothing to link. `verify.py` enforces this.
3. Write `PRD-GAP-ID: <id>` into each issue body, and search **open and closed**
   issues for that string before creating anything. Abort if a marker matches
   more than one issue. Never deduplicate on title.
4. Obey `import`. The six skips would create duplicates or premature work.
5. Create issues without `--project`, apply labels `prd-gap` and the `item_kind`,
   then add each issue to the chosen project explicitly and set its status
   explicitly. Do not rely on project workflows.
6. In a second pass, link `parent_id` via `addSubIssue` and `depends_on` via
   `addBlockedBy`. Inspect the existing parent first; abort on conflict.
7. Record issue URL, node id and project item id in a **separate** generated
   state file. Do not mutate `backlog.yaml` — it is a dated record.
8. Afterwards, assert no `prd-gap` issue is a member of project 2 and that its
   item count is unchanged.

Two conventions from `AGENTS.md` that the issues themselves should state: feature
branches target `editing`, not `main`, and because merges never land on the
default branch GitHub will not auto-close linked issues — close them by hand.

### Where to start

`backlog-index.md` is the whole backlog on one page. If you only do five things,
do the `now` block — in this order, because 002 depends on 001 and 001's value is
running the 35 scenarios that already exist:

| | What | Why |
|---|---|---|
| 006 | Remove insecure deployed defaults | Committed JWT key **and** a defaulted service token on the public demo |
| 001 | CI/CD pipeline | Test-first is mandated but nothing enforces it |
| 051 | TypeDB backup and restore | All knowledge sits in one unbacked volume |
| 002 | Backend tests | **Skip** — extend issue #75 instead |

Three issues to create. 006 is small and urgent; per `AGENTS.md` it
routes to Robert for review because it touches security.

### Reading the manifest

47 items: **42 to create, 31 startable on day one** (the rest are epics or need a
decision first). Five are marked `import: skip` because an existing issue owns
them, unmerged work covers them, or a product decision is pending:

| Item | Why it is skipped |
|---|---|
| 002 Backend tests | Issue #75 already asks for this; extend it |
| 004 Repository layout | Issue #76 already owns it |
| 011 User profile | Issue #92 covers the adjacent password-change UI; fold it in |
| 026 Undo/redo | Issues #33 and #60 cover it and duplicate each other |
| 032 Publishing | Blocked on whether to fold into public-site epic #37 |

Every item carries two fields that exist because of how this repository actually
works. `bdd_target` names the `.feature` file to extend or create, since
`CLAUDE.md` makes the failing scenario the first step rather than an afterthought.
`review_route` is `human` for the 12 items touching authentication, security or
the data model — per `AGENTS.md` those queue on Robert, and knowing which 12 is
the real delivery constraint.

`horizon` replaces the PRD's V0.7/V1/V2/V3 markers, which are unreliable: the
source document's own version totals do not add up. It is a judgement:

- `now` (4) — protects the core against security, data-loss or delivery risk
- `next` (21) — completes a workflow the POC already has
- `later` (22) — opens a product area that does not exist yet

`ready: false` means the item needs splitting or a decision first. The 6 `epic`
items are parents, not pickable work.

`acceptance_criteria_source` says where the criteria came from — `quoted`,
`mixed` or `derived`. Derived criteria cluster in the non-functional and UX
areas, where the sources state goals rather than testable conditions. Treat those
as a proposal to check against `source_refs`, not as agreed scope.

Nine ids were retired during review by merging them into a parent, and three
items were dropped entirely because they are decisions rather than work: social
login, zoom level-of-detail, and an entity importance indicator. Both lists are
at the bottom of `backlog-index.md`; the reasoning is in
`decisions-and-deviations.md`.

## Re-running this after the merge

This is a dated snapshot. It is not updated in place — you re-run it and compare,
so that both rounds remain readable side by side.

1. Fetch and record the new `origin/editing` SHA. Confirm the merge:
   `git merge-base --is-ancestor origin/auth-users-bases-admin-teams origin/editing`
2. Run `python3 verify.py`. Gate 1 tells you whether the upstream sources moved;
   if they did, refresh the snapshot first.
3. Re-assess every row in `matrix/pending-branches.md`: resolved, partly
   resolved, or still a gap.
4. Add a comparison section: what closed, what is new, what is unchanged.
5. Regenerate `backlog.yaml`. `capability_id` and `dedupe_marker` keep
   already-imported issues stable, so no duplicates appear.

The specific checks after this particular merge are listed at the end of
`matrix/pending-branches.md`.

## Verification gates

Run them yourself:

```bash
cd docs/prd-vs-poc && python3 verify.py
```

It needs PyYAML and an authenticated `gh`, and exits non-zero on failure. Gate 1
also detects whether the upstream sources changed since the snapshot — if it
fails there, refresh the snapshot before trusting anything else.

The gates check internal consistency and source fidelity, not product judgement.
They prove nothing was skipped and that the manifest holds together; they cannot
tell you whether a status is the right call.

**Gate 1 — sources.** 15 files in `docs/prd/` plus 2 siblings, all copied and
each verified with `git hash-object` against its upstream blob SHA. Every file
has a disposition in the source register.

**Gate 2 — stories.** 13 `## Epic` headings and 62 unique `### Story` headings,
extracted by parsing rather than trusting the document, which claims 61. No
duplicate identifiers. All 62 appear in `matrix/stories.md`.

**Gate 3 — requirements.** 53 functional bullets, 57 non-functional bullets
(52 top-level plus 5 nested), 31 post-MVP ideas and 35 normative UX requirements,
all present with a status. Every capability has at most one manifest item.

**Gate 4 — manifest.** `backlog.yaml` parses. 47 items with unique ids and
capability ids; every parent and dependency resolves to an item that will
actually be created; no reference points at a retired id. Every item names a BDD
target and a review route. No `superseded-rejected`, `implemented` or `decision`
row is present. All 21 referenced issue numbers exist in
`AIM-kennisplatformen/Kennisbaas` and are open. The index and the manifest agree.
