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

By default the stack serves the **production frontend image**: the Dockerfile's
`production` target, a `vite build` served by Nginx, via
`docker-compose.e2e-production.yml`. That is what ships, and it halves the
per-test page start-up compared with the Vite dev server on a small machine.
Source changes need an image rebuild, which the runner does on every owned run.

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
| `@skip` | Retains a disabled scenario without running it. Add a comment explaining when to re-enable it. |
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

Before application navigation, `installEntry` opens a temporary script-free
same-origin document and writes the account token and last KB slug to local
storage, and the KB-entry token and current entry to session storage. The route
is then removed. No initialization script restores these values on reload;
reload assertions observe only state retained by the application.
`GraphPage.goto()` refuses to navigate without an installed workspace.

The built-in browser context depends on `workspaceFactory`, so its teardown
closes all pages before factory cleanup begins. Named user sessions retain their
own context-close dependency. This ordering also covers tests using `page`
directly, not just `graphPage`. Factory-owned knowledgebases, teams, and users are
then deleted in reverse creation order. Exact records belong to
`POST /auth/test-reset` and are not individually deleted. Cleanup has its own
10-second budget. If anything it owns cannot be deleted within that budget, the
test fails with every cleanup failure listed: a leftover knowledgebase keeps its
TypeDB databases open until the next registry reset, and enough of them exhaust
TypeDB's file descriptors. Playwright reports the original scenario failure
alongside the cleanup error, so a cleanup failure never hides it.

Ordinary Hocuspocus unload can return HTTP 503 while connections, authentication,
or protected operations settle. Cleanup retries those refusals (and HTTP 500)
within the same total budget; it never deletes an unconfirmed room or retries
permanent authorization errors.

Provisioning and authenticated helper requests use `Connection: close`. Browser
hydration can pause provisioning near Uvicorn's idle keep-alive deadline; a
pooled socket reset leaves a non-idempotent account-creation outcome ambiguous.
Use fresh connections, not automatic POST retries. Request errors and response
diagnostics are redacted before propagation, without retaining unsafe causes.

Ordinary collaboration outage fixtures set the browser context offline and close
the active WebSocket, then restore network access and await authenticated sync.
Do not call the transport's `disconnect()` to simulate network loss: it disables
automatic retries, so bringing the browser online cannot reconnect it.

Session recovery keeps the first protected return destination until a valid
signed-in session replaces it. Closing the dialog does not reset that recovery;
late notifications cannot reopen it or replace the return address with `/login`.
A 401 may clear only the identity used by that request, not a newer signed-in
identity. Anonymous 401 responses do not start session recovery.
The expiry scenario invalidates the account and submits the Teams create form,
so the production bundle handles a real 401 before restoring the Teams route.
It does not import source modules from the development server.

On failure, the fixtures attach redacted base-entry and named-session diagnostics.
They include URL, logical and physical KB/team context, provider room and status,
Y.Doc counts, startup state, and browser errors. They never include token values.
Playwright's existing failure screenshot and trace-on-first-retry settings remain
the visual diagnostics.

Trace redaction parses JSON and JSONL records before masking credential fields,
headers, URL credentials, and embedded JSON bodies. It serializes the records
afterward, preserving escaped selectors, metadata types, binary resources, and
empty HAR body placeholders and zero-byte resources for bodyless HTTP responses.
JSON MIME metadata also identifies extensionless JSON resources. Arbitrary opaque
resources that merely resemble JSON remain text and receive textual credential
redaction; malformed entries declared as JSON still fail with an entry/record
diagnostic. On failure, the reporter removes the unsafe archive, its temporary
rewrite, and its trace attachment, processes the remaining traces, and reports
an aggregate error. Raw archives are not quarantined or published. Previously
corrupted archives are not repaired.

## Schema-backed fixtures and layout assertions

Synthetic graph fixtures must use the active schema's concrete types. Demand
relations use `demand_arrow`, not `generic_arrow`. The subset relation setup calls
`flushKnowledgebaseDocument` after its Y.js transaction so a blocked projection
fails the setup instead of passing on browser-local state.

Production relation creation and wiki repair select the active schema's sole
registered arrow type. An unavailable or ambiguous schema must not invent a
`generic_arrow` fallback. Fixing a writer does not repair already-accepted invalid
journal batches; retained-state recovery is a separate, explicit operation.

Editor and published site share one origin, `FRONTEND_URL`. A knowledgebase's
editor is `${FRONTEND_URL}/<public-slug>/editor` (a concept is
`/<public-slug>/editor/concepts/<uuid>`) and its published site is
`${FRONTEND_URL}/<public-slug>` (a concept page is
`/<public-slug>/concepts/<uuid>`). The public slug is the URL key; it need not
equal the editor slug, so tests read it from the API
(`public_slug` in `GET /registry/knowledgebases`) and never derive it. The old
`/kb/<editor-slug>[/node/<uuid>]` links must land on the new editor URL;
`back-navigation.feature` asserts it.

`published-site.feature` owns the cross-service published-site journey. It runs in
the parallel `chromium` lane: each scenario creates its own knowledgebase, so it
does not need the registry reset. A team member with full access (the schema has
no subset axis) edits in one browser context and a teammate in another. The
publisher presses **Publish** and confirms; the barrier, projection, snapshot
build, and activation all run for real. Readers are separate browser pages on the
published site. An anonymous reader or visitor uses a fresh context with no auth
storage. The signed-in reader is a new tab in the editor's own context, so the
reader finds the same account token the editor stored and **Open in editor**
appears only there. A visitor who is not signed in finds published sites in the
directory on the start page `/`. Takedown calls the admin API, because the
editor's Take down button is covered by its component contract. The scenarios
do not use the removed anonymous fixtures or graph-snapshot routes.

Demand seed titles and codes are separate fields. Resolve the node by its title
`Data Governance`; `DG S0` is its code, not a prefix in the title. Reference-link
scenarios still assert the display text, destination, and new-tab attributes.
HTTP(S) link attributes are enforced after each rendered link is reconciled,
including collaborative hydration and updates that skip node transforms.
Non-HTTP links retain their shared target and rel metadata.

For relative layout assertions, read both elements' rectangles in one browser
evaluation and retry the layout invariant during animated panel transitions.
Do not weaken the invariant or add a fixed sleep.

Committed music seeds already contain distinct positions. Seed-layout scenarios
that require automatic layout explicitly reset all real seed coordinates to the
origin before the first claimant run. The positioned-seed scenario instead
captures applied backend coordinates by UUID and verifies both clients preserve
them, without an automatic layout claim or run, on entry and reload.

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

The runner passes its resolved Compose project and published endpoints to E2E
children. Default project names, `.env` prefixes, and explicit host-port overrides
do not need to be repeated as shell exports. Changes container controls verify
that context against the active runner lock and current Compose configuration;
standalone Playwright invocation is not a replacement for the stack owner.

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

For host-run backend integration checks on an offset stack, explicitly set
`TYPEDB_HTTP_PORT` to the published TypeDB HTTP port. With `PORT_PREFIX=2`, use
`TYPEDB_HTTP_PORT=21728`. The current runner resolves the native TypeDB port but
does not supply this HTTP-port override.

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

Isolated router contracts may use stateful fakes at service boundaries. Credential
storage, knowledgebase lifecycle/catalogs, token revocation, inherited relation
roles, and legacy graph-field contracts instead use production services over
scenario-owned TypeDB databases. They are marked `integration` and excluded by
ordinary `uv run pytest`; run them through the stack owner:

```bash
node scripts/run-test-stack.mjs api-integration
```

The real registry fixture uses a unique registry/database prefix per scenario.
Only unrelated email delivery and external Hocuspocus maintenance acknowledgments
are doubled; credential hashing, membership, token verification, catalogs, and
database mutations use production implementations. Cleanup removes only that
scenario's prefix. An unavailable database fails these contracts rather than
turning them into skipped or fake-backed passes.

`graph-typedb-storage.feature` and `persistence-api.feature` are Playwright-owned:
they open actual collaboration documents, accept and flush them through
Hocuspocus, and read the applied graph through authenticated HTTP. Relation-role
inheritance remains backend API/TypeDB-owned. An HTTP-named action records the
actual response; it never substitutes a service call and an assigned success code.

Hocuspocus native tests use import-safe modules and only ephemeral HTTP ports.

The production linked-concept creation contract belongs to
`wiki-collaboration.feature`: real autocomplete and type selection must create
the exact concept, connecting edge, unplaced coordinates, registered empty wiki
root, and UUID-bound link without changing the current concept. Component
autocomplete tests cover editor interactions, not application creation callbacks
implemented by a test renderer. `node-deletion.feature` owns preference survival
across an actual reload and restoring confirmation through the account menu.

## Assertion contracts

These rules also apply to the native and component test owners above:

- Match the action named by the step: pointer selection, a blank-canvas click,
  clipboard copy, and an authenticated request are distinct operations.
- Resolve the exact concept, team, invitation, and room identities. A count,
  substring, or generic shell is not evidence that the intended record was used.
- When a scenario promises a complete projection or converged graph, compare
  the complete expected identity set and the relevant values on every client.
- Capture baselines before actions. A switch must produce a new schema response;
  reconnect and retry assertions must compare content, not reuse stale evidence.
  Capture and compare browser text in the same representation: a baseline from
  `innerText()` requires `useInnerText: true` in text assertions.
- Require positive readiness and successful HTTP responses. An absent error or
  an error body without an excluded UUID does not establish successful loading.
- Visibility assertions must account for rendered geometry and effective
  visibility/opacity. Attachment and hover pseudo-state alone are insufficient.
- Bounded waits fail when their condition is unmet. Stabilization observes node
  geometry and the viewport; an animation timeout never counts as completion.
- Respect step parameters and quantifiers: “at most” is an upper bound, and
  “about N” uses N rather than a fixed fixture value.
- A persistence claim across reopening must actually close and reopen storage.
  Retry assertions inspect the retried payload, and ordering assertions observe
  the blocked operation before releasing it.
- Derive expected data independently of the transformation under test. Fixture
  composition may reuse separately tested formatters, but literal boundary cases
  must establish those formatters' contracts.
- Credential-storage assertions inspect hashes written by production user
  creation, verify the original password, and require independent salts for two
  accounts with the same password. Setup must never assign the expected hash.
- Legacy-field fixtures assert physical attribute absence before checking API
  defaults; delta persistence is verified through a fresh storage connection.
- Compare storage snapshots with HTTP JSON in the same representation. Encode
  datetime values with `jsonable_encoder` before full-payload equality checks;
  retain timestamps and every field rather than excluding them.
- Stale-generation safety requires an actual authentication rejection before
  synchronization, retired stale transports, and accepted/applied processing
  barriers before comparing the authoritative graph with its pre-edit baseline.
  Offline graph commands use semantic stateless frames, so the provider SDK's
  raw-update dirty counter is not evidence that these edits are pending. Assert
  unconfirmed persistence and the exact owned document, generation, and content.
- Assert preconditions before preservation: seeded fields and relationships must
  have their expected values before comparing them after a change.
- Test independent dirty-field categories in separate accepted revisions. A
  common-field edit must not mask a missing typed-field observer.
- Rejected mutations preserve both record contents and identity without emitting
  updates. List replacement cases remove existing members and concurrent list
  edits converge to one complete submitted value, not a union.
- An edit described as arriving during append waits for append entry before
  mutating, while the append is still blocked. Capacity race helpers preserve the
  consumer's awaited validation/apply boundary.
- Count automatic layout completions from client-local evidence, independently
  of the final shared claim owner. Two completions remain a failure even if both
  clients eventually agree on one owner.
- Bind retained details to the exact object kind, UUID, property, and Before/After
  value. Finding all labels and values somewhere in a row does not establish
  their association. Check each explicit clear and unavailable target separately.
- Establish transitions before checking preservation: start active before
  finalization, populate private history before denial, and verify a removed row
  is absent or a longer detail is rendered before checking reading geometry.
- A supplied Changes summary proves consumer behavior, not server recording,
  hydration, or durable acceptance. Name mocked contracts at the boundary they
  actually exercise; backend grouping and capture have their own owners.
- Live Changes transport requires a current-KB/current-generation invalidation
  followed by the matching feed update before periodic fallback can explain it.
  Establish the completed pre-edit reader state, including a single-contributor
  wiki entry before another contributor joins it.
- Check intermediate saved values before a later action overwrites them. Reload
  claims inspect reconstructed browser wiki text as well as backend markdown;
  retention drains are verified before replay, and mismatched projection receipts
  must preserve unretired journal payloads.

## Failure policy

Playwright retries are disabled. A login socket reset, readiness failure, or
service-control failure is an infrastructure or product failure, not a reason to
retry or weaken an assertion. Preserve the Playwright artifacts and inspect the
redacted fixture diagnostics plus backend and Hocuspocus logs before changing
code.
