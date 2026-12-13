# Knowledgebase import and export

YAML v1 moves canvas selections into an existing knowledgebase. It is a content transfer format, not a database backup, a schema installer, or a sync protocol. See [OKF interoperability](../docs/research/okf-interoperability.md) for a proposed Markdown exchange format.

The [`.kb.yaml` design](kb-yaml.md) supersedes these native export envelopes and owns the HTTP interface (`/registry/knowledgebases`, [`kb_transfer.py`](../backend/app/routers/kb_transfer.py)). The `kennisbaas.graph` v1 envelope below is no longer written, but the canvas still reads existing files as data-only. Its record, wiki-link and rename conventions are the `graph` section of a `.kb.yaml` file.

## What travels

- **Fragment:** an explicit, nonempty selection of concepts, their wikis, and every arrow with both endpoints in that selection. A team can select all concepts in its view, but that remains a fragment, not a whole-knowledgebase export. Don't pull in neighbours or emit boundary arrows with missing endpoints.
- **Excluded:** accounts, team and domain assignments, publication state, database and room identities, timestamps, Changes history, clipboard cut state, raw Yjs state, and derived `has_wiki`. The destination's [graph catalogue](../backend/app/models/schemas.py) validates the concept and arrow type names and their values. A legacy fragment carries no schema; a `.kb.yaml` carries the full pinned schema as reference, which a canvas import never installs or compares. Use [the backup tooling](../backend/app/backup/) for recovery of a deployment.

## YAML v1

```yaml
format: kennisbaas.graph
version: 1
scope: fragment
concepts:
  - id: miles-davis
    type: musician
    label: Miles Davis
    position: { x: 100, y: 160 }
    attributes:
      birth_year: 1926
    wiki: |-
      Davis played the [trumpet](#concept-trumpet).
  - id: trumpet
    type: instrument
    label: Trumpet
    position: { x: 460, y: 160 }
    attributes:
      instrument_category: brass
arrows:
  - id: miles-plays-trumpet
    type: generic_arrow
    source: miles-davis
    target: trumpet
    label_forward: plays
    label_backward: played by
    flipped_direction: false
```

| Field | Contract |
| --- | --- |
| `format`, `version`, `scope` | Required. `format` is `kennisbaas.graph`, `version` is the integer `1`, and `scope` is `fragment`. No schema field. |
| `concepts`, `arrows` | Required lists. The concept list must not be empty. IDs must be unique within each list and match `[a-z0-9][a-z0-9_-]{0,127}`. IDs are file-local keys and never identify import destinations. |
| Concept | Requires `id`, `type`, and `label`; an empty label can represent unfinished work. Optional `description` defaults to the empty string; `attributes` to `{}`; `wiki` to no wiki. `position`, if present, has finite numeric `x` and `y`. `unplaced` defaults to whether `position` is absent. A placed concept needs a position; an unplaced concept may retain coordinates. |
| Arrow | Requires `id`, `type`, `source`, `target`. `label_forward`, `label_backward` and `description` default to empty strings, `flipped_direction` to `false`, and `attributes` to `{}`. `source` and `target` are concept IDs in the file. Keep stored endpoint order, both labels and the flip flag as separate values. Reject self-arrows and more than one arrow per unordered pair, matching the [canvas and clipboard model](../my-react-flow-app/src/clipboard/graphClipboardFormat.js#L542). |
| `attributes` | A mapping of catalogue API field names to values. No coercion. Use strings, booleans, finite numbers, safe integers for integer fields, and quoted ISO date-time strings for datetime fields. Use a sequence only for a multivalued field; its elements have the declared scalar type. Omission means no value. Use `[]` for an empty multivalued field. No `null`, nested maps or unknown fields. |

Read exactly one UTF-8 [YAML 1.2 Core](https://yaml.org/spec/1.2.2/#103-core-schema) document with string mapping keys. Reject duplicate keys, aliases, anchors, merge keys, explicit tags, unknown fields and unknown versions. Quote strings that would otherwise parse as a different type. Markdown is written as a literal block where possible. The importer checks types, attribute values and graph topology before writing.

### Wiki links are not arrows

`wiki` holds editor-supported Markdown. A Markdown link with a destination of exactly `#concept-<id>` denotes a link to a concept in this file and never creates an arrow. `#concept-` is reserved; a missing ID is a validation error. Convert links with the Markdown/editor parser so code spans and examples are not rewritten. Other links use the editor's supported external schemes; no relative file links or imported HTML are interpreted. Native import reports unsupported constructs instead of claiming a lossless import. Round trips preserve supported content, not Markdown bytes or line wrapping.

The live editor can bind a wiki link to a concept UUID, but [stored Markdown](../hocuspocus-server/src/lexical/wiki-link-transformer.js#L13) contains `[[target]]` or `[[display|target]]`. Export only links that can be resolved to included concepts. When a link points outside the selection, is broken, or cannot be resolved unambiguously, retain only its visible text. Existing prose is not scrubbed; review it before sharing.

Import allocates every concept and arrow a new UUID. It previews clipboard-style ` (copy)` / ` (copy 2)` renames on collisions. Internal links follow the imported copies, using their final titles so they still work after a room reload. Custom display text stays unchanged. The preview refuses internal links whose target title cannot be saved unambiguously.

## Import and export behaviour

| Operation | Behaviour |
| --- | --- |
| Export fragment | Right-click a selected concept to export the selection, or an unselected concept to export it alone. The file captures the current editor snapshot and follows the [active team's visibility rule](../my-react-flow-app/src/utils/graphProjection.js#L14). A concept's domain tags are limited to the team's assigned values. |
| Import fragment | Right-click empty space in the destination knowledgebase and choose **Import YAML here**; the picker accepts `.kb.yaml`, and legacy `.yaml` and `.yml`. The browser uploads the original file to `POST /registry/knowledgebases/{kb_id}/import-previews?team_id=…`; the server parses and validates it, and the browser never parses YAML itself. Preview counts and title changes, then confirm. Confirmation rechecks the preview (`…/recheck`) and replans against the live document. Copies land around that point with their spacing preserved. A tag outside the team's assigned values blocks import. No catalogue changes, grants, vocabulary changes or replacement of existing records. |

The destination need not have the same named schema as the source. It must support every type and attribute represented in the file. Reimporting the same file adds another copy rather than merging by title or editing existing records.

**Preview, then commit.** Parse and validate everything before offering import. Recheck the destination, title mapping, schema, subset and capacity on confirmation. If projected titles have changed, show the new preview before writing. Parsing a file does not execute code, load schema definitions, or fetch URLs.

**Use the collaboration write path.** Prepare wiki conversion before mutating the live document; Yjs transactions do not roll back. A successful import is one normal graph-and-wiki edit using the guarded fragment insertion path. The editor's [normal save status](../docs/adr/0001-journal-first-collaboration-persistence.md#decision) distinguishes a local edit from durable acceptance and database projection.

## Schema export

**Export schema as YAML** in the blank canvas menu downloads `<slug>-schema.kb.yaml`: a `kennisbaas.kb` file with only the `schema` section, the pinned source, the resolved catalogue and the complete subset vocabulary. It never carries graph content or wiki articles, and the server allows it to any authorized member even while editing is paused. The earlier `kennisbaas.schema` reference file is no longer written; importing one gives a specific error that asks for a new export. See [`.kb.yaml` schema](kb-yaml.md#schema-is-both-readable-and-provisionable).

The [custom schema template proposal](custom-schema-templates.md) defines the restricted template that a `.kb.yaml` file nests as `schema.source.template` to create a new knowledgebase.

## Implementation and acceptance

Provisioning a new knowledgebase from a file, whole-knowledgebase export and schema transfer are specified in [`.kb.yaml`](kb-yaml.md); the graph record format above is their shared `graph` section.

Use one format-neutral graph transfer model and planner. Native YAML and OKF adapters translate into and out of that model; neither gets its own authorisation rules or graph write path. Reuse the clipboard's record construction and link/name logic where the contracts agree. Do not reuse clipboard behaviour that drops invalid arrows or chooses fallback types without explicit approval.

Ship native YAML first for transfer between knowledgebases. Then add standard OKF v0.3 export and previewed import for document exchange. Plain OKF import maps known types to the chosen destination schema and offers an explicit mapping to another type or an untyped concept for unknown ones. Resolved links between imported documents become wiki links, not arrows. Report fields, Markdown features and assets that the editor cannot preserve; an import is a conversion, not an in-place edit of the source bundle. Add the versioned Kennisbaas OKF profile only if typed arrows and layout also need to survive an OKF bundle round trip. Validate any Google Knowledge Catalog integration separately.

Prove native round trips at the parser/planner layer, comparing graph topology, types and attribute values, stored arrow orientation, positions, and wiki link destinations modulo new IDs and any previewed renames. Cover ambiguous titles, an excluded neighbour, wrong types, invalid arrows, and a graph at capacity. Prove permissions, subset filtering, stale previews, and no partial writes at the owning API/collaboration layer. One cross-service scenario ([`e2e/features/kb-yaml-transfer.feature`](../my-react-flow-app/e2e/features/kb-yaml-transfer.feature)) creates a knowledgebase from an exported file, imports a fragment into a live room, observes both from another client, and confirms they survive a reload and that one undo removes the import. The [frontend test rules](../my-react-flow-app/CLAUDE.md#mandatory-test-first-at-the-lowest-proving-layer) govern which runner owns each case.
