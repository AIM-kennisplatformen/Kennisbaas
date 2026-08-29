# DEMAND v2.2 simplified conversion

This records the mapping from `DEMAND_KG_v2.2_COMMENTED.yaml` to `DEMAND_KG_v2.2_SIMPLIFIED.tql`.

## Mapping

| YAML+ source | Simplified TypeQL |
| --- | --- |
| node `type: problem` | `Problem` entity |
| node `type: solution` | `Solution` entity |
| node `attributes.name[0]` | `ConceptName` |
| node `attributes.story[0]` | First section of `WikiContent` |
| node `attributes.notes[]` | `## Notes` section in `WikiContent`, when present |
| node `attributes.url-primary[]` and `url-source[]` | Deduplicated, titled Markdown links in the `## References` section |
| node `attributes.domain[]` | `Domains`, joined with `, ` |
| solution `attributes.solution-kind[]` | `SolutionKinds`, joined with `, ` |
| every YAML edge type | One `Link` relation |
| edge `origin` | `Source` role player |
| edge `destination` | `Target` role player |
| edge `attributes.name[0]` | `LinkLabel` |

The old edge subtype remains derivable from the source and target entity types. It is not stored separately.

## Required-value fallbacks

The simplified schema requires a `LinkLabel`, but 376 source edges have no `name`. Their label is generated as `<source ConceptName> -> <target ConceptName>`.

`ConceptName` is a key, but the source has two separate solutions named `Collibra Business Glossary`. Both concepts and their edges are preserved. Their converted names are:

- `Collibra Business Glossary [DSDX_Collibra]`
- `Collibra Business Glossary [CollibraGlossary]`

No other concept names needed adjustment.

## Source observations

- 475 nodes: 109 problems and 366 solutions.
- 873 edges: 32 problem-to-problem, 497 problem-to-solution, 69 solution-to-problem, and 275 solution-to-solution.
- Every node has exactly one name and one story.
- Seven nodes have multiple domains. Thirteen solutions have multiple solution kinds.
- The source has no node notes and no edge metadata other than the 497 problem-to-solution labels.

## Regeneration

Run `uv run data-stijn/convert_yaml_to_simplified_typeql.py`. The script declares its PyYAML dependency inline. It validates required attributes, edge endpoints, and whether each legacy edge type agrees with its endpoint types before replacing the output.

Run `uv run data-stijn/convert_yaml_to_seed.py` to generate the application seed at `knowledge-graph/demand-seed-data.json`. This second converter uses the current Hocuspocus seed-loader contract:

- YAML node IDs remain the seed IDs. The loader derives stable UUIDv5 concept IDs from them.
- YAML edge IDs remain the relationship IDs. The loader derives stable UUIDv5 arrow IDs from them.
- `ConceptName`, `WikiContent`, `Domains`, and `SolutionKinds` map to `title`, `wiki_content`, `domain`, and `solution_kind`.
- Source edge names map to `label_forward`. Missing labels remain empty because the actual arrow schema accepts them.
- Reverse labels are inferred from the original endpoint types: problem-to-solution uses `addresses`, solution-to-problem uses `is addressed by`, and same-type links use `is related to`.
- Descriptions remain empty because the source does not provide them.
- All positions start at `(0, 0)`. The frontend's first-load layout places the seeded graph.

Both generators resolve reference page titles during generation and store the title plus its `fetched` or `fallback` provenance in `data-stijn/url-title-cache.json`. They follow redirects, read the first document title from HTML and XHTML responses up to 1 MB, and use a five-second request timeout. Timeout, offline, non-HTML, and missing-title cases fall back to a stable title derived from the URL path. Use `--offline` to regenerate without network access. Use `--refresh-titles` to retry every URL and replace cached titles when the source changes or a fallback becomes reachable. Normal host labels keep the last two domain segments; common multi-label public suffixes such as `co.uk` keep the registrable domain's last three segments.

The app uses source IDs for identity, but its UI also expects every non-empty title to be unique. The seed converter therefore applies the same stable source-ID suffixes used by the simplified TypeQL output when duplicate titles occur.
