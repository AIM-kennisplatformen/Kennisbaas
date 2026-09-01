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
npm run test:e2e
npm run test:e2e:headed
npm run test:e2e:ui
npm run test:e2e:debug
npm run test:e2e:demo
npm run test:e2e:smoke
```

Each script generates the BDD specs first. For a focused run, generate after
changing a feature or step file, then select the feature and its routed project:

```bash
E2E_FEATURES=e2e/features/presence.feature npx bddgen
npx playwright test e2e/features/presence.feature --project=chromium-serial --no-deps

E2E_FEATURES=e2e/features/knowledgebase-isolation.feature npx bddgen
npx playwright test e2e/features/knowledgebase-isolation.feature \
  --project=chromium-knowledgebase-isolation --no-deps
```

Do not edit `e2e/.features-gen`.

## Project routing and tags

Tags, not filenames, select the execution lane.

| Project | Selection | Workers |
| --- | --- | --- |
| `chromium` | excludes `@serial` and `@knowledgebase-isolation` | global limit: 1 |
| `chromium-serial` | selects `@serial`, excludes `@knowledgebase-isolation` | 1 |
| `chromium-knowledgebase-isolation` | selects only `@knowledgebase-isolation` | 1 |

The suite intentionally keeps `workers: 1`. Registry-reset features have not
yet been proved safe under concurrent workers.

| Tag | Meaning |
| --- | --- |
| `@serial` | Uses shared registry, Hocuspocus, or TypeDB state and must use the serial project. |
| `@knowledgebase-isolation` | Routes only to the dedicated isolation project. |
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

Teardown closes pages and providers, then deletes factory-owned knowledgebases,
teams, and users in reverse creation order. Exact records belong to
`POST /auth/test-reset` and are not individually deleted. Cleanup has its own
10-second best-effort budget and never hides the original scenario failure.

On failure, the fixtures attach redacted base-entry and named-session diagnostics.
They include URL, logical and physical KB/team context, provider room and status,
Y.Doc counts, startup state, and browser errors. They never include token values.
Playwright's existing failure screenshot and trace-on-first-retry settings remain
the visual diagnostics.

## Docker stack ownership

The Playwright config creates an `E2E_DOCKER_RUN_ID` and removes a stale local
`.docker-compose-used` marker before the web-server plugin starts. If Playwright
starts Compose, the command writes that exact ID after `docker compose up`
succeeds. Global teardown runs `docker compose down --remove-orphans` only when
the marker still matches the current run ID, then removes the marker.

When `reuseExistingServer` finds a running frontend, the startup command does not
run and no marker is written. That stack remains running after tests. Scenario
steps only assert readiness; they never restart shared services.

To reuse one manually started stack:

```bash
docker compose up --build -d --remove-orphans mailpit typedb backend hocuspocus frontend
curl -fsS http://localhost:8000/health
curl -fsS http://localhost:8000/health/typedb
curl -fsS http://localhost:1235/health
curl -fsS http://localhost:5173/
curl -fsS http://localhost:8025/livez
```

Use `--no-deps` for focused Playwright commands against that stack.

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
