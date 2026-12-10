# Kennisbaas frontend component diagram

This zooms in on the browser-based Graph and wiki editor from the [container diagram](c4-containers.md). The static host and the DEMAND Knowledge Cloud are separate containers. The published knowledge base view is part of this React app, not the Knowledge Cloud.

```mermaid
C4Component
    title Kennisbaas frontend component diagram

    Person(user, "Knowledge base user", "Edits or reads knowledge bases in a browser")
    Container(webHost, "Static web server", "Nginx or Vite", "Hosts the frontend bundle and the manual PDF")

    Container_Boundary(frontend, "Graph and wiki editor") {
        Component(shell, "App shell and routes", "React, React Router", "Mounts the app store and routes to the editor, account screens, published views, and help")
        Component(session, "Account and workspace entry", "React screens and session utilities", "Handles sign-in, account and team management, and entry to a knowledge base")
        Component(room, "Workspace controller", "React context and hooks", "Waits for matching account, room, and schema readiness before enabling editing")
        Component(schema, "Schema catalog", "Jotai and HTTP", "Loads concept types, relation types, and fields for the active workspace")

        Component(canvas, "Graph canvas and detail panel", "React Flow", "Renders concepts and relations and handles selection, navigation, and field editing")
        Component(tools, "Graph editing tools", "React hooks, command dispatcher, Cytoscape", "Coordinate shortcuts, clipboard operations, layout, and undo controls")
        Component(graphBinding, "Graph binding", "Yjs observers and guarded setters", "Publishes flat records and converts edits into schema-aware mutations")
        Component(graphCommands, "Graph transactions and history", "Yjs transactions and UndoManager", "Records graph undo per document and attaches command metadata to local edits")
        Component(graphState, "Graph projection store", "Jotai atoms", "Holds the graph view of IDs, concept records, relations, and derived state")
        Component(wiki, "Wiki editor and binding", "Lexical, Yjs Collab V2", "Edits wiki content and links with undo history separate from the graph")

        Component(liveDoc, "Live workspace document", "In-memory Y.Doc", "Holds shared graph records, the wiki registry, and wiki content roots")
        Component(transport, "Collaboration client", "Hocuspocus provider and React hooks", "Owns room startup, WebSocket sync, presence, reconnects, and save receipts")
        Component(drawer, "To-do and Changes drawer", "React and browser storage", "Lists unfinished concepts and reads Changes with a browser-local unseen marker")
        Component(publicView, "Published knowledge base view", "React Flow and HTTP", "Shows a public read-only graph and its wiki content without joining a room")
        Component(help, "Help and releases", "React and bundled content", "Serves the in-app manual, shortcuts, release notes, and PDF download")
    }

    Container(api, "Backend API", "Python, FastAPI", "Serves account, workspace, schema, published graph, and Changes data")
    Container(hocuspocus, "Collaboration server", "Node.js, Hocuspocus, Yjs", "Syncs open rooms and acknowledges durably accepted edits")

    Rel(user, shell, "Opens and navigates the app", "Browser UI")
    Rel(webHost, shell, "Delivers application assets", "HTTPS")
    Rel(shell, session, "Opens sign-in, chooser, and management screens")
    Rel(shell, room, "Opens an authenticated workspace route")
    Rel(shell, publicView, "Opens a published knowledge base without sign-in")
    Rel(shell, help, "Opens the manual")
    Rel(session, api, "Signs in, manages accounts and teams, and obtains workspace credentials", "HTTPS / JSON")
    Rel(room, session, "Uses the active account and workspace credentials")
    Rel(room, schema, "Loads the active workspace catalog")
    Rel(schema, api, "Fetches schema metadata", "HTTPS / JSON")
    Rel(room, transport, "Starts the authenticated room and observes connection and save state")
    Rel(room, graphBinding, "Supplies the live document, schema, and mutation guard")
    Rel(room, canvas, "Mounts the canvas when the room and schema are ready")

    Rel(canvas, graphState, "Reads concept and relation projections")
    Rel(canvas, graphBinding, "Invokes guarded concept and relation setters")
    Rel(canvas, tools, "Dispatches graph actions from controls and shortcuts")
    Rel(tools, graphBinding, "Publishes final layouts and clipboard mutations")
    Rel(tools, graphCommands, "Invokes graph undo and redo")
    Rel(graphBinding, schema, "Validates typed records and field changes against the active catalog")
    Rel(graphBinding, liveDoc, "Observes the shared graph maps")
    Rel(graphBinding, graphState, "Publishes changed records as flat snapshots")
    Rel(graphBinding, graphCommands, "Submits guarded graph mutations with command metadata")
    Rel(graphCommands, liveDoc, "Applies transactions and tracks local undo steps")
    Rel(canvas, wiki, "Opens the wiki for the selected concept")
    Rel(wiki, liveDoc, "Binds the selected wiki root to Lexical")
    Rel(transport, liveDoc, "Creates or reuses the in-memory document and synchronizes changes")
    Rel(transport, graphCommands, "Attaches the command transport for the current room generation")
    Rel(transport, hocuspocus, "Checks room status, syncs updates and presence, and requests durable receipts", "HTTPS / WSS")

    Rel(canvas, drawer, "Mounts the shared To-do and Changes drawer")
    Rel(drawer, graphState, "Reads the unfinished concepts for To-do")
    Rel(drawer, transport, "Listens for Changes invalidations and reconnects")
    Rel(drawer, api, "Fetches authorized Changes pages, filters, and summaries", "HTTPS / JSON")
    Rel(publicView, api, "Reads published graphs and wiki content", "HTTPS / JSON")
    Rel(help, webHost, "Downloads the manual PDF", "HTTPS")
```

The browser does not write directly to TypeDB. Hocuspocus acknowledges journal acceptance over the collaboration connection. The Changes drawer reads the backend's TypeDB projection, which can catch up after the editor reports a save.
