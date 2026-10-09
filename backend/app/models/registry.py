from dataclasses import dataclass
from typing import get_args, get_origin

from type_bridge import Boolean, DateTime, Double, Integer, SchemaManager, String

from app.models.culinary_domain import Chef, Cuisine, Dish, Restaurant, Technique
from app.models.demand_domain import DemandArrow, Problem, Solution
from app.models.graph_base import Arrow, Concept, GenericArrow, UnidentifiedFlyingConcept
from app.models.graph_stream import GraphAppliedBatch, GraphStream
from app.models.music_domain import Band, Genre, Instrument, Musician, Song


@dataclass(frozen=True)
class SchemaDefinition:
    schema_name: str
    label: str
    description: str
    concept_types: tuple[type[Concept], ...]
    arrow_types: tuple[type[Arrow], ...]
    graph_subset_field: str | None = None
    default_graph_subset_values: tuple[str, ...] = ()


COMMON_CONCEPT_TYPES: tuple[type[Concept], ...] = (UnidentifiedFlyingConcept,)
COMMON_ARROW_TYPES: tuple[type[Arrow], ...] = (GenericArrow,)

SCHEMA_DEFINITIONS: dict[str, SchemaDefinition] = {
    "music": SchemaDefinition(
        schema_name="music",
        label="Music",
        description="Musicians, bands, songs, genres, and instruments.",
        concept_types=(Musician, Band, Song, Genre, Instrument) + COMMON_CONCEPT_TYPES,
        arrow_types=COMMON_ARROW_TYPES,
    ),
    "culinary": SchemaDefinition(
        schema_name="culinary",
        label="Culinary",
        description="Chefs, restaurants, dishes, cuisines, and techniques.",
        concept_types=(Chef, Restaurant, Cuisine, Technique, Dish) + COMMON_CONCEPT_TYPES,
        arrow_types=COMMON_ARROW_TYPES,
    ),
    "demand": SchemaDefinition(
        schema_name="demand",
        label="DEMAND",
        description="Problem/solution knowledge graph for the DEMAND data-competence domains.",
        concept_types=(Problem, Solution) + COMMON_CONCEPT_TYPES,
        arrow_types=(DemandArrow,),
        graph_subset_field="domain",
        default_graph_subset_values=(
            "AI Engineering",
            "Cross-cutting",
            "Data Governance",
            "Data Quality",
            "Data Semantics Description",
            "Data Spaces",
            "DataOps",
            "Responsible Data",
        ),
    ),
}


def normalize_schema_name(schema_name: str | None) -> str | None:
    if schema_name is None:
        return None

    normalized = schema_name.strip().lower()
    return normalized or None


def list_schema_catalog() -> list[dict[str, str]]:
    return [
        {
            "schema_name": definition.schema_name,
            "label": definition.label,
            "description": definition.description,
        }
        for definition in SCHEMA_DEFINITIONS.values()
    ]


def get_schema_definition(schema_name: str | None) -> SchemaDefinition | None:
    normalized = normalize_schema_name(schema_name)
    if normalized is None:
        return None
    return SCHEMA_DEFINITIONS.get(normalized)


def require_schema_definition(schema_name: str) -> SchemaDefinition:
    definition = get_schema_definition(schema_name)
    if definition is None:
        raise ValueError(f"Unknown schema '{schema_name}'")
    return definition


def get_all_concept_classes(schema_name: str):
    """Discover all concrete Concept subclasses for a named schema."""

    return list(require_schema_definition(schema_name).concept_types)


def get_all_arrow_classes(schema_name: str):
    """Discover all concrete Arrow subclasses for a named schema."""

    return list(require_schema_definition(schema_name).arrow_types)


def get_arrow_class_by_name(type_name: str, schema_name: str):
    """Look up a concrete arrow class by its TypeDB name within a schema."""

    for cls in get_all_arrow_classes(schema_name):
        if cls.flags.name == type_name:
            return cls
    return None


def get_concept_class_by_name(type_name: str, schema_name: str):
    """Look up a concrete concept class by its TypeDB name within a schema."""

    for cls in get_all_concept_classes(schema_name):
        if cls.flags.name == type_name:
            return cls
    return None


def validate_registry(schema_name: str):
    """Fail fast if any registered concept type is missing display_meta."""

    for cls in get_all_concept_classes(schema_name):
        if not hasattr(cls, "display_meta"):
            raise ValueError(f"Concept type {cls.__name__} missing display_meta")


def register_schema(db, schema_name: str):
    """Register a specific domain schema with TypeBridge and sync it."""

    schema_definition = require_schema_definition(schema_name)
    validate_registry(schema_name)
    schema = SchemaManager(db)
    schema.register(Concept, Arrow, GraphStream, GraphAppliedBatch, *schema_definition.arrow_types, *schema_definition.concept_types)
    schema.sync_schema(skip_if_exists=True)
    if schema_definition.graph_subset_field:
        _ensure_subset_cardinality(db, schema_definition)
    return schema


def _ensure_subset_cardinality(db, definition: SchemaDefinition) -> None:
    """Idempotently widen an existing subset ownership to multi-value.

    TypeDB currently permits one schema element per redefine query, so each
    concrete concept type gets its own schema transaction. New databases
    already have the correct cardinality and accept the same redefine.
    """

    field_name = definition.graph_subset_field
    if not field_name:
        return
    for concept_cls in definition.concept_types:
        annotations = getattr(concept_cls, "__annotations__", {})
        field_type = annotations.get(field_name)
        if get_origin(field_type) is not list:
            continue
        attribute_info = concept_cls.get_all_attributes().get(field_name)
        if attribute_info is None:
            continue
        type_name = concept_cls.flags.name
        attribute_name = attribute_info.typ.get_attribute_name()
        try:
            with db.transaction("schema") as tx:
                tx.execute(
                    f"redefine {type_name} owns {attribute_name} @card(0..);"
                )
        except Exception as exc:
            # TypeDB reports an identical redefine as an error rather than a
            # no-op. This is the expected path for newly provisioned databases.
            message = str(exc)
            if "REX27" not in message or "already defined identically" not in message:
                raise


# Fields that are internal metadata and should be excluded from attribute introspection.
_INTROSPECTION_SKIP_FIELDS = frozenset(
    {
        "flags",
        "display_meta",
        "form_attributes",
        "needed_attributes",
        "subtitle_attributes",
        "wiki_template",
    }
)


def introspect_concept_type(cls):
    """Extract a JSON-serializable schema descriptor for a concept class.

    Returns:
        {
            "type_name": "musician",
            "parent": "concept",
            "display": {"icon": "👤", "color": "#4CAF50", "bg_color": "#E8F5E9"},
            "form_attributes": ["birth_year", "birth_place", ...],
            "needed_attributes": ["birth_year", "birth_place"],
            "subtitle_attributes": ["release_year", "album"],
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
        if hasattr(klass, "__annotations__"):
            own_annotations.update(klass.__annotations__)

    attrs = []
    for field_name, field_type in own_annotations.items():
        if field_name in _INTROSPECTION_SKIP_FIELDS:
            continue

        resolved_type, is_optional = _unwrap_optional(field_type)
        is_multi_valued = get_origin(resolved_type) is list
        if is_multi_valued:
            item_types = get_args(resolved_type)
            resolved_type = item_types[0] if item_types else String
        value_type = _resolve_value_type(resolved_type)
        attr_descriptor = {
            "name": field_name,
            "value_type": value_type,
            "required": not is_optional and not is_multi_valued,
            "multi_valued": is_multi_valued,
        }

        # Include enum options if the attribute type declares them
        resolved_options = getattr(resolved_type, "options", None)
        if resolved_options and isinstance(resolved_options, (list, tuple)):
            attr_descriptor["options"] = list(resolved_options)

        attrs.append(attr_descriptor)

    display = None
    if hasattr(cls, "display_meta"):
        dm = cls.display_meta
        display = {"icon": dm.icon, "color": dm.color, "bg_color": dm.bg_color}

    result = {
        "type_name": cls.flags.name,
        "parent": "concept",
        "display": display,
        "attributes": attrs,
    }

    # Include ordered UI metadata only when declared on the class.
    form_attrs = getattr(cls, "form_attributes", None)
    if isinstance(form_attrs, (list, tuple)):
        result["form_attributes"] = list(form_attrs)

    needed_attrs = getattr(cls, "needed_attributes", None)
    if needed_attrs and isinstance(needed_attrs, (list, tuple)):
        result["needed_attributes"] = list(needed_attrs)

    # Ordered domain attributes rendered as node subtitle lines. Omit the key
    # when a type does not declare this metadata so older schema descriptors
    # retain their existing shape and frontend behavior.
    subtitle_attrs = getattr(cls, "subtitle_attributes", None)
    if isinstance(subtitle_attrs, (list, tuple)):
        result["subtitle_attributes"] = list(subtitle_attrs)

    # Markdown template used to prefill a node's wiki content on creation.
    # Always emitted (empty string when the type declares no template).
    result["wiki_template"] = getattr(cls, "wiki_template", "") or ""

    return result


def _unwrap_optional(field_type):
    args = get_args(field_type)
    if args and type(None) in args:
        non_none_args = [arg for arg in args if arg is not type(None)]
        if non_none_args:
            return non_none_args[0], True
    return field_type, False


def _resolve_value_type(field_type):
    """Map a TypeBridge attribute class to a JSON value type string."""

    for base, name in [
        (Integer, "integer"),
        (Double, "double"),
        (Boolean, "boolean"),
        (DateTime, "datetime"),
        (String, "string"),
    ]:
        if isinstance(field_type, type) and issubclass(field_type, base):
            return name
    return "string"
