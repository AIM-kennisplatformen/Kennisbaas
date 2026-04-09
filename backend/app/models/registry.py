from typing import get_args

from type_bridge import Boolean, DateTime, Double, Integer, SchemaManager, String

from app.models.graph_base import Arrow, Concept, GenericArrow, UnidentifiedFlyingConcept
from app.models.music_domain import Band, Genre, Instrument, Musician, Song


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
        if not hasattr(cls, "display_meta"):
            raise ValueError(f"Concept type {cls.__name__} missing display_meta")


def register_schema(db):
    """Register all models with TypeBridge and sync schema."""

    validate_registry()
    schema = SchemaManager(db)
    schema.register(Concept, Arrow, *ARROW_TYPES, *CONCEPT_TYPES)
    schema.sync_schema(skip_if_exists=True)
    return schema


def introspect_concept_type(cls):
    """Extract a JSON-serializable schema descriptor for a concept class.

    Returns:
        {
            "type_name": "musician",
            "parent": "concept",
            "display": {"icon": "👤", "color": "#4CAF50", "bg_color": "#E8F5E9"},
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
        if field_name in ("flags", "display_meta"):
            continue

        resolved_type, is_optional = _unwrap_optional(field_type)
        value_type = _resolve_value_type(resolved_type)
        attrs.append(
            {
                "name": field_name,
                "value_type": value_type,
                "required": not is_optional,
            }
        )

    display = None
    if hasattr(cls, "display_meta"):
        dm = cls.display_meta
        display = {"icon": dm.icon, "color": dm.color, "bg_color": dm.bg_color}

    return {
        "type_name": cls.flags.name,
        "parent": "concept",
        "display": display,
        "attributes": attrs,
    }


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
