from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.concurrency import run_in_threadpool

from app.models.schemas import get_builtin_graph_schema, list_schema_catalog, require_graph_schema
from app.services.knowledgebase import knowledgebase_service
from app.services.graph_subset import graph_subset_service
from app.services.user_registry import UserRecord
from app.utils.deps import get_current_user, require_hocuspocus_service


router = APIRouter(prefix="/schema", tags=["schema"])


@router.get("/catalog")
async def get_schema_catalog() -> dict[str, list[dict[str, str]]]:
    return {"schemas": list_schema_catalog()}


@router.get("/concept-types")
async def get_concept_types(schema_name: str) -> dict[str, Any]:
    """Return the full introspectable schema for a shipped domain schema.

    Anonymous, so it never resolves a custom knowledgebase schema: a custom name
    is indistinguishable from an unknown one. Custom schemas are only served by
    the authorized knowledgebase endpoints.
    """

    schema = get_builtin_graph_schema(schema_name)
    if schema is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Schema not found.")
    return schema.to_payload()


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
    payload = require_graph_schema(kb.schema_name).to_payload()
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
    return require_graph_schema(kb.schema_name).to_payload()


def _apply_subset_options(payload: dict[str, Any], options: tuple[str, ...]) -> None:
    field_name = payload.get("graph_subset_field")
    if not field_name:
        return
    for concept_type in payload.get("concept_types", []):
        for attribute in concept_type.get("attributes", []):
            if attribute.get("name") == field_name:
                attribute["options"] = list(options)
