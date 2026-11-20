# Kennisbaas architecture

## Container diagram

<img src="images/c4-containers.drawio.svg" alt="Kennisbaas container diagram showing the two browser apps, the backend, the collaboration server, and their data stores">

When someone opens Kennisbaas, the static web server delivers one of two browser apps. The graph and wiki editor uses the backend API to sign in and read workspace data, then connects to Hocuspocus for live editing. The DEMAND Knowledge Cloud, at `/cloud.html`, explores a snapshot bundled with the page. It shares a host with the editor, but it doesn't connect to the backend or join a collaboration room.

Follow a wiki edit to see why the editor has two server connections. Hocuspocus synchronizes the edit with other browsers in the room. It confirms a durable save only after its local SQLite journal commits the batch. The backend applies journaled batches to TypeDB separately, so collaborators can see the edit before it's saved, and the editor can report it saved before an API read reflects it. The journal is a file owned by Hocuspocus, not another service to run.

The backend owns access to TypeDB, which holds accounts and workspace metadata as well as graphs, wiki content, and the Changes feed. The backend also sends invitations and password resets through an external mail relay. For the services you'll run locally and how they're wired, start with the [repository README](README.md).

## TypeDB schema

<img src="images/typedb-schema.drawio.svg" alt="TypeDB schema showing the shared registry, per-knowledge-base graph types, and records for projection and Changes">

When the backend opens a knowledge base, it starts in the shared registry. The registry holds users, teams, memberships, invitations, and assignments that grant access to knowledge bases or subsets. The backend uses the knowledge base's `slug` to resolve its graph database and `schema_name` to choose its schema. That's an application lookup, not a TypeDB relation across databases. Each graph database contains the common types and one variant: DEMAND, Music, or Culinary.

Read the blue boxes as entities and the amber hexagons as relations. A solid line labeled with a role tells you what can participate in that relation. For instance, `team_subset_assignment` is one relation with roles for the team, the knowledge base, and the subset value. Lines marked `sub` show inheritance instead. A DEMAND `problem` inherits from `concept`, including its ability to play the `source` or `target` of an `arrow`. Those endpoints are role players, not UUID attributes on the arrow. A concept's wiki is Markdown in `wiki_content`, not a separate wiki entity.

The graph database also keeps track of what's been applied. `graph_stream` records the latest applied checkpoint, while `graph_applied_batch` records individual batch receipts. The Changes records keep target IDs and contributor snapshots, so a retained entry doesn't need its original target or registry user to still exist. Dotted lines in this part of the diagram are lookups by value, not relationships TypeDB enforces. The [schema notes](images/typedb-schema.md) list the exact fields and cardinalities at the repository's migration heads.

## Frontend components

<img src="images/c4-components-frontend.drawio.svg" alt="Frontend components for routing, workspace startup, graph and wiki editing, browser state, and live collaboration">

Opening an editable workspace does more than mount the graph canvas. The app shell routes you to the workspace, and the workspace controller waits for the account, collaboration room, and schema catalog to agree before it enables editing. The API supplies the catalog of concept types, relation types, and fields. The collaboration client opens the room and synchronizes an in-memory [Yjs document](https://docs.yjs.dev/api/y.doc), which holds the shared graph records and wiki content.

Say you rename a concept in the React Flow detail panel. The [graph binding](my-react-flow-app/src/hooks/useGraphYjsBinding.js) checks the mutation against the active schema and applies it through a graph transaction. The binding also watches the shared document and publishes changed records as flat snapshots in [Jotai atoms](my-react-flow-app/src/store/knowledgeGraphAtoms.js) for the canvas to render. If the graph looks wrong, the distinction matters: check whether the shared record is wrong or whether the UI read a stale or incorrect snapshot. The wiki editor binds the selected concept's wiki content to Lexical and keeps its undo history separate from graph undo.

The To-do and Changes tabs look like neighbors, but they read different data. To-do uses the graph state already in the browser. Changes fetches the backend's applied activity and refreshes in response to collaboration notifications, so a saved edit can show up there a little later. The [published knowledge base view](my-react-flow-app/src/public/PublicGraphView.jsx) is also part of this React app. It reads graph and wiki content from the API without opening a room.

## Backend components

<img src="images/c4-components-backend.drawio.svg" alt="FastAPI components for access checks, registry and workspace management, graph and Changes projection, and collaboration control">

Everything inside the dashed boundary belongs to one [FastAPI application](backend/app/main.py). Start with the router that owns the request you're following. Account and team requests go through the registry; workspace requests resolve access and schema metadata; graph, wiki, and Changes requests read from the selected knowledge base. Hocuspocus also uses the API to verify room access and fetch the schema and starting snapshot. The backend resolves which TypeDB database to open and uses TypeBridge for data access and schema provisioning.

When Hocuspocus submits an accepted batch, the [graph service](backend/app/services/graph_service.py) applies its delta in sequence. The graph and wiki writes, any resulting Changes activity, and the new applied checkpoint commit in the same TypeDB transaction. That checkpoint tells the system how far the database has caught up. It is distinct from the earlier SQLite save receipt, which tells the editor that Hocuspocus has durably accepted the edit.

Some calls go the other way. The backend asks Hocuspocus who's connected for the admin view. It also coordinates with Hocuspocus before operations that shouldn't race with live edits. Workspace maintenance takes ownership of the room before a destructive or schema-changing operation, and the Changes retention worker waits for a fixed journal checkpoint before pruning supporting records.

## Hocuspocus components

<img src="images/c4-components-hocuspocus.drawio.svg" alt="Hocuspocus components for room startup, WebSocket sync, edit capture, SQLite journal commits, and replay to the backend">

The editor starts a room over HTTP and uses a WebSocket for live synchronization. Hocuspocus checks access with the backend and tracks which generation of the room each connection belongs to. To open a room, it loads the schema and graph snapshot from the backend, then replays any accepted edits that the snapshot doesn't yet include. The live document sits in memory. Before applying incoming updates or graph commands, the runtime checks that they're valid for the current room and that editing isn't blocked by maintenance.

When the server accepts a revision for saving, it captures changed graph fields and wiki content as a delta, along with inputs for attributing the changes. A [headless Lexical codec](hocuspocus-server/src/lexical/wiki-serializer.js) converts changed wiki content to Markdown for storage and does the reverse when loading a room. The journal coordinator hands the batch to a worker thread, which commits it to SQLite on a persistent volume. Only then can the server return a durable receipt. A WebSocket update reaching another editor isn't proof of that commit.

The journal coordinator sends accepted batches to the backend in order and retries projection independently of the live room. Hocuspocus never talks directly to TypeDB. During maintenance it can stop admitting edits, accept what is still pending, wait for the backend to apply those batches, and evict the old room generation before handing over control. The [collaboration server README](hocuspocus-server/README.md) describes the save and recovery paths in more detail.

## DEMAND Knowledge Cloud components

<img src="images/c4-components-knowledge-cloud.drawio.svg" alt="Knowledge Cloud components for building and drawing graph views, local search and navigation, reading panels, and image export">

The Cloud's boxes are logical parts of one [HTML template](knowledge-cloud/cloud.template.html), not separately deployed components. At build time, [`build.py`](knowledge-cloud/build.py) embeds the [DEMAND seed data](knowledge-graph/demand-seed-data.json) into `cloud.html`. That gives the browser the problems and solutions, called nuggets in the Cloud, along with their domains, relations, and wiki text. The Cloud doesn't fetch a live graph, so changing a knowledge base in the editor won't change what the Cloud displays.

On arrival, visitors see the community overview, where the visible graph builder can roll up domains into aggregate nodes and links. Clicking a domain or picking a nugget from search changes the exploration state. The builder reads that state and the bundled indexes to decide which nodes and links belong in the new view. D3 positions them, while the Canvas 2D renderer draws them. The reading panels use the same data to display wiki text and follow related nuggets without a network request for the content.

If you're changing what appears around a focused nugget, start with the visible graph builder. If the right nuggets appear but overlap or zoom incorrectly, start with layout and viewport handling. The Cloud stores display preferences and onboarding progress in the browser. It still fetches D3 from a CDN, and it loads html2canvas on demand for image captures that include the panels. See the [Cloud README](knowledge-cloud/README.md) for how to regenerate the page after changing the template or seed data.
