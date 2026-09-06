# Implementation Plan: Hocuspocus 4.6 Upgrade

## Goal

Upgrade the collaboration stack to `@hocuspocus/server@4.6.0` and
`@hocuspocus/provider@4.6.0` without changing room identity, Y.js document
shape, TypeDB persistence, or user-visible collaboration behavior.

The current stack is split across incompatible architectural generations:

- `hocuspocus-server` resolves `@hocuspocus/server@2.15.3`
- `my-react-flow-app` resolves `@hocuspocus/provider@3.4.3`
- Hocuspocus 4.6 requires Node 22 for the server

This is a server-runtime migration plus a frontend dependency cutover. It is
not a graph-storage or wiki-hydration redesign.

## Acceptance Criteria

1. Both direct Hocuspocus dependencies and their `@hocuspocus/common`
   transitive dependencies resolve to 4.6.0.
2. The collaboration server installs and runs on Node 22 or newer.
3. Valid knowledgebase tokens establish writable `kb-{slug}` rooms; invalid
   tokens remain rejected.
4. Memory diagnostics and all control endpoints operate on the v4
   `server.hocuspocus.documents` map.
5. First load, seed fallback, existing TypeDB load, graph persistence, wiki
   persistence, explicit unload, last-client unload, and graceful shutdown keep
   their current behavior.
6. `STALE_DOCUMENT` and `GRAPH_DATA_UNAVAILABLE` retain their exact close-reason
   contract across server and frontend.
7. A last-client reconnect reloads into a fresh Y.Doc without duplicating graph
   entities or wiki content.
8. Two clients continue to synchronize graph changes, wiki edits, awareness,
   and reconnects.
9. Failed TypeDB stores remain retryable and cannot terminate the process or
   allow an unpersisted room to be unloaded.
10. The deployment can be rolled out server-first while the current v3 provider
    remains in service, followed by the v4 provider.

## Explicit Non-Goals

- Do not change Lexical versions or the experimental Lexical/Y.js V2 serializer.
- Do not change `kb-{slug}` room naming.
- Do not enable Hocuspocus `sessionAwareness` multiplexing.
- Do not enable provider-side `flushDelay` batching.
- Do not optimize the 475-root wiki hydration path in this change.
- Do not replace full-graph TypeDB reconciliation with incremental writes.
- Do not change backend authentication, TypeDB schema, or control-plane URLs.
- Do not adopt Redis, SQLite, Tiptap Cloud, Bun, Deno, or a custom WebSocket
  adapter.

## Migration Decisions

### Keep the built-in Node server

Use the v4 built-in `Server` class. The repository does not need the lower-level
`Hocuspocus.handleConnection()` integration or a custom cross-runtime adapter.

### Separate the network wrapper from the collaboration core

V4 has two distinct objects:

- `Server`: owns `listen()`, `destroy()`, and the HTTP/WebSocket listener
- `server.hocuspocus`: owns documents, connections, hooks, and unload behavior

`createRuntime()` must name and use both explicitly. Do not add compatibility
aliases that recreate the v2 singleton shape.

### Preserve current delivery timing during the upgrade

Set server `flushDelay: false`. V4 defaults to event-loop-turn coalescing with
`flushDelay: 0`; preserving immediate broadcasts keeps this dependency upgrade
separate from message-batching behavior. A measured batching change can follow
later.

### Preserve current unload behavior explicitly

Set `unloadImmediately: true`. This preserves the current last-client unload
contract and keeps the existing stale-document recovery scenario authoritative.
It does not address eager rehydration; that is intentionally out of scope.

### Keep room routing legacy-compatible during rollout

Set provider `sessionAwareness: false` explicitly. V3 providers can connect to a
v4 server, and v4 providers can connect to a v3 server, but session-aware
composite document names require a v4 server and are unnecessary here.

### Keep application-owned shutdown

Set Hocuspocus `stopOnSignals: false`. `src/index.js` already owns SIGINT and
SIGTERM and closes both the collaboration listener and the separate health/control
server. There must be one shutdown owner.

## Phase 1: Lock Down the V4 Runtime Contract Test-First

### 1.1 Update the runtime fake shape

**File:** `hocuspocus-server/test/runtime.test.js`

Change `createFakes()` to model the v4 boundary:

- the outer fake server owns `listen()` and `destroy()`
- `server.hocuspocus.documents` is the loaded-document map
- `server.hocuspocus.getConnectionsCount()` reports connection totals
- captured configuration remains available for direct hook assertions

Add assertions proving memory diagnostics and the control handler receive the
inner document map rather than an accidental empty map or the wrapper.

Run the runtime test at this point and confirm it fails against the v2-shaped
production code.

### 1.2 Update the authentication payload contract

**File:** `hocuspocus-server/test/runtime.test.js`

Change the authentication test to supply `connectionConfig`, not `connection`,
and assert:

- `connectionConfig.readOnly` becomes `false`
- the returned context still contains canonical user and knowledgebase data
- token and document name are passed unchanged to `verifyToken`

This test must fail before `runtime.js` is changed.

### 1.3 Cover web-standard Headers

**File:** `hocuspocus-server/test/runtime.test.js`

Extend the redaction matrix to pass a real `Headers` instance. Assert the same
allowlist as the existing plain-object test and prove that authorization,
cookies, and arbitrary headers remain excluded.

Keep plain-object support because direct unit tests and Node control-plane code
still use ordinary header objects.

### 1.4 Correct lifecycle-hook ownership

**File:** `hocuspocus-server/test/runtime.test.js`

Add or update hook assertions so:

- pre-authentication `onConnect` is not expected to have an authenticated user
  or loaded document
- post-authentication `connected` owns the connection-open log and document
  metrics
- `afterUnloadDocument` owns the per-document destroyed log
- server-wide `onDestroy` is not treated as a document-destroy callback

This removes existing reliance on fields that v4 does not provide on those
hooks.

## Phase 2: Migrate the Collaboration Server Runtime

### 2.1 Instantiate the v4 Server class

**File:** `hocuspocus-server/src/runtime.js`

Replace the default factory:

```js
serverFactory = (options) => new Server(options)
```

After construction, bind the collaboration core once:

```js
const server = serverFactory(options)
const hocuspocus = server.hocuspocus
```

Validate the injected boundary and fail clearly if the wrapper does not expose
`hocuspocus.documents` and `hocuspocus.getConnectionsCount()`. Tests should use
the same contract instead of a production-only fallback.

### 2.2 Point diagnostics and control endpoints at the core

**File:** `hocuspocus-server/src/runtime.js`

Use:

- `hocuspocus.documents` for `createMemoryDiagnostics()`
- `hocuspocus.getConnectionsCount()` for global connection metrics
- `hocuspocus.documents` for `createControlRequestHandler()`

Keep `server.listen()` and `server.destroy()` on the outer wrapper.

### 2.3 Migrate authentication

**File:** `hocuspocus-server/src/runtime.js`

Change `onAuthenticate` to consume `connectionConfig` and explicitly mark it
writable. Preserve the returned `{ user, auth }` context because seed selection,
logging, and disconnect handling consume it.

### 2.4 Migrate request-header redaction

**File:** `hocuspocus-server/src/runtime.js`

Make `redactRequestHeaders()` normalize either:

- `Headers.entries()`
- `Object.entries()`

Apply the existing lowercase allowlist after normalization. Never log token or
cookie values.

### 2.5 Use supported lifecycle hooks

**File:** `hocuspocus-server/src/runtime.js`

- Keep lightweight request-level work in `onConnect` only if needed.
- Move authenticated connection logging and document metrics to `connected`.
  Resolve the document through `instance.documents.get(documentName)` and derive
  its current connection count.
- Replace the document-oriented `onDestroy({ documentName })` callback with
  `afterUnloadDocument({ documentName })`.
- Remove the unsupported `onError` configuration entry; hook-local failures and
  Hocuspocus' own WebSocket error reporting remain authoritative.

Preserve the exact `connection:opened`, `connection:closed`, and
`document:destroyed` diagnostic event names.

### 2.6 Make runtime behavior explicit

Add these server options:

```js
stopOnSignals: false,
flushDelay: false,
unloadImmediately: true,
```

Retain the current explicit `timeout: 30_000`, `debounce: 100`, and
`maxDebounce: 500`; the v4 default timeout change must not silently alter the
application contract.

## Phase 3: Adopt V4 Store-Failure Semantics

V2 forced `typedb-sync.js` to swallow store failures because rejected store
hooks could become process-killing unhandled rejections. V4 catches rejected
store hooks, keeps the document loaded, and avoids unloading unpersisted state.
Continuing to swallow the error would tell v4 that persistence succeeded and
could allow a dirty room to unload.

### 3.1 Change the failing-store tests first

**Files:**

- `hocuspocus-server/test/backend-sync.test.js`
- `hocuspocus-server/test/runtime.test.js`

Update the contracts so a direct call to the TypeDB extension's
`onStoreDocument` rejects after logging a persistence failure, while retaining:

- the old graph fingerprint
- dirty wiki-root versions
- queued seed wiki work

Add a v4 integration-level assertion that the Hocuspocus store runner catches
that rejection and keeps the document available for a later retry. The owning
contract is the server test lane, not browser E2E.

### 3.2 Remove the v2 rejection workaround

**File:** `hocuspocus-server/src/extensions/typedb-sync.js`

After logging the current redacted failure message, rethrow the persistence
error. Do not clear fingerprints, dirty roots, or pending seed state on failure.

Preserve per-document store serialization through `document.__storePromise` and
`createStoreTracker()`.

## Phase 4: Verify V4 Document and Close Semantics

The development branch now has explicit protection against a stale Y.Doc
merging into a freshly hydrated room. This contract is load-bearing during the
upgrade.

### 4.1 Exercise structured connection origins

**File:** `hocuspocus-server/test/backend-sync.test.js`

Update the stale-merge fixture to represent v4's structured connection origin
rather than the old string-only test origin. Verify that the guard still:

- detects a duplicate entity index
- marks the document discarded
- does not dirty wiki roots
- does not schedule wiki projection work
- rejects persistence
- closes all room connections with `{ code: 4205, reason: 'STALE_DOCUMENT' }`

Keep the hydration origin string internal to this application; it remains valid
for direct Y.Doc transactions.

### 4.2 Verify the real v4 connection API

Add a narrow server integration test using the actual v4 `Document`/connection
surface, rather than replacing `getConnections()` with an array of ad-hoc
objects. Prove that `defaultCloseConnections()` can close every v4 connection
and that `connected()` finds the room through the v4 Hocuspocus instance.

### 4.3 Preserve graph-unavailable handling

Retain tests proving an unreadable TypeDB graph:

- is not treated as an empty graph
- is never seeded over
- is never persisted
- closes initial and late-joining clients with
  `GRAPH_DATA_UNAVAILABLE`

## Phase 5: Upgrade Server Package and Runtime

### 5.1 Update server dependency metadata

**Files:**

- `hocuspocus-server/package.json`
- `hocuspocus-server/package-lock.json`
- `hocuspocus-server/Dockerfile`

Changes:

- `@hocuspocus/server` → `^4.6.0`
- package engine → `node >=22`
- Docker base → `node:22-alpine`
- regenerate the lockfile with Node 22+

Confirm the lock resolves `@hocuspocus/server` and `@hocuspocus/common` 4.6.0
and no direct v2 server graph remains.

Do not change Lexical packages.

### 5.2 Run the server owner lane

```bash
cd hocuspocus-server
npm test
```

Then build and launch the actual container, not only the fake runtime:

```bash
docker compose build hocuspocus
docker compose up -d hocuspocus
```

Smoke-check:

- Hocuspocus 4.6 starts on port 1234
- `/health` becomes ready on port 1235
- `/startup-status/kb-{slug}` authenticates correctly
- memory diagnostics report loaded documents and connections
- SIGTERM completes without dropping a pending store

## Phase 6: Upgrade the Frontend Provider

### 6.1 Preserve the close-reason contract first

**Files:**

- `my-react-flow-app/tests/unit/staleDocumentClose.test.js`
- `my-react-flow-app/src/hooks/useYjsProvider.js`

Keep the existing reason-based assertions. V4 close events guarantee `code` and
`reason` but not `target` or `type`; the current implementation already relies
only on the supported fields.

No new provider mock abstraction is needed. The real transport contract is
owned by the focused collaboration E2E lane.

### 6.2 Remove obsolete provider configuration

**File:** `my-react-flow-app/src/hooks/useYjsProvider.js`

Remove:

```js
connect: true,
preserveConnection: true,
broadcast: true,
```

Add:

```js
sessionAwareness: false,
flushDelay: false,
```

Continue passing `url`, `name`, `document`, `token`, and the existing callbacks.
Continue letting each provider own its WebSocket; do not introduce a shared
`HocuspocusProviderWebsocket` in this migration.

### 6.3 Update frontend dependency metadata

**Files:**

- `my-react-flow-app/package.json`
- `my-react-flow-app/package-lock.json`

Change `@hocuspocus/provider` to `^4.6.0` and regenerate the lockfile. Existing
`yjs@13.6.29` satisfies the v4 peer requirement.

The frontend Docker image does not need a Node upgrade for the provider. Leave
that unrelated runtime change out unless another dependency independently
requires it.

### 6.4 Refresh the container dependency volume

A rebuild does not refresh the existing `frontend-node_modules` volume. Preserve
TypeDB data and replace only the frontend dependency volume:

```bash
docker compose rm -sf frontend
docker volume rm "$(docker compose config --format json | jq -r '.volumes."frontend-node_modules".name')"
docker compose up --build -d frontend
```

Verify the running container resolves provider 4.6.0 before browser testing.

## Phase 7: Cross-Service Verification

### 7.1 Fast technical lanes

```bash
cd hocuspocus-server && npm test
cd ../my-react-flow-app && npm run test:unit
npm run test:component
```

The unit lane must include the exact stale-document close-reason tests.

### 7.2 Actual provider/server collaboration

Run focused features through the stack owner:

```bash
cd my-react-flow-app
npm run test:e2e -- -- e2e/features/collaboration.feature --project=chromium-serial --no-deps --workers=1
npm run test:e2e -- -- e2e/features/wiki-collaboration.feature --project=chromium-serial --no-deps --workers=1
npm run test:e2e -- -- e2e/features/presence.feature --project=chromium-serial --no-deps --workers=1
npm run test:e2e -- -- e2e/features/graph-persistence.feature --project=chromium-serial --no-deps --workers=1
npm run test:e2e -- -- e2e/features/knowledgebase-switching.feature --project=chromium-serial --no-deps --workers=1
npm run test:e2e -- -- e2e/features/knowledgebase-isolation.feature --project=chromium-knowledgebase-isolation --no-deps --workers=1
```

The critical upgrade scenario is
`The last user reconnects after the room was unloaded without duplicating the graph`
in `collaboration.feature`. It must exercise the real v4 close message and fresh
Y.Doc reset, not a mocked callback.

### 7.3 Manual smoke against the real surface

Using the Docker stack and browser:

1. Enter a knowledgebase and confirm a single provider reaches connected and
   synced state.
2. Move one node and confirm a second client receives the position.
3. Edit a wiki and confirm a second client receives the content and awareness.
4. Close the last client, allow the room to unload, reconnect, and confirm graph
   and wiki sizes do not grow.
5. Reload and confirm the graph and wiki edits came back from TypeDB.
6. Inspect logs for bounded connect/load/store/unload events and absence of
   reset loops or unhandled rejections.

Do not treat a passing unit suite as sufficient proof of the dependency upgrade.

## Phase 8: Rollout and Rollback

### 8.1 Server-first deployment

1. Deploy the Node 22 Hocuspocus 4.6 server while the deployed frontend remains
   on provider 3.4.3.
2. Wait for `/health` readiness before routing traffic.
3. Exercise authentication, one graph edit, one wiki edit, reconnect, flush, and
   unload with the v3 provider.
4. Confirm plain `kb-{slug}` room names and no composite session suffixes.

Official Hocuspocus compatibility guarantees support v3 provider → v4 server.
Do not deploy the v4 provider against the v2 server first; direct v4 → v2
compatibility is not guaranteed.

### 8.2 Provider deployment

After the mixed v3-provider/v4-server canary passes, deploy the frontend with
provider 4.6. Existing clients may remain on the old bundle during the rollout;
the v4 server supports both provider generations.

### 8.3 Rollback

- If the provider rollout fails, restore the provider 3 frontend while keeping
  the proven v4 server.
- If the server rollout fails before provider rollout, restore the v2 server
  image after allowing pending stores to settle.
- If both have shipped and the server must be rolled back, restore provider 3
  first. Do not place provider 4 clients behind server 2 without an explicit
  compatibility proof.
- Never reset or recreate TypeDB data during rollback.

## Expected Files Changed

Production:

- `hocuspocus-server/package.json`
- `hocuspocus-server/package-lock.json`
- `hocuspocus-server/Dockerfile`
- `hocuspocus-server/src/runtime.js`
- `hocuspocus-server/src/extensions/typedb-sync.js`
- `my-react-flow-app/package.json`
- `my-react-flow-app/package-lock.json`
- `my-react-flow-app/src/hooks/useYjsProvider.js`

Tests:

- `hocuspocus-server/test/runtime.test.js`
- `hocuspocus-server/test/backend-sync.test.js`
- potentially one narrow real-v4 server integration test under
  `hocuspocus-server/test/`
- existing frontend unit and E2E scenarios should be updated only where the v4
  observable contract differs

No backend or TypeDB files should change.

## Risks and Controls

| Risk | Control |
| --- | --- |
| Production starts with Node 20 | Node 22 engine, Docker base, and container smoke test |
| Runtime uses wrapper as document core | Explicit `server`/`hocuspocus` split plus runtime test fake |
| Authentication crashes on missing `connection` | Test-first `connectionConfig` migration |
| Header diagnostics silently empty | Real `Headers` allowlist test |
| Dirty state unloads after swallowed store error | Re-throw into v4 store runner and verify retryability |
| Duplicate graph/wiki after last-client reconnect | Existing stale-document unit and serial E2E scenario |
| Close-reason drift breaks frontend recovery | Keep exact literals tested on both packages |
| Two signal handlers race shutdown | `stopOnSignals: false`; application remains sole owner |
| V4 batching changes timing during migration | Explicit `flushDelay: false` on server and provider |
| Composite room names split knowledgebases | Explicit `sessionAwareness: false` |
| Frontend container runs stale provider | Recreate only `frontend-node_modules` volume |
| Upgrade is credited with fixing hydration | Keep hydration optimization explicitly out of scope |

## References

- Hocuspocus upgrade guide: <https://tiptap.dev/docs/hocuspocus/getting-started/upgrade>
- Hocuspocus v4 release notes: <https://github.com/ueberdosis/hocuspocus/releases/tag/v4.0.0>
- Hocuspocus server 4.6 metadata: <https://registry.npmjs.org/@hocuspocus/server/4.6.0>
- Hocuspocus provider 4.6 metadata: <https://registry.npmjs.org/@hocuspocus/provider/4.6.0>
- Hocuspocus 4.6 `Server`: <https://github.com/ueberdosis/hocuspocus/blob/v4.6.0/packages/server/src/Server.ts>
- Hocuspocus 4.6 hook types: <https://github.com/ueberdosis/hocuspocus/blob/v4.6.0/packages/server/src/types.ts>
