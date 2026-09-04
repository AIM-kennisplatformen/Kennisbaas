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

## ⚠️ Two deployments on one host

A second deployment of this stack on the same Docker host (a dev environment, a
feature demo) **must be given its own hostnames and its own internal URLs**.
Both stacks join the shared external `dokploy-network`, where Compose registers
every service under its plain service name: `backend`, `hocuspocus` and
`frontend` then each point at two containers, and Docker's DNS alternates
between them per lookup. Rooms load from one database and 404 against the
other, wiki writes fail intermittently, and the app looks flaky rather than
misconfigured.

The **internal** URLs are therefore overridable per deployment (Dokploy: the
app's Environment tab):

| Variable | Give the second deployment |
| --- | --- |
| `BACKEND_URL` | its own backend container name, e.g. `http://<project>-backend-1:8000` |
| `HOCUSPOCUS_CONTROL_URL` | likewise for hocuspocus, e.g. `http://<project>-hocuspocus-1:1235` |

Its **public** hostnames are two separate things: the domains configured per app
in Dokploy (which must not repeat across deployments — Traefik picks one of the
claimants and which one can change on any config reload), and the `VITE_*` URLs
the browser is told to call. The `VITE_*` values are still hardcoded here, so a
second deployment cannot yet be given its own; `configure-smtp2go-demo` makes
them overridable the same way, and until it lands a second deployment's frontend
will talk to the demo's services.

Verify after every deploy — read-only, changes nothing:

```bash
ssh <docker-host> 'bash -s' < scripts/check-deployment-isolation.sh
```

## Full stack & E2E tests

The E2E suite (`cd my-react-flow-app && npm run test:e2e`) uses Docker Compose as
its single source of truth and brings the stack up itself. To iterate faster,
bring it up once and let tests reuse it (`reuseExistingServer: true`):

```bash
docker compose up --build -d typedb backend hocuspocus frontend
```

Run focused features through the stack owner so preflight, service lifecycle,
BDD generation, redaction, and timing stay identical to full runs:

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
docker volume rm poc-robert-react-flow_frontend-node_modules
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
