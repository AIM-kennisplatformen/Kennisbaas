# TypeDB Structured Graph Migration Plan

## 1. Current Architecture Summary

### What exists today

```mermaid
flowchart LR
    subgraph Frontend
        RF[React Flow] --> Jotai[Jotai Atoms]
        Jotai --> YjsBinding[useGraphYjsBinding]
        YjsBinding --> YDoc[Y.Doc]
    end

    subgraph Hocuspocus
        HP[Hocuspocus Server] --> WS[WebSocket Sync]
        HP --> Persist[Persistence Extension]
    end

    subgraph Backend
        API[FastAPI] --> TDS[TypeDBService]
        TDS --> TypeDB[(TypeDB)]
    end

    YDoc <-->|WebSocket| WS
    Persist -->|PUT /teams/slug/ydoc| API
    Persist -->|GET /teams/slug/ydoc| API
```

**Backend** ([`backend/app/services/typedb.py`](backend/app/services/typedb.py)):
- Uses raw TypeDB driver — **not** TypeBridge
- Stores the entire Y.Doc as a single base64-encoded string in a `ydoc` entity
- Schema: `entity ydoc, owns team-slug @key, owns ydoc-bytes @card(0..1)`
- Only two endpoints: [`GET /{team_slug}/ydoc`](backend/app/routers/graph.py:9) and [`PUT /{team_slug}/ydoc`](backend/app/routers/graph.py:17)

**Frontend** ([`my-react-flow-app/src/App.jsx`](my-react-flow-app/src/App.jsx)):
- Entity types hardcoded in [`entitySchema.js`](my-react-flow-app/src/utils/entitySchema.js), [`colorUtils.js`](my-react-flow-app/src/utils/colorUtils.js), [`nodeValidation.js`](my-react-flow-app/src/utils/nodeValidation.js), and [`App.jsx` getEntityStyle()](my-react-flow-app/src/App.jsx:273)
- [`AttributeForm`](my-react-flow-app/src/components/AttributeForm.jsx) renders fields from the hardcoded schema
- Additional domain-hardcoded locations: [`TodoDrawer.jsx`](my-react-flow-app/src/components/TodoDrawer.jsx:10) colors, [`CustomNode.jsx`](my-react-flow-app/src/components/CustomNode.jsx) label rendering with `released` pseudo-field, footer legend in [`App.jsx`](my-react-flow-app/src/App.jsx:934)

**Y.Doc structure** (from [`useGraphYjsBinding.js`](my-react-flow-app/src/hooks/useGraphYjsBinding.js:33)):
```javascript
entitiesMap = ydoc.getMap('entities')      // { "1": {id, type, title, description, position, ...attrs} }
entityIdsArray = ydoc.getArray('entityIds') // [1, 2, 3, ...]
edgesMap = ydoc.getMap('edges')            // { "1": {id, source, target, label_forward, label_backward, ...} }
```

**Wiki collaboration** (from [`useWikiYjsBinding.js`](my-react-flow-app/src/hooks/useWikiYjsBinding.js:67)):
- `wikisMap` is a **registry only** — stores `'registered'` string values, not wiki content
- Actual collaborative wiki content lives in separate top-level Yjs XML roots: `ydoc.get('wiki-root-{entityId}', Y.XmlElement)`
- Initial wiki content seeded from static markdown files via [`loadWikiContent()`](my-react-flow-app/src/utils/wikiLoader.js)
- Wiki content is **not** stored inside entity objects

**Hocuspocus** ([`hocuspocus-server/src/index.js`](hocuspocus-server/src/index.js)):
- Seeds from [`example-data.json`](knowledge-graph/example-data.json) when no stored doc exists
- Persists via [`storeYdoc()`](hocuspocus-server/src/extensions/persistence.js:62) / [`fetchYdoc()`](hocuspocus-server/src/extensions/persistence.js:57) to the backend blob API

**Domain types** (from [`knowledge-graph/schema.md`](knowledge-graph/schema.md)):
- musician, band, song, genre, instrument, nugget (generic base)

---

## 2. Target Architecture

```mermaid
flowchart LR
    subgraph Frontend
        RF[React Flow] --> Jotai[Jotai Atoms]
        Jotai --> YjsBinding[useGraphYjsBinding]
        YjsBinding --> YDoc[Y.Doc]
        SchemaCache[Schema Cache] -.->|drives UI| RF
    end

    subgraph Hocuspocus
        HP[Hocuspocus Server] --> WS[WebSocket Sync]
        HP --> SyncExt[TypeDB Sync Extension]
    end

    subgraph Backend
        API[FastAPI] --> GraphCRUD[Graph CRUD Router]
        API --> SchemaAPI[Schema Introspection API]
        GraphCRUD --> TB[TypeBridge ORM]
        SchemaAPI --> Registry[TypeBridge Registry]
        TB --> TypeDB[(TypeDB)]
    end

    YDoc <-->|WebSocket| WS
    SyncExt -->|Full-graph reconciliation| API
    SchemaCache -->|GET /schema| SchemaAPI
```

### Key changes

| Concern | Current | Target |
|---------|---------|--------|
| Storage | Single blob per team | Individual entities + relations in TypeDB |
| Team isolation | Separate database per team | **Unchanged** — separate database per team via `TypeDBConfig.database_name` |
| ORM | Raw TypeDB driver | TypeBridge |
| Schema | Hardcoded everywhere | Two-layer TypeBridge models + runtime introspection |
| Backend API | Blob PUT/GET | CRUD per node/edge + schema endpoint |
| Frontend schema | Hardcoded `entitySchema.js` | Dynamic from backend `/schema` |
| Identity | Numeric auto-increment IDs | UUIDv7 everywhere |
| Field names | UI-specific names | Schema-aligned names matching TypeBridge definitions |
| Persistence sync | Entire Y.Doc blob on debounce | Debounced full-graph structured reconciliation |
| Real-time collab | Y.js via Hocuspocus | **Retained** — Y.js remains the real-time layer |
| Wiki persistence | Inside Y.Doc blob | **Out of scope** — wiki collaboration state remains in Yjs, not in TypeDB |

> **Team isolation model**: Each team gets its own TypeDB database via [`TypeDBConfig.database_name()`](backend/app/services/typedb.py:19). Entities and edges do **not** carry a `team_slug` attribute — the database boundary *is* the team boundary. The `team_slug` appears only in API URL paths for routing and database selection.

> **Reset-and-reseed cutover**: All existing Y.Doc blobs will be deleted from all databases before deployment. Hocuspocus will reseed from `example-data.json` into the new schema-aligned shape, then persist structured records to TypeDB. No dual persistence, no migration of legacy data.

> **Wiki persistence is out of scope**: The collaborative wiki layer uses separate Yjs XML roots per entity, not string attributes on concept entities. This migration covers only graph node/edge structured persistence. Wiki collaboration state continues to be persisted via Yjs document sync independently.

---

## 3. TypeBridge Class Hierarchy

### 3.1 Domain-Independent Layer

These base classes define what *any* graph concept or relationship needs, regardless of domain.

```python
# backend/app/models/graph_base.py

from type_bridge import (
    Entity, Relation, Role, String, Integer, Double, Boolean,
    DateTime, Flag, Key, Unique, Card, TypeFlags
)

# ── Shared Attributes ────────────────────────────────────────────

class ConceptUuid(String):
    """UUIDv7 for portable identification and future cross-database merging.
    Generated client-side at entity creation time. Used as Y.js map key
    and as the canonical public identity across all layers."""
    pass

class ConceptLabel(String):
    """Human-readable display label."""
    pass

class ConceptDescription(String):
    """Longer description text."""
    pass

class PositionX(Double):
    """X coordinate in the graph canvas."""
    pass

class PositionY(Double):
    """Y coordinate in the graph canvas."""
    pass

class CreatedAt(DateTime):
    pass

class UpdatedAt(DateTime):
    pass

class ArrowUuid(String):
    """UUIDv7 for portable identification of edges."""
    pass

class ArrowLabelForward(String):
    """Label from source to target."""
    pass

class ArrowLabelBackward(String):
    """Label from target to source."""
    pass

class ArrowDescription(String):
    """Description of the relationship."""
    pass


# ── Abstract Concept ─────────────────────────────────────────────

class Concept(Entity):
    """Abstract supertype for all nodes in the knowledge graph.
    
    Identity strategy:
    - concept_uuid (UUIDv7): the canonical public identity everywhere —
      Y.js map key, API route parameter, frontend graph key, and
      TypeDB key attribute.
    - TypeDB iid: internal-only optimization, never exposed in APIs
      or frontend code.
    
    The type_name is NOT stored as a persisted attribute.
    It is derived from the concrete TypeDB subtype at read time.
    """
    flags = TypeFlags(name="concept", abstract=True)

    concept_uuid: ConceptUuid = Flag(Key)
    label: ConceptLabel
    description: ConceptDescription
    position_x: PositionX
    position_y: PositionY
    created_at: CreatedAt
    updated_at: UpdatedAt


# ── Abstract Arrow ───────────────────────────────────────────────

class Arrow(Relation):
    """Abstract supertype for all edges in the knowledge graph.
    
    Same identity strategy as Concept: arrow_uuid (UUIDv7) is the
    canonical public identity. TypeDB iid is internal-only.
    """
    flags = TypeFlags(name="arrow", abstract=True)

    source: Role[Concept] = Role("source", Concept)
    target: Role[Concept] = Role("target", Concept)

    arrow_uuid: ArrowUuid = Flag(Key)
    label_forward: ArrowLabelForward
    label_backward: ArrowLabelBackward
    description: ArrowDescription
    created_at: CreatedAt
    updated_at: UpdatedAt


# ── Concrete Generic Arrow ───────────────────────────────────────

class GenericArrow(Arrow):
    """Concrete edge type for the initial implementation.
       Edge subtyping can come later."""
    flags = TypeFlags(name="generic_arrow")


# ── Unidentified Flying Concept ──────────────────────────────────

class UnidentifiedFlyingConcept(Concept):
    """Generic node for entities that have not been specialized into a
    domain-specific type yet. Part of the domain-independent layer."""
    flags = TypeFlags(name="unidentified_flying_concept")
```

**Design decisions:**
- `concept_uuid` uses `Flag(Key)` rather than `Flag(Unique)` — this enables TypeBridge upsert via `manager.put()` and simpler role-player matching without needing a prior read to obtain iid.
- `concept_type` is **removed** from persisted attributes. The concrete TypeDB subtype already *is* the type. A derived `type_name` field is added to API/Yjs responses at serialization time.
- `wiki_content` is **removed** from Concept attributes. Wiki collaboration state lives in separate Yjs XML roots and is not part of graph-node structured persistence.

### 3.2 Domain-Dependent Layer (Music Knowledge Graph)

Each domain-specific subtype inherits from `Concept` and adds its own attributes. Every domain type **must** define `display_meta` with a color and icon.

```python
# backend/app/models/music_domain.py

from dataclasses import dataclass
from type_bridge import String, Integer, Flag, TypeFlags, Card
from app.models.graph_base import Concept


@dataclass(frozen=True)
class DisplayMeta:
    """Visual metadata for a domain-specific concept type."""
    icon: str       # Emoji or icon identifier
    color: str      # Primary color (hex)
    bg_color: str   # Background/pastel color (hex)


# ── Domain-specific Attributes ───────────────────────────────────

class BirthYear(Integer):
    pass

class DeathYear(Integer):
    pass

class BirthPlace(String):
    pass

class RealName(String):
    pass

class ActiveYears(String):
    pass

class ImageUrl(String):
    pass

class FormedYear(Integer):
    pass

class DisbandedYear(Integer):
    pass

class Origin(String):
    pass

class MembersCount(Integer):
    pass

class BandStatus(String):
    pass

class ReleaseYear(Integer):
    pass

class Duration(Integer):
    pass

class Album(String):
    pass

class Composers(String):
    pass

class LyricsExcerpt(String):
    pass

class RecordingLocation(String):
    pass

class ChartPosition(Integer):
    pass

class ParentGenre(String):
    pass

class EmergedDecade(String):
    pass

class Origins(String):
    pass

class Characteristics(String):
    pass

class PopularityPeak(String):
    pass

class InstrumentCategory(String):
    pass

class OriginRegion(String):
    pass

class FirstAppeared(String):
    pass

class InstrumentRange(String):
    pass

class Difficulty(String):
    pass


# ── Concrete Entity Types ────────────────────────────────────────
# Each type MUST define display_meta with icon + color + bg_color.

class Musician(Concept):
    flags = TypeFlags(name="musician")
    display_meta = DisplayMeta(icon="👤", color="#4CAF50", bg_color="#E8F5E9")

    birth_year: BirthYear | None = None
    death_year: DeathYear | None = None
    birth_place: BirthPlace | None = None
    real_name: RealName | None = None
    active_years: ActiveYears | None = None
    image_url: ImageUrl | None = None


class Band(Concept):
    flags = TypeFlags(name="band")
    display_meta = DisplayMeta(icon="🎸", color="#FF5722", bg_color="#FFEBE9")

    formed_year: FormedYear | None = None
    disbanded_year: DisbandedYear | None = None
    origin: Origin | None = None
    members_count: MembersCount | None = None
    band_status: BandStatus | None = None
    image_url: ImageUrl | None = None


class Song(Concept):
    flags = TypeFlags(name="song")
    display_meta = DisplayMeta(icon="🎵", color="#2196F3", bg_color="#E3F2FD")

    release_year: ReleaseYear | None = None
    duration: Duration | None = None
    album: Album | None = None
    composers: Composers | None = None
    lyrics_excerpt: LyricsExcerpt | None = None
    recording_location: RecordingLocation | None = None
    chart_position: ChartPosition | None = None


class Genre(Concept):
    flags = TypeFlags(name="genre")
    display_meta = DisplayMeta(icon="🎼", color="#9C27B0", bg_color="#F3E5F5")

    parent_genre: ParentGenre | None = None
    emerged_decade: EmergedDecade | None = None
    origins: Origins | None = None
    characteristics: Characteristics | None = None
    popularity_peak: PopularityPeak | None = None


class Instrument(Concept):
    flags = TypeFlags(name="instrument")
    display_meta = DisplayMeta(icon="🎹", color="#FF9800", bg_color="#FFF3E0")

    instrument_category: InstrumentCategory | None = None
    origin_region: OriginRegion | None = None
    first_appeared: FirstAppeared | None = None
    instrument_range: InstrumentRange | None = None
    difficulty: Difficulty | None = None
    image_url: ImageUrl | None = None
```

### 3.3 Schema Registration and Introspection

```python
# backend/app/models/registry.py

from type_bridge import SchemaManager
from app.models.graph_base import Concept, Arrow, GenericArrow, UnidentifiedFlyingConcept
from app.models.music_domain import (
    Musician, Band, Song, Genre, Instrument
)

# All concrete concept types — add new domain types here only
CONCEPT_TYPES = [Musician, Band, Song, Genre, Instrument, UnidentifiedFlyingConcept]
ARROW_TYPES = [GenericArrow]

def get_all_concept_classes():
    """Discover all concrete Concept subclasses."""
    return CONCEPT_TYPES

def get_all_arrow_classes():
    """Discover all concrete Arrow subclasses."""
    return ARROW_TYPES

def get_concept_class_by_name(type_name: str):
    """Look up a concrete concept class by its TypeDB name."""
    for cls in CONCEPT_TYPES:
        if cls.flags.name == type_name:
            return cls
    return None

def validate_registry():
    """Fail fast if any registered type is missing display_meta."""
    for cls in CONCEPT_TYPES:
        if not hasattr(cls, 'display_meta'):
            raise ValueError(f"Concept type {cls.__name__} missing display_meta")

def register_schema(db):
    """Register all models with TypeBridge and sync schema."""
    validate_registry()
    schema = SchemaManager(db)
    schema.register(Concept, Arrow, GenericArrow, UnidentifiedFlyingConcept, *CONCEPT_TYPES)
    schema.sync_schema()
    return schema

def introspect_concept_type(cls):
    """Extract a JSON-serializable schema descriptor for a concept class.
    
    Returns:
        {
            "type_name": "musician",
            "parent": "concept",
            "display": { "icon": "👤", "color": "#4CAF50", "bg_color": "#E8F5E9" },
            "attributes": [
                {"name": "birth_year", "value_type": "integer", "required": false},
                ...
            ]
        }
    """
    # Get all fields defined on this class (not inherited from Concept)
    own_annotations = {}
    for klass in cls.__mro__:
        if klass is Concept or klass is object:
            break
        if hasattr(klass, '__annotations__'):
            own_annotations.update(klass.__annotations__)

    attrs = []
    for field_name, field_type in own_annotations.items():
        if field_name in ('flags', 'display_meta'):
            continue
        is_optional = hasattr(field_type, '__origin__')
        value_type = _resolve_value_type(field_type)
        attrs.append({
            "name": field_name,
            "value_type": value_type,
            "required": not is_optional,
        })

    # Read display metadata from class
    display = None
    if hasattr(cls, 'display_meta'):
        dm = cls.display_meta
        display = {"icon": dm.icon, "color": dm.color, "bg_color": dm.bg_color}

    return {
        "type_name": cls.flags.name,
        "parent": "concept",
        "display": display,
        "attributes": attrs,
    }

def _resolve_value_type(field_type):
    """Map a TypeBridge attribute class to a JSON value type string."""
    from type_bridge import String, Integer, Double, Boolean, DateTime
    origin = getattr(field_type, '__origin__', None)
    if origin is not None:
        args = getattr(field_type, '__args__', ())
        field_type = args[0] if args else field_type
    
    for base, name in [(Integer, "integer"), (Double, "double"),
                       (Boolean, "boolean"), (DateTime, "datetime"),
                       (String, "string")]:
        if isinstance(field_type, type) and issubclass(field_type, base):
            return name
    return "string"
```

### 3.4 Generated TypeDB Schema

The TypeBridge `SchemaManager.sync_schema()` call generates TypeQL equivalent to:

```typeql
define

# ── Domain-independent layer ─────────────────────────────

attribute concept_uuid, value string;
attribute concept_label, value string;
attribute concept_description, value string;
attribute position_x, value double;
attribute position_y, value double;
attribute created_at, value datetime;
attribute updated_at, value datetime;

attribute arrow_uuid, value string;
attribute arrow_label_forward, value string;
attribute arrow_label_backward, value string;
attribute arrow_description, value string;

entity concept @abstract,
    owns concept_uuid @key,
    owns concept_label,
    owns concept_description,
    owns position_x,
    owns position_y,
    owns created_at,
    owns updated_at;

relation arrow @abstract,
    relates source,
    relates target,
    owns arrow_uuid @key,
    owns arrow_label_forward,
    owns arrow_label_backward,
    owns arrow_description,
    owns created_at,
    owns updated_at;

concept plays arrow:source;
concept plays arrow:target;

relation generic_arrow sub arrow;

entity unidentified_flying_concept sub concept;

# ── Domain-dependent layer: music ────────────────────────

attribute birth_year, value integer;
attribute death_year, value integer;
attribute birth_place, value string;
# ... all domain attributes ...

entity musician sub concept,
    owns birth_year,
    owns death_year,
    owns birth_place,
    owns real_name,
    owns active_years,
    owns image_url;

entity band sub concept,
    owns formed_year,
    owns disbanded_year,
    owns origin,
    owns members_count,
    owns band_status,
    owns image_url;

entity song sub concept,
    owns release_year,
    owns duration,
    owns album,
    owns composers,
    owns lyrics_excerpt,
    owns recording_location,
    owns chart_position;

entity genre sub concept,
    owns parent_genre,
    owns emerged_decade,
    owns origins,
    owns characteristics,
    owns popularity_peak;

entity instrument sub concept,
    owns instrument_category,
    owns origin_region,
    owns first_appeared,
    owns instrument_range,
    owns difficulty,
    owns image_url;
```

**Notable differences from previous version:**
- `concept_uuid` is `@key` (not `@unique`) — enables upsert and key-based role-player matching
- `arrow_uuid` is `@key` (not `@unique`) — same benefit for edge upsert
- `concept_type` attribute is **removed** — type information comes from the concrete subtype
- `wiki_content` attribute is **removed** — wiki persistence is out of scope for this migration

### 3.5 Extensibility

Adding a new domain (e.g., "literature knowledge graph") means:

1. Create `backend/app/models/literature_domain.py` with new subtypes (each with `display_meta`)
2. Add the new classes to `CONCEPT_TYPES` in `registry.py`
3. `SchemaManager.sync_schema()` picks them up automatically
4. The introspection API exposes them (with color + icon) to the frontend
5. **Zero changes** to core CRUD logic, API endpoints, or frontend code

---

## 4. Backend API Design

### 4.1 Schema Introspection Endpoint

```
GET /schema/concept-types
```

Returns the full introspectable schema for the frontend:

```json
{
  "concept_types": [
    {
      "type_name": "musician",
      "parent": "concept",
      "display": { "icon": "👤", "color": "#4CAF50", "bg_color": "#E8F5E9" },
      "attributes": [
        { "name": "birth_year", "value_type": "integer", "required": false, "label": "Birth Year" },
        { "name": "birth_place", "value_type": "string", "required": false, "label": "Birth Place" }
      ]
    },
    {
      "type_name": "band",
      "parent": "concept",
      "display": { "icon": "🎸", "color": "#FF5722", "bg_color": "#FFEBE9" },
      "attributes": []
    },
    {
      "type_name": "unidentified_flying_concept",
      "parent": "concept",
      "display": { "icon": "🛸", "color": "#607D8B", "bg_color": "#ECEFF1" },
      "attributes": []
    }
  ],
  "arrow_types": [
    {
      "type_name": "generic_arrow",
      "roles": ["source", "target"],
      "attributes": [
        { "name": "label_forward", "value_type": "string", "required": true },
        { "name": "label_backward", "value_type": "string", "required": true }
      ]
    }
  ],
  "base_attributes": [
    { "name": "concept_uuid", "value_type": "string", "required": true, "label": "UUID" },
    { "name": "label", "value_type": "string", "required": true },
    { "name": "description", "value_type": "string", "required": true },
    { "name": "position_x", "value_type": "double", "required": true },
    { "name": "position_y", "value_type": "double", "required": true }
  ]
}
```

### 4.2 Identity Strategy

```
┌─────────────────────────────────────────────────────────────────────┐
│  UUIDv7                │  Generated client-side at creation time.   │
│  -concept_uuid /       │  THE canonical identity across all layers. │
│   arrow_uuid-          │  Used as:                                  │
│                        │  - Y.js entitiesMap / edgesMap key          │
│                        │  - API route parameter                     │
│                        │  - TypeDB @key attribute                   │
│                        │  - Frontend graph node/edge ID             │
│                        │  - React Flow node ID                      │
├────────────────────────┼────────────────────────────────────────────┤
│  TypeDB iid            │  Internal-only. Never in APIs, Y.js,      │
│  -private-             │  or frontend. Used only inside backend     │
│                        │  for optional lookup optimization.         │
└────────────────────────┴────────────────────────────────────────────┘
```

**Lifecycle**:
1. Frontend generates UUIDv7 when user creates a node → stored as Y.js entitiesMap key and as `concept_uuid` field
2. Hocuspocus persists to TypeDB via API using `concept_uuid`
3. All GET/PATCH/DELETE use `concept_uuid` in the URL path
4. TypeDB iid exists but is never exposed outside the backend service layer

### 4.3 Graph CRUD Endpoints

All CRUD operates through the `Concept` abstract type via TypeBridge polymorphic queries. The concrete subtype is determined by the `type_name` field on create.

Nodes and edges are identified by their **UUIDv7** in URL paths.

```
# ── Concept CRUD ──────────────────────────────────────────

POST   /teams/{team_slug}/concepts
  Body: { "concept_uuid": "019471a8-...", "type_name": "musician", "label": "Luna Rivers",
          "description": "...", "position_x": 0, "position_y": 0,
          "attributes": { "birth_year": 1992, "birth_place": "Portland" } }
  -> Creates a Musician entity in TypeDB
  <- { "concept_uuid": "019471a8-...", "type_name": "musician", "label": "Luna Rivers", ... }

GET    /teams/{team_slug}/concepts
  -> Returns all concepts via polymorphic query on Concept, each with type_name derived from subtype

GET    /teams/{team_slug}/concepts/{concept_uuid}
  -> Returns one concept by UUID with all its typed attributes

PATCH  /teams/{team_slug}/concepts/{concept_uuid}
  Body: { "label": "New Name", "attributes": { "birth_year": 1993 } }
  -> Updates specific fields

DELETE /teams/{team_slug}/concepts/{concept_uuid}
  -> Deletes concept and all connected arrows

# ── Arrow CRUD ────────────────────────────────────────────

POST   /teams/{team_slug}/arrows
  Body: { "arrow_uuid": "019471b2-...", "source_concept_uuid": "019471a8-...",
          "target_concept_uuid": "019471a9-...",
          "label_forward": "member of", "label_backward": "has member",
          "description": "Active member from 1965-1970" }
  <- { "arrow_uuid": "019471b2-...", "type_name": "generic_arrow", ... }

GET    /teams/{team_slug}/arrows
  -> Returns all arrows, each with source/target concept_uuids

DELETE /teams/{team_slug}/arrows/{arrow_uuid}

# ── Bulk ──────────────────────────────────────────────────

POST   /teams/{team_slug}/graph
  Body: { "concepts": [...], "arrows": [...] }
  -> Upsert semantics via UUID key — used for full-graph reconciliation

GET    /teams/{team_slug}/graph
  -> Returns full graph as concepts + arrows — used by Hocuspocus onLoadDocument
```

### 4.4 Domain-Agnostic CRUD Implementation

```python
# backend/app/services/graph_service.py (sketch)

from app.models.registry import get_concept_class_by_name
from app.models.graph_base import (
    Concept, GenericArrow, UnidentifiedFlyingConcept,
    ConceptUuid, ConceptLabel, ConceptDescription,
    PositionX, PositionY, CreatedAt, UpdatedAt,
    ArrowUuid, ArrowLabelForward, ArrowLabelBackward, ArrowDescription,
)

class GraphService:
    """Domain-agnostic graph CRUD service.
    
    Team isolation is at the DATABASE level: each team has its own TypeDB
    database. The db parameter already points to the correct team database.
    
    Identity model:
    - UUIDv7 (concept_uuid / arrow_uuid): canonical public identity, used
      in all API routes and Y.js document structures.
    - TypeDB iid: internal-only, never exposed.
    """

    def __init__(self, db):
        self.db = db

    def create_concept(self, type_name: str, concept_uuid: str,
                       label: str, description: str,
                       position_x: float, position_y: float,
                       attributes: dict) -> dict:
        """Create a concept using the appropriate concrete TypeBridge class."""
        cls = get_concept_class_by_name(type_name)
        if cls is None:
            cls = UnidentifiedFlyingConcept

        now = datetime.utcnow()
        kwargs = {
            "concept_uuid": ConceptUuid(concept_uuid),
            "label": ConceptLabel(label),
            "description": ConceptDescription(description),
            "position_x": PositionX(position_x),
            "position_y": PositionY(position_y),
            "created_at": CreatedAt(now),
            "updated_at": UpdatedAt(now),
        }
        for attr_name, attr_value in attributes.items():
            attr_cls = _get_attribute_class(cls, attr_name)
            if attr_cls and attr_value is not None:
                kwargs[attr_name] = attr_cls(attr_value)

        entity = cls(**kwargs)
        manager = cls.manager(self.db)
        manager.put(entity)  # Upsert by key (concept_uuid)
        return _concept_to_response(entity)

    def get_all_concepts(self) -> list[dict]:
        """Polymorphic query: fetch all Concept subtypes in this database."""
        manager = Concept.manager(self.db)
        concepts = manager.all()
        return [_concept_to_response(c) for c in concepts]

    def get_concept_by_uuid(self, concept_uuid: str) -> dict:
        """Lookup by UUID key."""
        manager = Concept.manager(self.db)
        concept = manager.filter(concept_uuid=ConceptUuid(concept_uuid)).first()
        return _concept_to_response(concept)

    def update_concept(self, concept_uuid: str, updates: dict) -> dict:
        """Update arbitrary fields on a concept, looked up by UUID."""
        manager = Concept.manager(self.db)
        concept = manager.filter(concept_uuid=ConceptUuid(concept_uuid)).first()
        
        concept.updated_at = UpdatedAt(datetime.utcnow())
        for field, value in updates.items():
            attr_cls = _get_attribute_class(type(concept), field)
            if attr_cls:
                setattr(concept, field, attr_cls(value) if value is not None else None)
        
        type(concept).manager(self.db).update(concept)
        return _concept_to_response(concept)

    def delete_concept(self, concept_uuid: str):
        """Delete a concept by UUID and cascade-delete connected arrows."""
        concept = Concept.manager(self.db).filter(
            concept_uuid=ConceptUuid(concept_uuid)
        ).first()
        
        if concept:
            arrow_mgr = GenericArrow.manager(self.db)
            # Collect edges, deduplicate (handles self-loops)
            edges = set()
            for e in arrow_mgr.filter(source=concept).all():
                edges.add(id(e))
                arrow_mgr.delete(e)
            for e in arrow_mgr.filter(target=concept).all():
                if id(e) not in edges:
                    arrow_mgr.delete(e)
            type(concept).manager(self.db).delete(concept)


def _concept_to_response(concept) -> dict:
    """Convert a TypeBridge entity to an API/Yjs response dict.
    
    Derives type_name from the concrete class — never from a stored attribute.
    Does NOT include TypeDB iid.
    """
    result = concept.to_dict()
    result["type_name"] = type(concept).flags.name
    return result
```

### 4.5 Validation Strategy

Type-specific validation happens dynamically:

1. **Required field check**: All `Concept` base attributes are required. Domain-specific attributes are optional by default. The introspection data includes `required` flags.
2. **Type coercion**: The `_get_attribute_class()` helper maps field names to their TypeBridge attribute classes, ensuring `Integer` fields receive integers, etc.
3. **Unknown fields**: Attributes not defined on the target subtype are rejected with a 422 error
4. **Type change**: When a concept's `type_name` changes (e.g., unidentified_flying_concept → musician), the concept must be deleted and re-created as the new concrete subtype (TypeDB does not support changing an entity's type). The `concept_uuid` is preserved across the delete/recreate so that all references (Y.js, wiki roots, edge endpoints) remain stable.

---

## 5. Canonical Data Shapes

### 5.1 Design principle: schema-aligned names everywhere

The frontend, Y.js document, API, and TypeDB all use the **same field names** as defined in the TypeBridge schema. There is no adaptation layer or field-name remapping between layers.

This means the current frontend field names (`id`, `title`, `type`, `position`) are replaced by their TypeBridge equivalents (`concept_uuid`, `label`, `type_name`, `position_x`/`position_y`).

### 5.2 Concept shape in Y.js and API

```json
{
  "concept_uuid": "019471a8-1234-7abc-...",
  "type_name": "musician",
  "label": "Luna Rivers",
  "description": "Singer-songwriter from Portland",
  "position_x": 120.5,
  "position_y": 340.0,
  "birth_year": 1992,
  "birth_place": "Portland",
  "real_name": null,
  "active_years": "2010-present",
  "death_year": null,
  "image_url": null,
  "created_at": "2024-01-15T10:30:00",
  "updated_at": "2024-03-20T14:00:00"
}
```

Note: `type_name` is **derived** from the TypeDB subtype at read time. It is present in Y.js objects and API responses, but is NOT a persisted TypeDB attribute. On write, `type_name` determines which concrete TypeBridge class to instantiate.

### 5.3 Arrow shape in Y.js and API

```json
{
  "arrow_uuid": "019471b2-5678-7def-...",
  "type_name": "generic_arrow",
  "source_concept_uuid": "019471a8-1234-7abc-...",
  "target_concept_uuid": "019471a9-9876-7fed-...",
  "label_forward": "member of",
  "label_backward": "has member",
  "description": "Active member from 1965-1970",
  "created_at": "2024-01-15T10:30:00",
  "updated_at": "2024-01-15T10:30:00"
}
```

### 5.4 Y.Doc structure (new)

```javascript
entitiesMap = ydoc.getMap('entities')
// Key: concept_uuid (string UUIDv7)
// Value: concept object with schema-aligned field names
// { "019471a8-...": { concept_uuid, type_name, label, description, position_x, position_y, ... } }

entityIdsArray = ydoc.getArray('entityIds')
// Array of concept_uuid strings: ["019471a8-...", "019471a9-...", ...]

edgesMap = ydoc.getMap('edges')
// Key: arrow_uuid (string UUIDv7)
// Value: arrow object with schema-aligned field names
// { "019471b2-...": { arrow_uuid, type_name, source_concept_uuid, target_concept_uuid, ... } }
```

### 5.5 Frontend field name migration

| Current field | New field | Notes |
|---------------|-----------|-------|
| `id` (numeric) | `concept_uuid` (UUIDv7 string) | Canonical identity everywhere |
| `title` | `label` | Matches TypeBridge `ConceptLabel` |
| `type` | `type_name` | Derived from subtype, not stored |
| `description` | `description` | Unchanged |
| `position` (nested `{x, y}`) | `position_x`, `position_y` (flat doubles) | Matches TypeBridge `PositionX`, `PositionY` |
| `released` (derived pseudo-field) | Removed | Replaced by schema-driven subtitle logic |
| `source` / `target` (edge endpoints) | `source_concept_uuid` / `target_concept_uuid` | UUID-based references |

---

## 6. Y.js / TypeDB Synchronization Model

### 6.1 Architecture: Y.js for Real-Time, TypeDB for Persistence

Y.js and Hocuspocus are **retained** for real-time collaboration. TypeDB becomes the structured persistence layer, replacing the blob storage.

```mermaid
sequenceDiagram
    participant U1 as User 1
    participant U2 as User 2
    participant HP as Hocuspocus
    participant BE as Backend API
    participant TDB as TypeDB

    Note over U1,TDB: Initial Load
    U1->>HP: Connect WebSocket
    HP->>BE: GET /teams/slug/graph
    BE->>TDB: Polymorphic query
    TDB-->>BE: Concepts + Arrows
    BE-->>HP: JSON graph data
    HP->>HP: Populate Y.Doc from graph data
    HP-->>U1: Y.Doc sync

    Note over U1,TDB: User Edits - Real-Time
    U1->>HP: Y.js update in entitiesMap
    HP-->>U2: Y.js sync to other clients

    Note over U1,TDB: Debounced Persistence
    HP->>HP: onStoreDocument fires on debounce
    HP->>HP: Extract full graph from Y.Doc
    HP->>BE: POST /teams/slug/graph - full reconciliation
    BE->>TDB: Upsert all concepts and arrows by UUID
```

### 6.2 Sync Strategy: Full-Graph Reconciliation

The persistence strategy is **debounced full-graph reconciliation**, not per-change CRUD. This is simpler, closer to the current blob-persistence model, and avoids the complexity of deriving semantic CRUD operations from arbitrary Yjs CRDT updates.

```javascript
// hocuspocus-server/src/extensions/typedb-sync.js (sketch)

export function createTypeDBSyncExtension() {
  return {
    // On initial connect: load structured data from TypeDB
    onLoadDocument: async ({ document, documentName }) => {
      const teamSlug = getTeamSlug(documentName);
      const response = await fetch(`${BACKEND_URL}/teams/${teamSlug}/graph`);

      if (response.ok) {
        const { concepts, arrows } = await response.json();
        populateYDocFromGraph(document, concepts, arrows);
      }
      // If no data exists, seed from example-data.json
      // (same as current behavior, but using new schema-aligned shape)
    },

    // On store (debounced): full reconciliation
    onStoreDocument: async ({ document, documentName }) => {
      const teamSlug = getTeamSlug(documentName);
      const { concepts, arrows } = extractGraphFromYDoc(document);
      await fetch(`${BACKEND_URL}/teams/${teamSlug}/graph`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ concepts, arrows }),
      });
    },
  };
}
```

**Key helpers:**

- `populateYDocFromGraph(document, concepts, arrows)` — takes structured API response, populates Y.Doc's entitiesMap, entityIdsArray, and edgesMap
- `extractGraphFromYDoc(document)` — reads Y.Doc's entitiesMap and edgesMap, returns structured concept/arrow arrays for the API

Both helpers use the **same schema-aligned field names** as the TypeBridge definitions.

### 6.3 Consistency and Conflict Resolution

| Scenario | Strategy |
|----------|----------|
| Two users edit the same concept simultaneously | Y.js CRDT resolves — last-write-wins per field. TypeDB receives the merged result via next reconciliation. |
| User creates concept while offline | Y.js queues locally. On reconnect, Hocuspocus syncs to all clients, then persists to TypeDB on next debounced store. |
| TypeDB write fails | Hocuspocus logs the error, retries on next `onStoreDocument`. Y.Doc remains source of truth for live session. |
| Hocuspocus restarts | On `onLoadDocument`, loads structured data from TypeDB — reconstructs Y.Doc from individual entities. |
| Y.Doc drift from TypeDB | The `onStoreDocument` handler performs a **full reconciliation**: it reads the entire Y.Doc and upserts the full graph state to TypeDB by UUID key. |
| UUID conflict on bulk write | Backend uses upsert semantics via TypeBridge `manager.put()` on concept_uuid key. Conflicts are resolved by overwrite. |

---

## 7. Frontend Changes

### 7.1 Dynamic Schema Discovery

Replace the hardcoded [`entitySchema.js`](my-react-flow-app/src/utils/entitySchema.js) with a dynamic schema fetched from the backend.

```javascript
// src/hooks/useSchemaDiscovery.js (sketch)

import { useState, useEffect } from 'react';

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:8000';

export function useSchemaDiscovery() {
  const [schema, setSchema] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`${BACKEND_URL}/schema/concept-types`)
      .then(res => res.json())
      .then(data => {
        setSchema(data);
        setLoading(false);
      })
      .catch(err => {
        console.error('Failed to fetch schema', err);
        setLoading(false);
      });
  }, []);

  const getSchemaForType = (typeName) => {
    if (!schema) return [];
    const conceptType = schema.concept_types.find(t => t.type_name === typeName);
    return conceptType?.attributes || [];
  };

  const getEntityStyle = (typeName) => {
    if (!schema) return { icon: '🛸', color: '#607D8B', bg_color: '#ECEFF1' };
    const conceptType = schema.concept_types.find(t => t.type_name === typeName);
    return conceptType?.display || { icon: '🛸', color: '#607D8B', bg_color: '#ECEFF1' };
  };

  const getAvailableTypes = () => {
    if (!schema) return [];
    return schema.concept_types.map(t => t.type_name);
  };

  return { schema, loading, getSchemaForType, getEntityStyle, getAvailableTypes };
}
```

### 7.2 Files That Need Changes

| File | What changes | How |
|------|-------------|-----|
| [`entitySchema.js`](my-react-flow-app/src/utils/entitySchema.js) | Remove hardcoded schema | Replace with `useSchemaDiscovery()` |
| [`colorUtils.js`](my-react-flow-app/src/utils/colorUtils.js) | Remove hardcoded colors | Colors come from schema API `display.color` / `display.bg_color` |
| [`nodeValidation.js`](my-react-flow-app/src/utils/nodeValidation.js) | Schema-driven validation | `getSchemaForType()` uses dynamic schema; validate against `type_name` not `type` |
| [`App.jsx` getEntityStyle()](my-react-flow-app/src/App.jsx:273) | Remove hardcoded switch | Use `getEntityStyle()` from schema hook |
| [`App.jsx` entity rendering](my-react-flow-app/src/App.jsx:289) | Use schema-aligned names | `label` not `title`, `position_x`/`position_y` not `position`, `concept_uuid` not `id` |
| [`App.jsx` `released` display](my-react-flow-app/src/App.jsx:303) | Replace with schema-driven subtitle | Use domain-specific attribute from introspected schema instead of hardcoded `released` pseudo-field |
| [`App.jsx` footer legend](my-react-flow-app/src/App.jsx:934) | Generate from schema | Build legend dynamically from `getAvailableTypes()` + `getEntityStyle()` |
| [`AttributeForm.jsx`](my-react-flow-app/src/components/AttributeForm.jsx) | Dynamic field rendering | Already data-driven, change schema source to `useSchemaDiscovery()` |
| [`CustomNode.jsx`](my-react-flow-app/src/components/CustomNode.jsx) | Entity colors + labels | Derive from dynamic schema; use `label` not `title` |
| [`TodoDrawer.jsx`](my-react-flow-app/src/components/TodoDrawer.jsx:10) | Remove hardcoded colors | Derive from schema `display.color` |
| [`WikiLinkColorPlugin.js`](my-react-flow-app/src/plugins/WikiLinkColorPlugin.js) | Entity color mapping | Derive from dynamic schema |
| [`useGraphYjsBinding.js`](my-react-flow-app/src/hooks/useGraphYjsBinding.js) | Schema-aligned field names | Use `concept_uuid` as key, `label` not `title`, flat `position_x`/`position_y` |
| [`knowledgeGraphAtoms.js`](my-react-flow-app/src/store/knowledgeGraphAtoms.js) | String-based atom family | `entityAtomFamily` keyed by UUID strings, not numeric IDs |
| [`DetailPanel.jsx`](my-react-flow-app/src/components/DetailPanel.jsx) | UUID-based lookups | Remove all `parseInt()` on node IDs |
| [`useWikiYjsBinding.js`](my-react-flow-app/src/hooks/useWikiYjsBinding.js) | UUID-based wiki roots | Wiki roots keyed by `concept_uuid` instead of numeric ID |

### 7.3 Schema Caching Strategy

- Fetch schema once on app startup (before first render)
- Store in a Jotai atom (`schemaAtom`) for global access
- Re-fetch on explicit user action or after a configurable TTL
- Schema is unlikely to change during a session (it's deployment-time config)

### 7.4 Y.js Collaboration Layer: Retained

The Y.js/Hocuspocus layer is **retained** for real-time collaboration. The frontend continues to:
1. Write to Y.js maps (entities, edges) via [`useGraphYjsBinding`](my-react-flow-app/src/hooks/useGraphYjsBinding.js)
2. Read from Jotai atoms (which Y.js observers keep in sync)
3. Hocuspocus syncs between clients in real-time

The changes are:
- Hocuspocus now loads/stores structured data to/from TypeDB instead of a blob
- Y.js map keys are UUIDv7 strings instead of numeric IDs
- All field names match the TypeBridge schema definitions

---

## 8. Wiki Persistence: Out of Scope

### 8.1 Why wiki persistence is separate from graph persistence

The current collaborative wiki implementation has three distinct representations:

1. **Static markdown seed files** in `knowledge-graph/wiki/` — used only for initial seeding
2. **Wiki registry** in `wikisMap` — a lightweight Y.Map that tracks which entities have wiki roots (stores `'registered'` strings, not content)
3. **Live collaborative wiki content** — stored in separate top-level Yjs XML roots via `ydoc.get('wiki-root-{entityId}', Y.XmlElement)`, managed by Lexical's CollaborationPlugin

The live collaborative wiki content does **not** exist as a string attribute on concept entities, and it does **not** exist inside `wikisMap`. It lives in Yjs XML roots that are part of the same Y.Doc but are structurally independent from the graph entities/edges maps.

### 8.2 What this means for the migration

This migration covers **only graph node/edge structured persistence**:
- Concept entities with their attributes → TypeDB entities
- Arrow relations with their attributes → TypeDB relations

The collaborative wiki continues to be persisted through whatever mechanism the Y.Doc uses (currently the blob snapshot persists the entire doc including wiki XML roots).

### 8.3 Future options for wiki persistence

When wiki persistence becomes a priority, the options are:

1. **Snapshot materialization**: On each persistence cycle, serialize each wiki XML root to markdown/HTML and store it as a derived attribute — useful for search and export
2. **Separate wiki document store**: Persist wiki Yjs state in a dedicated store (not TypeDB) optimized for collaborative document storage
3. **Hybrid**: Store a derived snapshot in TypeDB for queries, keep Yjs state for collaboration

This is a separate design decision to be made later.

---

## 9. Error Handling and Schema Evolution

### 9.1 Error Handling

| Error scenario | Handling |
|---------------|----------|
| TypeDB down during write | Hocuspocus logs the error, retries on next `onStoreDocument`. Y.Doc remains source of truth for live session. Backend returns 503. |
| Invalid attribute type on create | API returns 422 with details. Frontend shows validation error. |
| UUID conflict on bulk write | Backend uses upsert semantics via `manager.put()`. Last write wins. |
| Schema introspection fails | Frontend falls back to cached schema. If no cache, shows degraded UI with generic concept forms. |

### 9.2 Schema Evolution

| Change | How to handle |
|--------|---------------|
| Add new concept subtype | Add class to domain module with `display_meta`, add to `CONCEPT_TYPES` in registry, re-run `sync_schema()`. Frontend picks it up via schema API. |
| Add attribute to existing type | Add field to the TypeBridge class, re-run `sync_schema()`. Existing entities get `None` for the new field. |
| Rename attribute | Migration script: read old, write new, delete old. Update TypeBridge class. |
| Deprecate a type | Stop creating new instances. Add a `deprecated: true` flag to the schema introspection response. Frontend hides it from creation UI but still renders existing instances. |
| Change attribute type | Not supported by TypeDB in-place. Requires migration: create new attribute, copy data, delete old. |
| Type change on concept | Delete old entity, create new entity with same `concept_uuid`. All references (edges, wiki roots) remain stable because they use the UUID, not the TypeDB iid. |

---

## 10. Cutover Strategy

### 10.1 Reset-and-Reseed

This is a **clean cutover**, not a data migration.

**Pre-deployment:**
1. Delete all `ydoc` entities from all team databases (or drop and recreate databases)
2. Deploy the new backend with TypeBridge models and structured CRUD endpoints
3. Deploy the new Hocuspocus with structured sync extension
4. Deploy the new frontend with schema-aligned field names

**First startup after deployment:**
1. Hocuspocus `onLoadDocument` calls `GET /teams/{slug}/graph` — gets empty response
2. Hocuspocus seeds from `example-data.json` using the **new schema-aligned shape** (UUIDv7 IDs, `label` not `title`, flat `position_x`/`position_y`, etc.)
3. Hocuspocus `onStoreDocument` writes the seeded graph to TypeDB as structured concept/arrow records
4. Subsequent loads reconstruct Y.Doc from structured TypeDB data

### 10.2 Seed Data Transformation

The current seed logic in [`loadSeedData()`](hocuspocus-server/src/index.js:45) and [`seedDocument()`](hocuspocus-server/src/index.js:114) must change to emit the new canonical shape:

**Current seed output (old shape):**
```json
{ "id": 1, "title": "Luna Rivers", "type": "musician", "position": { "x": 500, "y": 200 }, ... }
```

**New seed output (schema-aligned shape):**
```json
{ "concept_uuid": "019471a8-...", "type_name": "musician", "label": "Luna Rivers",
  "position_x": 500, "position_y": 200, "description": "...", ... }
```

UUIDs are generated deterministically during seeding (e.g., UUIDv7 from a stable seed per entity) so that reseeds produce consistent identifiers.

### 10.3 What gets removed

After cutover validation:
- `GET/PUT /teams/{slug}/ydoc` endpoints
- `ydoc` entity type from TypeDB schema
- `createPersistenceExtension()` blob logic from Hocuspocus
- Old `entitySchema.js`, `colorUtils.js` hardcoded schema (replaced by dynamic schema)
- Numeric ID assumptions throughout frontend

---

## 11. Auth: Room/Team Verification

The backend auth endpoint [`POST /auth/verify`](backend/app/routers/auth.py:70) currently accepts a `document_name` field but ignores it. Once structured persistence routes the team slug to a specific TypeDB database, this gap becomes a security concern.

**Required fix**: The `/auth/verify` endpoint should extract the team slug from `document_name` (stripping the `team-` prefix) and verify it matches the `team_slug` claim in the JWT token. If they don't match, return 401.

---

## 12. Phased Rollout

### Phase 1: TypeBridge Models + Schema Sync

**Goal**: Define the two-layer TypeBridge model hierarchy and verify schema generation against TypeDB.

- [ ] Install `type-bridge` in backend requirements
- [ ] Create `backend/app/models/graph_base.py` with `Concept`, `Arrow`, `GenericArrow`, `UnidentifiedFlyingConcept`
- [ ] Create `backend/app/models/music_domain.py` with `Musician`, `Band`, `Song`, `Genre`, `Instrument` — each with `display_meta`
- [ ] Create `backend/app/models/registry.py` with registration, validation, and introspection
- [ ] Write a test that registers all models and syncs schema to a test TypeDB database
- [ ] Verify the generated TypeQL matches expected schema (no `concept_type`, no `wiki_content`, `@key` on UUIDs)

**Entry criteria**: None
**Exit criteria**: `SchemaManager.sync_schema()` runs without error; TypeDB contains all expected entity and relation types with correct key/ownership annotations

---

### Phase 2: Backend Graph CRUD API

**Goal**: Implement and test the CRUD endpoints for concepts and arrows, operating through TypeBridge with UUID-based routing.

- [ ] Create `backend/app/services/graph_service.py` with domain-agnostic CRUD using UUID keys
- [ ] Create `backend/app/routers/graph_v2.py` with new endpoints (mounted alongside old `/ydoc` routes during development)
- [ ] Implement `POST /teams/{slug}/concepts` with `type_name` → subtype class dispatch
- [ ] Implement `GET /teams/{slug}/concepts` with `type_name` derived from concrete subtype
- [ ] Implement `GET /teams/{slug}/concepts/{concept_uuid}`
- [ ] Implement `PATCH /teams/{slug}/concepts/{concept_uuid}`
- [ ] Implement `DELETE /teams/{slug}/concepts/{concept_uuid}` with edge cascade (deduplicated for self-loops)
- [ ] Implement `POST /teams/{slug}/arrows`, `GET /teams/{slug}/arrows`, `DELETE /teams/{slug}/arrows/{arrow_uuid}`
- [ ] Implement `GET /teams/{slug}/graph` (full graph read) and `POST /teams/{slug}/graph` (bulk upsert by UUID)
- [ ] Write integration tests for all CRUD operations
- [ ] Verify polymorphic queries return correct concrete types with derived `type_name`

**Entry criteria**: Phase 1 complete
**Exit criteria**: All CRUD endpoints pass integration tests; UUID-based upsert works; polymorphic reads work correctly

---

### Phase 3: Schema Introspection API + Auth Fix

**Goal**: Expose the schema — including color + icon per type — to the frontend via a REST endpoint. Fix room/team auth verification.

- [ ] Implement `GET /schema/concept-types` endpoint
- [ ] Include display metadata (icon, color, bg_color) from `display_meta` in schema response
- [ ] Include attribute metadata (name, value_type, required, label) for each type
- [ ] Include arrow type information
- [ ] Write tests for the introspection endpoint
- [ ] Verify adding a new TypeBridge subclass with `display_meta` automatically exposes it
- [ ] Fix `/auth/verify` to validate `document_name` team slug matches token `team_slug`

**Entry criteria**: Phase 1 complete (can run in parallel with Phase 2)
**Exit criteria**: `GET /schema/concept-types` returns complete, accurate schema with display metadata for all registered types; auth verifies room/team alignment

---

### Phase 4: Hocuspocus Structured Persistence + Reseed

**Goal**: Replace blob persistence with structured TypeDB sync. Transform seed data to new schema-aligned shape.

- [ ] Create `hocuspocus-server/src/extensions/typedb-sync.js`
- [ ] Implement `onLoadDocument`: fetch structured graph → populate Y.Doc with schema-aligned shape
- [ ] Implement `onStoreDocument`: extract Y.Doc → upsert to structured TypeDB API (full reconciliation)
- [ ] Implement helper: `populateYDocFromGraph(document, concepts, arrows)` using schema-aligned field names
- [ ] Implement helper: `extractGraphFromYDoc(document)` using schema-aligned field names
- [ ] Update `loadSeedData()` and `seedDocument()` to emit new shape (UUIDv7, `label` not `title`, flat positions, `type_name` not `type`)
- [ ] Test: Hocuspocus restart → loads from structured data → Y.Doc matches
- [ ] Test: Create/edit/delete concepts → TypeDB receives structured changes via reconciliation
- [ ] Test: Reseed on empty database → structured data visible in TypeDB

**Entry criteria**: Phase 2 complete
**Exit criteria**: Hocuspocus loads/stores graph data via structured API. Round-trip test passes (write via Y.js → read from TypeDB → matches). Seed data uses new shape.

---

### Phase 5: Frontend Schema Alignment + Dynamic Schema

**Goal**: Replace all hardcoded entity type references AND adopt schema-aligned field names throughout frontend code.

- [ ] Create `src/hooks/useSchemaDiscovery.js`
- [ ] Create `schemaAtom` in Jotai store for global schema cache
- [ ] Refactor `useGraphYjsBinding.js` to use schema-aligned names (`concept_uuid`, `label`, `position_x`/`position_y`)
- [ ] Refactor `knowledgeGraphAtoms.js` to key `entityAtomFamily` by UUID strings
- [ ] Refactor `App.jsx` entity rendering to use `label` instead of `title`, schema-driven styles instead of hardcoded switch
- [ ] Remove `released` pseudo-field — replace with schema-driven subtitle from introspectable domain attributes
- [ ] Refactor `DetailPanel.jsx` to remove all `parseInt()` on IDs
- [ ] Refactor `entitySchema.js` to use dynamic schema (or remove entirely)
- [ ] Refactor `colorUtils.js` to derive colors from schema `display.color` / `display.bg_color`
- [ ] Refactor `nodeValidation.js` to use dynamic schema for required field checks
- [ ] Refactor `AttributeForm.jsx` to use dynamic schema source
- [ ] Refactor `CustomNode.jsx` colors and labels to derive from schema
- [ ] Refactor `TodoDrawer.jsx` to derive type colors from schema instead of hardcoded HSL map
- [ ] Refactor `WikiLinkColorPlugin.js` to derive entity colors from schema
- [ ] Refactor `App.jsx` footer legend to generate dynamically from schema
- [ ] Refactor type selector dropdowns to list types from schema
- [ ] Update `useWikiYjsBinding.js` wiki roots to key by `concept_uuid` instead of numeric ID
- [ ] Test: Add a new TypeBridge subtype on backend → it appears in the frontend UI without code changes
- [ ] Handle schema loading state and fallback

**Entry criteria**: Phase 3 complete
**Exit criteria**: Zero hardcoded entity type references in frontend code. Zero numeric ID assumptions. All field names match TypeBridge schema. Adding a new backend model automatically creates new UI capabilities.

---

### Phase 6: Cleanup and Hardening

**Goal**: Remove legacy code, add monitoring, document the new architecture.

- [ ] Remove `GET/PUT /teams/{slug}/ydoc` endpoints
- [ ] Remove `ydoc` entity type from TypeDB schema
- [ ] Remove `createPersistenceExtension()` blob logic from Hocuspocus
- [ ] Remove old `entitySchema.js` and `colorUtils.js` (if not already removed)
- [ ] Update `ARCHITECTURE.md` to describe the new data flow
- [ ] Add health check for TypeDB structured data
- [ ] Add monitoring for sync failures between Y.js and TypeDB
- [ ] Update E2E tests for new persistence model with UUID-based identities and schema-aligned field names
- [ ] Load test: concurrent users editing → TypeDB consistency check

**Entry criteria**: All previous phases complete and validated
**Exit criteria**: No legacy blob code remains. System is fully structured, monitored, and documented.

---

## 13. Dependency Graph Between Phases

```mermaid
flowchart TD
    P1[Phase 1: TypeBridge Models] --> P2[Phase 2: Backend CRUD API]
    P1 --> P3[Phase 3: Schema Introspection + Auth Fix]
    P2 --> P4[Phase 4: Hocuspocus Structured Persistence + Reseed]
    P3 --> P5[Phase 5: Frontend Schema Alignment + Dynamic Schema]
    P4 --> P6[Phase 6: Cleanup and Hardening]
    P5 --> P6
```

Phases 2 and 3 can run **in parallel** after Phase 1.
Phase 5 can start as soon as Phase 3 is done (independent of Phase 4).
Phase 6 requires everything else to be complete.

---

## 14. Risks and Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| TypeBridge does not support needed introspection | Backend cannot expose schema dynamically | Build a thin registry on top of Python `__annotations__` and TypeBridge `TypeFlags` — already sketched in registry.py |
| Y.Doc drift from TypeDB after reconciliation | Data inconsistency | Full reconciliation on every `onStoreDocument`; periodic consistency checks comparing Y.Doc extraction and TypeDB read |
| TypeDB performance with structured queries | Slower than blob read/write | Structured queries are more granular but also more cacheable; `GET /graph` is read-once on connect |
| Frontend schema loading delay | Blank UI on startup | Cache schema aggressively; schema is small; inline a default schema in the bundle as fallback |
| `display_meta` missing on a type | Frontend renders broken UI | `validate_registry()` at startup fails fast if any `CONCEPT_TYPES` entry is missing `display_meta` |
| Self-loop edge double-deletion | Error during concept delete | Explicit deduplication in delete path before deleting edges |
| Type change breaks edge references | Edges point to deleted entity | Preserved `concept_uuid` across delete/recreate keeps all UUID-based references stable |
| Seed data produces inconsistent UUIDs on reseed | Graph identity instability | Generate UUIDs deterministically from stable seed identifiers during initial seeding |
| Wiki roots keyed by old numeric IDs | Wiki content orphaned after UUID migration | Part of the reset-and-reseed — all wiki state is also reset, wiki roots will be re-created with UUID keys |
