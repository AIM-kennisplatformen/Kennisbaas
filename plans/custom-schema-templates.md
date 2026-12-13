# Custom schema templates

A schema template defines the kinds of concepts and fields available in a **new, empty knowledgebase**. An administrator can use it instead of choosing a built-in schema. It does not contain graph records, change an existing knowledgebase, or install a TypeDB schema supplied by the author.

The [`.kb.yaml` design](kb-yaml.md#schema-is-both-readable-and-provisionable) embeds this restricted template as a schema source. Exported `.kb.yaml` files also include the resolved catalogue; the template below remains the authoring contract, not the full export shape.

**Status.** The restricted template is implemented by [`kb_custom_schema.py`](../backend/app/services/kb_custom_schema.py) and creation is part of the `.kb.yaml` HTTP interface ([`kb_transfer.py`](../backend/app/routers/kb_transfer.py), mounted at `/registry/knowledgebases`). A standalone template file is not uploadable: it travels as `schema.source.template` of a `kennisbaas.kb` file, and a standalone `kennisbaas.schema-template` document is refused with a pointer to that nesting. The multi-value editor work has landed, so the dropdown and multi-value rules below describe the shipped editor.

The template and editor must agree in both directions. Every accepted setting must take effect in the editor, and every schema setting the editor honors for custom knowledgebases must be expressible in YAML. A value that the database or schema endpoint can carry is not, on its own, an editor capability. Keep built-in graph invariants and team access grants outside the template.
Coded schema support is the reference for parity, not the read-only catalogue export.

## YAML v1

```yaml
format: kennisbaas.schema-template
version: 1
name: Field research
arrow_type: research_link
concept_types:
  observation:
    display: {color: "#496D89"}
    attributes:
      source_reference: {type: string, label: Source reference}
      observed_count: {type: integer, label: Observed count}
      keywords: {type: string, multiple: true}
      review_status: {type: string, options: [draft, reviewed]}
      verified: {type: boolean}
    form_attributes: [source_reference, observed_count, keywords, review_status, verified]
    subtitle_attributes: [observed_count, review_status]
    needed_to_finish: [source_reference]
    wiki_template: |
      ## What was observed?

      ## Evidence
  survey_site:
    attributes:
      source_reference: {type: string}
      elevation_m: {type: double, label: Elevation (m)}
```

| Key | Meaning |
| --- | --- |
| `format`, `version` | Required. Exactly `kennisbaas.schema-template` and the integer `1`. |
| `name` | Required display name for the template. The admin supplies the new knowledgebase's name separately; neither name is a database or schema ID. |
| `concept_types` | Required map with at least one entry. Its keys are stable type identifiers used in graph data and fragments. Use `{}` as the definition of a type with no custom fields or metadata. |
| `display.color` | Optional six-digit hex accent color used by the editor. Without it, use the normal fallback. |
| `attributes` | Optional map keyed by field identifier. A field takes one value or is absent unless `multiple: true`. Its `type` is required and must be `string`, `integer`, `double`, or `boolean`. Integers must fit the JavaScript safe-integer range; doubles must be finite and compatible with the graph fragment codec. |
| `attributes.<id>.label` | Optional field label. Otherwise the editor derives it from the identifier. A field label never changes the stored identifier. |
| `attributes.<id>.multiple` | Optional boolean, default `false`. When `true`, use the editor's multi-value field control. Values have the declared scalar type. Storage keeps distinct values and does not guarantee their order. Clearing all values leaves no values. |
| `attributes.<id>.options` | Optional ordered dropdown choices for a string field, single-valued or `multiple: true`. They are editor options, not a TypeDB enum: a single-valued field shows a dropdown, a multi-value field offers the unused options and still accepts a typed value. Other scalar types cannot have options. At most 64 choices; choices are trimmed, nonblank, single-line, at most 120 characters, and unique under case folding. The subset field uses the domain tag control and takes no options. |
| `form_attributes` | Optional ordered list of custom fields for the detail panel. Omit it to show all custom fields in identifier order, except the subset field, which has its own control. |
| `subtitle_attributes` | Optional ordered list of custom fields to show on the concept card. Omit it for no subtitle. |
| `needed_to_finish` | Optional list of editable custom fields on this type, including its subset field if present. A missing value or empty collection keeps a concept unfinished without preventing save. `false` and `0` count as present. |
| `wiki_template` | Optional Markdown starter for a concept's wiki page when it has no content. It follows the existing editor's Markdown rules. It is not a wiki page, has no interpolation, and fetches nothing on import. |
| `arrow_type` | Optional identifier for the one arrow type used when drawing an arrow. Defaults to `generic_arrow`. Its roles and fields are fixed. |
| `graph_subset` | Optional map with `field`, the identifier of an existing multi-valued string field, and `values`, the initial list of domain labels. Provision the vocabulary in the new knowledgebase. Team assignments stay in the existing admin flow. |

Map order has no meaning. Show custom concept types in identifier order by default. Keep the existing shared concept fields and untyped concept, and derive concept-type names from their identifiers. The arrow type uses the same fixed `source` and `target` roles and fields as [`generic_arrow`](../backend/app/typebridge/schema/graph/generic-arrow/generic_arrow.yaml). The normal title, wiki, canvas and arrow controls still work. Authors cannot override those shared definitions.

The editor uses [per-type accent colors](../my-react-flow-app/src/components/CustomNode.jsx#L354), but does not render custom type icons or honor a custom type background. Both are excluded, as is a concept-type `label`: the [type picker](../my-react-flow-app/src/components/TypeSelectorMenu.jsx#L169) formats the identifier. The [editor draws exactly one schema-defined arrow type](../my-react-flow-app/src/store/schemaAtom.js#L174); it has no picker for multiple types, no custom roles, and no general editor for custom arrow attributes.

Do not expose database-only constraints, inheritance between custom types, defaults, keys, raw TypeQL, storage-required custom fields, or date fields without a complete editor workflow. For example, making a custom field storage-required can [block switching a concept to that type](../my-react-flow-app/src/yjs/graphRecords.js#L237) before the user can fill it in. Use `needed_to_finish` instead.

Format v1 matches the merged multi-value editor: `string`, `integer`, `double` and `boolean` fields, each single-valued or `multiple: true`, and string fields with static options in either cardinality. Do not accept a combination that is merely representable in storage or fragments. The dedicated domain tag control supports the subset field independently of the general multi-value form.

## Validation

The [JSON Schema for v1](custom-schema-templates.schema.json) validates the parsed document. It checks allowed keys, value types, identifiers, per-list and per-map limits, and that dropdowns are single-valued string fields. A document that passes JSON Schema is not necessarily safe to provision.

The importer must check YAML syntax and source limits before validating the parsed value, including duplicate keys and whether `version` was parsed as a YAML integer. It must also check references between settings, reserved names, shared field types, the total number of field declarations, UTF-8 byte limits for wiki templates, normalized subset label uniqueness, and which multi-value controls the editor actually supports.

- Accept one UTF-8 [YAML 1.2 Core](https://yaml.org/spec/1.2.2/#103-core-schema) document. Require string map keys and reject duplicate keys, aliases, anchors, merge keys, explicit tags and directives. Reject unknown keys, explicit nulls, and type mismatches rather than coercing values. Quote labels such as `"true"` if they would otherwise parse as a different type.
- Type and field identifiers match `[a-z][a-z0-9_]{0,47}`. Reject collisions with shared or internal schema labels, every TypeQL reserved word (`count`, `sum`, `min`, `max` and so on, so a field cannot be called `count`; use a name such as `observed_count`), API fields and aliases such as `label` and `duration`, the `activity_` prefix, and invalid or colliding generated Python names. The same custom field may appear on several concept types only if its scalar type agrees. [TypeDB](https://typedb.com/docs/typeql-reference/schema/define/) defines an attribute type once per database; labels and completion rules can still differ by owner.
- Require distinct, declared references in the form, subtitle and completion lists. A completion field must have a form control or the dedicated subset control; a subset field cannot also appear in `form_attributes` or have static `options`. Validate the subset field on every type that owns it. A type may omit the field, as with the built-in untyped concept. When supplied, dropdown choices and initial subset values must have 1–64 nonblank, single-line labels of at most 120 characters. Reject duplicate choices and duplicate subset labels under the existing trim and case-fold rules.
- Cap files at 128 KiB and nesting at 16 levels. Allow 1–32 concept types, up to 32 custom fields per type and at most 256 field declarations in total, counting repeated uses. Display names and labels must be nonblank, single-line strings of at most 120 characters. Wiki templates must be nonblank and at most 16 KiB each.
- Return the failing YAML path, line and column when available, and what to change. For example, `concept_types.survey_site.attributes.source_reference.type: expected string because observation already declares source_reference as string`. Never silently discard unsupported entries.

## Creating the knowledgebase

1. In the admin create flow, choose **From `.kb.yaml`**, select a file whose `schema.source.kind` is `template`, and preview it. The server validates the template, compiles it without allocating a database, and previews the types, field controls, completion rules, arrow type, and any subset vocabulary. Preview creates no database or registry entry. Confirm using the validated definition shown in the preview; the confirmation is bound to that preview's pinned revision, and if the pinned definition is no longer installed the admin must upload the file again.
2. Provision a fresh, private knowledgebase with the normal shared graph and journal schema and the compiled concept and arrow definitions. Initialize its graph stream without demo or imported records. If the template defines a subset, initialize the vocabulary without granting team access. The knowledgebase becomes visible only after provisioning succeeds. A failure leaves no usable or visible partial knowledgebase; cleanup must target only resources allocated for that attempt. Never accept an existing destination as part of this operation.
3. Tie the knowledgebase to an immutable custom schema revision. Persist the normalized template, its digest, the shared schema/compiler revision, and the installed authority artifacts or a deterministic way to recover them. Schema discovery, graph reads and writes, and collaboration must use that same revision after restart or restore. Updating the template file does not update a knowledgebase already created from it; this version has no schema replacement operation.

TypeDB can install definitions in a schema transaction, but DDL alone is insufficient here. The installed TypeBridge 2.2.5 toolchain ([`pyproject.toml`](../backend/pyproject.toml) pins `type-bridge` and `type-bridge-core` together) is the only authority, used the way [MIGRATING.md](../MIGRATING.md) describes for committed workspaces, not through newer upstream flags.

1. **Normalize.** The server validates the parsed template and reduces it to a canonical form. Three identities derive from it and are never author-controlled: `template_digest` (`sha256:` of the normalized template), `platform_revision` (`sha256:` of the compiler revision, the pinned TypeBridge versions, the semantic profile and the shared Split-YAML bytes), and the schema name `custom_<32 hex digits>` of both, which names the workspace, the migration `app-label` and the generated Python module. Two templates that reuse a label with different scalar types therefore never share a package or a journal.
2. **Lower.** Only validated identifiers and fixed tokens are written into a Split-YAML workspace (`typebridge.workspace/v1`, a `typebridge.schema-set/v1` root that combines the shared graph sources, the generic arrow and one `graph/custom` fragment). A field becomes an attribute owned by `sub: concept` entity types with cardinality `0..1`, or `0..` when `multiple`. Author strings never become TypeQL, Python, paths or imports. A custom arrow type is a relation `sub: arrow`.
3. **Build.** In a private staging directory the server runs the offline `type-bridge schema check`, `migration make --name initial`, `schema generate` and `migration plan`, verifies that exactly one fresh-database migration exists, records the file digests, and publishes the directory atomically under `KENNISBAAS_CUSTOM_SCHEMA_ROOT` (default: a temporary directory). The generated package is loaded under its own module name; the shared migration chain and generated models of the built-in schemas are untouched.
4. **Provision.** The creation worker applies the one-migration chain with `migration apply` and checks it with `migration verify` on the allocated database, under the same journal rules as built-ins.
5. **Persist and recover.** The registry stores the canonical template and `platform_revision`, which is enough to rebuild the identical workspace and package after a restart or restore. A stored workspace whose files no longer match its recorded digests is rebuilt rather than trusted. A custom schema is resolvable by name only after the provisioning worker activates it or the registry vouches for a ready knowledgebase. A pinned revision that is not installed fails with `unavailable_revision` and is never replaced by the current one.

## How this fits the other YAML files

- `kennisbaas.schema` is the exported editor catalogue. Reject it in the template importer with a specific explanation. The `.kb.yaml` export now writes both a pinned `schema.source` and the resolved `schema.catalogue`, so the catalogue is no longer a read-only reference alone: to recreate an existing custom schema, use the exported file. A built-in's source is its pinned `name` and `revision`, not a template. The full subset vocabulary travels as `schema.subset_values`, never the active team's choices.
- `kennisbaas.graph` v1 carries records, including selected fragments, and is still importable on a canvas as data only. A current `.kb.yaml` may also carry the graph: create with **Schema and data**, or import its graph later through the canvas preview. Compatibility still depends on type identifiers, field types and cardinalities. A fragment's arrows must match the template's one arrow type.

## Acceptance checks for implementation

Prove the parser accepts the example and rejects wrong versions, unsupported settings, duplicates, reserved names, and shared fields with conflicting types before provisioning starts. Use the same capability cases to check both template acceptance and visible editor behavior. Check colors, field labels, form order and visibility, card subtitles, dropdown choices, completion rules, wiki starters, the configured arrow type, and the optional subset with two teams assigned different values. Reject any accepted template setting the editor would ignore.

Prove an empty knowledgebase can create concepts and save, clear and reload every accepted field form. For general multi-value fields, add, remove and clear values, preserving `0` and `false` for types that support them. Import and export a compatible graph fragment with those fields and the configured arrow type. At the persistence layer, prove isolation between two knowledgebases that give the same identifier different types, consistent discovery and writes after restart and restore, and no visible partial knowledgebase after provisioning fails.
