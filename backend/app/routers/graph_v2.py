from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, Field, ValidationInfo, field_validator, model_validator
from type_bridge import Database

from app.models.changes import ActivityInput, CapturedAction, validate_activity_inputs
from app.services.changes import ChangesService
from app.models.schemas import require_graph_schema
from app.services.graph_service import GraphCapacityExceeded, GraphService, GraphStreamConflict, MAX_GRAPH_RECORDS
from app.services.knowledgebase import knowledgebase_service
from app.services.schema_provisioning import apply_schema
from app.services.typedb import typedb_service
from app.services.user_registry import UserRecord
from app.utils.deps import get_current_user, require_hocuspocus_service


router = APIRouter()
ACTIVITY_CAPTURE_FORMAT = 6


@dataclass
class KnowledgebaseDatabaseContext:
    kb_slug: str
    kb_id: str
    schema_name: str
    db: Database



class WikiDeltaEntry(BaseModel):
    concept_uuid: str
    wiki_content: str


class GraphDeltaRequest(BaseModel):
    format_version: Literal[1, 2, 3]
    kb_id: str
    data_epoch: str
    sequence: int = Field(ge=1)
    batch_id: str = Field(min_length=1)
    concepts: list[dict[str, Any]] = Field(default_factory=list)
    arrows: list[dict[str, Any]] = Field(default_factory=list)
    wikis: list[WikiDeltaEntry] = Field(default_factory=list)
    deleted_concepts: list[str] = Field(default_factory=list)
    deleted_arrows: list[str] = Field(default_factory=list)
    actions: list[CapturedAction] = Field(default_factory=list)
    inputs: list[ActivityInput] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_activity_version(self) -> GraphDeltaRequest:
        if self.format_version == 1 and "actions" in self.model_fields_set:
            raise ValueError("Legacy deltas cannot contain activity actions")
        if self.format_version == 2 and "actions" not in self.model_fields_set:
            raise ValueError("Semantic deltas require an ordered actions array")
        if self.format_version < 3 and "inputs" in self.model_fields_set:
            raise ValueError("Ordered activity inputs require semantic format 3")
        if self.format_version == 3:
            if "actions" in self.model_fields_set or "inputs" not in self.model_fields_set:
                raise ValueError("Semantic format 3 requires inputs instead of actions")
            validate_activity_inputs(self.inputs)
        return self

    @field_validator("concepts", "arrows")
    @classmethod
    def validate_record_identities(cls, records: list[dict[str, Any]], info: ValidationInfo) -> list[dict[str, Any]]:
        identity = "concept_uuid" if info.field_name == "concepts" else "arrow_uuid"
        for record in records:
            fields = [identity]
            if info.field_name == "arrows":
                fields.extend(field for field in ("source_concept_uuid", "target_concept_uuid") if field in record)
            for field in fields:
                value = record.get(field)
                if not isinstance(value, str) or not value.strip():
                    raise ValueError(f"{field} must be a nonempty string")
        return records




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
        db_name = typedb_service.config.database_name(kb.slug)
        if not typedb_service.database_exists(db_name):
            apply_schema(require_graph_schema(kb.schema_name).schema_name, db_name)

        with typedb_service.open_database(db_name) as db:
            yield KnowledgebaseDatabaseContext(
                kb_slug=kb.slug,
                kb_id=kb.kb_id,
                schema_name=kb.schema_name,
                db=db,
            )
    except (HTTPException, RequestValidationError):
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"TypeDB is unavailable for knowledgebase '{kb_slug}': {exc}",
        ) from exc


def get_kb_graph_service(
    context: KnowledgebaseDatabaseContext = Depends(get_kb_db),
) -> GraphService:
    return GraphService(context.db, context.schema_name, kb_id=context.kb_id)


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
        db_name = typedb_service.config.database_name(kb.slug)
        if not typedb_service.database_exists(db_name):
            apply_schema(require_graph_schema(kb.schema_name).schema_name, db_name)
        with typedb_service.open_database(db_name) as db:
            yield KnowledgebaseDatabaseContext(
                kb_slug=kb.slug,
                kb_id=kb.kb_id,
                schema_name=kb.schema_name,
                db=db,
            )
    except (HTTPException, RequestValidationError):
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"TypeDB is unavailable for knowledgebase '{kb_slug}': {exc}",
        ) from exc


def get_internal_kb_graph_service(
    context: KnowledgebaseDatabaseContext = Depends(get_internal_kb_db),
) -> GraphService:
    return GraphService(context.db, context.schema_name, kb_id=context.kb_id)


def get_kb_changes_service(
    context: KnowledgebaseDatabaseContext = Depends(get_kb_db),
) -> ChangesService:
    return ChangesService(context.db, context.schema_name, context.kb_id)


def _validation_error(exc: Exception) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail=str(exc),
    )


def _typedb_error(exc: Exception) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail=f"TypeDB operation failed: {exc}",
    )



@router.get("/knowledgebases/{kb_slug}/changes")
async def get_kb_changes(
    kb_slug: str,
    limit: int = Query(default=50, ge=1, le=100),
    cursor: str | None = Query(default=None, max_length=2048),
    contributor_id: UUID | None = Query(default=None),
    category: str | None = Query(default=None, min_length=1, max_length=128),
    service: ChangesService = Depends(get_kb_changes_service),
    current_user: UserRecord = Depends(get_current_user),
):
    try:
        return await run_in_threadpool(
            service.read, account_id=current_user.user_id, limit=limit, cursor=cursor,
            contributor_id=str(contributor_id) if contributor_id is not None else None, category=category,
        )
    except ValueError as exc:
        raise _validation_error(exc) from exc
    except Exception as exc:
        raise _typedb_error(exc) from exc


@router.get("/knowledgebases/{kb_slug}/changes/entries")
async def get_kb_changes_entries(
    kb_slug: str,
    group_ids: list[UUID] = Query(min_length=1, max_length=100),
    contributor_id: UUID | None = Query(default=None),
    category: str | None = Query(default=None, min_length=1, max_length=128),
    service: ChangesService = Depends(get_kb_changes_service),
):
    try:
        return await run_in_threadpool(
            service.read_entries, [str(identity) for identity in group_ids],
            contributor_id=str(contributor_id) if contributor_id is not None else None, category=category,
        )
    except ValueError as exc:
        raise _validation_error(exc) from exc
    except Exception as exc:
        raise _typedb_error(exc) from exc


@router.get("/knowledgebases/{kb_slug}/changes/filters")
async def get_kb_changes_filters(
    kb_slug: str,
    service: ChangesService = Depends(get_kb_changes_service),
):
    try:
        return await run_in_threadpool(service.read_filters)
    except Exception as exc:
        raise _typedb_error(exc) from exc


@router.get("/knowledgebases/{kb_slug}/changes/summary")
async def get_kb_changes_summary(
    kb_slug: str,
    service: ChangesService = Depends(get_kb_changes_service),
    current_user: UserRecord = Depends(get_current_user),
):
    try:
        return await run_in_threadpool(service.read_summary, current_user.user_id)
    except Exception as exc:
        raise _typedb_error(exc) from exc


@router.get("/knowledgebases/{kb_slug}/graph")
async def get_kb_full_graph(
    kb_slug: str,
    service: GraphService = Depends(get_kb_graph_service),
):
    """Read a knowledgebase graph through the account-authorized boundary.

    ``get_kb_db`` verifies that the account is an administrator or belongs to
    a team assigned to the knowledgebase before opening its backing database.
    Collaboration persistence uses the separate service-authenticated
    ``/internal/knowledgebases/{kb_slug}`` boundary below.
    """

    try:
        return await run_in_threadpool(service.get_full_graph)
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
        wiki_content = await run_in_threadpool(service.get_wiki_content, concept_uuid)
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
        return await run_in_threadpool(service.get_snapshot)
    except Exception as exc:
        raise _typedb_error(exc) from exc


@router.get("/internal/knowledgebases/{kb_slug}/startup-status")
async def get_internal_kb_startup_status(
    kb_slug: str,
    activity_capture_format: str | None = Query(default=None),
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
    if activity_capture_format != str(ACTIVITY_CAPTURE_FORMAT):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"errorCode": "ACTIVITY_BACKEND_INCOMPATIBLE"},
        )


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

        def _check_has_data() -> bool:
            # Read-only on purpose: this probe is polled on every client
            # connect, concurrently by design (issue #101), so it must never
            # open a schema transaction. It only runs when the database exists,
            # and databases are only created with their schema already applied
            # (KB creation, or get_kb_db/get_internal_kb_db on first use).
            with typedb_service.open_database(db_name) as db:
                return GraphService(db, kb.schema_name).has_any_concept()

        has_data = await run_in_threadpool(_check_has_data)

    return {
        "status": "ok",
        "has_graph_database": exists,
        "has_graph_data": has_data,
        "supported_semantic_formats": [1, 2, 3],
        "activity_capture_format": ACTIVITY_CAPTURE_FORMAT,
    }


@router.post("/internal/knowledgebases/{kb_slug}/delta")
async def apply_internal_kb_delta(
    kb_slug: str,
    body: GraphDeltaRequest,
    service: GraphService = Depends(get_internal_kb_graph_service),
):
    try:
        excluded = {"actions", "inputs"} if body.format_version == 1 else {
            "inputs" if body.format_version == 2 else "actions"
        }
        values = body.model_dump(mode="json", exclude=excluded)
        return await run_in_threadpool(service.apply_delta, values)
    except GraphCapacityExceeded as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"errorCode": "GRAPH_LIMIT_EXCEEDED", "limit": MAX_GRAPH_RECORDS},
        ) from exc
    except GraphStreamConflict as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail={"errorCode": exc.error_code}) from exc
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


