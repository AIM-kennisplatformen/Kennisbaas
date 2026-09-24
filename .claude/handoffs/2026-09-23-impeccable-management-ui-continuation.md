# Handoff: continue improving the account/workspace UI with impeccable

Paste everything below the line into a fresh session.

---

Continue improving the Kennisbaas **account and workspace surfaces** (Teams, Users,
Knowledge bases, Account panel, and the auth screens) using the `impeccable` skill.
Read `skill://impeccable` first and run its `impeccable context` setup once.

## Where things stand

**Branch:** `development`

`fix/teams-safety-guards` still exists locally and is fully merged; it can be pushed
for a PR or deleted.

**Deploys:** Dokploy now watches **`main`**, not `development`. Pushing
`development` does not deploy, so it is safe to push when the user says so. Deploying
means getting these commits onto `main` in whatever way the user promotes
development to main — do not do that yourself. Before any deploy, the Dokploy
Environment tab (currently only `ROOM_IDLE_MAX_WARM_DOCUMENTS=8`) must be filled in,
or the demo runs with `JWT_SECRET=dev-secret-key`, CORS open to every origin, and
email that SMTP2GO rejects. The user already has the list: PUBLIC\_DOMAIN
(kennisbaas.demopreview.nl), FRONTEND\_BASE\_URL, VITE\_ALLOWED\_HOST, VITE\_BACKEND\_URL,
VITE\_HOCUSPOCUS\_URL, VITE\_HOCUSPOCUS\_STATUS\_URL, ALLOWED\_ORIGINS, JWT\_SECRET,
HOCUSPOCUS\_SERVICE\_TOKEN, BOOTSTRAP\_ADMIN\_\*, SMTP\_USERNAME, SMTP\_PASSWORD, EMAIL\_FROM.
Sender verification for kennisbaas.demopreview.nl is done in SMTP2GO. Leave
SEED\_EXAMPLE\_DATA unset (false) on the demo.

Tag `backup/pre-rebase-20260923-151042` is a leftover safety ref from the rebase;
it can be deleted once the work is pushed. `git config rerere.enabled` is on in this
clone.

**Uncommitted (all untracked), intended for a separate docs commit or branch:**
`PRODUCT.md`, `DESIGN.md`, `.impeccable/`, this handoff file, `.agents/` (2.3 MB
vendored skill), `skills-lock.json`. Do **not** commit `.impeccable/live/roots.json`
(machine-absolute paths); add it to `.gitignore`. Ask the user whether `.agents/`
and `skills-lock.json` should be committed or ignored.

**Local stack** is running and healthy (`docker compose up`, base + override),
freshly seeded, with the frontend bind-mounted to host source — edits hot-reload.
CORS works for `http://localhost:5173`; no request-interception shim is needed.
Admin login for testing: `nadia@example.com` / `example-user-pass`.
Sole-owner test user: `farah@example.com` (sole owner of team "Quality Circle").
The stack was reseeded with `down -v`, so hand-made teams from earlier (e.g.
"werkgroep A") are gone; only the seeded example workspace exists.

## Impeccable context already established — do not redo

- `PRODUCT.md` (updated this session for the PRD's new reader persona): two
personas — the **maker** (domain expert building a knowledgebase; all account and
workspace surfaces serve makers and their admins) and the **reader** (data
professional who reads a *published* knowledgebase without an account, via the
public site). Domain-agnostic, PoC → real product, English-only UI, keyboard +
visible focus is a HARD floor, WCAG AA aspirational. Terminology is fixed:
knowledgebase, team, user, admin, invitation, subset, schema. **Fonts are fixed**
(Overpass UI, Source Serif 4 for content). **Graph canvas and wiki panel styling
are fixed and out of scope**, and so are the reader-facing views (`/public/:slug`
and the Knowledge Cloud prototype at `/cloud.html`, which has its own rules in
`knowledge-cloud/ROADMAP.md`).
- **Publication gap (new, in scope):** `development` has a public site (#109):
`/public/:slug` → `src/public/PublicGraphView.jsx`, backed by
`backend/app/routers/public.py`, which serves only published knowledgebases.
Admins publish via `PUT /knowledgebases/{kb_id}/publication` (`is_published`),
but **the Knowledge bases panel has no publish control** — it is API-only today.
Who may publish is undecided (issue #85; admin-only for now). A publish/withdraw
control in `KnowledgebasesPage` is a natural addition to the plan; propose it,
don't assume it.
- `DESIGN.md`: north star "The Reading Room". Warm paper palette is the real system
(#f3efe8 ground, #f7f3ed card, #ddd5c8 edge, #e6dfd3 rule, #efe9df hover/selected,
#fbf8f3 nested) — but it is all hardcoded; the `:root` oklch tokens in
`src/index.css` are stock shadcn cool slate and are drift.
- `.impeccable/config.json`: `buildPath: comp`. Image generation works via omp's
`generate_image` tool (enabled globally, routed through OpenRouter →
gemini-3-pro-image-preview). `impeccable context` will NOT print
IMAGE\_GEN\_AVAILABLE — that line only detects OPENAI\_API\_KEY; the native tool is
the real path. Don't conclude "no image gen" from its absence.
- Live mode configured: `.impeccable/live/config.json`. Run
`impeccable live-server stop` after any live/detect session — it injects a script
into `my-react-flow-app/index.html` that must not be committed.

## The plan (user chose: safety first, all P0+P1, keep layout; revisit structure later)

Critique snapshot with full evidence:
`.impeccable/critique/2026-09-23T11-08-14Z__my-react-flow-app-src-pages-teamspage-jsx.md`
(Teams panel scored 16/40). The user asked to run these **one at a time**, each on
its own branch off `development` (e.g. `feat/management-warm-tokens`,
`feat/teams-keyboard-nav`, `feat/teams-knowledgebase-access`), single-purpose PRs:

1. ✅ `$impeccable harden` — DONE and merged into local development: rename field
 desync (P0), sole-owner self-demotion (P0), confirmation dialog for Remove member
 (P1). Owning test: `tests/component/features/team-management-safety.*` (7 green).
2. ⏭ **`$impeccable audit`** — NEXT. Measured failures on the Teams panel:
 focus ring `--ring` over warm card 2.38:1 (fails 3:1); "Your teams" micro-label
 4.33:1; member email subline 2.44:1; "No pending invitations" 2.34:1; selected vs
 unselected row background 1.09:1; no `aria-current` on the selected team row;
 3 buttons named "Remove" + 2 "Make owner" with no distinguishing accessible name;
 duplicate heading (drawer title "Teams" + panel `<h1>Teams</h1>`).
 This item owns the **scoped token migration**: add a `.kb-paper` scope class in
 `index.css` that redefines the shadcn tokens (--background, --card, --border,
 --input, --primary, --ring, …) to the warm palette, and put it on the auth shell
 and the drawer content. **Do NOT edit `:root`** — `ui/button`, `ui/input`,
 `ui/dialog` are shared with the fixed graph/wiki surfaces (FloatingButtonBar,
 DeleteConfirmationDialog, GraphContextMenu, CustomNode read these tokens), so a
 global change would restyle out-of-scope surfaces. Verified in-browser that a
 subtree override reaches `bg-primary`/`bg-background` with no primitive edits.
 This also fixes the three dialogs in TeamsPage rendering pure white.
 Also update DESIGN.md's "Warm Migration Rule" to name the scoped container
 explicitly (it currently reads as licensing a global :root rewrite).
3. `$impeccable adapt` — keyboard model: roving tabindex + arrow/Home/End on the
 team list (copy the handler in `ManagementDrawer.jsx:20-42`), Enter-to-submit on
 the invite field, get the Invite button into tab order (currently 24 tab stops,
 Invite never focused).
4. `$impeccable shape` — make the team→knowledgebase gate visible (the Teams panel
 never mentions knowledgebases or subsets). Read-only first: KB count in the list,
 a detail card listing KBs with subset values. Data already exists at
 `GET /registry/knowledgebases/my-access`. Produce a brief; structure changes are
 parked until the user decides.
5. `$impeccable polish` — final pass; reads the critique snapshot.

Not yet in scope but noted in the critique: remaining P1 items from harden
(per-action pending state instead of the global `busy` flag, errors shown next to the
failing card, 8s undo for Revoke), invitation statuses other than pending are hidden,
`expires_at_epoch` never shown, "Pending" can mean the email never sent
(`backend/app/routers/teams.py:427-446` swallows EmailDeliveryError).
Other panels (Users, Knowledge bases, Account, auth screens) have not been critiqued
yet; the `knownDrift` list in `.impeccable/design.json` covers their known issues
(KnowledgebasesPage and KnowledgebaseTeamChooser use inline styles and stray greys).

## Repo rules that bit last session

- Test-first at the lowest proving layer (`my-react-flow-app/CLAUDE.md`). Business
behaviour = executable Gherkin in the Vitest `component` lane
(`tests/component/features/*.feature` + `*.browser.test.jsx`, msw mocks; use
`team-management-safety.*` as the template). Run it red, then green.
- Agents may run ONE targeted test file themselves; give the user the command for
full suites. Known pre-existing failures: 4 in `selection-model.browser.test.jsx`
(graph canvas), and an ESLint `react-refresh` error in
`tests/component/renderers/render-management-shell.jsx`. Not yours.
- Vitest writes failure screenshots into
`tests/component/features/__screenshots__/`; some there are **committed goldens** —
delete only the ones your own red run created, never the directory wholesale.
- Preserve every `data-testid`, and the Account panel's `aria-label` strings and
`role="status"` (E2E addresses those fields by label).
- Backend tests: `uv` is not on the host; run pytest in a throwaway container from
the `kbaas-on-mailert-backend` image with `backend/` copied into a writable dir and
`uv sync --dev`, on the compose network so TypeDB resolves.
- Feature branches target `development`, not `main`. `development` has no remote
deploy; `main` does.

