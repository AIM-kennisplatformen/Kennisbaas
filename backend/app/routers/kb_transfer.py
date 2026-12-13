"""Portable ``.kb.yaml`` transfer API.

Mounted at ``/registry/knowledgebases`` *before* the knowledgebase CRUD router,
so the literal ``import-previews`` / ``import-operations`` segments are matched
ahead of the ``/{kb_id}`` routes. This module only authenticates, bounds
uploads and maps failures to HTTP; validation, planning and persistence live in
the ``kb_create_import``, ``kb_canvas_import`` and ``kb_export`` services.

Rules every endpoint follows:

* **Authorize before reading.** Access dependencies run before any body byte is
  read, and a plain member is pre-checked against the target knowledgebase
  before an upload is consumed. Nothing here parses uploaded YAML.
* **Bounded bodies.** Uploads stream into memory only up to the native 16 MiB
  limit and stop at the first byte beyond it (413); JSON requests are small.
  Request bodies are never logged.
* **Honest errors.** A rejected file is ``422`` with
  ``detail = {issues, truncated}``; oversize is ``413`` with the same shape;
  access problems keep the standard string detail; an expired preview is
  ``410``; a changed destination is ``409``. Infrastructure failures are
  ``503`` with a fixed message and are never reported as an invalid file.
* **Private responses.** Previews, operation status and exports are
  ``Cache-Control: no-store``.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import Annotated, Any, Callable, Literal, TypeVar
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.concurrency import run_in_threadpool
from fastapi.encoders import jsonable_encoder
from pydantic import BaseModel, ConfigDict, Field, StrictInt, StrictStr, StringConstraints, ValidationError
from type_bridge_core import VersionError

from app.portable.errors import TransferError
from app.portable.limits import MAX_FILE_BYTES, MAX_GRAPH_RECORDS, MAX_ISSUES
from app.routers.knowledgebases import KnowledgebaseResponse
from app.services import kb_canvas_import, kb_create_import, kb_export
from app.services.kb_custom_schema import (
    CustomSchemaBuildError,
    CustomSchemaError,
)
from app.services.kb_import_registry import (
    KbImportError,
    MODES,
    OperationNotFoundError,
    PreviewExpiredError,
    PreviewNotFoundError,
    STATUS_FAILED,
    STATUS_READY,
    kb_import_registry,
)
from app.services.kb_transfer_control import KbTransferControlError
from app.services.knowledgebase import KnowledgebaseError, KnowledgebaseService, knowledgebase_service
from app.services.schema_provisioning import SchemaProvisioningError
from app.services.user_registry import UserRecord
from app.utils.deps import get_current_user, require_admin


logger = logging.getLogger(__name__)

router = APIRouter()

T = TypeVar("T")

NO_STORE = {"Cache-Control": "no-store"}
MAX_REQUEST_JSON_BYTES = 2 * 1024 * 1024
MAX_OPAQUE_ID_CHARS = 128
# Uploads held in memory (and decoded) at once; others wait their turn.
MAX_CONCURRENT_UPLOADS = 4
MAX_WARNING_CODES = 20

EXPORT_WARNINGS_HEADER = "X-KB-Export-Warnings"
EXPOSED_EXPORT_HEADERS = f"Content-Disposition, {EXPORT_WARNINGS_HEADER}"

_WARNING_CODE = re.compile(r"[a-z][a-z0-9_]{0,63}")
_DISPOSITION_SAFE = re.compile(r"[^A-Za-z0-9._-]+")

_uploads = asyncio.Semaphore(MAX_CONCURRENT_UPLOADS)


# ── Schemas ──────────────────────────────────────────────────────


class ImportConfirmResponse(BaseModel):
    operation_id: str
    status: str
    status_url: str


class ImportOperationResponse(BaseModel):
    operation_id: str
    status: str
    knowledgebase: KnowledgebaseResponse | None = None
    failure_code: str | None = None
    failure_message: str | None = None
    cleanup_state: str | None = None


_Id = Annotated[StrictStr, StringConstraints(min_length=1, max_length=MAX_OPAQUE_ID_CHARS)]


class ExportReceipt(BaseModel):
    """The editor's collaboration acceptance receipt."""

    model_config = ConfigDict(extra="forbid")

    kb_id: _Id
    data_epoch: _Id
    accepted_sequence: Annotated[StrictInt, Field(ge=0, le=2**53 - 1)]
    room_generation: _Id | None = None


class ExportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scope: Literal["schema", "selection", "full"]
    team_id: _Id | None = None
    concept_ids: Annotated[list[_Id], Field(max_length=MAX_GRAPH_RECORDS)] = Field(default_factory=list)
    receipt: ExportReceipt | None = None


# ── Errors ───────────────────────────────────────────────────────


def _problem(
    status_code: int,
    issues: list[dict[str, Any]],
    *,
    truncated: bool = False,
) -> HTTPException:
    return HTTPException(
        status_code=status_code,
        detail={"issues": issues[:MAX_ISSUES], "truncated": truncated or len(issues) > MAX_ISSUES},
    )


def _single_issue(status_code: int, code: str, path: str, message: str) -> HTTPException:
    return _problem(status_code, [{"code": code, "path": path, "message": message}])


def _unavailable() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="Import and export services are temporarily unavailable.",
        headers={"Retry-After": "5"},
    )


# Receipt problems the editor can resolve by flushing and retrying.
_RECEIPT_CODES = {
    "CHECKPOINT_MISMATCH": "The knowledgebase changed since the editor's save receipt. Reload and export again.",
    "RECEIPT_NOT_REACHED": "The saved graph has not reached your latest edits yet. Try again in a moment.",
}


def _translate(exc: Exception) -> HTTPException | None:  # noqa: C901 - one flat mapping table
    """The HTTP form of a service failure, or ``None`` for a programming error."""

    if isinstance(exc, HTTPException):
        return exc
    if isinstance(exc, TransferError):
        return _problem(exc.status, exc.issues, truncated=exc.truncated)
    if isinstance(exc, PreviewNotFoundError):
        return HTTPException(status.HTTP_404_NOT_FOUND, "Import preview was not found.")
    if isinstance(exc, PreviewExpiredError):
        return HTTPException(status.HTTP_410_GONE, "Import preview expired. Upload the file again.")
    if isinstance(exc, OperationNotFoundError):
        return HTTPException(status.HTTP_404_NOT_FOUND, "Import operation was not found.")
    if isinstance(exc, CustomSchemaError):
        return _problem(status.HTTP_422_UNPROCESSABLE_CONTENT, list(exc.issues))
    if isinstance(exc, (KbImportError, KnowledgebaseError)):
        return _single_issue(status.HTTP_422_UNPROCESSABLE_CONTENT, "invalid_request", "", str(exc))
    if isinstance(exc, KbTransferControlError):
        message = _RECEIPT_CODES.get(exc.code or "")
        if message is not None:
            return HTTPException(status.HTTP_409_CONFLICT, message)
        logger.error("Collaboration transfer call failed (code=%s, status=%s)", exc.code, exc.status)
        return _unavailable()
    if isinstance(exc, (VersionError, SchemaProvisioningError, CustomSchemaBuildError, TimeoutError, ConnectionError)):
        logger.error("KB transfer dependency unavailable (%s)", type(exc).__name__)
        return _unavailable()
    if isinstance(exc, RuntimeError) and KnowledgebaseService.is_isolation_conflict(exc):
        logger.warning("KB transfer registry conflict persisted after retries")
        return _unavailable()
    return None


async def _run(func: Callable[..., T], *args: Any, **kwargs: Any) -> T:
    """Run a blocking service call off the event loop and translate its failures."""

    try:
        return await run_in_threadpool(func, *args, **kwargs)
    except Exception as exc:
        translated = _translate(exc)
        if translated is None:
            raise
        if translated is exc:
            raise
        raise translated from None


# ── Request bodies ───────────────────────────────────────────────


def _too_large(limit: int) -> HTTPException:
    return _single_issue(
        status.HTTP_413_CONTENT_TOO_LARGE,
        "file_too_large",
        "/",
        f"The request body is larger than {limit // (1024 * 1024) or 1} MiB.",
    )


async def _read_body(request: Request, limit: int) -> bytes:
    """Read at most ``limit`` bytes; reject the first byte beyond it without buffering the rest."""

    declared = request.headers.get("content-length")
    if declared is not None and declared.isdecimal() and int(declared) > limit:
        raise _too_large(limit)
    chunks: list[bytes] = []
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > limit:
            raise _too_large(limit)
        chunks.append(chunk)
    return b"".join(chunks)


def _validation_issues(exc: ValidationError) -> list[dict[str, Any]]:
    issues = []
    for error in exc.errors(include_input=False, include_url=False, include_context=False)[:MAX_ISSUES]:
        path = "".join(f"/{str(part).replace('~', '~0').replace('/', '~1')}" for part in error["loc"])
        issues.append({"code": "invalid_request", "path": path or "/", "message": error["msg"]})
    return issues


def _opaque_id(value: str, what: str = "preview") -> str:
    if not value or len(value) > MAX_OPAQUE_ID_CHARS:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"Import {what} was not found.")
    return value


async def _json_response(payload: Any, status_code: int = status.HTTP_200_OK) -> Response:
    """Encode off the event loop: a preview can carry a whole 10,000-record graph."""

    def encode() -> bytes:
        return json.dumps(
            jsonable_encoder(payload), ensure_ascii=False, separators=(",", ":"), allow_nan=False
        ).encode()

    return Response(
        content=await run_in_threadpool(encode),
        status_code=status_code,
        media_type="application/json",
        headers=NO_STORE,
    )


def _preauthorize_canvas(kb_id: str, user: UserRecord, team_id: str | None) -> None:
    """Refuse an obviously unauthorized member before reading their upload.

    The canvas service remains the authority (it also covers admins, schema and
    vocabulary); this only avoids consuming up to 16 MiB for someone who may
    not target this knowledgebase and team at all.
    """

    if user.is_admin:
        return
    denied = HTTPException(status.HTTP_403_FORBIDDEN, "Access denied.")
    if knowledgebase_service.get_kb(kb_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Knowledgebase not found.")
    eligible = {team.team_id for team in knowledgebase_service.eligible_teams_for_user_in_kb(user.user_id, kb_id)}
    if not team_id or team_id not in eligible:
        raise denied


# ── Create from file ─────────────────────────────────────────────


@router.post("/import-previews")
async def preview_create_import(
    request: Request,
    name: str | None = Query(default=None),
    mode: str | None = Query(default=None),
    admin: UserRecord = Depends(require_admin),
) -> Response:
    """Validate an uploaded ``.kb.yaml`` and keep a private creation plan for 30 minutes.

    The body is the raw file. Nothing is created until the preview is confirmed.
    """

    if mode not in MODES:
        raise _single_issue(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "invalid_mode",
            "/mode",
            "mode must be 'schema_only' or 'schema_and_data'.",
        )
    if name is None or not name.strip():
        raise _single_issue(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "name_required", "/name", "A knowledgebase name is required."
        )
    async with _uploads:
        raw = await _read_body(request, MAX_FILE_BYTES)
        preview = await _run(kb_create_import.preview_create, raw, name, mode, admin.user_id)
    return await _json_response(preview)


@router.post(
    "/import-previews/{preview_id}/confirm",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=ImportConfirmResponse,
)
async def confirm_create_import(
    preview_id: str,
    request: Request,
    response: Response,
    admin: UserRecord = Depends(require_admin),
) -> ImportConfirmResponse:
    """Claim a preview for one durable creation job.

    Idempotent: confirming the same preview again returns the same operation, so
    a lost response is recovered by repeating the call. Changing the name, file
    or mode needs a new preview.
    """

    job = await _run(kb_create_import.confirm_create, _opaque_id(preview_id), admin.user_id)
    response.headers.update(NO_STORE)
    return ImportConfirmResponse(
        operation_id=job.operation_id,
        status=job.status,
        status_url=request.app.url_path_for("get_import_operation", operation_id=job.operation_id),
    )


@router.get(
    "/import-operations/{operation_id}",
    name="get_import_operation",
    response_model=ImportOperationResponse,
    response_model_exclude_none=True,
)
async def get_import_operation(
    operation_id: str,
    response: Response,
    admin: UserRecord = Depends(require_admin),
) -> ImportOperationResponse:
    """Progress of a creation job; the knowledgebase appears only once it is ready."""

    job = await _run(kb_import_registry.get_status, _opaque_id(operation_id, "operation"), admin.user_id)
    response.headers.update(NO_STORE)
    if job.status == STATUS_READY:
        if job.knowledgebase is None:
            raise HTTPException(status.HTTP_410_GONE, "The created knowledgebase no longer exists.")
        return ImportOperationResponse(
            operation_id=job.operation_id,
            status=job.status,
            knowledgebase=KnowledgebaseResponse(**job.knowledgebase.to_public_dict()),
        )
    if job.status == STATUS_FAILED:
        return ImportOperationResponse(
            operation_id=job.operation_id,
            status=job.status,
            failure_code=job.failure_code,
            failure_message=job.failure_message,
            cleanup_state=job.cleanup_state,
        )
    return ImportOperationResponse(operation_id=job.operation_id, status=job.status)


# ── Add copies to a live canvas ──────────────────────────────────


@router.post("/{kb_id}/import-previews")
async def preview_canvas_import(
    kb_id: str,
    request: Request,
    team_id: str | None = Query(default=None),
    user: UserRecord = Depends(get_current_user),
) -> Response:
    """Validate an uploaded file against the live destination; never writes the graph."""

    await _run(_preauthorize_canvas, kb_id, user, team_id)
    async with _uploads:
        raw = await _read_body(request, MAX_FILE_BYTES)
        preview = await _run(kb_canvas_import.preview_canvas, raw, kb_id, user, team_id)
    return await _json_response(preview)


@router.post("/{kb_id}/import-previews/{preview_id}/recheck", status_code=status.HTTP_204_NO_CONTENT)
async def recheck_canvas_import(
    kb_id: str,
    preview_id: str,
    user: UserRecord = Depends(get_current_user),
) -> Response:
    """Confirm the destination, access and schema still match the preview.

    ``409`` means the destination contract changed and a fresh preview is
    needed. Never writes and never issues a collaboration write permit.
    """

    await _run(kb_canvas_import.recheck_canvas, kb_id, _opaque_id(preview_id), user)
    return Response(status_code=status.HTTP_204_NO_CONTENT, headers=NO_STORE)


# ── Export ───────────────────────────────────────────────────────


def _warning_summary(warnings: list[dict[str, Any]]) -> str:
    """Bounded JSON list of ``{code, count}``; never messages, titles, or IDs."""

    counts: dict[str, int] = {}
    for warning in warnings:
        code = warning.get("code") if isinstance(warning, dict) else None
        if not isinstance(code, str) or _WARNING_CODE.fullmatch(code) is None:
            code = "other"
        count = warning.get("count") if isinstance(warning, dict) else None
        counts[code] = counts.get(code, 0) + (count if type(count) is int and count > 0 else 1)
    ordered = sorted(counts.items())[:MAX_WARNING_CODES]
    return json.dumps([{"code": code, "count": count} for code, count in ordered], separators=(",", ":"))


def _content_disposition(filename: str) -> str:
    fallback = _DISPOSITION_SAFE.sub("_", filename).strip("._") or "export.kb.yaml"
    value = f'attachment; filename="{fallback}"'
    if fallback != filename:
        value += f"; filename*=UTF-8''{quote(filename, safe='')}"
    return value


_EXPORT_REQUEST_SCHEMA: dict[str, Any] = {
    "type": "object",
    "required": ["scope"],
    "additionalProperties": False,
    "properties": {
        "scope": {"enum": ["schema", "selection", "full"]},
        "team_id": {"type": "string"},
        "concept_ids": {"type": "array", "items": {"type": "string"}, "maxItems": MAX_GRAPH_RECORDS},
        "receipt": {
            "type": "object",
            "required": ["kb_id", "data_epoch", "accepted_sequence"],
            "additionalProperties": False,
            "properties": {
                "kb_id": {"type": "string"},
                "data_epoch": {"type": "string"},
                "accepted_sequence": {"type": "integer", "minimum": 0},
                "room_generation": {"type": "string"},
            },
        },
    },
}


@router.post(
    "/{kb_id}/exports",
    response_class=Response,
    responses={200: {"content": {"application/yaml": {}}, "description": "A `.kb.yaml` attachment."}},
    openapi_extra={
        "requestBody": {"required": True, "content": {"application/json": {"schema": _EXPORT_REQUEST_SCHEMA}}}
    },
)
async def export_knowledgebase(
    kb_id: str,
    request: Request,
    user: UserRecord = Depends(get_current_user),
) -> Response:
    """Export the schema, a selection, or the whole knowledgebase as one `.kb.yaml` file.

    The body is read only after the caller is authenticated; the service checks
    knowledgebase, team and admin rights before it reads any record.
    """

    body = await _read_body(request, MAX_REQUEST_JSON_BYTES)
    try:
        spec = ExportRequest.model_validate_json(body)
    except ValidationError as exc:
        raise _problem(status.HTTP_422_UNPROCESSABLE_CONTENT, _validation_issues(exc)) from None
    result = await _run(
        kb_export.export_knowledgebase,
        kb_id,
        user,
        scope=spec.scope,
        team_id=spec.team_id,
        concept_ids=tuple(spec.concept_ids),
        receipt=spec.receipt.model_dump(exclude_none=True) if spec.receipt is not None else None,
    )
    return Response(
        content=result.payload,
        media_type="application/yaml",
        headers={
            **NO_STORE,
            "Content-Disposition": _content_disposition(result.filename),
            "Access-Control-Expose-Headers": EXPOSED_EXPORT_HEADERS,
            EXPORT_WARNINGS_HEADER: _warning_summary(result.warnings),
            "X-Content-Type-Options": "nosniff",
        },
    )
