"""Editor API for the published site and the Hocuspocus capture barrier.

Contract: plans/published-site-contracts.md ("Editor API", "Collaboration
barrier"). Errors use ``detail={"errorCode": CODE, "message": text}``.
"""

from __future__ import annotations

import logging
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel

from app.services.knowledgebase import knowledgebase_service
from app.services.publication import PublicationError, publication_service
from app.services.user_registry import UserRecord
from app.utils.deps import get_current_user, require_hocuspocus_service

logger = logging.getLogger(__name__)

# Mounted at /registry/knowledgebases.
router = APIRouter()
# Mounted without a prefix: service-to-service routes.
internal_router = APIRouter()


class PublishAttemptRequest(BaseModel):
    confirm_public: bool = False


class FailAttemptRequest(BaseModel):
    error_code: str = "CLIENT_FAILED"


class AttemptSummary(BaseModel):
    attempt_id: str
    status: str
    started_at: str | None
    user_name: str | None
    error_code: str | None


class PublicationStatusResponse(BaseModel):
    kb_id: str
    public_slug: str
    public_url: str
    state: str
    can_publish: bool
    can_take_down: bool
    requires_confirmation: bool
    publishing_enabled: bool
    last_published_at: str | None
    last_published_by: str | None
    attempt: AttemptSummary | None
    has_unpublished_changes: bool | None


class ReservedAttemptResponse(BaseModel):
    attempt_id: str
    publication: PublicationStatusResponse


class EditorAccessResponse(BaseModel):
    can_open: bool
    editor_path: str | None


class Checkpoint(BaseModel):
    kb_id: str
    data_epoch: str
    applied_sequence: int


class CaptureRequest(BaseModel):
    user_id: str
    checkpoint: Checkpoint


def _http(exc: PublicationError) -> HTTPException:
    return HTTPException(
        status_code=exc.status_code,
        detail={"errorCode": exc.error_code, "message": exc.message},
    )


def _error(status_code: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"errorCode": code, "message": message})


async def _run(function: Any, *args: Any, **kwargs: Any) -> Any:
    try:
        return await run_in_threadpool(function, *args, **kwargs)
    except PublicationError as exc:
        raise _http(exc) from exc


async def _require_access(kb_id: str, user: UserRecord) -> None:
    kb = await run_in_threadpool(knowledgebase_service.get_kb, kb_id)
    if kb is None:
        raise _error(status.HTTP_404_NOT_FOUND, "KB_NOT_FOUND", "Knowledgebase was not found.")
    if not await run_in_threadpool(publication_service.user_can_access, user, kb):
        raise _error(status.HTTP_403_FORBIDDEN, "KB_ACCESS_DENIED", "You do not have access to this knowledgebase.")


# ── Editor routes ────────────────────────────────────────────────


@router.get("/by-public-slug/{public_slug}/editor-access", response_model=EditorAccessResponse)
async def editor_access(
    public_slug: str,
    concept_uuid: str | None = Query(default=None, max_length=128),
    current_user: UserRecord = Depends(get_current_user),
) -> dict[str, Any]:
    """Whether the signed-in account may open the knowledgebase behind a public address."""

    return await _run(publication_service.editor_access, public_slug, current_user, concept_uuid)


@router.get("/{kb_id}/publication", response_model=PublicationStatusResponse)
async def get_publication(
    kb_id: str,
    current_user: UserRecord = Depends(get_current_user),
) -> dict[str, Any]:
    await _require_access(kb_id, current_user)
    return await _run(publication_service.status, kb_id, current_user)


@router.post(
    "/{kb_id}/publication/attempts",
    response_model=ReservedAttemptResponse,
    status_code=status.HTTP_201_CREATED,
)
async def reserve_publication_attempt(
    kb_id: str,
    body: PublishAttemptRequest,
    current_user: UserRecord = Depends(get_current_user),
) -> dict[str, Any]:
    reservation = await _run(publication_service.reserve_attempt, kb_id, current_user, body.confirm_public)
    return {"attempt_id": reservation.attempt_id, "publication": reservation.publication}


@router.post(
    "/{kb_id}/publication/attempts/{attempt_id}/fail",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def fail_publication_attempt(
    kb_id: str,
    attempt_id: str,
    body: FailAttemptRequest,
    current_user: UserRecord = Depends(get_current_user),
) -> Response:
    await _run(publication_service.fail_attempt, kb_id, current_user, attempt_id, body.error_code)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/{kb_id}/publication", response_model=PublicationStatusResponse)
async def take_down_publication(
    kb_id: str,
    current_user: UserRecord = Depends(get_current_user),
) -> dict[str, Any]:
    if not current_user.is_admin:
        raise _error(status.HTTP_403_FORBIDDEN, "ADMIN_REQUIRED", "Administrator access is required.")
    return await _run(publication_service.take_down, kb_id, current_user)


# ── Collaboration barrier (Hocuspocus only) ──────────────────────


@internal_router.post("/internal/knowledgebases/{kb_slug}/publication/attempts/{attempt_id}/capture")
async def capture_publication(
    kb_slug: str,
    attempt_id: str,
    body: CaptureRequest,
    _service: None = Depends(require_hocuspocus_service),
) -> dict[str, str]:
    """Detach the graph at the exact checkpoint, then build and activate in the background."""

    captured = await _run(
        publication_service.capture_attempt,
        kb_slug,
        attempt_id,
        body.user_id,
        body.checkpoint.model_dump(),
    )
    publication_service.start_build(captured)
    return {"status": "captured"}
