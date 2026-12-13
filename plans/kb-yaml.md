# Knowledgebase transfer files (`.kb.yaml`)

Use one native file format for **Export selection**, **Export schema**, and **Export whole knowledgebase**. Every export carries the full Kennisbaas graph schema, including types and fields not used by the exported records. A file can contain a schema, graph data, or both. Data-only files are valid import inputs, not an export mode.

This is a portable application format, not a backup. It does not carry TypeDB internals, collaboration history, accounts, teams or grants, publication state, timestamps, or source database and room identities. Clipboard copy/paste, deployment backups, and other interchange formats such as OKF are not native file exports.

**Status.** The backend implements this design; the browser adapters follow it. The HTTP interface is [`kb_transfer.py`](../backend/app/routers/kb_transfer.py), mounted at `/registry/knowledgebases` ahead of the knowledgebase CRUD router so the literal `import-previews` and `import-operations` segments are never read as a `kb_id`. Where this document and the router differ, the router is authoritative; the [Preview and confirmation interface](#preview-and-confirmation-interface) and [Export flows](#export-flows) sections describe it as shipped.

## File contract

```yaml
format: kennisbaas.kb
version: 1
schema:
  source:
    kind: template
    template:
      format: kennisbaas.schema-template
      version: 1
      name: Field research
      concept_types:
        observation:
          attributes:
            sample_count: {type: integer}
graph:
  scope: fragment
  concepts:
    - id: c1
      type: observation
      label: First sample
      position: {x: 120, y: 80}
      attributes: {sample_count: 3}
  arrows: []
```

This example is hand-authored. The exporter adds the resolved `schema.catalogue` and pins the schema revision. Remove `graph` for a schema-only file, or `schema` for a data-only file.

| Key | Contract |
| --- | --- |
| `format`, `version` | Required and exactly `kennisbaas.kb` and the YAML integer `1`. The suffix is a file-picker hint; the contents determine the format. |
| `schema` | Optional unless creating a knowledgebase from the file. Contains `source`, optionally `catalogue` for an authored template, and `subset_values` when overriding or exporting a subset vocabulary. |
| `graph` | Optional. If present, `scope`, `concepts`, and `arrows` are required. `scope` is `fragment` or `full`. A fragment must include at least one concept; a full graph may be empty. Neither scope grants permission to replace data. |

Require at least one of `schema` and `graph`. Use closed mappings throughout and reject unsupported versions and unknown keys. The bundled Draft 2020-12 envelope schema references the restricted template schema and a shared schema for the concept and arrow record shapes ([`kb-yaml.schema.json`](kb-yaml.schema.json), [`kb-graph.schema.json`](kb-graph.schema.json), [`custom-schema-templates.schema.json`](custom-schema-templates.schema.json); the server bundles identical copies). A strict, bounded YAML 1.2 parser runs before JSON Schema: one UTF-8 document with string keys, no duplicate keys, anchors, aliases, merges, explicit tags, or directives. Then the server checks references, semantic types, cardinalities, access rules, and the target editor's capabilities. Issues carry `{code, path, line?, column?, message}`; at most 100 are returned and a `truncated` flag says whether more were found. The whole file is limited to 16 MiB, 32 levels of nesting, one million YAML nodes and 10,000 concepts plus arrows combined; the nested template keeps its own limits (128 KiB, 16 levels). Never truncate exports to fit; tell the user to export smaller selections if the whole graph is too large.

### Schema is both readable and provisionable

`schema.source` selects how to create a database. `schema.catalogue` describes what that source produces. They are not two competing authorities.

| `source.kind` | Required and permitted values | How creation works |
| --- | --- | --- |
| `builtin` | `name` and `revision`. `schema.catalogue` is required. | Resolve the exact server-installed built-in revision. Check the supplied catalogue against its canonical catalogue. An unknown revision or mismatch blocks creation; never silently upgrade or fall back to a template. |
| `template` | `template` conforms to the [restricted template JSON Schema](custom-schema-templates.schema.json). `platform_revision` pins the compiler and shared schema; it may be omitted on hand-authored files, but is required in exports and whenever `catalogue` is supplied. | Compile the normalized template using the [server-owned provisioning design](custom-schema-templates.md#creating-the-knowledgebase). If a catalogue is supplied, check it against the compiled result. Without a pin, resolve the current supported revision at preview and pin it at confirmation. |

A revision is an opaque `sha256:<hex>` identifier of a server-owned, immutable provisioning revision. It is not a signature, a URL, a filesystem path, or a request to install packages. The installed model bindings, migrations, and shared schema must match it. Do not execute uploaded TypeQL, source code, or imports. Preserve the normalized custom template and revision when provisioning so every custom knowledgebase can export a usable `source`. Built-ins can contain shipped features the template language cannot author, such as DEMAND's arrow `code` field. The pinned built-in path preserves them without exposing them as unrestricted template settings.

Build `schema.catalogue` from the backend schema authority, not the [team-specific editor response](../backend/app/routers/schema.py#L30) or the old read-only exporter. The version-1 catalogue contains `base_concept_attributes`, complete `concept_types` and `arrow_types` maps, and `subset_field` when applicable. Retain type IDs and parent IDs, arrow roles, all portable fields with scalar type and required/repeated flags, editor field labels and choices, field and form order, card subtitles, rendered accent color, completion rules, and wiki starters. Preserve a storage requirement separately where it differs from the editor requirement. Do not include ignored presentation metadata. Canonicalize maps, not ordered lists, and compare the normalized structure rather than YAML bytes. The exact storage DDL is reconstructed by the pinned authority, not by the catalogue.

Use the existing catalogue names `extends`, `roles`, `attributes`, `needed_to_finish`, and `wiki_template`. Field descriptors use `type`, `required`, optional `persisted_required` when different, `multiple`, `label`, and static `options`. Add explicit `attribute_order`, `form_attributes`, `subtitle_attributes`, and `display.color` where the editor uses them. In particular, the absence of `form_attributes` and an explicitly empty list are different. The catalogue schema rejects author controls such as icons or raw storage definitions.

When a schema defines subset filtering, exports must also carry `schema.subset_values`, the complete current knowledgebase vocabulary as labels, not just choices assigned to the active team. The current [authenticated schema endpoint already exposes the complete vocabulary alongside assigned values](../backend/app/services/graph_subset.py#L157). No subset record IDs, team assignments, or team IDs travel. A new knowledgebase initializes this vocabulary before inserting graph records. An explicit vocabulary overrides seed values from the immutable schema source; omission on a hand-authored file uses the source defaults. An explicit empty list represents an empty vocabulary, not a request to seed defaults. Reject `subset_values` without a subset field. If access policy later restricts the vocabulary, deny native export to callers who cannot see the full schema rather than exporting a misleading partial one.

Persist that vocabulary initialization is complete even if the list is empty. The current [default initializer](../backend/app/services/graph_subset.py#L227) treats an empty catalogue as uninitialized and would otherwise restore the source defaults on a later read.

### Explicit tags and data, no grants

A file moves data and vocabulary, never access. Tags travel only as explicit values of the subset field on each concept; an untagged concept stays untagged and no file path auto-tags it. Creating a knowledgebase from a file assigns it to no team, and an import into a canvas never changes team assignments or the vocabulary.

- **New knowledgebase, schema and data.** Each tag must be in the resolved vocabulary (the explicit `schema.subset_values`, otherwise the source defaults). An unknown tag is `disallowed_tag` and the preview fails.
- **New knowledgebase, schema only.** The graph is ignored, including tags, and the preview reports how many records are skipped. The vocabulary is still initialized.
- **Existing canvas.** Each tag must be in the active team's assigned values; a tag outside them is `disallowed_tag`. An administrator entering without a team may use the whole vocabulary.
- **Export.** A selection trims tags to the active team's assigned values and warns with `subset_tags_trimmed`; a whole-knowledgebase export keeps every tag and carries the full vocabulary. A full export that would contain a tag outside that vocabulary is refused rather than silently corrected.

### Graph records and links

Use the [existing native fragment record contract](knowledgebase-import-export.md#yaml-v1) for `concepts` and `arrows`, without the old fragment envelope. Keep stored coordinates and unplaced state, both arrow labels, endpoint order and flip state, attribute types and multiplicities, and supported wiki Markdown. Preserve all optional values, including `false` and `0`. IDs are file-local; allocate fresh persistent IDs on import. Do not follow links to pull in more records. Use the existing [file-local wiki references](knowledgebase-import-export.md#wiki-links-are-not-arrows): preserve links to included concepts and emit plain display text for unresolved or excluded targets, with a warning. A reference to a missing file-local ID in an incoming file is an error. For a canvas import, translate positions to the chosen point; for a new knowledgebase, preserve the file coordinates.

## Export flows

| Command | Schema | Graph selection and access |
| --- | --- | --- |
| Export schema | Full schema and vocabulary | No `graph` section. Available to an authorized member even if editing is paused. |
| Export selection | Same full schema and vocabulary | `fragment` with the selected concepts, or just the invoked unselected concept. Apply active-team visibility, trim data tags to assigned values, and include only arrows whose two endpoints survive. |
| Export whole knowledgebase | Same full schema and vocabulary | `full` with every graph and wiki record, including unplaced concepts. Admin only. A complete team view is not a whole knowledgebase. |

Use one authenticated export operation with three scopes. Resolve the real knowledgebase and active team on the server. Use requested concept IDs only as selectors, never as an authority to read records. The UI flushes pending edits and waits for the [collaboration acceptance barrier](../docs/adr/0001-journal-first-collaboration-persistence.md#decision) before a data export from an active editor. Capture one durable graph checkpoint, using the TypeDB snapshot plus the accepted journal tail when TypeDB lags. Read the schema revision, subset vocabulary, and access policy consistently with the capture; abort if identity, epoch, schema, or access changed. Report selected items that no longer exist or are no longer visible without revealing their content. Do not fall back to a stale or unfiltered export if the barrier or authorization check fails. For schema-only export no graph checkpoint is needed.

Pass the editor's acceptance receipt to the snapshot reader and require a checkpoint at or after it in the same stream and epoch. Do not treat the [raw internal TypeDB snapshot](../backend/app/routers/graph_v2.py#L304) as the export when an accepted tail still needs applying.

Export request: `POST /registry/knowledgebases/{kb_id}/exports` with a JSON body `{scope, team_id?, concept_ids?, receipt?}`. `scope` is required: `schema`, `selection` or `full`. `team_id` selects the active team; `full` ignores it. `concept_ids` are selectors for `selection` only. `receipt` is `{kb_id, data_epoch, accepted_sequence, room_generation?}`, the editor's acceptance receipt: mandatory for `selection`, optional for `full` (the admin page sends one only when the knowledgebase is the active editor), never sent for `schema`. A `409` with `RECEIPT_NOT_REACHED` or `CHECKPOINT_MISMATCH` means the saved graph has not caught up or the knowledgebase changed: flush and try again. The body is read only after authentication. The response is an `application/yaml` attachment with `Cache-Control: no-store`; `Content-Disposition` names the file and `X-KB-Export-Warnings` holds a bounded JSON list of `{code, count}` (never titles, IDs or messages); both headers are exposed to the browser. Warning codes include `selection_unavailable`, `subset_tags_trimmed`, `link_excluded`, `link_unresolved`, `link_ambiguous` and `link_url_unsupported`.

The two current [native YAML downloads](../my-react-flow-app/src/hooks/useGraphYamlTransfer.js) and the admin knowledgebase action all use this operation. The server names the files `<slug>-schema.kb.yaml`, `<slug>-selection.kb.yaml` and `<slug>.kb.yaml`. Output is deterministic block-style YAML 1.2 with wiki Markdown as literal blocks; the encoder re-reads what it wrote, so Kennisbaas never emits a file its own importer rejects. In particular, if a full export contains a domain label removed from the vocabulary, report the offending records to the admin rather than silently dropping tags or inventing a vocabulary entry.

## Import flows

| Operation | Schema only | Graph only | Schema + graph |
| --- | --- | --- | --- |
| Create from `.kb.yaml` | Create an empty knowledgebase. | Reject with a message that a schema is required; the ordinary schema picker still works without a file. | Choose explicitly between **Schema only** and **Schema and data**. Default to schema only. |
| Add to an existing knowledgebase | No changes; direct the user to the create flow. | Preview and add copies. | Preview and add copies. The destination schema stays unchanged. |

### Decode and plan

The backend owns native file decoding for both import paths. The browser uploads the original file and never sends its own parsed YAML as proof of validity. Authenticate and authorize before parsing: an admin for creation, or a writer in the selected knowledgebase and team for canvas import. Enforce the byte limit on the file while reading it, not just on the browser's reported size. Parse with the restrictions in the file contract, preserve a path-to-source-location index, and reject duplicate keys before constructing a mapping. Dispatch on the format and version before validating the envelope. Adapt a legacy `kennisbaas.graph` v1 file to a data-only envelope.

Validate the file in this order:

1. **Shape.** Check both sections against the envelope schema even if one section will not be used. Stop on unsupported versions and unknown keys. Apply the nested template limits to the template, not to the full graph.
2. **Destination contract.** For creation, resolve the pinned built-in or compile the restricted template in a server-owned workspace. Compare any supplied catalogue against the result, resolve the vocabulary override, and check that the revision is installable. Do this without allocating a knowledgebase database. For canvas import, read the destination catalogue and the active team's writable values; the embedded schema is reference material and is not compiled or compared to the destination.
3. **Record compatibility.** For any graph being imported, index file-local concept and arrow IDs. Reject missing endpoints, self-arrows, duplicate arrows, unknown types and fields, missing storage-required values, wrong scalar types or cardinalities, and disallowed tags. Match by type and field identifier, never by display label. Do not coerce, drop values, substitute types, or auto-tag an untagged concept. `needed_to_finish` and static dropdown options are editor metadata, not storage constraints. For **Schema only**, skip this step and wiki conversion; graph data will not be used.
4. **Graph plan.** Retain normalized records with file-local IDs and file coordinates, independent of clipboard state. Allocate fresh persistent IDs in the write adapter and resolve titles in file order using the existing [case-insensitive copy naming rules](../my-react-flow-app/src/clipboard/graphPastePlan.js#L32). Resolve wiki links after titles and IDs are known, using the editor's Markdown parser rather than text substitution. Reject a file-local link whose target cannot be represented unambiguously after reload. Prepare and validate the wiki payload before either adapter writes.

For validation failures, return `{code, path, line?, column?, message}` issues, for example `unknown_field` at `/graph/concepts/2/attributes/tempo`. Cap how many issues are returned. Show the failure inline with the file or preview, not as a partial success. Don't log the file, wiki text, bearer tokens or database connection information.

### Preview and confirmation interface

These are the implemented interfaces. Neither preview endpoint changes a knowledgebase. Uploads are the raw file as the request body, not multipart. Access is checked before the first byte is read, reading stops at the first byte beyond 16 MiB, and at most four uploads are held in memory at once. Preview IDs are opaque, unguessable, bound to the authenticated user and operation, and expire 30 minutes after creation; IDs are not credentials. Every response here is `Cache-Control: no-store`.

| Request | Action |
| --- | --- |
| `POST /registry/knowledgebases/import-previews?name=…&mode=…` | Admin only. `name` and `mode` (`schema_only` or `schema_and_data`) are required query parameters; the API has no default mode (a missing one is `422 invalid_mode` or `name_required`), the UI defaults to **Schema only**. Returns `{preview_id, mode, schema_name, schema_revision, catalogue, subset_values, counts, skipped, warnings}`. `counts` are the records that will be created, `skipped` those a schema-only import ignores, `subset_values` is `null` without a subset field. |
| `POST /registry/knowledgebases/import-previews/{id}/confirm` | Admin only. Recheck that the pinned revision is still installed (`409 revision_unavailable` otherwise), then claim the preview for one durable creation job: `202` with `{operation_id, status, status_url}`. Repeating the call returns the same operation. Changing the name, file or mode requires a new preview. |
| `GET /registry/knowledgebases/import-operations/{id}` | Admin only, the originating account. `{operation_id, status}` with `status` one of `queued`, `provisioning`, `ready`, `failed`. `ready` adds the new `knowledgebase`; `failed` adds `failure_code`, `failure_message` and `cleanup_state`. A lost confirmation response is recovered by repeating confirmation or reading this status. |
| `POST /registry/knowledgebases/{kb_id}/import-previews?team_id=…` | A writer in the knowledgebase and team (a team always authorizes through the user's own membership, even for a global admin; an admin enters without `team_id`). Returns `{preview_id, graph, counts, warnings}` where `graph` is the normalized portable graph. A file without a graph is `missing_graph`. The embedded schema is reference only and is never compiled or compared. |
| `POST /registry/knowledgebases/{kb_id}/import-previews/{id}/recheck` | `204` with no body when membership, write access, destination identity, schema revision, data epoch and the team's vocabulary assignments are unchanged. `409` means the destination changed and a fresh preview is needed; `410` expired; `404` unknown. It never writes and issues no collaboration write permit. |

Failures: `413` oversized upload and `422` invalid file or unsupported schema source both carry `detail = {issues, truncated}`; access problems keep the standard string `detail` (`403`, `404`); `410` an expired preview; `409` a changed destination, a lost receipt or an unavailable pinned revision; `503` with `Retry-After` and a fixed message when TypeDB, the collaboration server or the schema toolchain is unavailable. Infrastructure failures are never reported as invalid YAML, and request bodies and file contents are never logged. Unconfirmed plans stay private and are deleted on expiry. A confirmed creation plan is kept durably until the job finishes, then only the operation outcome needed for safe retries remains; an expired or purged ID cannot start another job.

### Create a new knowledgebase

Add **From `.kb.yaml`** next to the built-in schema choice in the [admin page](../my-react-flow-app/src/pages/KnowledgebasesPage.jsx) and [team chooser](../my-react-flow-app/src/components/KnowledgebaseTeamChooser.jsx). Default to **Schema only**; the file must contain a schema, and a data-only file is refused with a pointer to the ordinary schema picker. Never reuse a source name as a slug or ID; use the admin's requested name and the server's allocation rules. The result has no team assignment and no demo data: an administrator enters it, then assigns teams in the knowledgebase panel.

1. The confirmation transaction creates the job, allocates a fresh knowledgebase ID, and reserves a slug. Use the same durable registry for the pending reservation and eventual ready record. Pending jobs must not appear in team lists, public routes, normal graph lookups, or room admission. This differs from [current creation](../backend/app/services/knowledgebase.py#L231), which reserves a normal knowledgebase row before provisioning.
2. A worker claims the job with a lease and an ownership token. A resumed worker must take exclusive ownership of the job's resources; an expired worker cannot publish or clean them up. Record the allocated graph database, migration journal, and schema artifact references. Apply the pinned migrations and register the matching bindings. Initialize the stream and configured vocabulary under exclusive initialization ownership. Do not seed demo data or grant access.
3. In `schema_and_data` mode, assign persistent IDs and final titles once and persist the planned initial batch ID so recovery reuses them. Preserve positions and unplaced state. Convert file-local wiki links through the [headless wiki serializer](../hocuspocus-server/src/lexical/wiki-serializer.js#L142) to the same stored Markdown the live room reads. Apply the concepts, arrows, wiki text, and initial checkpoint in one TypeDB transaction under exclusive initialization ownership, reusing the [delta applicator's batch and checkpoint checks](../backend/app/services/graph_service.py#L260). Use an insertion-only first batch with no historical activity replay. The first room hydration must start at that checkpoint; it must not replay the initialization or start at sequence zero. In `schema_only` mode the empty stream stays at sequence zero.
4. After the schema, vocabulary, and initialized graph are durable, mark the registry record and job ready in one registry transaction. This makes the knowledgebase available inside the app, not published on the public site. A crash before readiness leaves only a hidden job. On resumption verify the migration journal and initial batch/checkpoint and continue from the last durable step, rather than inserting again. On terminal failure clean up only resources owned by the job, including its graph migration journal; don't touch shared schema artifacts still in use. Keep failed cleanup visible to operators and keep the slug reserved until cleanup succeeds.

Do not silently re-resolve an unavailable pinned revision to the current workspace head. The revision registry and custom binding loader must support the same installed definition after a restart. Follow the [migration journal and review rules](../MIGRATING.md) for registry and provisioning changes.

### Add copies to a live canvas

1. Capture the target room generation, knowledgebase ID, team and canvas anchor when opening the picker. Discard a delayed upload response if that context changed. Feed the normalized graph to the current [canvas preview and paste planner](../my-react-flow-app/src/hooks/useGraphYamlTransfer.js#L11) in strict copy mode. Calculate renames from the current room titles and translate the graph to the anchor without changing relative positions or unplaced state. Scan the live room for available capacity; the backend preview's snapshot is not the final capacity check. If a valid full graph is empty, report that there are no records to add.
2. On confirmation, run the recheck request, then replan against the current live document. If a collaborator's edits change the placement or title mapping shown in the preview, show the revised preview. Guard the final local check and write without an asynchronous gap. Do not reserve titles globally: two clients can still choose the same title before seeing each other's edits, as with ordinary canvas edits. The replan catches observed changes. Model and wiki preparation must finish before the write because Yjs transactions do not roll back.
3. Use the existing [guarded fragment transaction](../my-react-flow-app/src/hooks/useGraphYjsBinding.js#L219) to insert concepts, arrows, and wiki roots together as one undoable step. Leave persistence to the ordinary collaboration path, including the server's room and [capacity guard](../hocuspocus-server/src/graph-capacity.js#L87). There is no HTTP endpoint that writes this file directly to the existing TypeDB database. Disable repeat confirmation for the same attempt and keep its allocated IDs and local edit; reconnect may replay the same edit, not generate a second set of copies.
4. Distinguish **inserted locally** from **saved**. Flush the import update and wait for the [journal acceptance barrier](../docs/adr/0001-journal-first-collaboration-persistence.md#decision) before showing durable success. If the receipt is lost, use the normal save-status and reconnect path and show that the save is unconfirmed. Do not claim nothing was imported or rerun the paste automatically. A new copy requires a new explicit import.

Both `fragment` and `full` use this insertion path. Neither changes the existing schema, vocabulary, grants, or records. A portable import does not bypass the normal collaboration admission rules.

## Compatibility and toolchain

- **Legacy files.** A shipped `kennisbaas.graph` v1 fragment is read as a data-only envelope on the canvas, with its original `.yaml`/`.yml` names; it cannot create a knowledgebase because it has no schema. A `kennisbaas.schema` catalogue file is refused with `legacy_schema_file` and the instruction to export again; a standalone `kennisbaas.schema-template` is refused with `unsupported_format` and the instruction to nest it under `schema.source.template`. New exports are always `kennisbaas.kb` version 1.
- **Pinned revisions.** A built-in source pins `name` and `revision`; an exported custom template pins `platform_revision`. Both are opaque `sha256:` values that must match an installed definition. A mismatch or an unknown revision is an error and is never replaced by the current one.
- **TypeBridge.** The backend pins TypeBridge and TypeBridge Core 2.2.5 together ([`pyproject.toml`](../backend/pyproject.toml)). A custom template is lowered to a Split-YAML workspace and compiled with the installed CLI's offline `schema check`, `migration make`, `schema generate` and `migration plan`, and applied with `migration apply` and `migration verify` per [MIGRATING.md](../MIGRATING.md). See [custom schema templates](custom-schema-templates.md#creating-the-knowledgebase). Do not rely on flags documented only for newer releases.
- **Rollout.** The backend applies the additive registry migration `0002_add-kb-import-jobs` during [registry startup](../backend/app/main.py). Deploy matching backend, collaboration server and frontend builds: YAML transfers use an authenticated collaboration control endpoint not present in the previous release. Treat the registry as containing uploaded graph data while import plans are retained, including in backups.

## Implementation and proof

- Keep the file codec and destination validation separate from the two write adapters. Use the same normalized graph contract and fixtures in the canvas planner and headless wiki preparation. Prove the backend accepts what the editor can save, rather than maintaining separate YAML parsers and normalization rules in the editor and server.
- Keep reading shipped `kennisbaas.graph` v1 files through the canvas import as data-only. The old `kennisbaas.schema` catalogue was never a provisioning source: show an explicit error directing the user to a new export. The standalone restricted template remains a documented authoring contract inside `schema.source.template`. The clipboard-based exports of both legacy shapes are gone. The manual describes the shipped behavior; its release entry is added when the work merges, as AGENTS.md requires.
- First prove the codec accepts all three section combinations, refuses an empty envelope, enforces limits and source rules, and preserves graph topology, positions, types, multi-values, and wiki links. Prove legacy fragment compatibility. Then prove all three export commands produce the same schema for the same knowledgebase, including unused types and the full vocabulary; prove a team cannot export out-of-scope records, even with hand-written selectors.
- Round-trip both a built-in schema and a custom template through schema-only and schema-plus-data creation. Exercise a built-in arrow field the template cannot author, a changed subset vocabulary, unplaced concepts, cross-referenced wikis, and an empty full graph. Reject mismatched or unavailable pinned revisions and schema/data mismatches before provisioning. Prove a failed or repeated commit, including a crash before readiness, cannot expose a partial or duplicate knowledgebase. Prove a canvas import cannot change schema or bypass membership, stale-preview or capacity checks. Leave restore of history and permissions to the backup tooling.

Importer-specific checks belong at the lowest layer that proves the contract. At the validation layer, prove `schema_only` ignores a shape-valid but incompatible graph while `schema_and_data` rejects it, and that accepted values such as `0`, `false`, and `[]` survive. At the registry and stream layer, simulate a lost confirmation response, worker restart after the initial batch commits, and a provisioning failure before readiness; prove status, no duplicates, and correct first room hydration. At the canvas layer, cover a changed room/team during upload, a stale title preview, a second writer taking the remaining capacity, and an acceptance timeout after local insertion. Prove a second client sees the saved import after reload. Separately, prove the importing tab can undo it in one step without reloading.
