# Kennisbaas container diagram

```mermaid
flowchart TB
    accTitle: Kennisbaas C4 container diagram
    accDescr: The graph editor calls the API and syncs through Hocuspocus. Hocuspocus journals edits to SQLite before the API applies them to TypeDB. Publishing asks Hocuspocus for a capture point, and the API stores the snapshot in TypeDB. The web server forwards published paths on the editor's origin to the API, and the published reader reads that snapshot from it.

    user(["<b>Knowledge base user</b><br/>Person"])

    subgraph kennisbaas["Kennisbaas · Software system"]
        web["<b>Static web server</b><br/>Container · Nginx or Vite<br/>Serves the editor, the reader bundle, and the manual; forwards published paths to the API"]
        editor["<b>Graph and wiki editor</b><br/>Container · React Flow, Lexical<br/>Runs in the browser; publishes and takes down"]
        reader["<b>Published reader</b><br/>Container · React<br/>Runs in the browser on the editor's origin, at the site's public path"]
        collab["<b>Collaboration server</b><br/>Container · Node.js, Hocuspocus, Yjs<br/>Syncs live rooms and accepts edit batches"]
        api["<b>Backend API</b><br/>Container · Python, FastAPI<br/>Handles sign-in, workspaces, projection, and published sites"]
        journal[("<b>Collaboration journal</b><br/>Data store · SQLite<br/>Stores accepted batches and replay state")]
        graphDb[("<b>Graph and registry store</b><br/>Data store · TypeDB<br/>Stores graphs, wikis, accounts, Changes, and published snapshots")]
    end

    smtp["<b>Email relay</b><br/>External system<br/>SMTP2GO in production, MailPit locally"]

    user -->|Opens the editor · HTTPS| web
    user -->|Opens a published site · HTTPS| web
    web -->|Forwards published paths · HTTP| api
    web -->|Delivers editor bundle · HTTPS| editor
    web -->|Delivers reader bundle · HTTPS| reader
    api -->|Reads the reader's asset manifest · HTTP| web
    editor -->|Signs in, reads workspace data, publishes · HTTPS| api
    editor -->|Checks room status, syncs edits, requests a capture point · HTTPS / WSS| collab
    reader -->|Reads snapshot JSON · same-origin HTTPS| web
    reader -.->|Asks whether Open in editor applies, with the session token · HTTPS| api
    collab -->|Commits edits before confirming save · SQLite| journal
    collab -->|Verifies access, loads rooms, submits batches, triggers capture · HTTP| api
    api -->|Reads and writes records · TypeDB driver / TypeBridge| graphDb
    api -->|Sends invites and password resets · SMTP| smtp
```

The SQLite journal belongs to Hocuspocus; it is not a separate running service.
An edit can be durably saved there before the API applies it to TypeDB.
The web server is the only router on the origin `https://kennisbaas.demopreview.nl`.
It serves the editor, which also lives at `/<public-slug>/editor`, and
forwards each published site, `/<public-slug>`, to the API with a `/published`
prefix. The API answers with server-rendered HTML and JSON reads. It never reads the live graph for those requests: it reads only
the snapshot stored in the registry database. See the
[published site components](c4-components-published-site.md) for the parts of
that path. The API also calls Hocuspocus over HTTP to read presence and
coordinate room maintenance.
