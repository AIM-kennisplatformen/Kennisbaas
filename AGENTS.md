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
| `docker-compose.yml` | Full stack: `typedb`, `backend`, `hocuspocus`, `frontend`. **Base = demo/Dokploy config** (frontend points at hosted `demopreview.nl`). |
| `docker-compose.override.yml` | **Auto-merged by `docker compose up`** for local dev/tests; repoints the frontend at the local containers. Dokploy ignores it. |

## Demo vs local configuration

`docker-compose.yml` is the **demo / deployment** config — its `frontend` service
points at the hosted `*.kennisbaas.demopreview.nl` services, and Dokploy reads
**only** this file.

`docker-compose.override.yml` is **auto-merged** by a bare `docker compose up`
(no `-f` flags) and repoints the frontend at the local containers
(`ws://localhost:1234`, `http://localhost:1235`, `http://localhost:8000`). It is
**committed on purpose** so local dev and E2E behave the same for everyone.

- **Local dev / tests:** `docker compose up` → base + override → local URLs.
- **Demo / deploy (or to reproduce demo locally):**
  `docker compose -f docker-compose.yml up` → base only → demo URLs.

> `environment` is written **map-style** in both files, so Compose merges
> **key-by-key**. The override only sets the three URL keys; `CHOKIDAR_USEPOLLING`
> and other base keys are inherited automatically.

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
its single source of truth and brings the stack up itself. To iterate faster,
bring it up once and let tests reuse it (`reuseExistingServer: true`):

```bash
docker compose up --build -d typedb backend hocuspocus frontend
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
```


## ⚠️ Gotcha: stale `frontend-node_modules` volume after dependency changes

The `frontend` service bind-mounts host source into `/app` and masks
`/app/node_modules` with a **named volume** (`frontend-node_modules`). That volume
is populated **once** and is **NOT** refreshed by `docker compose build` or
`--force-recreate`. After changing `my-react-flow-app/package.json` /
`package-lock.json` (new package, version bump, etc.), the running container keeps
the **old** deps.

Symptom: Vite 500 in the browser console (`[plugin:vite:import-analysis] Failed to
resolve import "…"`), the app fails to render (`.react-flow` never appears), and
E2E tests time out / fail in `beforeEach`. The backend and hocuspocus logs will be
clean — because the failure is in the frontend dev server, not the API.

Fix — drop the volume so it repopulates from the rebuilt image:

```bash
# Full reset (also wipes typedb-data; fine for local/E2E, re-seeds on boot):
docker compose down -v
docker compose up --build -d typedb backend hocuspocus frontend

# Targeted (keeps TypeDB data):
docker compose rm -sf frontend
docker volume rm "$(docker compose config --format json | jq -r '.volumes."frontend-node_modules".name')"
docker compose up --build -d frontend
```

Verify the fix:

```bash
docker compose exec -T frontend sh -c 'ls /app/node_modules/<pkg> && echo OK'
```

## Lexical / collaborative editing

- Lexical is pinned **in lockstep** across `my-react-flow-app` and
  `hocuspocus-server` (currently `0.45.0`). The Y.js **Collab V2** API
  (`createBindingV2__EXPERIMENTAL`, `syncLexicalUpdateToYjsV2__EXPERIMENTAL`, etc.)
  is used on both sides — **any Lexical version bump must change both
  `package.json` files together**, or collaborative documents will desync/corrupt.
- **WebSocket close reasons are a contract between the two packages.** The server
 closes a room with `STALE_DOCUMENT` (client's Y.Doc no longer matches the room)
 or `GRAPH_DATA_UNAVAILABLE` (server could not read the stored graph); the
 frontend keys its recovery and its error copy off those exact strings. They are
 declared twice — `hocuspocus-server/src/extensions/typedb-sync.js` and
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

## Branches and review

`development` is the **integration branch and the branch deployed on the server** —
feature branches target `development`, not `main`. Because merges do not land on
the default branch, GitHub does **not** auto-close linked issues; close them by
hand after merging.

This branch was called `editing` until 3 Sep 2026. `main` was a stale February
snapshot; it was reset to `development` at commit `4cf1a48` and is now a mirror
rather than a branch anyone commits to. The old tip survives as the tag
`archive/main-2026-02-26`.

Review is **risk-based**, so that delivery does not queue behind a single
reviewer:

- PRs touching **authentication, security, or the data model** (`backend/app/routers/auth.py`,
  `admin.py`, `app/services/user_registry.py`, TypeDB schema/migrations) wait for
  a human reviewer — Robert Holwerda.
- Everything else (graph/wiki UI, tests, docs, tooling) is merged after an
  **automated review**, on the condition that the change's owning test lane passes.

Keep PRs single-purpose so a review costs minutes, and state in the description
which category the PR falls into and why.

## Conventions

- Testing is **test-first at the lowest layer that proves the contract**; business-readable behavior stays executable Gherkin — see `my-react-flow-app/CLAUDE.md`.
- Backend uses `uv` (not pip); see [`README.md`](README.md).
- Pre-existing lint errors live in generated `e2e/.features-gen/**` and a few UI
  files; do not treat them as introduced by your change without checking `git`.
