# Demand Domain Discovery Spec and Implementation Plan

## Purpose

Add a new `Demand` schema/domain next to `Music` and `Culinary` so new teams can choose it at knowledge-base creation time and use the graph/wiki editor with the source material in [`data-stijn/DEMAND_KG_v1.0_FINAL.tql`](../data-stijn/DEMAND_KG_v1.0_FINAL.tql).

The goal is not to load this TypeQL verbatim into TypeDB. The goal is to map it into the app architecture: a TypeBridge domain module, schema discovery metadata, Hocuspocus seed data, TypeDB structured persistence, and frontend form/editor behavior.

## Decisions from discovery interview

1. Preserve the Demand vocabulary closely:
   - `problem` and `solution` become concrete concept subtypes of the app base `Concept`.
   - `p-p-link`, `p-s-link`, `s-p-link`, and `s-s-link` become concrete arrow subtypes of the app base `Arrow`.
   - Keep app-compatible `source` and `target` roles internally rather than changing all graph code to Demand-specific role names.

2. Map source labels carefully:
   - Demand source `name` maps to app concept `label` and arrow `label_forward` during import.
   - `????` and blank labels mean no stored label.
   - Globally, concept and arrow labels become optional.
   - The UI always displays `????` when a concept or arrow label is absent.
   - When users submit `????` or a blank trimmed label, store no label.

3. Map `story` to wiki content, not to description:
   - Demand source `story` seeds the concept wiki page.
   - Demand source `story` does not seed `Concept.description`.
   - Demand source `story` does not appear as an attribute in the new TypeBridge Demand domain schema; wiki content is the app-level replacement.
   - `Concept.description` becomes optional globally.
   - Missing wiki content remains an unfinished warning for concepts, which matches current behavior.

4. Keep TypeDB editing flexible:
   - Demand DB cardinalities should be permissive enough to create incomplete records.
   - Missing Demand-important fields should surface as UI unfinished warnings, not hard backend failures.
   - `story` can be optional in the generated app schema because wiki content is the durable place for story text.

5. Support true multi-valued attributes:
   - Implement array support end-to-end for `domain`, `solution-kind`, and `url-source`.
   - Schema introspection must expose cardinality/list metadata so the frontend knows when to render chip/tag editing.
   - The data form should use chip/tag editing for list-of-string fields.

6. Introduce a shared URL semantic type:
   - Add a base `Url` string attribute type.
   - Demand URL attributes inherit from `Url`.
   - Existing image URL attributes should inherit from `Url` where possible.
   - Schema introspection exposes each attribute type hierarchy, including project/domain classes and TypeBridge classes up to `String`, `Entity`, or `Relation`, but excluding unrelated framework classes such as Pydantic base classes.
   - The frontend renders URL values and URL chips as hyperlinks when the hierarchy includes `Url`.

7. Infer Demand link types in the graph editor:
   - `problem` to `problem` creates `p-p-link`.
   - `problem` to `solution` creates `p-s-link`.
   - `solution` to `problem` creates `s-p-link`.
   - `solution` to `solution` creates `s-s-link`.
   - Unsupported combinations fall back to `generic_arrow` so users are not blocked.

8. Seed strategy:
   - Generate and commit [`knowledge-graph/demand-seed-data.json`](../knowledge-graph/demand-seed-data.json) from the TypeQL source.
   - Keep [`data-stijn/DEMAND_KG_v1.0_FINAL.tql`](../data-stijn/DEMAND_KG_v1.0_FINAL.tql) as source material.
   - Add Demand to the existing schema-specific seed map in [`hocuspocus-server/src/index.js`](../hocuspocus-server/src/index.js).

## Target domain mapping

### Concept types

| Demand source type | App TypeBridge type | Parent | Label source | Wiki seed source | App description |
|---|---|---|---|---|---|
| `problem` | `Problem` with `flags.name = problem` | `Concept` | `name`, unless absent or `????` | `story` | empty or absent |
| `solution` | `Solution` with `flags.name = solution` | `Concept` | `name`, unless absent or `????` | `story` | empty or absent |

### Concept attributes

| Source attribute | App field | Type | Cardinality in app | UI behavior |
|---|---|---|---|---|
| `name` | `label` | optional string | `0..1` | Display `????` if absent |
| `story` | wiki content only | not a TypeBridge domain attribute | external wiki content path | Missing wiki warns unfinished |
| `url-primary` | `url_primary` | `Url` string | `0..1` | Link-rendered scalar field |
| `url-source` | `url_source` | list of `Url` string | `0..` | Link-rendered chips |
| `notes` | `notes` | string | `0..1` | Text input |
| `domain` | `domain` | list of string | `0..` in DB, soft required in UI | Chip editor, missing warns |
| `solution-kind` | `solution_kind` | list of string | `0..` in DB, soft required for solutions | Chip editor, missing warns |

### Arrow types

| Demand source relation | App TypeBridge type | Source concept types | Target concept types | Extra attributes |
|---|---|---|---|---|
| `p-p-link` | `ProProLink` | `problem` | `problem` | none beyond base arrow |
| `p-s-link` | `ProSoLink` | `problem` | `solution` | `url_primary`, `url_source`, `notes` |
| `s-p-link` | `SoProLink` | `solution` | `problem` | none beyond base arrow |
| `s-s-link` | `SoSoLink` | `solution` | `solution` | none beyond base arrow |
| fallback | `GenericArrow` | any concept | any concept | base arrow only |

Arrow source `name` maps to `label_forward`, unless absent, blank, or `????`. Arrow `label_backward` and `description` remain optional.

## High-level architecture

```mermaid
flowchart LR
    A[Demand TypeQL] --> B[Conversion Script]
    B --> C[Demand Seed JSON]
    C --> D[Hocuspocus Seed Loader]
    D --> E[Yjs Graph]
    D --> F[Wiki Seed Bulk API]
    E --> G[Graph Sync Extension]
    G --> H[FastAPI Graph API]
    F --> H
    H --> I[TypeBridge Demand Domain]
    I --> J[TypeDB Team Database]
    H --> K[Schema API]
    K --> L[React Schema Cache]
    L --> M[Graph Editor]
    L --> N[Wiki Data Form]
```

## Backend implementation plan

### 1. Base graph schema changes

Update [`backend/app/models/graph_base.py`](../backend/app/models/graph_base.py):

- Add `Url(String)` as a shared base class for URL-like attributes.
- Make `Concept.label` optional.
- Make `Concept.description` optional.
- Make `Arrow.label_forward`, `Arrow.label_backward`, and `Arrow.description` optional.
- Preserve required identity and layout fields: `concept_uuid`, `position_x`, `position_y`, `created_at`, `updated_at`, `arrow_uuid`, `source`, and `target`.
- Keep `GenericArrow` as a common fallback arrow type.

Update existing domain modules:

- Change existing image URL attribute classes in [`backend/app/models/music_domain.py`](../backend/app/models/music_domain.py) and [`backend/app/models/culinary_domain.py`](../backend/app/models/culinary_domain.py) to inherit from `Url` where compatible.
- Do not otherwise change Music or Culinary domain semantics.

### 2. Add Demand TypeBridge module

Create [`backend/app/models/demand_domain.py`](../backend/app/models/demand_domain.py) with:

- Attribute classes:
  - `DemandUrlPrimary(Url)` with TypeDB name `url-primary` if TypeBridge supports dashed names safely, otherwise schema name `url_primary` with conversion from source.
  - `DemandUrlSource(Url)`.
  - `DemandNotes(String)`.
  - `DemandDomain(String)`.
  - `SolutionKind(String)`.
- Concept classes:
  - `Problem(Concept)` with `display_meta`, `form_attributes = [url_primary, url_source, notes, domain]`, and `needed_attributes = [domain]`.
  - `Solution(Concept)` with `display_meta`, `form_attributes = [url_primary, url_source, notes, domain, solution_kind]`, and `needed_attributes = [domain, solution_kind]`.
  - No `story` attribute class or `story` field; the converter writes source `story` into wiki seed content.
- Arrow classes:
  - `ProProLink(Arrow)` with `flags.name = p-p-link`.
  - `ProSoLink(Arrow)` with `flags.name = p-s-link` and URL/notes fields.
  - `SoProLink(Arrow)` with `flags.name = s-p-link`.
  - `SoSoLink(Arrow)` with `flags.name = s-s-link`.
- Class metadata for edge inference:
  - `allowed_source_types`.
  - `allowed_target_types`.
  - Optional display labels such as `Problem to Solution` for UI debugging.

For multi-valued fields, use TypeBridge list attributes with `Card(min=0)` style cardinality and verify the exact syntax against the installed TypeBridge version.

### 3. Register Demand schema

Update [`backend/app/models/registry.py`](../backend/app/models/registry.py):

- Import Demand concept and arrow classes.
- Add a `demand` `SchemaDefinition` with label `Demand`.
- Include Demand-specific arrow classes plus `GenericArrow`.
- Add helper lookup for arrow classes by `type_name`, mirroring the concept lookup.
- Enhance introspection to include:
  - `is_list`.
  - `cardinality` with `min` and `max` where available.
  - `type_hierarchy`, listing application/domain and TypeBridge superclass names up to `String`, `Integer`, `Double`, `Boolean`, `DateTime`, `Entity`, or `Relation`, while excluding unrelated framework classes such as Pydantic superclasses.
  - edge endpoint metadata from `allowed_source_types` and `allowed_target_types`.

Update [`backend/app/routers/schema.py`](../backend/app/routers/schema.py):

- Include the new metadata in both concept and arrow attribute descriptors.
- Mark optional base labels and descriptions as not required.
- Include arrow type endpoint constraints for frontend inference.
- Let the frontend infer URL behavior by checking whether an attribute descriptor's `type_hierarchy` includes `Url`.

### 4. Update graph service for optional labels and arrays

Update [`backend/app/services/graph_service.py`](../backend/app/services/graph_service.py):

- Normalize label inputs:
  - `None`, blank after trim, and `????` become `None`.
  - Non-empty labels are wrapped normally.
- Normalize optional descriptions similarly, except `????` should only be special for label fields.
- When wrapping TypeBridge attributes:
  - scalar values become `Wrapper(value)`.
  - arrays become `[Wrapper(value1), Wrapper(value2)]`.
  - empty arrays become no owned attributes.
- When serializing TypeBridge entities and relations:
  - wrapped scalar attributes unwrap to scalar values.
  - wrapped list attributes unwrap to arrays.
- Allow update calls to clear optional scalar and list attributes. Current update logic skips `None`; this must change for optional fields.
- Add arrow `type_name` support:
  - API create/upsert payloads may specify `type_name`.
  - Service chooses the matching arrow class from the schema registry.
  - If absent or invalid, use `GenericArrow` only where allowed by the schema or fallback behavior.
- Remove debug prints in arrow creation while touching this path.

Update [`backend/app/routers/graph_v2.py`](../backend/app/routers/graph_v2.py):

- Add optional `type_name` to arrow create/update payloads.
- Ensure bulk graph upsert carries `type_name` through to the service.

## Seed conversion plan

### 1. Add converter script

Create a conversion script, preferably [`scripts/convert-demand-typeql-to-seed.mjs`](../scripts/convert-demand-typeql-to-seed.mjs), that reads [`data-stijn/DEMAND_KG_v1.0_FINAL.tql`](../data-stijn/DEMAND_KG_v1.0_FINAL.tql) and writes [`knowledge-graph/demand-seed-data.json`](../knowledge-graph/demand-seed-data.json).

The parser can be targeted rather than a full TypeQL parser because the source file has regular insert statements:

- Parse entity insert lines for variables such as `$P_RDF_U0` and `$S_RDF`.
- Parse relation insert lines such as `p-s-link (p-s-origin: $P_RDF_U0, p-s-destination: $S_RDF), has name ...`.
- Decode repeated attributes into arrays.
- Normalize source attribute names to app field names.
- Convert `name = ????` or missing `name` into absent `label`.
- Convert entity `story` into wiki markdown.
- Leave entity `description` absent.

Recommended seed JSON shape:

```json
{
  "schema_name": "demand",
  "concepts": [],
  "arrows": [],
  "wikis": []
}
```

Use deterministic UUIDs:

- Concept UUIDs derived from the TypeQL variable name.
- Arrow UUIDs derived from relation type plus relation ordinal or source/target/type tuple.
- This keeps reseeds stable.

### 2. Update seed loader

Update [`hocuspocus-server/src/index.js`](../hocuspocus-server/src/index.js):

- Add `demand: demand-seed-data.json` to `SEED_FILES`.
- Support schema-aligned seed files with `concepts`, `arrows`, and `wikis` directly.
- Keep the legacy transformation path for existing Music and Culinary JSON files.
- Preserve absent labels as absent or `null`, not empty strings.
- Queue Demand wiki seed content through the existing bulk wiki persistence flow.

## Frontend implementation plan

### 1. Schema metadata consumption

Update [`my-react-flow-app/src/store/schemaAtom.js`](../my-react-flow-app/src/store/schemaAtom.js) and [`my-react-flow-app/src/hooks/useSchemaDiscovery.js`](../my-react-flow-app/src/hooks/useSchemaDiscovery.js):

- Preserve `is_list`, `cardinality`, `semantic_type`, and arrow endpoint metadata from the backend schema payload.
- Preserve `is_list`, `cardinality`, `type_hierarchy`, and arrow endpoint metadata from the backend schema payload.
- Add helpers:
  - `isListAttribute(typeName, fieldName)`.
  - `isUrlAttribute(typeName, fieldName)`, implemented by checking whether the descriptor's `type_hierarchy` includes `Url`.
  - `inferArrowType(sourceTypeName, targetTypeName)`.

### 2. Data form for list and URL values

Update [`my-react-flow-app/src/components/AttributeForm.jsx`](../my-react-flow-app/src/components/AttributeForm.jsx):

- Add a chip/tag editor component for fields where `is_list` is true.
- Allow adding values by Enter, Tab, comma paste, or blur.
- Allow removing chips.
- For attributes whose `type_hierarchy` includes `Url`, render scalar values and chip text as hyperlinks when not editing.
- Normalize empty arrays to `[]`, and rely on backend sync to store no owned attributes.
- Keep scalar text, number, boolean, and enum inputs working as they do now.

### 3. Optional label behavior

Update label display and editing paths in [`my-react-flow-app/src/App.jsx`](../my-react-flow-app/src/App.jsx), [`my-react-flow-app/src/components/CustomNode.jsx`](../my-react-flow-app/src/components/CustomNode.jsx), [`my-react-flow-app/src/components/DetailPanel.jsx`](../my-react-flow-app/src/components/DetailPanel.jsx), and [`my-react-flow-app/src/components/InlineEdgeLabelInput.jsx`](../my-react-flow-app/src/components/InlineEdgeLabelInput.jsx):

- Display `????` whenever label value is absent.
- When committing label edits:
  - blank trimmed input becomes `null`.
  - `????` becomes `null`.
  - any other value is stored as that string.
- Adjust validation in [`my-react-flow-app/src/utils/nodeValidation.js`](../my-react-flow-app/src/utils/nodeValidation.js):
  - Missing labels should no longer be hard errors.
  - Missing wiki content remains an unfinished warning.
  - Demand `domain` and `solution_kind` warnings come from `needed_attributes`.

### 4. Edge type inference

Update edge creation paths in [`my-react-flow-app/src/App.jsx`](../my-react-flow-app/src/App.jsx):

- Replace hardcoded `type_name: generic_arrow` with a helper that inspects source and target node `type_name`.
- Use schema arrow metadata to infer:
  - `problem` to `problem` gives `p-p-link`.
  - `problem` to `solution` gives `p-s-link`.
  - `solution` to `problem` gives `s-p-link`.
  - `solution` to `solution` gives `s-s-link`.
- Fall back to `generic_arrow` when no specific arrow type matches.
- Apply the helper consistently in:
  - direct `onConnect` edge creation.
  - drop-on-existing-node edge creation.
  - drop-on-empty-canvas edge and new node creation. For this case, update the pending edge type after the new node type is selected in the type selector.

## Validation and test plan

### Backend tests

- Schema registration test:
  - Demand schema syncs successfully.
  - `problem`, `solution`, `p-p-link`, `p-s-link`, `s-p-link`, and `s-s-link` exist.
  - Base labels and descriptions are optional.
  - Demand multi-value fields produce list/cardinality metadata.
  - URL fields expose a `type_hierarchy` containing `Url`.
  - The Demand domain schema does not contain a `story` attribute.

- Graph service tests:
  - Creating a concept with no label persists and reads back with `label = null` or absent.
  - Creating a concept with label `????` stores no label.
  - Creating and reading list attributes preserves arrays.
  - Clearing scalar and list attributes works.
  - Creating arrows with specific Demand `type_name` persists the correct relation subtype.

- Converter tests:
  - Every TypeQL entity insert becomes one seed concept.
  - Every TypeQL relation insert becomes one seed arrow.
  - Repeated `domain`, `solution-kind`, and `url-source` attributes become arrays.
  - `story` becomes wiki content.
  - `????` labels are omitted.
  - UUIDs are deterministic.

### Frontend tests

- Schema catalog shows Demand in the schema dropdown.
- Creating a new team with Demand seeds a graph.
- Problem and Solution appear with Demand colors/icons from schema discovery.
- Missing labels display as `????`.
- Editing a label to blank or `????` clears the stored label.
- List fields render as chip editors.
- URL fields render as clickable hyperlinks.
- Edge creation between Demand nodes produces correct type names and falls back to `generic_arrow` for unsupported combinations.

### E2E tests

- Create new Demand team and wait for seeded data.
- Verify at least one known Demand concept label from the source appears.
- Verify a seeded story appears as wiki content for its concept.
- Verify a repeated `url-source` field renders multiple URL chips.
- Create a problem to solution edge and verify it persists as `p-s-link`.
- Change a label to `????`, reload, and verify it still displays `????` while the backend stores no label.

## Execution todo list

- [ ] Add shared optional label/description and URL support in [`backend/app/models/graph_base.py`](../backend/app/models/graph_base.py).
- [ ] Update existing URL-like domain attributes to inherit from `Url`.
- [ ] Create [`backend/app/models/demand_domain.py`](../backend/app/models/demand_domain.py) with Demand concept and arrow types.
- [ ] Register the Demand schema and arrow type lookup in [`backend/app/models/registry.py`](../backend/app/models/registry.py).
- [ ] Extend schema introspection in [`backend/app/routers/schema.py`](../backend/app/routers/schema.py) with list, cardinality, type hierarchy, and arrow endpoint metadata.
- [ ] Update [`backend/app/services/graph_service.py`](../backend/app/services/graph_service.py) for optional labels/descriptions, array wrapping/serialization, clearing attributes, and typed arrows.
- [ ] Update [`backend/app/routers/graph_v2.py`](../backend/app/routers/graph_v2.py) API models to carry optional labels/descriptions and arrow `type_name`.
- [ ] Create the Demand TypeQL-to-seed converter script.
- [ ] Generate and commit [`knowledge-graph/demand-seed-data.json`](../knowledge-graph/demand-seed-data.json).
- [ ] Update [`hocuspocus-server/src/index.js`](../hocuspocus-server/src/index.js) to load Demand seed data and preserve schema-aligned seed payloads.
- [ ] Update frontend schema cache/helpers for list, URL, and arrow endpoint metadata.
- [ ] Implement chip/tag editing and URL link rendering in [`my-react-flow-app/src/components/AttributeForm.jsx`](../my-react-flow-app/src/components/AttributeForm.jsx).
- [ ] Update label display/edit normalization across nodes, detail panel, and edge label editor.
- [ ] Implement schema-driven edge type inference in edge creation paths.
- [ ] Add backend, converter, frontend, and E2E tests for Demand domain behavior.
- [ ] Update architecture docs if the implementation changes seed file format or schema introspection contract.

## Risks and notes

- TypeBridge list cardinality syntax must be verified against the installed fork. Brave search indicates list attributes with `Flag(Card(min=n))` are supported, but the current app has not used that path yet.
- The current graph service assumes scalar wrappers in several places; array support should be implemented and tested before adding Demand seed data.
- Current edge creation hardcodes `generic_arrow` in multiple places, so edge type inference needs a small shared utility to avoid divergent behavior.
- Making labels optional globally may affect existing validation tests and UI assumptions; update tests to distinguish missing labels from unfinished wiki content.
- If TypeBridge cannot safely emit dashed TypeDB attribute names through `AttributeFlags`, use snake-case app attributes and keep the source-to-app mapping in the converter and documentation.
- The schema introspection superclass list should be bounded deliberately. It should include meaningful app/domain and TypeBridge classes but not leak Pydantic or Python implementation details.
