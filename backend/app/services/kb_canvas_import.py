"""Add-to-canvas side of ``.kb.yaml`` import: destination access, preview and recheck.

Nothing here writes to a knowledgebase. Copies are inserted by the live
collaboration room through the ordinary guarded edit path; this module only
decides whether a user may do that, proves a file is compatible with the
destination and its wiki can be prepared, and lets the client recheck that the
destination contract did not change between preview and confirmation.

Access is always resolved *before* any upload byte is decoded. A real team always
authorizes through the user's own membership and that team's assignment, even for
a global admin; without a team only a global admin may enter. A team selection
sent by a client is never trusted on its own.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from typing import Any

from fastapi import HTTPException, status

from app.models.schemas import GraphSchema, is_custom_schema_name, require_graph_schema
from app.portable.codec import Document, decode
from app.portable.errors import Issue, TransferError
from app.portable.limits import MAX_ISSUES
from app.services.graph_service import GraphService, GraphStreamConflict
from app.services.graph_subset import TeamSubsetContext, graph_subset_service
from app.services.kb_import_registry import (
    PreviewExpiredError,
    PreviewNotFoundError,
    kb_import_registry,
)
from app.services.kb_schema_catalogue import builtin_revision
from app.services.kb_transfer_control import KbTransferControlError, convert_wikis
from app.services.kb_transfer_records import graph_summary, validate_graph
from app.services.knowledgebase import KnowledgebaseRecord, knowledgebase_service
from app.services.typedb import typedb_service
from app.services.user_registry import UserRecord

# The registry's pseudo-team id for a global admin entering without a real team.
# It is stored in a canvas preview for "no team"; never a real team.
ADMIN_TEAM_ID = "__admin__"

@dataclass(frozen=True, slots=True)
class Destination:
    """A knowledgebase the caller may add records to or export from.

    ``subset`` is the read-only full vocabulary plus the values assigned to
    ``team_id`` (every value when ``team_id`` is ``None``, i.e. an admin without
    a team). ``checkpoint`` is the stream checkpoint when it was requested.
    """

    kb: KnowledgebaseRecord
    schema: GraphSchema
    team_id: str | None
    subset: TeamSubsetContext
    checkpoint: dict[str, Any] | None = None

    @property
    def schema_revision(self) -> str:
        if self.kb.schema_revision:
            return self.kb.schema_revision
        if is_custom_schema_name(self.kb.schema_name):
            raise _unavailable("SCHEMA_UNAVAILABLE", "The knowledgebase schema revision is unavailable.")
        return builtin_revision(self.schema)

    @property
    def writable_tags(self) -> tuple[str, ...] | None:
        """Subset labels a record may carry here, or ``None`` when the schema has no subset field."""

        return self.subset.assigned_values if self.schema.graph_subset_field else None

    def contract_digest(self) -> str:
        """Digest of everything a preview depends on besides the schema revision.

        Identity, schema, active team, the full subset vocabulary and that team's
        assignments, and the data epoch. The stream position is deliberately not
        part of it: ordinary edits must not invalidate a preview.
        """

        payload = {
            "kb_id": self.kb.kb_id,
            "schema_name": self.kb.schema_name,
            "schema_revision": self.schema_revision,
            "team_id": self.team_id or ADMIN_TEAM_ID,
            "subset_field": self.subset.field_name,
            "vocabulary": [item.value for item in self.subset.values],
            "assigned": list(self.subset.assigned_values),
            "data_epoch": (self.checkpoint or {}).get("data_epoch"),
        }
        canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
        return "sha256:" + hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _unavailable(code: str, message: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail={"errorCode": code, "message": message}
    )


def _denied(code: str, message: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_403_FORBIDDEN, detail=message, headers={"X-Auth-Error-Code": code}
    )


def _changed() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={
            "errorCode": "IMPORT_DESTINATION_CHANGED",
            "message": "The destination changed since the preview. Preview the file again.",
        },
    )


def _authorize(user: UserRecord, kb_id: str, team_id: str | None) -> str | None:
    """The active team to read under, or ``None`` for a global admin without one."""

    requested = (team_id or "").strip()
    if not requested or requested == ADMIN_TEAM_ID:
        if not user.is_admin:
            raise _denied("KB_ACCESS_DENIED", "Choose a team you belong to for this knowledgebase.")
        return None
    eligible = knowledgebase_service.eligible_teams_for_user_in_kb(user.user_id, kb_id)
    if requested not in {team.team_id for team in eligible}:
        raise _denied("KB_TEAM_NOT_ELIGIBLE", "That team is not eligible for this knowledgebase.")
    return requested


def _read_checkpoint(kb: KnowledgebaseRecord) -> dict[str, Any]:
    db_name = typedb_service.config.database_name(kb.slug)
    with typedb_service.open_database(db_name) as db:
        return GraphService(db, kb.schema_name, kb_id=kb.kb_id).get_checkpoint()


def get_destination(
    kb_id: str,
    user: UserRecord,
    team_id: str | None,
    *,
    checkpoint: bool = False,
) -> Destination:
    """Resolve the real knowledgebase and authorize ``user`` in the chosen team.

    Raises :class:`~fastapi.HTTPException` (404 unknown knowledgebase, 403 no access,
    409 stream identity conflict, 503 schema unavailable). Read-only: it seeds
    no vocabulary and grants nothing.
    """

    kb = knowledgebase_service.get_kb(kb_id)
    if kb is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Knowledgebase not found.")
    active_team = _authorize(user, kb.kb_id, team_id)
    try:
        schema = require_graph_schema(kb.schema_name)
    except ValueError as exc:
        raise _unavailable("SCHEMA_UNAVAILABLE", "The knowledgebase schema is unavailable.") from exc
    try:
        subset = graph_subset_service.read_team_context(kb.kb_id, active_team)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Knowledgebase not found.") from exc
    stream = None
    if checkpoint:
        try:
            stream = _read_checkpoint(kb)
        except GraphStreamConflict as exc:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail={"errorCode": exc.error_code}) from exc
    return Destination(kb, schema, active_team, subset, stream)


def _check_wikis(
    document: Document, graph: dict[str, Any], issues_out: list[Issue]
) -> tuple[list[Issue], bool]:
    """Prepare every wiki in portable semantics, as the live room would, without writing.

    Stored titles are never published: the returned graph keeps portable
    Markdown, because pasted concepts may be renamed and the client rewrites links
    from the final titles and checks they are representable against the live graph.
    Returns warnings and whether the issue list overflowed.
    """

    concepts = graph["concepts"]
    documents = [
        {"id": concept["id"], "markdown": concept["wiki"]} for concept in concepts if "wiki" in concept
    ]
    if not documents:
        return [], False
    index = {concept["id"]: position for position, concept in enumerate(concepts)}
    # Portable IDs identify the targets. The file's titles may repeat (the canvas
    # assigns unique copy names later), so resolution is verified against distinct
    # surrogate titles; nothing converted here is ever stored or returned.
    targets = [{"title": f"kb-import-target-{position}", "file_id": concept["id"]} for position, concept in enumerate(concepts)]
    try:
        results = convert_wikis("import", documents, targets)
    except KbTransferControlError as exc:
        raise _unavailable(exc.code or "WIKI_CONVERSION_UNAVAILABLE", "Wiki content could not be checked right now.") from exc

    warnings: list[Issue] = []
    truncated = False
    for result in results:
        path = f"/graph/concepts/{index[result['id']]}/wiki"
        for entry in result["warnings"]:
            if len(warnings) >= MAX_ISSUES:
                truncated = True
                break
            warnings.append(document.issue(entry.get("code", "wiki_warning"), path, entry.get("message", "")))
        if result["status"] == "error":
            errors = result["errors"] or [{"code": "wiki_invalid", "message": "The wiki cannot be imported."}]
            for entry in errors:
                if len(issues_out) >= MAX_ISSUES:
                    truncated = True
                    break
                issues_out.append(document.issue(entry.get("code", "wiki_invalid"), path, entry.get("message", "")))
            truncated = truncated or bool(result.get("issues_truncated"))
    return warnings, truncated


def preview_canvas(raw: bytes, kb_id: str, user: UserRecord, team_id: str | None) -> dict[str, Any]:
    """Validate an uploaded file for adding copies to ``kb_id``; never writes.

    Returns ``{preview_id, graph, counts, warnings}``. The graph is the normalized
    portable graph (see :func:`~app.services.kb_transfer_records.validate_graph`).
    Raises :class:`HTTPException` for access and availability problems and
    :class:`TransferError` for an invalid file (413 or 422). The embedded schema,
    if any, is reference material only and is never compared with the destination.
    """

    destination = get_destination(kb_id, user, team_id, checkpoint=True)
    document = decode(raw)
    if document.graph is None:
        raise TransferError(
            [
                document.issue(
                    "missing_graph",
                    "/",
                    "This file has no graph data to add. Use it to create a knowledgebase instead.",
                )
            ]
        )
    graph = validate_graph(document, destination.schema, subset_values=destination.writable_tags)
    issues: list[Issue] = []
    warnings, truncated = _check_wikis(document, graph, issues)
    if issues:
        raise TransferError(issues, truncated=truncated)
    preview = kb_import_registry.create_canvas_preview(
        user.user_id,
        destination.kb.kb_id,
        destination.team_id or ADMIN_TEAM_ID,
        destination.schema_revision,
        destination.contract_digest(),
    )
    return {
        "preview_id": preview.preview_id,
        "graph": graph,
        "counts": graph_summary(graph),
        "warnings": warnings,
    }


def recheck_canvas(kb_id: str, preview_id: str, user: UserRecord) -> None:
    """Confirm ``user`` may still add the previewed file and the destination is unchanged.

    Reads the scope saved in the preview (never one the client names now),
    re-authorizes it, and compares identity, schema revision, data epoch, and the
    team's vocabulary assignments. Raises :class:`HTTPException`: 404 unknown
    preview, 410 expired, 403 access lost, 409 destination changed. Never writes.
    """

    try:
        preview = kb_import_registry.get_canvas_preview(preview_id, user.user_id, kb_id)
    except PreviewNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Import preview was not found.") from exc
    except PreviewExpiredError as exc:
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="Import preview expired.") from exc
    team_id = None if preview.team_id == ADMIN_TEAM_ID else preview.team_id
    destination = get_destination(kb_id, user, team_id, checkpoint=True)
    if (
        destination.kb.kb_id != preview.kb_id
        or destination.schema_revision != preview.schema_revision
        or destination.contract_digest() != preview.contract_digest
    ):
        raise _changed()
