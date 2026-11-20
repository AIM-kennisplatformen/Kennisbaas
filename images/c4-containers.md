# Kennisbaas container diagram

```mermaid
flowchart TB
    accTitle: Kennisbaas C4 container diagram
    accDescr: The graph editor calls the API and syncs through Hocuspocus. Hocuspocus journals edits to SQLite before the API applies them to TypeDB. The Cloud reads bundled seed data.

    user(["<b>Knowledge base user</b><br/>Person"])

    subgraph kennisbaas["Kennisbaas · Software system"]
        web["<b>Static web server</b><br/>Container · Nginx or Vite<br/>Serves both browser apps and the manual"]
        editor["<b>Graph and wiki editor</b><br/>Container · React Flow, Lexical<br/>Runs in the browser"]
        cloud["<b>DEMAND Knowledge Cloud</b><br/>Container · HTML, JavaScript, D3<br/>Explores bundled seed data at /cloud.html"]
        collab["<b>Collaboration server</b><br/>Container · Node.js, Hocuspocus, Yjs<br/>Syncs live rooms and accepts edit batches"]
        api["<b>Backend API</b><br/>Container · Python, FastAPI<br/>Handles sign-in, workspaces, and projection"]
        journal[("<b>Collaboration journal</b><br/>Data store · SQLite<br/>Stores accepted batches and replay state")]
        graphDb[("<b>Graph and registry store</b><br/>Data store · TypeDB<br/>Stores graphs, wikis, accounts, and Changes")]
    end

    smtp["<b>Email relay</b><br/>External system<br/>SMTP2GO in production, MailPit locally"]

    user -->|Opens either app · HTTPS| web
    web -->|Delivers editor bundle · HTTPS| editor
    web -->|Delivers static page · HTTPS| cloud
    editor -->|Signs in and reads workspace data · HTTPS| api
    editor -->|Checks room status and syncs edits · HTTPS / WSS| collab
    collab -->|Commits edits before confirming save · SQLite| journal
    collab -->|Verifies access, loads rooms, submits batches · HTTP| api
    api -->|Reads and writes records · TypeDB driver / TypeBridge| graphDb
    api -->|Sends invites and password resets · SMTP| smtp
```

The SQLite journal belongs to Hocuspocus; it is not a separate running service.
An edit can be durably saved there before the API applies it to TypeDB. The
[Knowledge Cloud](../knowledge-cloud/README.md) does not query the live graph.
The API also calls Hocuspocus over HTTP to read presence and coordinate room maintenance.
