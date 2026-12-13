# Knowledge Cloud

The Knowledge Cloud was a standalone, read-only exploration page of the DEMAND graph at `/cloud.html`. That page, its seed generator and its template are retired; `/cloud.html` now answers `404`.

Every knowledge base has a published site instead, at `https://<public-slug>.kennisbaas.demopreview.nl`. Someone with full access presses **Publish** in the editor to capture a snapshot; readers see only that snapshot, grouped by subset (or by concept type), with full-site search and shareable concept links.

- Specification: [published-site-spec.md](../plans/published-site-spec.md)
- Reader source: [my-react-flow-app/src/published](../my-react-flow-app/src/published)
- Reader tests: [published-site-reader.feature](../my-react-flow-app/tests/component/features/published-site-reader.feature)

[ROADMAP.md](ROADMAP.md) keeps the original design thinking and the [research notes](../docs/research/graph-verkenningsview-onderzoek.md).

Made by Wouter Nordsiek and Robert Holwerda, HAN Knowledge Platform Team, for the DEMAND community, built with AI.
