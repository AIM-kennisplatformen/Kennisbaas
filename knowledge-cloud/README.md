# DEMAND Knowledge Cloud

Read-only exploration view of the DEMAND knowledge graph, served next to the graph and wiki editor at `/cloud.html`.

- **Source**: `cloud.template.html` (one HTML file: markup, styles, code; the data placeholder `__DATA__` is filled at build time).
- **Build**: `python3 knowledge-cloud/build.py` from the repo root. Reads `knowledge-graph/demand-seed-data.json`, writes `my-react-flow-app/public/cloud.html`. Commit both.
- **Test**: `node knowledge-cloud/e2e.mjs` from the repo root (uses the Playwright install of `my-react-flow-app`). Runs a browser smoke test of modes, views, search, neighbourhood, selection, pins, navigation, panels, export, help and theme.
- **Rule**: whenever behaviour, controls or shortcuts change, update the Help dialog (`id="help"`) in the same edit, and add or update a user story in `user-stories/` (033–036 cover the cloud).
- **Plan**: `plans/knowledge-cloud-roadmap.md`. **Research**: `docs/research/graph-verkenningsview-onderzoek.md`.

Made by Wouter Nordsiek and Robert Holwerda, HAN Knowledge Platform Team, for the DEMAND community, built with AI.
