"""Knowledgebases + team-assignment API (issue #44 / story 036).

Mounted at ``/registry/knowledgebases`` alongside the separate
``/registry/teams`` membership API. It exposes account-authorized KB discovery,
admin CRUD and team assignments, graph-subset configuration, and guarded
migration/test helpers. Creating a knowledgebase provisions its backing graph
database; deleting it drops that database after evicting its ``kb-*`` room.
"""

from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel

from app.config import get_settings
from app.services.knowledgebase import (
    KnowledgebaseError,
    KnowledgebaseNotFoundError,
    KnowledgebaseRecord,
    TeamNotFoundError,
    knowledgebase_service,
)
from app.services.graph_subset import GraphSubsetError, graph_subset_service
from app.services.publication import publication_service
from app.services.team_registry import team_registry_service
from app.services.typedb import typedb_service
from app.services.stream_maintenance import StreamMaintenanceError
from app.services.user_registry import UserRecord
from app.utils.auth import normalize_team_slug
from app.utils.deps import get_current_user, require_admin


logger = logging.getLogger(__name__)

router = APIRouter()


# ── Schemas ──────────────────────────────────────────────────────


class KnowledgebaseResponse(BaseModel):
    kb_id: str
    name: str
    slug: str
    schema_name: str
    public_slug: str | None = None


class CreateKnowledgebaseRequest(BaseModel):
    name: str
    schema_name: str


class RenameKnowledgebaseRequest(BaseModel):
    name: str


class AssignedTeamResponse(BaseModel):
    team_id: str
    name: str


class AssignTeamRequest(BaseModel):
    team_id: str


class TeamAccessGroupResponse(BaseModel):
    team_id: str
    team_name: str
    knowledgebases: list[KnowledgebaseResponse]
    admin_context: bool = False


class SubsetValuesRequest(BaseModel):
    values: list[str]


class SubsetValueResponse(BaseModel):
    value_id: str
    value: str


class TeamSubsetContextResponse(BaseModel):
    field_name: str | None
    values: list[SubsetValueResponse]
    assigned_values: list[str]


# ── Endpoints ────────────────────────────────────────────────────


def _response(record: KnowledgebaseRecord, public_slugs: dict[str, str]) -> KnowledgebaseResponse:
    return KnowledgebaseResponse(**record.to_public_dict(), public_slug=public_slugs.get(record.kb_id))


async def _public_slugs() -> dict[str, str]:
    return await run_in_threadpool(publication_service.public_slugs_by_kb)


@router.get("", response_model=list[KnowledgebaseResponse])
async def list_knowledgebases(
    current_user: UserRecord = Depends(get_current_user),
) -> list[KnowledgebaseResponse]:
    """List knowledgebases the caller can access (AC-5).

    Admins see every knowledgebase (admin override). Non-admins see exactly the
    knowledgebases for which they have an eligible (assigned) team.
    """

    if current_user.is_admin:
        records = await run_in_threadpool(knowledgebase_service.list_kbs)
    else:
        records = await run_in_threadpool(
            knowledgebase_service.kbs_for_user, current_user.user_id
        )
    public_slugs = await _public_slugs()
    return [_response(r, public_slugs) for r in records]


@router.get("/resolve", response_model=KnowledgebaseResponse)
async def resolve_knowledgebase(
    public_slug: str | None = Query(default=None, min_length=1, max_length=128),
    slug: str | None = Query(default=None, min_length=1, max_length=128),
    current_user: UserRecord = Depends(get_current_user),
) -> KnowledgebaseResponse:
    """The live knowledgebase behind a public slug or an editor slug (exactly one is given)."""

    if (public_slug is None) == (slug is None):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Give exactly one of 'public_slug' or 'slug'.",
        )
    if public_slug is not None:
        kb_id = await run_in_threadpool(publication_service.kb_id_for_public_slug, public_slug)
        record = await run_in_threadpool(knowledgebase_service.get_kb, kb_id) if kb_id is not None else None
    else:
        record = await run_in_threadpool(knowledgebase_service.get_kb_by_slug, slug)
    if record is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"errorCode": "NOT_FOUND", "message": "Knowledgebase was not found."},
        )
    if not current_user.is_admin and not await run_in_threadpool(
        knowledgebase_service.user_can_access_kb, current_user.user_id, record.kb_id
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"errorCode": "KB_ACCESS_DENIED", "message": "You do not have access to this knowledgebase."},
            headers={"X-Auth-Error-Code": "KB_ACCESS_DENIED"},
        )
    return _response(record, await _public_slugs())


@router.get("/my-access", response_model=list[TeamAccessGroupResponse])
async def my_access(
    current_user: UserRecord = Depends(get_current_user),
) -> list[TeamAccessGroupResponse]:
    """The caller's teams, each with the knowledgebases that team can access.

    Drives the combined entry screen: knowledgebases grouped by the team the
    user would enter as. A KB reachable via multiple of the user's teams appears
    once per team (each entry is a (team, KB) pair). This is membership-based
    for everyone — including admins — so the groups always reflect a real team
    the user can enter *as*; the admin-override entry path is unaffected.
    """

    groups = await run_in_threadpool(
        knowledgebase_service.access_map_for_user, current_user.user_id
    )
    public_slugs = await _public_slugs()
    response = [
        TeamAccessGroupResponse(
            team_id=group.team_id,
            team_name=group.team_name,
            knowledgebases=[_response(record, public_slugs) for record in group.knowledgebases],
        )
        for group in groups
    ]
    if current_user.is_admin:
        all_kbs = await run_in_threadpool(knowledgebase_service.list_kbs)
        response.append(
            TeamAccessGroupResponse(
                team_id="__admin__",
                team_name="Administrator access",
                knowledgebases=[_response(record, public_slugs) for record in all_kbs],
                admin_context=True,
            )
        )
    return response


@router.post("", response_model=KnowledgebaseResponse, status_code=status.HTTP_201_CREATED)
async def create_knowledgebase(
    body: CreateKnowledgebaseRequest,
    _admin: UserRecord = Depends(require_admin),
) -> KnowledgebaseResponse:
    """Create a knowledgebase and provision its backing graph DB (AC-1)."""

    try:
        record = await run_in_threadpool(
            knowledgebase_service.create_kb, body.name, body.schema_name
        )
    except KnowledgebaseError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc
    return _response(record, await _public_slugs())


@router.patch("/{kb_id}", response_model=KnowledgebaseResponse)
async def rename_knowledgebase(
    kb_id: str,
    body: RenameKnowledgebaseRequest,
    _admin: UserRecord = Depends(require_admin),
) -> KnowledgebaseResponse:
    """Rename a knowledgebase (AC-1/AC-8)."""

    try:
        record = await run_in_threadpool(
            knowledgebase_service.rename_kb, kb_id, body.name
        )
    except KnowledgebaseNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except KnowledgebaseError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc
    return _response(record, await _public_slugs())


@router.delete("/{kb_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_knowledgebase(
    kb_id: str,
    _admin: UserRecord = Depends(require_admin),
) -> Response:
    """Delete a knowledgebase and drop its backing graph DB (AC-1/AC-7)."""

    try:
        await run_in_threadpool(knowledgebase_service.delete_kb, kb_id)
    except KnowledgebaseNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except StreamMaintenanceError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ── Team↔KB assignment (Phase 2, AC-2/AC-5) ──────────────────────


@router.get("/{kb_id}/teams", response_model=list[AssignedTeamResponse])
async def list_assigned_teams(
    kb_id: str,
    _current_user: UserRecord = Depends(get_current_user),
) -> list[AssignedTeamResponse]:
    """List the teams assigned to a knowledgebase (AC-2)."""

    try:
        records = await run_in_threadpool(knowledgebase_service.teams_for_kb, kb_id)
    except KnowledgebaseNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return [AssignedTeamResponse(**r.to_public_dict()) for r in records]


@router.post(
    "/{kb_id}/teams",
    response_model=AssignedTeamResponse,
    status_code=status.HTTP_201_CREATED,
)
async def assign_team(
    kb_id: str,
    body: AssignTeamRequest,
    _admin: UserRecord = Depends(require_admin),
) -> AssignedTeamResponse:
    """Assign a global team to a knowledgebase (AC-2)."""

    try:
        record = await run_in_threadpool(
            knowledgebase_service.assign_team, kb_id, body.team_id
        )
    except KnowledgebaseNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except TeamNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return AssignedTeamResponse(**record.to_public_dict())


@router.delete("/{kb_id}/teams/{team_id}", status_code=status.HTTP_204_NO_CONTENT)
async def unassign_team(
    kb_id: str,
    team_id: str,
    _admin: UserRecord = Depends(require_admin),
) -> Response:
    """Remove a team's assignment from a knowledgebase (AC-2)."""

    try:
        room_slugs = await run_in_threadpool(
            knowledgebase_service.kb_slugs_for_team, team_id
        )
        await run_in_threadpool(knowledgebase_service.unassign_team, kb_id, team_id)
        for slug in room_slugs:
            await run_in_threadpool(knowledgebase_service._unload_room, slug)
    except KnowledgebaseNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except TeamNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{kb_id}/eligible-teams", response_model=list[AssignedTeamResponse])
async def list_eligible_teams(
    kb_id: str,
    current_user: UserRecord = Depends(get_current_user),
) -> list[AssignedTeamResponse]:
    """List the caller's teams that are assigned to the KB (AC-3 setup).

    These are the teams the user may enter the knowledgebase *as*. Admins get
    every assigned team (admin override, AC-10).
    """

    try:
        if current_user.is_admin:
            records = await run_in_threadpool(knowledgebase_service.teams_for_kb, kb_id)
        else:
            records = await run_in_threadpool(
                knowledgebase_service.eligible_teams_for_user_in_kb,
                current_user.user_id,
                kb_id,
            )
    except KnowledgebaseNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return [AssignedTeamResponse(**r.to_public_dict()) for r in records]


# ── Schema-defined graph subsets ─────────────────────────────────


@router.get("/{kb_id}/subsets", response_model=TeamSubsetContextResponse)
async def list_subset_values(
    kb_id: str,
    _admin: UserRecord = Depends(require_admin),
) -> TeamSubsetContextResponse:
    try:
        context = await run_in_threadpool(graph_subset_service.list_values, kb_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return TeamSubsetContextResponse(**context.to_public_dict())


@router.put("/{kb_id}/subsets", response_model=TeamSubsetContextResponse)
async def replace_subset_values(
    kb_id: str,
    body: SubsetValuesRequest,
    _admin: UserRecord = Depends(require_admin),
) -> TeamSubsetContextResponse:
    try:
        context = await run_in_threadpool(
            graph_subset_service.replace_values, kb_id, body.values
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except GraphSubsetError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc
    return TeamSubsetContextResponse(**context.to_public_dict())


@router.get(
    "/{kb_id}/teams/{team_id}/subsets",
    response_model=TeamSubsetContextResponse,
)
async def get_team_subsets(
    kb_id: str,
    team_id: str,
    _current_user: UserRecord = Depends(get_current_user),
) -> TeamSubsetContextResponse:
    try:
        context = await run_in_threadpool(
            graph_subset_service.team_context, kb_id, team_id
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return TeamSubsetContextResponse(**context.to_public_dict())


@router.put(
    "/{kb_id}/teams/{team_id}/subsets",
    response_model=TeamSubsetContextResponse,
)
async def replace_team_subsets(
    kb_id: str,
    team_id: str,
    body: SubsetValuesRequest,
    _admin: UserRecord = Depends(require_admin),
) -> TeamSubsetContextResponse:
    try:
        context = await run_in_threadpool(
            graph_subset_service.replace_team_assignments,
            kb_id,
            team_id,
            body.values,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except GraphSubsetError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc
    return TeamSubsetContextResponse(**context.to_public_dict())


# ── Migration from the legacy "team == DB/room" model (Phase 4, AC-9) ──


class MigrateLegacyResponse(BaseModel):
    knowledgebases: int
    teams: int
    assignments: int


@router.post("/migrate-legacy", response_model=MigrateLegacyResponse)
async def migrate_legacy(
    _admin: UserRecord = Depends(require_admin),
) -> MigrateLegacyResponse:
    """Migrate legacy team containers into knowledgebases + teams + assignments.

    Reset-and-reseed migration (AC-9): each legacy ``(team_slug, schema_name)``
    container in the on-disk registry becomes a knowledgebase whose slug — and
    therefore its backing graph DB — matches the old team's, so no graph/wiki
    data is lost. A global team + assignment are created so existing users
    retain access. Idempotent. Admin-only.
    """

    legacy = [
        (t.team_slug, t.schema_name)
        for t in await run_in_threadpool(team_registry_service.list_all)
    ]
    created = await run_in_threadpool(
        knowledgebase_service.migrate_legacy_team_containers, legacy
    )
    return MigrateLegacyResponse(**created)


# ── Test-only helpers (E2E) ──────────────────────────────────────


class CreateLegacyTeamRequest(BaseModel):
    team_slug: str
    schema_name: str


class TestDatabaseResponse(BaseModel):
    slug: str
    exists: bool
    database_name: str


@router.post("/test-create-legacy-team", status_code=status.HTTP_201_CREATED)
async def test_create_legacy_team(
    body: CreateLegacyTeamRequest,
    _admin: UserRecord = Depends(require_admin),
) -> dict[str, str]:
    """Register a legacy team container in the on-disk registry (E2E only).

    Guarded by ``Settings.allow_test_reset`` — 404 unless explicitly enabled.
    Lets the migration scenario set up a pre-existing legacy container.
    """

    if not get_settings().allow_test_reset:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")

    try:
        record = await run_in_threadpool(
            team_registry_service.ensure_team, body.team_slug, body.schema_name
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc
    return {"team_slug": record.team_slug, "schema_name": record.schema_name}


def _require_test_database_inspection() -> None:
    if not get_settings().allow_test_reset:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")


@router.get("/test-databases/{slug}", response_model=TestDatabaseResponse)
async def inspect_test_database(
    slug: str,
    _admin: UserRecord = Depends(require_admin),
) -> TestDatabaseResponse:
    """Inspect backing-database existence in E2E environments only."""

    _require_test_database_inspection()
    normalized = normalize_team_slug(slug)
    db_name = typedb_service.config.database_name(normalized)
    try:
        exists = await run_in_threadpool(typedb_service.database_exists, db_name)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"TypeDB operation failed: {exc}",
        ) from exc
    return TestDatabaseResponse(slug=normalized, exists=exists, database_name=db_name)


@router.post(
    "/test-databases/{slug}",
    response_model=TestDatabaseResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_test_database(
    slug: str,
    _admin: UserRecord = Depends(require_admin),
) -> TestDatabaseResponse:
    """Create an orphaned backing database for collision testing only."""

    _require_test_database_inspection()
    normalized = normalize_team_slug(slug)
    db_name = typedb_service.config.database_name(normalized)
    try:
        await run_in_threadpool(typedb_service.ensure_named_database, db_name)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"TypeDB operation failed: {exc}",
        ) from exc
    return TestDatabaseResponse(slug=normalized, exists=True, database_name=db_name)
