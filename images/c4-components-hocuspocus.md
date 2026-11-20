# Kennisbaas Hocuspocus component diagram

This zooms in on the Collaboration server from the [container diagram](c4-containers.md). The SQLite worker runs inside the Node.js process. Its database file lives on a persistent local volume, not on a separate database server.

```mermaid
C4Component
    title Kennisbaas Hocuspocus component diagram

    Container(editor, "Graph and wiki editor", "React, React Flow, Lexical", "Syncs live edits and asks whether a revision is durably saved")
    Container(backend, "Backend API", "Python, FastAPI", "Verifies room access, serves schema and snapshots, and applies deltas to TypeDB")

    Container_Boundary(collaboration, "Hocuspocus collaboration server") {
        Component(socket, "WebSocket runtime", "Hocuspocus v4, Yjs", "Handles sync, graph command frames, save requests, and projection notifications")
        Component(http, "Startup and control listener", "Node.js HTTP server", "Serves health, room startup, presence, flush, unload, maintenance, and retention requests")
        Component(auth, "Room token verifier", "Node.js HTTP client", "Checks editor credentials with the backend and distinguishes denial from service failure")
        Component(rooms, "Room registry", "JavaScript, Hocuspocus direct connections", "Tracks document generations and connection lifetimes, retains warm rooms, and drains rooms before eviction")
        Component(admission, "Edit admission", "Runtime hooks, Yjs update validation", "Checks room identity, editing fences, causal dependencies for commands, and graph capacity")
        Component(presence, "Presence tracker", "Process-local JavaScript state", "Tracks active sockets and their last document edits for the admin overview")
        Component(maintenance, "Maintenance coordination", "Runtime operations", "Fences edits, accepts pending room changes, drains projection, and evicts the room before granting ownership")

        Component(document, "Live room document", "In-memory Y.Doc", "Holds shared graph records, wiki registration, and wiki roots")
        Component(sync, "Room hydration and save acceptance", "Hocuspocus persistence hooks", "Loads or seeds room content and accepts a captured revision through the journal")
        Component(capture, "Semantic change capture", "Yjs observers and JavaScript", "Tracks dirty fields and wiki roots and freezes deltas before journal writes")
        Component(activity, "Change attribution", "Yjs transaction origins", "Records ordered activity inputs from observed edits, graph commands, and label input lifetimes")
        Component(wikiCodec, "Wiki codec", "Headless Lexical, Yjs Collab V2", "Converts between wiki roots and Markdown")

        Component(journal, "Journal coordinator", "Node.js worker client", "Returns durable receipts, replays edits after the checkpoint, and retries projection independently per stream")
        Component(worker, "Journal storage worker", "Node.js worker thread, node:sqlite", "Commits batches, allocates sequences, and stores checkpoints and leases")
        Component(backendClient, "Internal backend client", "Node.js HTTP client", "Reads schema and graph data and sends journal deltas to the backend")
    }

    ContainerDb(sqlite, "Collaboration journal", "SQLite WAL on a local volume", "Stores accepted edit batches, replay metadata, and maintenance ownership")

    Rel(editor, http, "Checks room startup and obtains the current generation", "HTTPS / JSON")
    Rel(editor, socket, "Syncs the document, sends graph commands, and requests save receipts", "WSS")
    Rel(backend, http, "Reads presence and requests protected room operations", "HTTP / JSON")
    Rel(http, auth, "Verifies the editor before opening a room")
    Rel(socket, auth, "Authenticates each room connection")
    Rel(auth, backend, "Verifies room access", "HTTP / JSON")
    Rel(http, backendClient, "Checks backend format compatibility before opening a room")
    Rel(http, rooms, "Opens or drains rooms")
    Rel(http, presence, "Reads the live connection snapshot")
    Rel(http, maintenance, "Acquires or releases maintenance ownership")
    Rel(http, sync, "Requests acceptance for flush and retention barriers")
    Rel(http, journal, "Waits for a fixed checkpoint to be applied")

    Rel(socket, rooms, "Registers connections against the current room generation")
    Rel(socket, admission, "Checks sync updates and graph commands before mutation")
    Rel(admission, rooms, "Checks the current document and negotiated formats")
    Rel(admission, maintenance, "Rejects edits while maintenance owns the stream")
    Rel(socket, document, "Synchronizes updates that pass admission checks")
    Rel(socket, activity, "Passes accepted graph commands and label input operations for attribution")
    Rel(socket, presence, "Reports connects, edits, and disconnects")
    Rel(socket, sync, "Requests durable acceptance of the client's captured revision")
    Rel(journal, socket, "Signals successful activity projection for client invalidation")

    Rel(rooms, sync, "Opens documents and requests final acceptance before eviction")
    Rel(maintenance, sync, "Accepts pending changes before granting ownership")
    Rel(maintenance, rooms, "Evicts the drained document generation")
    Rel(maintenance, journal, "Persists leases and waits for accepted edits to apply")
    Rel(sync, backendClient, "Loads and validates the schema catalog")
    Rel(sync, journal, "Recovers from a snapshot and journal tail or appends an immutable delta")
    Rel(sync, document, "Hydrates the graph and wiki roots")
    Rel(sync, capture, "Freezes the pending changes for one acceptance")
    Rel(sync, wikiCodec, "Hydrates wiki roots from Markdown")
    Rel(capture, document, "Reads changed records and wiki roots")
    Rel(capture, activity, "Includes ordered attribution inputs in the batch")
    Rel(capture, wikiCodec, "Serializes changed wiki roots to Markdown")

    Rel(journal, backendClient, "Fetches snapshots and submits accepted batches in order")
    Rel(journal, worker, "Appends, reads replay batches, and records applied checkpoints", "Worker messages")
    Rel(worker, sqlite, "Commits journal records and maintenance leases", "SQLite")
    Rel(backendClient, backend, "Reads startup status, schema, and graph snapshots, and submits deltas", "HTTP / JSON")
```

WebSocket sync and command processing do not mean an edit is saved. The server returns a durable receipt after SQLite commits. The backend applies the accepted batch to TypeDB separately; Hocuspocus does not connect to TypeDB directly.
