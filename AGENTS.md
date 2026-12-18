# AGENTS.md

Guidance for AI coding agents working in this repository. Keep this file concise;
link out to deeper docs rather than duplicating them.

## Repository layout

| Path | What it is |
| --- | --- |
| `my-react-flow-app/` | React 19 + Vite frontend (React Flow graph + Lexical wiki editor). See [`my-react-flow-app/CLAUDE.md`](my-react-flow-app/CLAUDE.md) for architecture and the mandatory lowest-proving-layer test-first rule. |
| `backend/` | FastAPI + TypeDB backend (Python 3.13, `uv`). |
| `hocuspocus-server/` | Y.js collaboration server (headless Lexical ↔ Y.js V2 serializer). |
| `knowledge-graph/` | Sample schema + seed data. |
| `docker-compose.yml` | Full stack: `typedb`, `backend`, `hocuspocus`, `frontend`. Production frontend build; public endpoints default to hosted `demopreview.nl` services. |
| `docker-compose.server.yml` | Standalone server overlay; requires explicit public URLs and credentials. Use with explicit `-f` flags so the local override is excluded. |
| `docker-compose.override.yml` | **Auto-merged by `docker compose up`** for local dev/tests; repoints the frontend at the local containers. |
| `docker-compose.e2e-production.yml` | E2E-only overlay: serves a production build of the frontend. Applied by the stack runner by default; nothing else reads it. |

## Database schema migrations

Read [MIGRATING.md](MIGRATING.md) before changing schema sources, authoring
migrations, or deploying schema changes to existing databases.

## Demo vs local configuration

`docker-compose.yml` builds a production static frontend served by Nginx on
port 5173. Its build-time public endpoints default to the hosted
`*.kennisbaas.demopreview.nl` services.

`docker-compose.override.yml` is **auto-merged** by a bare `docker compose up`
(no `-f` flags). It selects the Vite development image with bind mounts and HMR,
and repoints the frontend at local containers. It is **committed on purpose**.

- **Local dev / tests:** `docker compose up` → base + override → local URLs.
- **Hosted-endpoint build locally:**
  `docker compose -f docker-compose.yml up --build` → base only → demo URLs.
- **Standalone server:** base + `docker-compose.server.yml` + explicit env file.
  Read [`README.md`](README.md#reusable-server-deployment) for configuration.

Production `VITE_*` values are build args. Endpoint changes require rebuilding
the frontend image; runtime environment cannot rewrite the bundle. See
[`README.md`](README.md#production-frontend-image) for deployment details.

## Production deployment

Production runs standalone Docker Compose behind Caddy on
`rholwerda@145.38.207.13`, not Dokploy. Releases live under
`/srv/kennisbaas/releases/<revision>/` and use revision-tagged application images.
The live stack also uses `docker-compose.full-backup.yml` and the server-owned
`/etc/kennisbaas/compose.production.yml` overlay. Preserve those overlays and the
existing data volumes when deploying. Building and activating a server release
is a separate, explicit operation; follow [MIGRATING.md](MIGRATING.md) for schema
changes.

## Several instances on one machine

Every host port is `${X_HOST_PORT:-${PORT_PREFIX:-}NNNN}`. Compose already
isolates containers, networks and volumes per project (default project name =
directory name), so only the host ports need an offset:

```bash
echo "PORT_PREFIX=2" > .env      # gitignored; valid prefixes 1–5
docker compose up --build -d     # → http://localhost:25173, API :28000, mail UI :28025
docker compose ls                # every running instance
```

Unset `PORT_PREFIX` keeps the default ports (5173, 8000, 1234, 1235, 1729,
1728, 8025, 1025). `scripts/run-test-stack.mjs` reads the resolved ports from
`docker compose config`, so `npm run test:e2e` targets the worktree's own
instance. Container-side ports stay fixed on purpose.

## Full stack & E2E tests

The E2E suite (`cd my-react-flow-app && npm run test:e2e`) uses Docker Compose as
its single source of truth and brings the stack up itself. It serves a
**production build** of the frontend by default. To investigate a failing
scenario, rerun it against the **Vite dev server** (readable stacks, React
development warnings) with `npm run test:e2e:dev-server`; scenarios tagged
`@dev-server` only run there. See [`my-react-flow-app/e2e/README.md`](my-react-flow-app/e2e/README.md).
To iterate faster, bring the stack up once and let tests reuse it
(`E2E_REUSE_EXISTING_SERVER=true`, matching frontend mode required):

```bash
docker compose up --build -d typedb backend hocuspocus frontend   # dev server → --dev-server
```

Agents may run small, targeted checks autonomously: one native/Vitest test file
or one named Playwright scenario that directly covers the change. The user owns
medium and large test runs, including a complete feature, multiple test files,
an entire project/lane, or a full suite. For those runs, provide the exact bash
command and ask the user to report the result instead of launching it.

Run user-owned focused features through the stack owner so preflight, service
lifecycle, BDD generation, redaction, and timing stay identical to full runs:

```bash
cd my-react-flow-app
npm run test:e2e -- -- e2e/features/<file>.feature --project=chromium --no-deps
npm run test:e2e -- -- e2e/features/<file>.feature -g "scenario" --project=chromium --no-deps
# Shared-state lanes remain one worker:
npm run test:e2e -- -- e2e/features/collaboration.feature --project=chromium-serial --no-deps --workers=1
npm run test:e2e -- -- e2e/features/knowledgebase-isolation.feature --project=chromium-knowledgebase-isolation --no-deps --workers=1
# Rerun a failure against the Vite dev server:
npm run test:e2e:dev-server -- -- e2e/features/<file>.feature -g "scenario" --project=chromium --no-deps
```

## Frontend dependencies in the dev container

The `frontend` service bind-mounts only `src/`, `public/`, `index.html` and
`vite.config.js`; `/app/node_modules` comes from the image. After changing
`my-react-flow-app/package.json` / `package-lock.json`, or adding another
top-level config file, rebuild:

```bash
docker compose up --build -d frontend
```

Symptom of a skipped rebuild: Vite 500 (`[plugin:vite:import-analysis] Failed to
resolve import "…"`), `.react-flow` never appears, and E2E tests fail in
`beforeEach` while backend and hocuspocus logs stay clean.

## Lexical / collaborative editing

- Lexical is pinned **in lockstep** across `my-react-flow-app` and
  `hocuspocus-server` (currently `0.46.0`). The Y.js **Collab V2** API
  (`createBindingV2__EXPERIMENTAL`, `syncLexicalUpdateToYjsV2__EXPERIMENTAL`, etc.)
  is used on both sides — **any Lexical version bump must change both
  `package.json` files together**, or collaborative documents will desync/corrupt.
- **WebSocket close reasons are a contract between the two packages.** The server
 closes a room with `STALE_DOCUMENT` (client's Y.Doc no longer matches the room),
 `GRAPH_DATA_UNAVAILABLE` (server could not read the stored graph) or
 `GRAPH_LIMIT_EXCEEDED` (an update would exceed 10,000 nodes and edges combined); the
 frontend keys its recovery and its error copy off those exact strings. They are
 declared twice — `hocuspocus-server/src/extensions/typedb-sync.js` (the limit in
 `hocuspocus-server/src/graph-capacity.js`) and
 `my-react-flow-app/src/hooks/useYjsProvider.js` — and each side has its own
 test asserting the literal, so **nothing fails if you change only one side**.
 Treat a rename like a Lexical bump: change both, or neither.
- Quick server-side serializer sanity check (markdown ↔ Y.Doc round-trip):

  ```bash
  cd hocuspocus-server && node --input-type=module -e "
  import * as Y from 'yjs';
  import { markdownToYDoc, yDocToMarkdown } from './src/lexical/wiki-serializer.js';
  const root='wiki-root-test', md='# H\n\n**bold** [[Jazz]] [[Miles Davis|Miles]]';
  const doc=new Y.Doc(); markdownToYDoc(md,doc,root);
  console.log(yDocToMarkdown(doc,root)); doc.destroy();"
  ```

## Help, releases and tooltips

The editor's manual (the **?** button, or the `?` key), its Releases tab and the
key chips in tooltips live in `my-react-flow-app/src/help/`. Nothing there needs
a Docker rebuild; the version shown is the newest entry in `releases.js`.

- **Manual:** whenever behaviour, controls or shortcuts change, update the row
  that explains them in `manual.js` in the same commit, and displayed key
  combinations in `shortcuts.js`. Write only what ships; check it against the
  code. A new user command in `src/commands` must be documented by a row
  (`commands: [...]`), or the content test fails.
- **Figures:** the small drawings in `figures.jsx` follow what the editor draws
  (cards, arrows, wiki links, domain tags, identity cluster, wiki toolbar).
  Change a drawing in the same commit as the look it shows.
- **Releases:** every merge into `development` that a person can see or feel
  adds a release on top of `releases.js`: the next minor version (0.17 → 0.18),
  that day's date, and lines written for users (a new control, a changed
  behaviour, a fixed annoyance). Internals, refactors, tests and deployment stay
  out. Take the version at merge time, after syncing with `development`, not
  when the branch starts, so parallel branches never claim the same number.
  Merges on the same day may share one entry. Nothing else holds a version.
- **Tooltips:** an icon-only control gets an accessible name and a tooltip; a
  labelled control gets one only for a shortcut, a consequence ("applies at
  once") or a reason it is disabled. Use `components/Hint.jsx` (on
  `components/ui/tooltip.jsx`), never a native `title=`. Tooltips open on hover
  after 500 ms and on keyboard focus at once, but not on focus that code puts
  back; one that advertises Esc passes Escape on (`onEscape`). A tooltip that
  says more than the control's name (`describes`) is also wired as its
  permanent description for screen readers; things that are not tab stops use
  `pointerOnly`. Every claim of a consequence must be true in the code, backend
  included.
- **Checks:** `npm run test:unit -- tests/unit/help-content.test.js` (release
  order, dates, wording, figures, commands documented) and the component
  features `help-manual.feature` and `tooltips.feature`.

## Branches and review

`development` is the **integration branch**: feature branches target
`development`, not `main`. Because merges do not land on the default branch,
GitHub does **not** auto-close linked issues; close them by hand after merging.

`main` is the **release branch**. Normally it is moved forward to a tested
`development` commit rather than receiving direct commits.
**Pushing to `main` or `development` does not deploy automatically.** There is
no deployment workflow or repository webhook. Deploy separately using the
production setup above. Before activating a release, check the commits it gains
for required deployment steps such as volume or data migrations and new build
args.

This branch was called `editing` until 3 Sep 2026. `main` was a stale February
snapshot; it was reset to `development` at commit `4cf1a48`. The old tip
survives as the tag `archive/main-2026-02-26`.

Review is **risk-based**, so that delivery does not queue behind a single
reviewer:

- PRs touching **authentication, security, or the data model** (`backend/app/routers/auth.py`,
  `admin.py`, `app/services/user_registry.py`, TypeDB schema/migrations) wait for
  a human reviewer — Robert Holwerda.
- Everything else (graph/wiki UI, tests, docs, tooling) is merged after an
  **automated review**, on the condition that the change's owning test lane passes.

For a PR that changes what a user sees or clicks, that automated review includes
a **story UX review** (`.claude/skills/story-ux-review/`): it walks the diff and
the running app looking for what the story promised but nobody implemented —
controls that do not match their label, half-finished CRUD, errors with no
visible response, and stale state after someone else changed the same thing.

Keep PRs single-purpose so a review costs minutes, and state in the description
which category the PR falls into and why.

## Conventions

- Testing is **test-first at the lowest layer that proves the contract**; business-readable behavior stays executable Gherkin — see `my-react-flow-app/CLAUDE.md`.
- Backend uses `uv` (not pip); see [`README.md`](README.md).
- Pre-existing lint errors live in generated `e2e/.features-gen/**` and a few UI
  files; do not treat them as introduced by your change without checking `git`.
