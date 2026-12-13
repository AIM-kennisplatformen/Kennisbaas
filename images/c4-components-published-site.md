# Published site component diagram

This zooms in on the published site from the [container diagram](c4-containers.md). The server side lives inside the Backend API, not in a service of its own. The reader runs in the visitor's browser, on the same origin as the editor.

```mermaid
C4Component
    title Published site component diagram

    Person(visitor, "Reader", "Opens a published knowledge base, searches it, and follows concept links")
    Person(maker, "Publisher", "Has full access to the knowledge base and presses Publish")
    Container(proxy, "Reverse proxy", "Caddy", "Terminates TLS for the one host, kennisbaas.demopreview.nl, and forwards everything to the web server")
    Container(webHost, "Frontend web server", "Nginx or Vite", "Routes paths on the origin: serves the editor, the reader bundle and its asset manifest, and forwards published paths to the backend under /published")
    Container(editor, "Graph and wiki editor", "React", "Shows the Publish control and sends the capture barrier")
    Container(collab, "Collaboration server", "Hocuspocus", "Fixes the capture point and holds projection until the backend has read")
    ContainerDb(registry, "Registry database", "TypeDB", "Holds public addresses, publication state, snapshots, and their records")

    Container_Boundary(backend, "Backend API") {
        Component(routes, "Published-site routes", "FastAPI router", "Mounted under /published; picks the site only from the slug in the path and adds the security headers and strict CSP")
        Component(pages, "HTML pages", "Python", "Renders the homepage, concept pages, Under construction, errors, per-site sitemap, root sitemap index, and robots.txt")
        Component(reads, "JSON reads", "Python", "Serves overview, bounded group pages, concepts with neighbours, and search")
        Component(index, "Snapshot index and cache", "In-memory", "Orders concepts, counts group links, and searches the whole snapshot")
        Component(assets, "Asset tags", "Python", "Reads the Vite manifest and writes the reader script and style tags")
        Component(publication, "Publication service", "Python", "Resolves addresses, checks full access, tracks attempts, stages and activates snapshots, and takes sites down")
        Component(capture, "Capture and snapshot builder", "Python", "Reads one graph snapshot at the agreed checkpoint and builds the manifest, records, and sanitized wiki HTML")
        Component(access, "Editor access check", "Python", "Answers whether the signed-in account can open the knowledge base or concept in the editor, and returns the editor path")
        Component(directory, "Published-site directory", "Python", "Lists published sites for the root page when nobody is signed in")
    }

    Container_Boundary(browser, "Visitor's browser") {
        Component(reader, "Reader app", "React", "Shows groups, the graph, the article panel, and full-site search; reads same-origin JSON only")
        Component(accessClient, "Open in editor check", "JavaScript", "Reads the stored session token and asks the editor API whether to show Open in editor")
    }

    Rel(visitor, proxy, "Opens https://kennisbaas.demopreview.nl/slug", "HTTPS")
    Rel(proxy, webHost, "Forwards the host", "HTTP")
    Rel(webHost, routes, "Forwards /slug, /slug/concepts/*, /slug/api/*, sitemaps, and robots.txt with a /published prefix", "HTTP")
    Rel(routes, pages, "Routes the homepage, concept pages, sitemaps, and robots.txt")
    Rel(routes, reads, "Routes /slug/api/*")
    Rel(routes, directory, "Routes the anonymous site list")
    Rel(directory, publication, "Lists sites that have an active snapshot")
    Rel(pages, publication, "Resolves the site and the active snapshot")
    Rel(reads, publication, "Confirms the snapshot is active before each read")
    Rel(pages, index, "Reads concepts and neighbours")
    Rel(reads, index, "Reads groups, concepts, and search results")
    Rel(publication, registry, "Reads address, pointer, and snapshot records", "TypeDB driver")
    Rel(pages, assets, "Adds the reader script and style tags")
    Rel(assets, webHost, "Reads /.vite/manifest.json", "HTTP")
    Rel(webHost, reader, "Delivers the reader bundle", "HTTPS")
    Rel(pages, reader, "Embeds the config and the readable fallback", "HTML")
    Rel(reader, reads, "Reads overview, groups, concepts, and search", "Same-origin HTTPS")
    Rel(reader, accessClient, "Asks for the Open in editor decision")
    Rel(accessClient, access, "Sends the stored token and the concept to the editor API", "HTTPS")
    Rel(access, publication, "Resolves the public slug to the knowledge base")

    Rel(maker, editor, "Presses Publish or Take down")
    Rel(editor, publication, "Reserves an attempt or takes the site down", "HTTPS")
    Rel(editor, collab, "Sends the publish-capture barrier", "WSS")
    Rel(collab, capture, "Calls the capture route with the checkpoint", "HTTP")
    Rel(capture, publication, "Stages the snapshot, then activates it if the attempt is still current")
```

A visitor reaches the web server through the reverse proxy on the same host as the editor. The web server forwards a path to the backend only when its first segment is a valid public slug that no editor route uses, and it adds the `/published` prefix. The routes select the site only from that slug. No header or query parameter can pick another site. Every request resolves the address and checks that the snapshot is still active before it reads anything, so a taken-down site stops answering at once. Responses carry `Cache-Control: no-store`. Because the pages share the editor's origin, each response also sends a strict `Content-Security-Policy`, `X-Frame-Options: DENY`, and `nosniff`; the HTML has no inline script.

The reader app and its asset manifest come from the web server, and the reader calls only `/<public-slug>/api/*` on its own origin. Open in editor is a direct call: if the browser holds a session token, the reader sends it to the editor API and shows the link only when the API says the account can open the knowledge base. Publishing runs the other way: the editor reserves an attempt, sends the barrier through Hocuspocus, and the backend builds the snapshot from one read at the agreed checkpoint. The snapshot becomes public only when activation finds the same attempt, generation, metadata version, and full-access check still in place.
