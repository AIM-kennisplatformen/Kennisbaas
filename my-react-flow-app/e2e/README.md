# E2E tests

The frontend's behavior suite uses Gherkin, `playwright-bdd`, and Playwright. It
runs against the real Docker Compose stack: frontend, FastAPI, Hocuspocus,
TypeDB, and MailPit.

## Layout

```text
e2e/
├── features/                       # Gherkin behavior specifications
├── steps/                          # Global step definitions
├── fixtures/                       # Playwright fixtures and GraphPage
├── support/                        # API, Y.js, workspace, and logging helpers
├── global-teardown.ts              # Stops only a stack owned by this run
└── .features-gen/                  # Generated specs; never edit by hand
```

Step definitions are global. A phrase may have exactly one definition across
`e2e/steps/**`. `npx bddgen` fails on missing and multiply-defined phrases.

## Frontend commands

Run these from `my-react-flow-app` with Node.js 20.19 or newer:

```bash
npm run test:e2e              # production frontend (default)
npm run test:e2e:dev-server   # Vite dev server, for investigating a failure
npm run test:e2e:headed
npm run test:e2e:ui           # dev server
npm run test:e2e:debug        # dev server
npm run test:e2e:demo
npm run test:e2e:smoke
```

Each command owns BDD generation and the Docker Compose lifecycle. Focused runs
pass Playwright arguments after `--`; never invoke Playwright directly:

```bash
npm run test:e2e -- -- e2e/features/presence.feature \
  --project=chromium-serial --no-deps --workers=1

npm run test:e2e -- -- e2e/features/knowledgebase-isolation.feature \
  --project=chromium-knowledgebase-isolation --no-deps --workers=1
```

Do not edit `e2e/.features-gen`.

### Frontend mode: production by default, dev server on request

By default the stack serves a **production build** of the frontend (`vite build`
served by `vite preview`, via `docker-compose.e2e-production.yml`). That is what
ships, and it halves the per-test page start-up compared with the Vite dev
server on a small machine.

When a test fails, rerun it against the **Vite dev server** with
`test:e2e:dev-server` (or pass `--dev-server` to the runner). The dev server
gives readable stack traces and React's development warnings (missing `key`,
unknown props, StrictMode double effects), which a production build strips.
`test:e2e:ui` and `test:e2e:debug` always use the dev server.

```bash
npm run test:e2e:dev-server -- -- e2e/features/<file>.feature -g "scenario" \
  --project=chromium --no-deps
```

Scenarios for dev-server-only UI (code behind `import.meta.env.DEV`, such as the
development login) carry `@dev-server`. In production mode they are reported as
skipped, not failed.

## Project routing and tags

Tags, not filenames, select the execution lane.

| Project | Selection | Workers |
| --- | --- | --- |
| `chromium` | excludes `@serial` and `@knowledgebase-isolation` | 4 local, 2 CI; `E2E_WORKERS` overrides |
| `chromium-serial` | selects `@serial`, excludes `@knowledgebase-isolation` | 1 in the owned full run |
| `chromium-knowledgebase-isolation` | selects only `@knowledgebase-isolation` | 1 in the owned full run |

Full mode generates once, then runs the parallel, serial, and isolation lanes
without restarting the stack. Focused serial/isolation commands must pass
`--workers=1` explicitly.

| Tag | Meaning |
| --- | --- |
| `@serial` | Uses shared registry, Hocuspocus, or TypeDB state and must use the serial project. |
| `@knowledgebase-isolation` | Routes only to the dedicated isolation project. |
| `@dev-server` | Needs `import.meta.env.DEV`; runs only with `--dev-server`, skipped otherwise. |
| `@multi-user` | Opens two or more browser contexts. Informational; it does not control routing. |
| `@smoke` | Representative critical-path scenario. Smoke scenarios may belong to any project. |
| `@critical` | Protects a core user or persistence guarantee. |
| `@regression` | Protects behavior that previously broke. |
| `@graph`, `@wiki`, `@presence`, `@auth`, `@api`, `@persistence`, `@typedb` | Domain labels. |

`npm run test:e2e:smoke` runs `bddgen` once, then runs `@smoke` with `--no-deps`
in all three projects. This prevents project dependencies from executing smoke
scenarios more than once.

## Authentication and transport boundaries

The suite uses three credentials for three different jobs:

| Credential | Storage or source | Allowed use |
| --- | --- | --- |
| Account JWT | `kg.auth.userToken` in local storage | Account and user-authorized routes, including `GET /knowledgebases/{slug}/graph`. |
| Knowledgebase-entry JWT | `kg.auth.token` in session storage | Browser entry, Hocuspocus room authentication, and `/auth/verify`. |
| Hocuspocus service token | `HOCUSPOCUS_SERVICE_TOKEN` | `/internal/knowledgebases/**` and protected Hocuspocus controls such as `/flush/kb-{slug}`. |

Knowledgebase-entry tokens are not accepted as account or service credentials.
Graph rooms and persistence documents use `kb-{slug}`. Team IDs and names record
membership context; they never identify a graph database or Y.js room.

## Workspace fixtures and cleanup

`TestWorkspaceFactory` is the only provisioning boundary. Generic scenarios get
uniquely suffixed accounts, knowledgebases, and teams. Registry-reset scenarios
use exact cached records. `createUserSession(alias, options)` records both the
logical keys from Gherkin and the physical names and IDs returned by the backend.

Before navigation, `installEntry` writes the account token and last KB slug to
local storage, and the KB-entry token and current entry to session storage.
`GraphPage.goto()` refuses to navigate without an installed workspace.

Scenarios that use `graphPage` ("a unique music knowledgebase") share one
music knowledgebase per worker slot (`e2e-worker <project> <parallelIndex>`),
not one per test. Creating a knowledgebase runs its schema migration, which
takes seconds; before each test the worker fixture instead resets its
knowledgebase through Hocuspocus `POST /test-reset/kb-<slug>`. That discards
the room without saving it and empties the graph, so the page load reseeds the
same seed data (same UUIDs) and reruns the first-open layout. Workers never
share a knowledgebase. A restarted worker reuses its slot's knowledgebase, and a
registry reset (`POST /auth/test-reset`) makes the next test recreate it. Worker
teardown deletes it.

Teardown closes pages and providers, then deletes factory-owned knowledgebases,
teams, and users in reverse creation order. Each room is unloaded with one
`POST /unload` call; a `409 ROOM_ACTIVE` is recorded as a cleanup failure.
Exact records belong to `POST /auth/test-reset` and are not individually
deleted. Cleanup has its own 10-second best-effort budget and never hides the
original scenario failure.

On failure, the fixtures attach redacted base-entry and named-session diagnostics.
They include URL, logical and physical KB/team context, provider room and status,
Y.Doc counts, startup state, and browser errors. They never include token values.
Playwright's existing failure screenshot and trace-on-first-retry settings remain
the visual diagnostics.

## Docker stack ownership

All Docker-backed test commands go through the repository-root owner:

```bash
node scripts/run-test-stack.mjs e2e
node scripts/run-test-stack.mjs e2e --dev-server
node scripts/run-test-stack.mjs api-integration
node scripts/run-test-stack.mjs e2e -- --headed --workers=1
```

The runner atomically owns `.test-stack.lock/`, fingerprints the Compose files,
images, lockfiles, and service source, starts one stack, waits for every health
boundary, runs the selected lane, and tears down only its own stack. A live owner
or mismatched existing stack is rejected rather than reused.

A runner that is killed (a tool timeout, a double Ctrl-C, a closed terminal)
never reaches teardown, so its stack keeps running and the next run fails with
`Test stack lock is stale`. Run `docker compose down --remove-orphans` in the
repository root and rerun; the runner then clears the lock itself.

Set `E2E_REUSE_EXISTING_SERVER=true` only to reuse a stack created from the same
source fingerprint, Compose configuration and frontend mode. Reuse also verifies
the running images, service health, and the fingerprint inside backend,
Hocuspocus, and frontend containers. Reused services are not torn down. A stack
from `docker compose up` runs the dev server, so reuse it with `--dev-server`, or
start the production frontend yourself:

```bash
docker compose -f docker-compose.yml -f docker-compose.override.yml \
  -f docker-compose.e2e-production.yml up --build -d
```

## Repository-owned test commands

The frontend npm package does not discover backend, Hocuspocus, or converter
tests. Run each owner explicitly:

```bash
# backend
cd backend
uv run pytest

# Hocuspocus, using node:test
cd ../hocuspocus-server
npm test

# local converter tooling
cd ../data-stijn
../backend/.venv/bin/pytest \
  test_convert_yaml_to_seed.py \
  test_convert_yaml_to_simplified_typeql.py

# frontend BDD and Playwright
cd ../my-react-flow-app
npm run test:e2e
```

Backend route tests use stateful fakes at service boundaries. Tests that open a
real TypeDB database may use the reachability marker; route, auth, and pure
service tests must not skip. Hocuspocus tests use import-safe modules and only
ephemeral HTTP ports.

## Failure policy

Playwright retries are disabled. A login socket reset, readiness failure, or
service-control failure is an infrastructure or product failure, not a reason to
retry or weaken an assertion. Preserve the Playwright artifacts and inspect the
redacted fixture diagnostics plus backend and Hocuspocus logs before changing
code.
