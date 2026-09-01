# Testing policy

This repository uses a layered verification policy. Docker-backed
Playwright-BDD is the authoritative user-behavior suite. Backend, Hocuspocus,
and converter contract tests cover behavior that a browser should not own.

## Required layers

### Frontend behavior

Run from `my-react-flow-app`:

```bash
npm run test:e2e:smoke
npm run test:e2e
```

Both commands run `npx bddgen` before Playwright. Generated files under
`e2e/.features-gen` are build output and must never be edited. A feature change
starts with Gherkin and reuses the suite's global step vocabulary.

For focused work, reuse a ready stack and select the project explicitly:

```bash
E2E_FEATURES=e2e/features/<changed>.feature npx bddgen
npx playwright test e2e/features/<changed>.feature \
  --project=<routed-project> --no-deps
```

### Backend contracts

Run from `backend`:

```bash
uv run pytest
```

The backend suite contains auth, account-authorized knowledgebase graph,
service-authorized internal graph, knowledgebase lifecycle, TypeDB service, and
existing graph behavior tests. Route tests mount import-safe FastAPI routers and
use stateful fakes at owned service boundaries. They do not mock TypeDB driver
internals. Only tests that open a real TypeDB database may use the TypeDB
reachability marker.

### Hocuspocus contracts

Run from `hocuspocus-server`:

```bash
npm test
```

These tests use Node's built-in `node:test`. They cover backend-client auth and
HTTP contracts, token verification, Y.js serialization, TypeDB synchronization,
the control handler, runtime hooks, readiness, and close behavior. HTTP tests
bind ephemeral ports; importing a test target must not start production servers.

### Converter tooling

Run from `data-stijn`:

```bash
../backend/.venv/bin/pytest \
  test_convert_yaml_to_seed.py \
  test_convert_yaml_to_simplified_typeql.py
```

The converter suite checks both entry points, CLI output-directory creation, and
the committed Demand fixture invariants: 475 nuggets, 873 relationships, unique
source IDs, valid endpoints, labels, references, and required runtime fields.
It compares semantic invariants rather than generated formatting.

## E2E architecture

`my-react-flow-app/playwright.config.ts` points `playwright-bdd` at
`e2e/features/**/*.feature`, global definitions in `e2e/steps/**/*.ts`, and the
custom fixture in `e2e/fixtures/test.ts`. The list reporter, failure screenshots,
and trace-on-first-retry remain enabled. Playwright retries are disabled.

The full browser path is:

```text
browser -> Hocuspocus/Y.js -> FastAPI -> TypeDB
                       \-> MailPit for email scenarios
```

BDD steps use UI controls when the wording describes a user action. Direct Y.js
writes are reserved for wording that explicitly names the collaboration
document or Y.js. Assertions may inspect `window.ydoc` and `window.yjsProvider`
after the editor, graph, provider, drawer, or chooser readiness condition is
visible.

## Credential boundaries

The suite keeps three credential layers separate:

1. The account JWT lives in `kg.auth.userToken`. It authorizes account routes and
   user graph routes such as `GET /knowledgebases/{slug}/graph`.
2. The KB-entry JWT lives in `kg.auth.token` for one browser tab. It authorizes
   Hocuspocus entry to `kb-{slug}` and `/auth/verify` only.
3. `HOCUSPOCUS_SERVICE_TOKEN` authorizes `/internal/knowledgebases/**` and
   protected Hocuspocus controls such as `/flush/kb-{slug}`.

Tests must not substitute one token layer for another or add an optional token
fallback. Team IDs and names remain membership context. Knowledgebase slugs own
graph databases and collaboration rooms.

## Resource isolation

`TestWorkspaceFactory` owns account, knowledgebase, team, membership, assignment,
login, browser-storage, and cleanup setup. Generic resources get unique physical
names. Exact records for serial auth and management scenarios are cached without
suffixes and are reset by the guarded `/auth/test-reset` endpoint.

`createUserSession(alias, options)` records logical KB/team keys and the physical
KB/team names, slugs, and IDs. Reusing an alias with a different context is an
error unless an explicit reconnect passes `replaceExisting: true`.

Fixture teardown closes pages and providers first. It then deletes owned
knowledgebases, teams, and users in reverse creation order. Cleanup always gets
a separate 10-second best-effort budget. Cleanup warnings never replace a test
failure.

## Project routing

Tags route scenarios:

| Project | Rule |
| --- | --- |
| `chromium` | Excludes `@serial` and `@knowledgebase-isolation`. |
| `chromium-serial` | Selects `@serial` and excludes `@knowledgebase-isolation`. |
| `chromium-knowledgebase-isolation` | Selects only `@knowledgebase-isolation`. |

The global worker count stays at one until registry-reset scenarios are proved
parallel-safe. `@multi-user` marks every scenario that opens at least two browser
contexts but does not route it. `@smoke` is a representative set across all
three projects. The smoke script generates once, then runs each project with
`--grep @smoke --no-deps` so dependencies cannot repeat scenarios.

## Docker lifecycle

Before Playwright initializes its web-server plugin, the config creates a fresh
`E2E_DOCKER_RUN_ID` and removes a stale `.docker-compose-used` marker. The Docker
startup command writes the current ID only after `docker compose up` succeeds.
Global teardown stops Compose only when the marker content equals the current
run ID, and removes its owned marker in `finally`.

If `reuseExistingServer` finds a ready frontend, Playwright never executes the
startup command and cannot acquire the marker. A manually started stack remains
running. Scenario steps perform read-only checks of backend `/health`, backend
`/health/typedb`, Hocuspocus `/health`, frontend `/`, and MailPit `/livez`; they
must not restart shared infrastructure.

## Readiness and failure rules

Prefer observable conditions to sleeps: URL changes, visible editor or drawer
state, provider status, awareness counts, Y.Doc contents, flush responses, and
backend results. Start collaboration propagation timers only after both clients
are connected and the source edit has committed.

Negative assertions first prove their owning UI or provider is ready. Stable
absence assertions observe the full bounded interval instead of passing on the
first empty sample.

Do not retry login socket resets. The workspace factory checks backend and TypeDB
health immediately before its first login. If login still resets, preserve the
failure, Playwright artifacts, redacted workspace diagnostics, and backend and
Hocuspocus logs. Do not broaden timeouts or weaken assertions.

## Full repository sequence

With Node.js 20.19 or newer, `uv`, `backend/.venv`, both Node dependency trees,
and Docker Compose available:

```bash
cd backend && uv run pytest
cd ../hocuspocus-server && npm test
cd ../data-stijn && ../backend/.venv/bin/pytest \
  test_convert_yaml_to_seed.py test_convert_yaml_to_simplified_typeql.py
cd ../my-react-flow-app && npm run test:e2e:smoke && npm run test:e2e
```

This sequence is the repository-owned acceptance gate. Frontend npm does not
implicitly discover Python or Hocuspocus tests.
