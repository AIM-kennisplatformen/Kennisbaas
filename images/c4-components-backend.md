# Kennisbaas backend component diagram

This zooms in on the Backend API from the [container diagram](c4-containers.md). The boundary is one FastAPI application; the components inside it are not separately deployed services.

```mermaid
C4Component
    title Kennisbaas backend component diagram

    Container(webClients, "Web clients", "Browser", "The graph and wiki editor and clients of published knowledge bases")
    Container(hocuspocus, "Collaboration server", "Node.js, Hocuspocus, Yjs", "Syncs live rooms and owns the SQLite edit journal")

    Container_Boundary(backend, "Backend API") {
        Component(accountApi, "Account and team API", "FastAPI routers", "Sign-in, token verification, admin, teams, and invitations")
        Component(workspaceApi, "Knowledge base and schema API", "FastAPI routers", "Lists and manages workspaces, schema metadata, and domain subsets")
        Component(graphApi, "Graph, wiki, and Changes API", "FastAPI routers", "Serves account and public reads plus internal room startup and delta endpoints")

        Component(access, "Authentication and access checks", "FastAPI dependencies, JWT", "Checks account and admin identity and authenticates service requests")
        Component(registry, "Account and team registry", "Python services", "Manages users, credentials, teams, memberships, and invitations")
        Component(workspaces, "Knowledge base lifecycle", "Python services", "Resolves workspace access, provisions databases, and manages domain subsets")
        Component(graph, "Graph service", "Python, TypeBridge", "Reads graph and wiki snapshots and applies ordered deltas with an applied checkpoint")
        Component(changes, "Changes service", "Python, TypeBridge", "Projects graph and wiki activity and serves the retained feed")
        Component(retention, "Changes retention worker", "Python background worker", "Expires old activity and prunes supporting records")
        Component(collaborationControl, "Collaboration control clients", "Python HTTP clients", "Read live presence and coordinate room maintenance and retention barriers")
        Component(persistence, "TypeDB access and schema provisioning", "TypeDB driver, TypeBridge", "Opens databases and runs schema migrations")
        Component(email, "Email delivery", "Python email service", "Sends invitations and password resets")
    }

    ContainerDb(typedb, "Graph and registry store", "TypeDB", "Stores registry data, graphs, wikis, projection checkpoints, and retained Changes")
    System_Ext(relay, "Email relay", "SMTP2GO in production, MailPit locally")

    Rel(webClients, accountApi, "Signs in and manages accounts or teams", "HTTPS / JSON")
    Rel(webClients, workspaceApi, "Lists workspaces and reads schema metadata", "HTTPS / JSON")
    Rel(webClients, graphApi, "Reads graphs, wikis, and Changes", "HTTPS / JSON")
    Rel(hocuspocus, accountApi, "Verifies room access", "HTTP / JSON")
    Rel(hocuspocus, workspaceApi, "Loads the graph schema", "HTTP / JSON")
    Rel(hocuspocus, graphApi, "Checks startup, loads snapshots, and submits journal batches", "HTTP / JSON")

    Rel(accountApi, access, "Checks identity and issues or verifies tokens")
    Rel(workspaceApi, access, "Checks account, admin, or service credentials")
    Rel(graphApi, access, "Checks credentials for protected reads and writes")
    Rel(accountApi, registry, "Manages accounts, memberships, and invitations")
    Rel(accountApi, workspaces, "Resolves knowledge base access for room tokens")
    Rel(accountApi, collaborationControl, "Reads connected editors for the admin overview")
    Rel(accountApi, email, "Requests invites and password resets")
    Rel(access, registry, "Looks up the account behind a user token")
    Rel(workspaceApi, workspaces, "Manages workspace lifecycle and schema metadata")
    Rel(graphApi, workspaces, "Resolves a workspace and checks graph access")
    Rel(graphApi, graph, "Reads graph and wiki data and applies incoming deltas")
    Rel(graphApi, changes, "Reads entries, filters, and unseen activity summaries")
    Rel(graph, changes, "Projects activity in the same write transaction as content and the checkpoint")
    Rel(retention, changes, "Expires entries and prunes supporting records")
    Rel(retention, collaborationControl, "Requests a fixed journal barrier before pruning supporting records")
    Rel(workspaces, collaborationControl, "Acquires maintenance ownership before destructive or schema-changing operations")
    Rel(collaborationControl, hocuspocus, "Calls presence, maintenance, and retention endpoints", "HTTP / JSON")

    Rel(registry, persistence, "Opens and provisions the registry database")
    Rel(workspaces, persistence, "Opens workspace databases and applies schemas")
    Rel(graphApi, persistence, "Opens per-workspace database connections")
    Rel(retention, persistence, "Opens databases for scheduled cleanup")
    Rel(persistence, typedb, "Opens connections, runs transactions, and provisions schemas", "TypeDB driver / TypeBridge")
    Rel(email, relay, "Delivers outbound mail", "SMTP")
```
