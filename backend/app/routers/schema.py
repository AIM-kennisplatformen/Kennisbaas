from __future__ import annotations

from typing import Any, get_args

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.concurrency import run_in_threadpool
from type_bridge import Boolean, DateTime, Double, Integer, String

from app.models.graph_base import Arrow, Concept
from app.models.registry import (
    get_all_arrow_classes,
    get_all_concept_classes,
    introspect_concept_type,
    list_schema_catalog,
    require_schema_definition,
)
from app.services.team_registry import team_registry_service
from app.services.knowledgebase import knowledgebase_service
from app.services.graph_subset import graph_subset_service
from app.services.user_registry import UserRecord
from app.utils.deps import get_current_user, require_hocuspocus_service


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


@router.get("/catalog")
async def get_schema_catalog() -> dict[str, list[dict[str, str]]]:
    return {"schemas": list_schema_catalog()}


@router.get("/concept-types")
async def get_concept_types(schema_name: str) -> dict[str, Any]:
    """Return the full introspectable schema for a specific domain schema."""

    return _build_schema_payload(schema_name)


async def get_team_concept_types(team_slug: str) -> dict[str, Any]:
    """Return the introspectable schema allowed for a specific team."""

    try:
        team = team_registry_service.require_team(team_slug)
    except LookupError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc

    return _build_schema_payload(team.schema_name)


@router.get("/knowledgebases/{kb_slug}/concept-types")
async def get_kb_concept_types(
    kb_slug: str,
    team_id: str | None = Query(default=None),
    current_user: UserRecord = Depends(get_current_user),
) -> dict[str, Any]:
    kb = knowledgebase_service.get_kb_by_slug(kb_slug)
    if kb is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Knowledgebase not found.")
    if not current_user.is_admin and not knowledgebase_service.user_can_access_kb(
        current_user.user_id, kb.kb_id
    ):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied.")
    if team_id and not current_user.is_admin:
        eligible = knowledgebase_service.eligible_teams_for_user_in_kb(
            current_user.user_id, kb.kb_id
        )
        if team_id not in {team.team_id for team in eligible}:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied.")
    payload = _build_schema_payload(kb.schema_name)
    subset_context = await run_in_threadpool(
        graph_subset_service.team_context, kb.kb_id, team_id
    )
    _apply_subset_options(payload, subset_context.assigned_values)
    payload["graph_subset"] = subset_context.to_public_dict()
    return payload


@router.get("/internal/knowledgebases/{kb_slug}/concept-types")
async def get_internal_kb_concept_types(
    kb_slug: str,
    _service: None = Depends(require_hocuspocus_service),
) -> dict[str, Any]:
    kb = knowledgebase_service.get_kb_by_slug(kb_slug)
    if kb is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Knowledgebase not found.")
    return _build_schema_payload(kb.schema_name)


def _build_schema_payload(schema_name: str) -> dict[str, Any]:
    schema_definition = require_schema_definition(schema_name)

    concept_types = []
    for cls in get_all_concept_classes(schema_definition.schema_name):
        type_info = introspect_concept_type(cls)
        type_info["attributes"] = [
            {
                **attribute,
                "label": _field_name_to_label(attribute["name"]),
            }
            for attribute in type_info.get("attributes", [])
        ]
        concept_types.append(type_info)

    arrow_types = [
        _introspect_arrow_type(cls)
        for cls in get_all_arrow_classes(schema_definition.schema_name)
    ]

    return {
        "schema_name": schema_definition.schema_name,
        "graph_subset_field": schema_definition.graph_subset_field,
        "concept_types": concept_types,
        "arrow_types": arrow_types,
        "base_attributes": _introspect_base_attributes(),
    }


def _field_name_to_label(name: str) -> str:
    """Convert snake_case field names into human-readable labels."""

    return BASE_ATTRIBUTE_LABELS.get(name, name.replace("_", " ").title())


def _apply_subset_options(payload: dict[str, Any], options: tuple[str, ...]) -> None:
    field_name = payload.get("graph_subset_field")
    if not field_name:
        return
    for concept_type in payload.get("concept_types", []):
        for attribute in concept_type.get("attributes", []):
            if attribute.get("name") == field_name:
                attribute["options"] = list(options)


def _introspect_base_attributes() -> list[dict[str, Any]]:
    """Build base concept attributes from the Concept class annotations."""

    annotations = getattr(Concept, "__annotations__", {})
    base_attributes = []

    for field_name in BASE_ATTRIBUTE_NAMES:
        field_type = annotations[field_name]
        resolved_type, is_optional = _unwrap_optional(field_type)
        attr_descriptor = {
            "name": field_name,
            "value_type": _resolve_value_type(resolved_type),
            "required": not is_optional,
            "label": _field_name_to_label(field_name),
        }

        # Include enum options if the attribute type declares them
        resolved_options = getattr(resolved_type, "options", None)
        if resolved_options and isinstance(resolved_options, (list, tuple)):
            attr_descriptor["options"] = list(resolved_options)

        base_attributes.append(attr_descriptor)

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
