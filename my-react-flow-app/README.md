# Kennisbaas frontend

The React Flow graph and Lexical wiki editor. Start with the
[repository quickstart](../README.md#running-the-full-stack-with-docker-compose)
to run the editor with its backend and collaboration services. For controls,
shortcuts, and release notes, open the [editor manual](http://localhost:5173/help/basics).

## Local development

For a host install, use Node.js 22.16 or later in the 22.x series. That fits both
the locked Vite version and the Node range declared by `typedb-driver-http` in
the [lockfile](package-lock.json). The [frontend container](Dockerfile) still
uses Node 20, outside the driver's declared range.

Use the [host Vite workflow](../README.md#run-only-the-frontend-on-your-machine)
if you want to run Vite outside Compose. The default endpoints are the backend
at `http://localhost:8000`, the collaboration WebSocket at `ws://localhost:1234`,
and room startup status at `http://localhost:1235`. If your stack uses other
ports, copy [`.env.example`](.env.example) to `.env.local` and set the three
URLs. Keep the dev server's origin in the backend's allowed origins.

## Where to start in the code

| Area | Start here |
| --- | --- |
| App startup and routes | [`src/main.jsx`](src/main.jsx) and [`src/App.jsx`](src/App.jsx) |
| Canvas and layout | [`CustomNode.jsx`](src/components/CustomNode.jsx), [`useGraphLayoutTools.js`](src/hooks/useGraphLayoutTools.js), and [`cytoscapeLayout.js`](src/utils/cytoscapeLayout.js) |
| Collaboration and graph state | [`useYjsProvider.js`](src/hooks/useYjsProvider.js), [`useGraphYjsBinding.js`](src/hooks/useGraphYjsBinding.js), and [`knowledgeGraphAtoms.js`](src/store/knowledgeGraphAtoms.js) |
| To-do and Changes | [`SharedDrawer.jsx`](src/components/SharedDrawer.jsx) and [ADR-0004](../docs/adr/0004-retained-changes-projection.md) |
| Help and release notes | [`manual.js`](src/help/manual.js) and [`releases.js`](src/help/releases.js) |

For more detail on state ownership and collaboration, see the
[frontend architecture notes](CLAUDE.md#architecture-overview).

`main.jsx` creates the application root and its private Jotai store. Graph
bindings use the mounted Provider for both entity IDs and entity records; they
must not import the bootstrap module. Importing it can mount a second root under
Vite's timestamped module URLs and leave document data outside the rendered store.

Drag completion commits all moved nodes in one guarded transaction. On refusal,
the canvas returns them to their authoritative positions without recreating
deleted nodes or updating a replacement document. See [ADR-0003](../docs/adr/0003-field-grained-graph-collaboration.md)
for graph records and [ADR-0007](../docs/adr/0007-collaborative-undo.md) for the
separate graph and wiki undo histories.

The save line follows durable journal acceptance. The Changes feed follows
TypeDB projection, so a saved edit may not appear in the feed immediately. The
[collaboration transport contract](../hocuspocus-server/README.md#retained-changes-transport)
covers supported formats and matched frontend, server, and backend releases.
[Upgrade Lexical on both sides together](../AGENTS.md#lexical--collaborative-editing).

## Tests

From `my-react-flow-app/`, run `npm run test:unit` for unit tests or
`npm run test:component` for browser component tests. See the [E2E guide](e2e/README.md)
for full-stack scenarios.

`npm --silent run test:all` runs every repository test lane, with the full E2E
suite last. It stops at the first failure. See the [repository test command](../README.md#available-commands)
for prerequisites and output capture.

Chooser scenarios must provision every intended knowledgebase option before
signing in. A single accessible option auto-enters and saves the knowledgebase
session; opening `/` afterward restores that workspace instead of the chooser.

Component tests load the production stylesheet in `tests/component/setup.js`.
That file alone owns mock-worker startup, per-test handler reset, and shutdown.
Tests import `mswWorker` from `tests/component/msw-worker.js`, not from the setup
file, and declare their own API response fixtures.

Browser local and session storage are cleared before and after each component
test file, so account tokens and preferences cannot leak into the next file.
Storage is preserved between Gherkin steps within a file. Fixtures must install
their own account and knowledgebase entry state rather than inherit a session.

Manual React updates import `act` from `tests/component/react-act.js`. It enables
the act environment only around the awaited update and restores the previous
setting afterward. The browser renderer owns that setting during rendering and
cleanup, so a one-time global assignment is not sufficient.
Visual hover/focus checks wait for CSS transitions to finish before inspecting
the settled styles.

The graph fixture anchors its absolute detail panel inside the panel's grid
column. The panel must not cover canvas controls during cross-surface scenarios.
For keyboard actions, wait for the target node to be visible and verify actual
DOM focus before sending the key. A changed central-node ID alone is not enough:
card remeasurement can temporarily hide the node and move focus to the document
body. While a confirmation is open, send subsequent keys within the modal's
focus scope instead of trying to focus a background node.

An unmocked API request rejects the request and fails its owning test even if
the component handles the resulting HTTP error. Failure diagnostics omit request
bodies, credentials, paths and query values. Common static assets retain the
mock library's normal bypass behavior. Executable BDD steps each run test hooks;
install handlers needed across multiple steps in a feature-local `beforeEach`.

### Collaboration dependency patch

`npm ci` runs [the Awareness lifetime patch](patches/y-protocols-awareness.mjs).
It removes the owned Awareness instance's document-destroy callback when that
instance is destroyed. Both ESM and CommonJS exports are patched. The installer
uses only Node built-ins and checks the package version and exact original or
patched SHA256 bytes. An unsupported dependency change fails installation.
Do not skip install scripts when building this app.

After upgrading `y-protocols`, review whether the upstream release still needs
the patch, then run `npm run test:awareness` and `npm run test:provider-retention`.
The latter checks the real collaboration hook's retired providers and documents
in an isolated browser, with transport I/O replaced only for the lifetime check.
The full-stack recovery scenarios own authentication and durable-edit behavior.

Docker copies `patches/` before installing dependencies. The dev container uses
dependencies from the image, not a separate volume. After dependency or patch
changes, [rebuild the frontend image](../README.md#after-changing-frontend-dependencies-rebuild-the-frontend).

### Dependency install scripts

npm 11 runs a dependency's install scripts only when `package.json` lists it in
`allowScripts` (npm 12 turns the warning into a failure). Three dependencies are
approved, each pinned to its installed version: `@tailwindcss/oxide` and
`esbuild` fetch their platform binary, and `msw` refreshes its service worker.
The project's own `postinstall` (the Awareness patch above) is not affected.

When a dependency upgrade changes one of those versions, or adds a package with
an install script, `npm ci` warns again. Review the script, then:

```bash
npm install-scripts ls                     # what is not yet approved
npm install-scripts approve <pkg> [<pkg>…] # pin the reviewed version
npm install-scripts prune                  # drop entries for removed versions
```

## Acknowledgments

- React Flow team for the excellent graph visualization library
- Cytoscape.js for powerful layout algorithms
- The React and Vite communities
