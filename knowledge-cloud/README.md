# DEMAND Knowledge Cloud

Read-only exploration view of the DEMAND knowledge graph, served next to the graph and wiki editor at `/cloud.html`.

The [template](cloud.template.html) holds the markup, styles, and code. The
build fills `__DATA__` from the [DEMAND seed JSON](../knowledge-graph/demand-seed-data.json).

## Build

Run from the repository root with Python 3:

```bash
python3 knowledge-cloud/build.py
```

Commit the changed source and the regenerated [cloud.html](../my-react-flow-app/public/cloud.html)
together.

## Browser smoke test

Install the [frontend's host prerequisites](../my-react-flow-app/README.md#local-development),
then run from the repository root:

```bash
(cd my-react-flow-app && npm ci && npx playwright install chromium)
node knowledge-cloud/e2e.mjs
```

The script opens `public/cloud.html` directly. You don't need Vite, Docker, or
the backend. Chromium needs network access to fetch D3 from the CDN. See the
[Playwright browser guide](https://playwright.dev/docs/browsers) for OS dependencies.

## When changing the Cloud

Whenever behaviour, controls, or shortcuts change, update the Help dialog
(`id="help"`) in the template and add or update a [user story](../user-stories/).
Stories 033–036 cover the Cloud.

See the [roadmap](ROADMAP.md) and [research notes](../docs/research/graph-verkenningsview-onderzoek.md).

Made by Wouter Nordsiek and Robert Holwerda, HAN Knowledge Platform Team, for the DEMAND community, built with AI.
