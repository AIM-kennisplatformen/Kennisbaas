from __future__ import annotations

from typing import Any, get_args

from fastapi import APIRouter
from type_bridge import Boolean, DateTime, Double, Integer, String

from app.models.graph_base import Arrow, Concept
from app.models.registry import (
    get_all_arrow_classes,
    get_all_concept_classes,
    introspect_concept_type,
)


router = APIRouter(prefix="/schema", tags=["schema"])

BASE_ATTRIBUTE_NAMES = (
    "concept_uuid",
    "label",
    "description",
    "position_x",
    "position_y",
)

BASE_ATTRIBUTE_LABELS = {
    "concept_uuid": "UUID",
}

ARROW_EXCLUDED_FIELDS = {
    "source",
    "target",
    "arrow_uuid",
    "created_at",
    "updated_at",
}

OPTIONAL_ARROW_FIELDS = {"description"}


@router.get("/concept-types")
async def get_concept_types() -> dict[str, list[dict[str, Any]]]:
    """Return the full introspectable schema for the frontend."""

    concept_types = []
    for cls in get_all_concept_classes():
        type_info = introspect_concept_type(cls)
        type_info["attributes"] = [
            {
                **attribute,
                "label": _field_name_to_label(attribute["name"]),
            }
            for attribute in type_info.get("attributes", [])
        ]
        concept_types.append(type_info)

    arrow_types = [_introspect_arrow_type(cls) for cls in get_all_arrow_classes()]

    return {
        "concept_types": concept_types,
        "arrow_types": arrow_types,
        "base_attributes": _introspect_base_attributes(),
    }


def _field_name_to_label(name: str) -> str:
    """Convert snake_case field names into human-readable labels."""

    return BASE_ATTRIBUTE_LABELS.get(name, name.replace("_", " ").title())


def _introspect_base_attributes() -> list[dict[str, Any]]:
    """Build base concept attributes from the Concept class annotations."""

    annotations = getattr(Concept, "__annotations__", {})
    base_attributes = []

    for field_name in BASE_ATTRIBUTE_NAMES:
        field_type = annotations[field_name]
        resolved_type, is_optional = _unwrap_optional(field_type)
        base_attributes.append(
            {
                "name": field_name,
                "value_type": _resolve_value_type(resolved_type),
                "required": not is_optional,
                "label": _field_name_to_label(field_name),
            }
        )

    return base_attributes


def _introspect_arrow_type(cls: type[Arrow]) -> dict[str, Any]:
    """Extract a JSON-serializable schema descriptor for an arrow type."""

    annotations: dict[str, Any] = {}
    for klass in reversed(cls.__mro__):
        if klass is object:
            continue
        if hasattr(klass, "__annotations__"):
            annotations.update(klass.__annotations__)

    attributes = []
    for field_name, field_type in annotations.items():
        if field_name in ARROW_EXCLUDED_FIELDS:
            continue

        resolved_type, is_optional = _unwrap_optional(field_type)
        attributes.append(
            {
                "name": field_name,
                "value_type": _resolve_value_type(resolved_type),
                "required": False if field_name in OPTIONAL_ARROW_FIELDS else not is_optional,
            }
        )

    return {
        "type_name": cls.flags.name,
        "roles": ["source", "target"],
        "attributes": attributes,
    }


def _unwrap_optional(field_type: Any) -> tuple[Any, bool]:
    args = get_args(field_type)
    if args and type(None) in args:
        non_none_args = [arg for arg in args if arg is not type(None)]
        if non_none_args:
            return non_none_args[0], True
    return field_type, False


def _resolve_value_type(field_type: Any) -> str:
    for base_type, name in (
        (Integer, "integer"),
        (Double, "double"),
        (Boolean, "boolean"),
        (DateTime, "datetime"),
        (String, "string"),
    ):
        if isinstance(field_type, type) and issubclass(field_type, base_type):
            return name
    return "string"
