# Kennisbaas TypeDB schema

Kennisbaas uses one shared registry database and a separate graph database for each knowledge base. This map describes the **application schema at the repository’s migration heads** (registry `0002`, graph `0004`), not the state of a particular deployment.

```mermaid
flowchart LR
    accTitle: TypeDB database boundaries
    accDescr: The backend uses registry metadata to locate one database per knowledge base and choose its schema. There is no TypeDB relation across these databases.
    registry[("Shared registry<br/>auth_registry_kb by default")]
    graphDb[("One graph database per knowledge base<br/>Common types + one domain variant")]
    registry -. "backend uses slug and schema_name" .-> graphDb
    classDef database fill:#e8f2fa,stroke:#345676,color:#142b44
    class registry,graphDb database
```

The backend derives the graph database name from `slug` (normally the normalized slug plus `_kb`, with an optional deployment prefix) and chooses `demand`, `music`, or `culinary` from `schema_name`. Each managed database also has a [TypeBridge migration ledger](../MIGRATING.md#upgrade-existing-databases-explicitly) named `<database>__tbv2_journal`. Its tooling schema and [Hocuspocus’s separate SQLite journal](c4-components-hocuspocus.md) are outside the application schema shown here.

## How to read the map

- **Blue rectangles are entity types. Amber hexagons are relation types.** A relation is itself a record: it can own attributes and connect several players via named roles. The boxes show `@key` ownership where declared.
- **Solid wires with role names** combine two TypeQL declarations: the relation `relates` that role, and the entity `plays` it. The wire is not a foreign key, navigation arrow, or process flow. Here the [TypeDB defaults](https://typedb.com/docs/typeql-reference/annotations/card#_default_cardinality) apply: each relation instance has **0 or 1** player per named role, and a player can play that role **0 or more** times. The application can require more than the schema does.
- **Solid arrows labelled `sub`** point from subtype to supertype. A subtype inherits the supertype’s ownerships and role capabilities. Dashed borders mark `@abstract` types, which cannot be instantiated directly.
- **Dotted lines** show values the backend uses to associate records. They do not declare TypeDB relations or enforce referential integrity.
- **Ownership tables** list directly declared non-key attributes. Labels are exact; the value type is `string` unless shown otherwise. Cardinality counts values per owner. `@key` means exactly one unique value for that ownership; `@unique` marks uniqueness without declaring a key. All keys shown here are strings. The same attribute label used by two owners in one database is one attribute type, not two columns.

## Shared registry

```mermaid
flowchart LR
    accTitle: Registry entity types, relation types, and role players
    accDescr: Membership and invitation connect a user and a team. A team subset assignment has three named roles. Credential token and the four published-site types have no declared relations.
    user["user<br/>@key user_id"]
    team["team<br/>@key team_id"]
    kb["knowledgebase<br/>@key kb_id"]
    subset["graph_subset_value<br/>@key subset_value_id"]
    token["credential_token<br/>@key digest"]
    address["public_address<br/>@key public_slug"]
    pubstate["publication_state<br/>@key kb_id"]
    snapshot["published_snapshot<br/>@key snapshot_id"]
    record["published_record<br/>@key record_id"]

    membership{{"membership<br/>@key membership_id"}}
    invitation{{"invitation<br/>@key invitation_id"}}
    access{{"team_knowledgebase_assignment<br/>@key assignment_id"}}
    catalog{{"knowledgebase_subset_value"}}
    grant{{"team_subset_assignment<br/>@key team_subset_assignment_id"}}

    user ---|member| membership
    team ---|team| membership
    user ---|invitee| invitation
    team ---|team| invitation
    team ---|team| access
    kb ---|knowledgebase| access
    kb ---|knowledgebase| catalog
    subset ---|subset_value| catalog
    team ---|team| grant
    kb ---|knowledgebase| grant
    subset ---|subset_value| grant

    classDef entity fill:#e8f2fa,stroke:#345676,color:#142b44
    classDef relation fill:#fbefd8,stroke:#866226,color:#432f10
    class user,team,kb,subset,token,address,pubstate,snapshot,record entity
    class membership,invitation,access,catalog,grant relation
```

Read `team_subset_assignment` as **one relation with three roles**, not three pairwise links. The `invitation:invitee` role can be empty; `target_email` and `invited_by_user_id` are attributes, not additional roles. `credential_token` is deliberately unconnected: `subject_email` is not a relation to `user`.

The four published-site entities are unconnected too. They point at each other by value: `public_address.kb_id` and `publication_state.kb_id` name the knowledge base, `publication_state.active_snapshot_id` and `attempt_snapshot_id` name a `published_snapshot`, and `published_record.snapshot_id` names the snapshot a record belongs to. The backend keeps those values consistent; TypeDB does not enforce them. `kb_id` is the same attribute type that `knowledgebase` keys on.

| Type | Exactly one | Zero or one |
| --- | --- | --- |
| `user` | `email` (`@unique`), `name`, `password_hash`, `is_admin` (boolean) | — |
| `team` | `name` | — |
| `knowledgebase` | `name`, `slug` (`@unique`), `schema_name` | `is_published` (boolean; kept in the schema, never read or written since the published site replaced it) |
| `graph_subset_value` | `field_name`, `subset_label` | — |
| `credential_token` | `subject_email`, `purpose`, `expires_at_epoch` (integer) | `consumed_at_epoch` (integer) |
| `membership` | `is_owner` (boolean) | — |
| `invitation` | `target_email`, `status`, `invited_by_user_id`, `expires_at_epoch` (integer) | — |
| `public_address` | `kb_id` (`@unique`), `is_retired` (boolean) | — |
| `publication_state` | `publication_generation`, `metadata_version` (both integer) | `active_snapshot_id`, `last_published_by_user_id`, `last_published_by_name`, `attempt_id`, `attempt_status`, `attempt_error_code`, `attempt_user_id`, `attempt_user_name`, `attempt_snapshot_id`; integers: `last_published_at_epoch`, `attempt_started_at_epoch`, `attempt_expires_at_epoch`, `attempt_generation`, `attempt_metadata_version` |
| `published_snapshot` | `kb_id`, `snapshot_status` (`staging`, `ready`, or `retired`), `created_at_epoch` (integer) | `snapshot_manifest` (canonical JSON), `content_digest` |
| `published_record` | `snapshot_id`, `record_kind` (`concept` or `relationship`), `record_uuid`, `record_payload` (canonical JSON), `record_order` (integer) | — |

`team_knowledgebase_assignment` and `team_subset_assignment` own only their keys; `knowledgebase_subset_value` owns no attributes. `public_address` rows are never deleted: deleting a knowledge base sets `is_retired`, which keeps the slug reserved. A `publication_state` row exists for each live knowledge base. `attempt_status` moves through `reserved`, `capturing`, and `building` to `succeeded`, `failed`, or `cancelled`.

## Knowledge base: concepts and arrows

Each colored variant card lists the concrete types added to the common schema in that workspace. Read its `sub` arrow once for **each** type listed. A database contains only its own variant: for example, `problem` and `musician` cannot coexist as types in the same provisioned graph database.

```mermaid
flowchart TB
    accTitle: Common graph schema and its three variants
    accDescr: Concept is the abstract parent of the common placeholder and all domain concept types. Arrow is an abstract relation with source and target roles played by concepts. DEMAND uses demand_arrow; music and culinary use generic_arrow.
    placeholder["unidentified_flying_concept"]
    demand["DEMAND<br/>problem · solution"]
    music["Music<br/>musician · band · song<br/>genre · instrument"]
    culinary["Culinary<br/>chef · restaurant · cuisine<br/>technique · dish"]
    concept["concept · abstract<br/>@key concept_uuid"]
    arrow{{"arrow · abstract<br/>@key arrow_uuid"}}
    demandArrow{{"demand_arrow<br/>DEMAND only"}}
    genericArrow{{"generic_arrow<br/>Music and Culinary only"}}

    placeholder -->|sub| concept
    demand -->|sub| concept
    music -->|sub| concept
    culinary -->|sub| concept
    concept ---|source| arrow
    concept ---|target| arrow
    demandArrow -->|sub| arrow
    genericArrow -->|sub| arrow

    classDef entity fill:#e8f2fa,stroke:#345676,color:#142b44
    classDef relation fill:#fbefd8,stroke:#866226,color:#432f10
    classDef variant fill:#eee8fa,stroke:#6a5088,color:#302244
    classDef abstract stroke-dasharray:5 3
    class placeholder,concept entity
    class arrow,demandArrow,genericArrow relation
    class demand,music,culinary variant
    class concept,arrow abstract
```

`source` and `target` are role players, not stored UUID attributes on `arrow`. The application writes a concept into each role. `flipped_direction` controls the editor’s arrowhead; it does not itself swap the role players. `wiki_content` is Markdown owned by the concept, not a wiki-page entity. The common placeholder and `generic_arrow` add no ownerships of their own.

| Common type | Exactly one | Zero or one |
| --- | --- | --- |
| `concept` | `label_value`, `description`, `position_x` and `position_y` (double), `created_at` and `updated_at` (datetime) | `wiki_content`, `is_unplaced` (boolean) |
| `arrow` | `label_forward`, `label_backward`, `description`, `created_at` and `updated_at` (datetime) | `flipped_direction` (boolean) |

### Extra ownerships by variant

Every field below is `0..1` unless named in the last column. DEMAND’s `domain` is the graph-subset field: it is a string on the graph side, not a relation to the registry’s `graph_subset_value`.

| Workspace | Type | Optional strings | Optional integers | Other cardinalities |
| --- | --- | --- | --- | --- |
| DEMAND | `problem` | `code` | — | `domain` (string, `0..`) |
| DEMAND | `solution` | `code`, `solution_kind` | — | `domain` (string, `0..`) |
| DEMAND | `demand_arrow` | `code` | — | — |
| Music | `musician` | `birth_place`, `real_name`, `active_years`, `image_url` | `birth_year`, `death_year` | — |
| Music | `band` | `origin`, `band_status`, `image_url` | `formed_year`, `disbanded_year`, `members_count` | — |
| Music | `song` | `album`, `composers`, `lyrics_excerpt`, `recording_location` | `release_year`, `duration_value`, `chart_position` | — |
| Music | `genre` | `parent_genre`, `emerged_decade`, `origins`, `characteristics`, `popularity_peak` | — | — |
| Music | `instrument` | `instrument_category`, `origin_region`, `first_appeared`, `instrument_range`, `difficulty`, `image_url` | — | — |
| Culinary | `chef` | `birth_place`, `specialty`, `active_years`, `signature_style`, `awards`, `image_url` | `birth_year` | — |
| Culinary | `restaurant` | `location`, `status`, `price_range`, `service_style`, `image_url` | `opened_year`, `seating_capacity` | — |
| Culinary | `cuisine` | `parent_cuisine`, `origin_region`, `emerged_period`, `core_ingredients`, `hallmark_dishes`, `flavor_profile` | — | — |
| Culinary | `technique` | `category`, `difficulty`, `typical_duration`, `equipment_needed`, `best_for`, `origin_context` | — | — |
| Culinary | `dish` | `course`, `main_ingredients`, `serving_temperature`, `difficulty`, `image_url` | `introduced_year`, `preparation_time` | — |

## Knowledge base: projection and retained Changes

These entities live beside the graph in every knowledge base. None has a role in a TypeDB relation. Changes keeps contributor snapshots and target IDs, so its records do not require a live registry user or graph target.

```mermaid
flowchart LR
    accTitle: Knowledge base checkpoints, batch receipts, and retained Changes records
    accDescr: Dotted lines show application-level associations by value. Checkpoints and receipts share a batch ID. Activity contributors point at groups by ID, and groups can carry multiple label input IDs.
    subgraph projection["TypeDB projection"]
        checkpoint["graph_stream<br/>@key stream_kb_id"]
        receipt["graph_applied_batch<br/>@key applied_batch_id"]
        checkpoint -. applied_batch_id .-> receipt
    end
    subgraph changes["Retained Changes"]
        counter["activity_stream<br/>@key activity_kb_id"]
        activity["activity_group<br/>@key activity_group_id"]
        contributor["activity_contributor<br/>@key activity_contributor_id"]
        labelInput["activity_label_input<br/>@key activity_label_input_id"]
        contributor -. activity_group_id .-> activity
        activity -. activity_label_input_id .-> labelInput
    end
    classDef entity fill:#e8f2fa,stroke:#345676,color:#142b44
    class checkpoint,receipt,counter,activity,contributor,labelInput entity
```

| Type | Exactly one | Zero or one | Multiple allowed |
| --- | --- | --- | --- |
| `graph_stream` | `data_epoch`, `applied_sequence` (integer) | `applied_batch_id` | — |
| `graph_applied_batch` | `data_epoch`, `applied_sequence` (integer) | — | — |
| `activity_stream` | `activity_content_sequence`, `activity_revision`, `activity_capture_ordinal` (all integer) | `activity_capture_id` | — |
| `activity_group` | `activity_kb_id`, `activity_category`, `activity_command_kind`, `activity_targets_json`, `activity_details_json`, `activity_summary`, `activity_status`, `activity_first_content_at`, `activity_latest_content_at`, `activity_expires_at` (all three datetime), `activity_content_sequence` and `activity_revision` (integer) | `activity_visible` (boolean), `activity_label_support_json` | `activity_target_id` (`1..`), `activity_label_input_id` (`0..`) |
| `activity_contributor` | `activity_group_id`, `activity_user_id`, `activity_name`, `activity_avatar_initials`, `activity_avatar_color`, `activity_first_content_at` and `activity_latest_content_at` (datetime), `activity_content_sequence` (integer) | — | — |
| `activity_label_input` | `activity_kb_id`, `activity_user_id`, `activity_capture_id`, `activity_room_generation`, `activity_target_id`, `activity_object_kind`, `activity_property`, `activity_label_input_state_json`, `activity_latest_content_at` and `activity_expires_at` (datetime) | — | — |

## Sources

- Authored schema: [registry](../backend/app/typebridge/schema/registry/registry.yaml); shared [graph](../backend/app/typebridge/schema/graph/common/concept.yaml), [checkpoint](../backend/app/typebridge/schema/graph/common/graph_stream.yaml), and [activity](../backend/app/typebridge/schema/graph/common/activity.yaml) fragments; [DEMAND](../backend/app/typebridge/schema/demand.set.yaml), [music](../backend/app/typebridge/schema/music.set.yaml), and [culinary](../backend/app/typebridge/schema/culinary.set.yaml) workspace source sets.
- [Committed TypeQL migrations](../backend/app/typebridge/migrations) define what TypeBridge applies. See [database provisioning and upgrade notes](../MIGRATING.md#applying-migrations) for why a running deployment may lag these definitions.
