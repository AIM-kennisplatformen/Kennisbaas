# DEMAND Knowledge Cloud component diagram

This zooms in on the DEMAND Knowledge Cloud from the [container diagram](c4-containers.md). The components are logical parts of one [HTML template](../knowledge-cloud/cloud.template.html), not separate modules or services.

```mermaid
C4Component
    title DEMAND Knowledge Cloud component diagram

    Person(visitor, "Knowledge Cloud visitor", "Explores DEMAND problems, solutions, and their relations")
    Container(webHost, "Static web server", "Nginx or Vite", "Serves the generated Cloud page at /cloud.html")
    System_Ext(cdn, "cdnjs", "Serves D3 and html2canvas")

    Container_Boundary(cloud, "DEMAND Knowledge Cloud") {
        Component(shell, "Page shell and startup", "HTML, CSS, JavaScript", "Mounts the canvases, toolbar, and panels and opens the community overview")
        Component(data, "Bundled graph and indexes", "Inline JSON, JavaScript maps", "Holds domains, nuggets, relations, and wiki text with ID, title, and adjacency lookups")
        Component(state, "Exploration state", "In-memory JavaScript", "Tracks focus, selection, open domains, filters, pins, and the navigation trail")
        Component(projection, "Visible graph builder", "JavaScript", "Collapses domains into aggregate nodes and links or builds a neighbourhood to the chosen depth")
        Component(layout, "Layout and viewport", "D3 force simulation and zoom", "Positions nodes, applies pins, and fits the current graph to the viewport")
        Component(renderer, "Graph renderer", "Canvas 2D", "Draws the graph, background, labels, and focus or selection highlights")

        Component(input, "Graph input", "Browser events, D3 drag", "Handles pointer and keyboard actions, hit tests, marquee selection, and dragging")
        Component(navigation, "View and focus controls", "JavaScript, DOM", "Switches between overview, domain, and nugget views and manages back and forward navigation")
        Component(search, "Search", "JavaScript, DOM", "Ranks matches in the bundled graph and opens domain or nugget results")
        Component(panels, "Reading panels and legend", "JavaScript, DOM", "Show wiki text, related nuggets, domain counts, and multi-selection summaries")
        Component(preferences, "Display preferences", "Browser localStorage", "Remembers theme, background, and selected panel settings")
        Component(help, "Help and onboarding", "HTML dialog, JavaScript, localStorage", "Shows the guide and remembers onboarding hint progress")
        Component(imageExport, "Image export", "Canvas 2D, html2canvas, browser APIs", "Creates PNG previews, downloads, and clipboard images")
    }

    Rel(visitor, shell, "Opens and explores the Cloud", "Browser UI")
    Rel(webHost, shell, "Delivers the standalone page and its embedded data", "HTTPS")
    Rel(shell, cdn, "Loads D3 at startup", "HTTPS")
    Rel(shell, preferences, "Restores display and panel settings")
    Rel(shell, navigation, "Opens the community overview on startup")
    Rel(shell, help, "Opens help and starts onboarding hints")
    Rel(shell, imageExport, "Opens the image export controls")

    Rel(projection, data, "Reads domain membership and relation adjacency")
    Rel(projection, state, "Reads domain visibility, scope, and focus")
    Rel(projection, layout, "Supplies visible nodes and links")
    Rel(layout, state, "Reads layout settings and pinned positions")
    Rel(layout, renderer, "Redraws on simulation and viewport changes")
    Rel(renderer, projection, "Draws currently visible nodes and relations")
    Rel(renderer, state, "Reads display and highlight state")
    Rel(preferences, state, "Restores theme and background options")

    Rel(input, renderer, "Uses drawn labels and graph geometry for hit testing")
    Rel(input, state, "Updates selection and pin positions")
    Rel(input, navigation, "Opens a clicked domain or nugget")
    Rel(navigation, state, "Changes focus, scope, open domains, and navigation trail")
    Rel(navigation, projection, "Rebuilds the visible graph when the view changes")
    Rel(navigation, layout, "Fits the active view or focused neighbourhood")
    Rel(navigation, panels, "Refreshes details and domain counts")
    Rel(search, data, "Searches nugget text, codes, and domain names locally")
    Rel(search, state, "Records the active query and matches")
    Rel(search, navigation, "Opens a selected domain or focuses a nugget and its relations")
    Rel(panels, data, "Reads wiki text and resolves linked nuggets and relations")
    Rel(panels, state, "Reads focus, visibility, and selection")
    Rel(panels, navigation, "Follows nugget links and domain controls")
    Rel(help, navigation, "Resets to the overview when restarting the tour")
    Rel(imageExport, renderer, "Captures the rendered graph")
    Rel(imageExport, panels, "Includes visible panels in wider captures")
    Rel(imageExport, cdn, "Loads html2canvas on demand for DOM captures", "HTTPS")
```

At build time, [`build.py`](../knowledge-cloud/build.py) embeds the [DEMAND seed data](../knowledge-graph/demand-seed-data.json) in `cloud.html`. The browser reads that snapshot. It does not call the Backend API, Hocuspocus, or TypeDB.
