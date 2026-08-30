from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from type_bridge import Database

from app.models.registry import register_schema
from app.services.graph_service import GraphService
from app.services.knowledgebase import knowledgebase_service
from app.services.team_registry import team_registry_service
from app.services.typedb import typedb_service
from app.services.user_registry import UserRecord
from app.utils.deps import get_current_user, require_hocuspocus_service


router = APIRouter()


@dataclass
class TeamDatabaseContext:
    team_slug: str
    schema_name: str
    db: Database


class ConceptCreate(BaseModel):
    concept_uuid: str
    type_name: str
    label: str
    description: str = ""
    position_x: float = 0.0
    position_y: float = 0.0
    is_unplaced: bool = False
    attributes: dict[str, Any] = Field(default_factory=dict)


class ConceptUpdate(BaseModel):
    label: Optional[str] = None
    description: Optional[str] = None
    position_x: Optional[float] = None
    position_y: Optional[float] = None
    is_unplaced: Optional[bool] = None
    attributes: Optional[dict[str, Any]] = None


class ArrowCreate(BaseModel):
    arrow_uuid: str
    source_concept_uuid: str
    target_concept_uuid: str
    label_forward: str = ""
    label_backward: str = ""
    description: str = ""
    flipped_direction: bool = False


class BulkGraphRequest(BaseModel):
    concepts: list[dict[str, Any]] = Field(default_factory=list)
    arrows: list[dict[str, Any]] = Field(default_factory=list)


class WikiContentUpdate(BaseModel):
    wiki_content: str = ""


class WikiBulkEntry(BaseModel):
    concept_uuid: str
    wiki_content: str = ""


class WikiBulkRequest(BaseModel):
    wikis: list[WikiBulkEntry] = Field(default_factory=list)


def get_team_db(team_slug: str):
    """Return a schema-aware TypeBridge database connection for a team."""

    try:
        team = team_registry_service.require_team(team_slug)
    except LookupError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc

    try:
        db_name = typedb_service.ensure_database(team.team_slug)
        address = f"{typedb_service.config.host}:{typedb_service.config.port}"

        with Database(address=address, database=db_name) as db:
            register_schema(db, team.schema_name)
            yield TeamDatabaseContext(
                team_slug=team.team_slug,
                schema_name=team.schema_name,
                db=db,
            )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"TypeDB is unavailable for team '{team_slug}': {exc}",
        ) from exc


def get_graph_service(context: TeamDatabaseContext = Depends(get_team_db)) -> GraphService:
    return GraphService(context.db, context.schema_name)


def get_kb_db(
    kb_slug: str,
    current_user: UserRecord = Depends(get_current_user),
):
    """Return a schema-aware TypeBridge connection for a knowledgebase (#44).

    Backend-enforced access control (AC-4): the caller must be authenticated
    (``get_current_user`` → 401 otherwise) and must either be a global admin or
    have a team assigned to this knowledgebase (403 otherwise). Only then is the
    KB's backing graph database opened with its domain schema.
    """

    kb = knowledgebase_service.get_kb_by_slug(kb_slug)
    if kb is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Knowledgebase '{kb_slug}' was not found.",
        )

    if not current_user.is_admin and not knowledgebase_service.user_can_access_kb(
        current_user.user_id, kb.kb_id
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have access to this knowledgebase.",
            headers={"X-Auth-Error-Code": "KB_ACCESS_DENIED"},
        )

    try:
        db_name = typedb_service.ensure_database(kb.slug)
        address = f"{typedb_service.config.host}:{typedb_service.config.port}"

        with Database(address=address, database=db_name) as db:
            register_schema(db, kb.schema_name)
            yield TeamDatabaseContext(
                team_slug=kb.slug,
                schema_name=kb.schema_name,
                db=db,
            )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"TypeDB is unavailable for knowledgebase '{kb_slug}': {exc}",
        ) from exc


def get_kb_graph_service(
    context: TeamDatabaseContext = Depends(get_kb_db),
) -> GraphService:
    return GraphService(context.db, context.schema_name)


def get_internal_kb_db(
    kb_slug: str,
    _service: None = Depends(require_hocuspocus_service),
):
    """Open a KB database for the trusted Hocuspocus persistence service."""

    kb = knowledgebase_service.get_kb_by_slug(kb_slug)
    if kb is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Knowledgebase '{kb_slug}' was not found.",
        )

    try:
        db_name = typedb_service.ensure_database(kb.slug)
        address = f"{typedb_service.config.host}:{typedb_service.config.port}"
        with Database(address=address, database=db_name) as db:
            register_schema(db, kb.schema_name)
            yield TeamDatabaseContext(
                team_slug=kb.slug,
                schema_name=kb.schema_name,
                db=db,
            )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"TypeDB is unavailable for knowledgebase '{kb_slug}': {exc}",
        ) from exc


def get_internal_kb_graph_service(
    context: TeamDatabaseContext = Depends(get_internal_kb_db),
) -> GraphService:
    return GraphService(context.db, context.schema_name)


def _validation_error(exc: Exception) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        detail=str(exc),
    )


def _typedb_error(exc: Exception) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail=f"TypeDB operation failed: {exc}",
    )


async def create_concept(
    team_slug: str,
    body: ConceptCreate,
    service: GraphService = Depends(get_graph_service),
):
    """Create a concept entity."""

    try:
        return service.create_concept(
            type_name=body.type_name,
            concept_uuid=body.concept_uuid,
            label=body.label,
            description=body.description,
            position_x=body.position_x,
            position_y=body.position_y,
            is_unplaced=body.is_unplaced,
            attributes=body.attributes,
        )
    except ValueError as exc:
        raise _validation_error(exc) from exc
    except Exception as exc:
        raise _typedb_error(exc) from exc


async def list_concepts(
    team_slug: str,
    service: GraphService = Depends(get_graph_service),
):
    """List all concepts (polymorphic query)."""

    try:
        return service.get_all_concepts()
    except Exception as exc:
        raise _typedb_error(exc) from exc


async def get_concept(
    team_slug: str,
    concept_uuid: str,
    service: GraphService = Depends(get_graph_service),
):
    """Get a single concept by UUID."""

    try:
        concept = service.get_concept_by_uuid(concept_uuid)
    except Exception as exc:
        raise _typedb_error(exc) from exc

    if concept is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Concept '{concept_uuid}' was not found",
        )

    return concept


async def update_concept(
    team_slug: str,
    concept_uuid: str,
    body: ConceptUpdate,
    service: GraphService = Depends(get_graph_service),
):
    """Update concept fields."""

    try:
        concept = service.update_concept(
            concept_uuid,
            body.model_dump(exclude_unset=True),
        )
    except ValueError as exc:
        raise _validation_error(exc) from exc
    except Exception as exc:
        raise _typedb_error(exc) from exc

    if concept is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Concept '{concept_uuid}' was not found",
        )

    return concept


async def delete_concept(
    team_slug: str,
    concept_uuid: str,
    service: GraphService = Depends(get_graph_service),
):
    """Delete a concept and cascade-delete connected arrows."""

    try:
        deleted = service.delete_concept(concept_uuid)
    except Exception as exc:
        raise _typedb_error(exc) from exc

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Concept '{concept_uuid}' was not found",
        )

    return {"status": "ok", "concept_uuid": concept_uuid}


async def create_arrow(
    team_slug: str,
    body: ArrowCreate,
    service: GraphService = Depends(get_graph_service),
):
    """Create an arrow (relation) between concepts."""

    try:
        return service.create_arrow(
            arrow_uuid=body.arrow_uuid,
            source_concept_uuid=body.source_concept_uuid,
            target_concept_uuid=body.target_concept_uuid,
            label_forward=body.label_forward,
            label_backward=body.label_backward,
            description=body.description,
            flipped_direction=body.flipped_direction,
        )
    except LookupError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except ValueError as exc:
        raise _validation_error(exc) from exc
    except Exception as exc:
        raise _typedb_error(exc) from exc


async def list_arrows(
    team_slug: str,
    service: GraphService = Depends(get_graph_service),
):
    """List all arrows."""

    try:
        return service.get_all_arrows()
    except Exception as exc:
        raise _typedb_error(exc) from exc


async def delete_arrow(
    team_slug: str,
    arrow_uuid: str,
    service: GraphService = Depends(get_graph_service),
):
    """Delete an arrow."""

    try:
        deleted = service.delete_arrow(arrow_uuid)
    except Exception as exc:
        raise _typedb_error(exc) from exc

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Arrow '{arrow_uuid}' was not found",
        )

    return {"status": "ok", "arrow_uuid": arrow_uuid}


# ── Wiki Content Endpoints ───────────────────────────────────────


async def get_wiki(
    team_slug: str,
    concept_uuid: str,
    service: GraphService = Depends(get_graph_service),
):
    """Get wiki content for a single concept."""

    try:
        wiki_content = service.get_wiki_content(concept_uuid)
    except Exception as exc:
        raise _typedb_error(exc) from exc

    if wiki_content is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Concept '{concept_uuid}' was not found",
        )

    return {"wiki_content": wiki_content}


async def update_wiki(
    team_slug: str,
    concept_uuid: str,
    body: WikiContentUpdate,
    service: GraphService = Depends(get_graph_service),
):
    """Update wiki content for a single concept."""

    try:
        updated = service.update_wiki_content(concept_uuid, body.wiki_content)
    except Exception as exc:
        raise _typedb_error(exc) from exc

    if not updated:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Concept '{concept_uuid}' was not found",
        )

    return {"status": "ok", "concept_uuid": concept_uuid}


async def bulk_update_wiki(
    team_slug: str,
    body: WikiBulkRequest,
    service: GraphService = Depends(get_graph_service),
):
    """Bulk-update wiki content for multiple concepts.

    Used by Hocuspocus to persist dirty wiki roots in a single request.
    """

    try:
        updated = service.bulk_update_wiki_content(
            [entry.model_dump() for entry in body.wikis]
        )
    except Exception as exc:
        raise _typedb_error(exc) from exc

    return {"status": "ok", "updated": updated}


# ── Full Graph Endpoints ─────────────────────────────────────────


async def get_full_graph(
    team_slug: str,
    service: GraphService = Depends(get_graph_service),
):
    """Get full graph (concepts + arrows)."""

    try:
        return service.get_full_graph()
    except Exception as exc:
        raise _typedb_error(exc) from exc


@router.get("/knowledgebases/{kb_slug}/graph")
async def get_kb_full_graph(
    kb_slug: str,
    service: GraphService = Depends(get_kb_graph_service),
):
    """Get a knowledgebase's full graph (concepts + arrows) (#44).

    KB-keyed equivalent of the team graph read. Access control is enforced by
    ``get_kb_graph_service`` → ``get_kb_db``: the caller must be authenticated
    and either be a global admin or have a team assigned to this KB (AC-4).

    NOTE: this is currently the only KB-keyed graph endpoint. Writes still flow
    through the legacy, unauthenticated ``POST /teams/{team_slug}/...`` routes
    used by the Hocuspocus server-to-server collaboration transport (which has
    no user token). Routing KB writes to an authenticated server-to-server KB
    path is tracked by the "KB-native live collaboration" follow-up; until then
    KB-level enforcement applies to reads only.
    """

    try:
        return service.get_full_graph()
    except Exception as exc:
        raise _typedb_error(exc) from exc


@router.get("/knowledgebases/{kb_slug}/concepts/{concept_uuid}/wiki")
async def get_kb_wiki(
    kb_slug: str,
    concept_uuid: str,
    service: GraphService = Depends(get_kb_graph_service),
):
    """Read wiki content through the same user-authorized KB boundary."""

    try:
        wiki_content = service.get_wiki_content(concept_uuid)
    except Exception as exc:
        raise _typedb_error(exc) from exc
    if wiki_content is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Concept '{concept_uuid}' was not found",
        )
    return {"wiki_content": wiki_content}


@router.get("/internal/knowledgebases/{kb_slug}/graph")
async def get_internal_kb_full_graph(
    kb_slug: str,
    service: GraphService = Depends(get_internal_kb_graph_service),
):
    try:
        return await run_in_threadpool(service.get_full_graph)
    except Exception as exc:
        raise _typedb_error(exc) from exc


@router.get("/internal/knowledgebases/{kb_slug}/startup-status")
async def get_internal_kb_startup_status(
    kb_slug: str,
    _service: None = Depends(require_hocuspocus_service),
):
    """Confirm that the KB registry and backing database are reachable, and
    report whether the graph already has data.

    The collaboration status probe must not deserialize the full graph. Large
    knowledgebases are loaded by Hocuspocus only after the WebSocket connects.
    Instead of ``GraphService.get_all_concepts()`` (which fetches every
    attribute of every concept), ``has_any_concept()`` runs a single
    polymorphic TypeQL count query with no attribute fetching — cheap
    regardless of graph size, and cheap even when the database does not exist
    yet (no database → treated as "no data" without opening one).
    """

    kb = await run_in_threadpool(knowledgebase_service.get_kb_by_slug, kb_slug)
    if kb is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Knowledgebase '{kb_slug}' was not found.",
        )
    db_name = typedb_service.config.database_name(kb.slug)
    exists = await run_in_threadpool(typedb_service.database_exists, db_name)

    has_data = False
    if exists:
        address = f"{typedb_service.config.host}:{typedb_service.config.port}"

        def _check_has_data() -> bool:
            # Deliberately skip register_schema() here: this probe is polled on
            # every client connect (including concurrently, by design — see
            # issue #101's multi-client acceptance criteria), and
            # register_schema() -> sync_schema(skip_if_exists=True) still opens
            # and commits a real TypeDB schema WRITE transaction every call
            # (skip_if_exists only skips the earlier conflict check, not the
            # transaction itself). Concurrent probes were serializing on that
            # write and timing out ("[TXN1] Transaction timeout").
            #
            # It's safe to skip: has_any_concept() -> Concept.manager(...).count()
            # builds its TypeQL purely from the Python model class's own
            # metadata (see type_bridge's register_model_descriptor(), which is
            # independent of any TypeDB-side schema sync in this process). The
            # database itself already has its schema defined — this probe only
            # runs when `exists` is True, and databases are only created (with
            # their schema) by get_kb_db/get_team_db/get_internal_kb_db or KB
            # creation, all of which already call register_schema().
            with Database(address=address, database=db_name) as db:
                return GraphService(db, kb.schema_name).has_any_concept()

        has_data = await run_in_threadpool(_check_has_data)

    return {
        "status": "ok",
        "has_graph_database": exists,
        "has_graph_data": has_data,
    }


@router.post("/internal/knowledgebases/{kb_slug}/graph")
async def upsert_internal_kb_full_graph(
    kb_slug: str,
    body: BulkGraphRequest,
    service: GraphService = Depends(get_internal_kb_graph_service),
):
    try:
        return await run_in_threadpool(
            service.upsert_full_graph,
            body.concepts,
            body.arrows,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise _validation_error(exc) from exc
    except Exception as exc:
        raise _typedb_error(exc) from exc


@router.get("/internal/knowledgebases/{kb_slug}/concepts/{concept_uuid}/wiki")
async def get_internal_kb_wiki(
    kb_slug: str,
    concept_uuid: str,
    service: GraphService = Depends(get_internal_kb_graph_service),
):
    try:
        wiki_content = await run_in_threadpool(
            service.get_wiki_content,
            concept_uuid,
        )
    except Exception as exc:
        raise _typedb_error(exc) from exc
    if wiki_content is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Concept '{concept_uuid}' was not found",
        )
    return {"wiki_content": wiki_content}


@router.post("/internal/knowledgebases/{kb_slug}/wiki/bulk")
async def bulk_update_internal_kb_wiki(
    kb_slug: str,
    body: WikiBulkRequest,
    service: GraphService = Depends(get_internal_kb_graph_service),
):
    try:
        updated = await run_in_threadpool(
            service.bulk_update_wiki_content,
            [entry.model_dump() for entry in body.wikis],
        )
    except Exception as exc:
        raise _typedb_error(exc) from exc
    return {"status": "ok", "updated": updated}


async def upsert_full_graph(
    team_slug: str,
    body: BulkGraphRequest,
    service: GraphService = Depends(get_graph_service),
):
    """Full-graph reconciliation via upsert."""

    try:
        return service.upsert_full_graph(body.concepts, body.arrows)
    except LookupError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except ValueError as exc:
        raise _validation_error(exc) from exc
    except Exception as exc:
        raise _typedb_error(exc) from exc
