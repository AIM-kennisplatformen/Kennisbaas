"""Internal collaboration-server operations used by `.kb.yaml` transfer.

Two calls, both authenticated with the shared service token and never exposed
to browsers:

* ``accepted_snapshot`` reads one durable graph checkpoint: the TypeDB snapshot
  plus the accepted journal tail, for one immutable knowledgebase ID and epoch.
  It needs no open room and never flushes or changes one.
* ``convert_wikis`` converts wiki Markdown between the stored form the live room
  reads and the portable file form, using the editor's own parser.

All graph filtering (teams, selections, subsets) stays in the caller. The
collaboration server only reports and converts what it is given.
"""

from collections.abc import Mapping, Sequence
import json
import re
from typing import Any, Literal, NotRequired, TypedDict
import urllib.error
import urllib.parse
import urllib.request

from app.config import get_settings

_ERROR_CODE = re.compile(r"^[A-Z][A-Z0-9_]{2,63}$")
_MAX_ERROR_BODY_BYTES = 4_096


class KbTransferControlError(RuntimeError):
    """A control call failed. ``code`` is a closed server code, never response text."""

    def __init__(self, message: str, *, code: str | None = None, status: int | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.status = status


class AcceptedGraphSnapshot(TypedDict):
    """Compatible with the internal graph snapshot, plus the accepted journal position."""

    concepts: list[dict[str, Any]]
    arrows: list[dict[str, Any]]
    checkpoint: dict[str, Any]
    accepted_sequence: int


class WikiIssue(TypedDict):
    code: str
    message: str
    target: NotRequired[str]
    target_id: NotRequired[str]


class WikiConversion(TypedDict):
    id: str
    status: Literal["ok", "error"]
    markdown: str | None
    links_converted: int
    warnings: list[WikiIssue]
    errors: list[WikiIssue]
    issues_truncated: NotRequired[bool]


def _post_control(path: str, payload: Mapping[str, object]) -> dict[str, Any]:
    settings = get_settings()
    request = urllib.request.Request(
        f"{settings.hocuspocus_control_url.rstrip('/')}{path}",
        method="POST", data=json.dumps(payload).encode(),
        headers={"Authorization": f"Bearer {settings.hocuspocus_service_token}", "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=settings.hocuspocus_unload_timeout_seconds) as response:  # noqa: S310
            result = json.loads(response.read())
    except urllib.error.HTTPError as exc:
        raise KbTransferControlError(
            f"Collaboration transfer request failed for '{path}' (HTTP {exc.code})",
            code=_error_code(exc), status=exc.code,
        ) from exc
    except (OSError, ValueError) as exc:
        raise KbTransferControlError(f"Collaboration transfer request failed for '{path}'") from exc
    if not isinstance(result, dict):
        raise KbTransferControlError("Invalid collaboration transfer response")
    return result


def _error_code(error: urllib.error.HTTPError) -> str | None:
    """Return only a well-formed server error code; response text is never surfaced."""
    try:
        body = json.loads(error.read(_MAX_ERROR_BODY_BYTES))
    except (OSError, ValueError):
        return None
    code = body.get("errorCode") if isinstance(body, dict) else None
    return code if isinstance(code, str) and _ERROR_CODE.fullmatch(code) else None


def _text(value: object, name: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{name} must be a non-empty string")
    return value


def _sequence(value: object, name: str) -> int:
    if type(value) is not int or value < 0:
        raise ValueError(f"{name} must be a non-negative integer")
    return value


def accepted_snapshot(identity: Mapping[str, Any], receipt: Mapping[str, Any] | None = None) -> AcceptedGraphSnapshot:
    """Read the accepted graph for ``identity`` (``slug``, ``kb_id``, ``data_epoch``).

    ``receipt`` is the editor's acceptance receipt. The result is then guaranteed to be at or after
    ``receipt["accepted_sequence"]`` in the same stream and epoch, or the call fails with code
    ``RECEIPT_NOT_REACHED``. A different knowledgebase ID or epoch fails with ``CHECKPOINT_MISMATCH``.
    """
    slug = _text(identity.get("slug"), "slug")
    kb_id = _text(identity.get("kb_id"), "kb_id")
    data_epoch = _text(identity.get("data_epoch"), "data_epoch")
    payload: dict[str, object] = {"kb_id": kb_id, "data_epoch": data_epoch}
    minimum = 0
    if receipt is not None:
        minimum = _sequence(receipt.get("accepted_sequence"), "receipt accepted_sequence")
        if _text(receipt.get("kb_id"), "receipt kb_id") != kb_id or _text(receipt.get("data_epoch"), "receipt data_epoch") != data_epoch:
            raise KbTransferControlError("Acceptance receipt belongs to another stream", code="CHECKPOINT_MISMATCH")
        payload["receipt"] = {"kb_id": kb_id, "data_epoch": data_epoch, "accepted_sequence": minimum}
    result = _post_control(f"/accepted-snapshot/{urllib.parse.quote(f'kb-{slug}', safe='')}", payload)
    checkpoint = result.get("checkpoint")
    concepts = result.get("concepts")
    arrows = result.get("arrows")
    sequence = result.get("accepted_sequence")
    if (result.get("status") != "ok" or result.get("kb_id") != kb_id or result.get("data_epoch") != data_epoch
        or not isinstance(checkpoint, dict) or checkpoint.get("kb_id") != kb_id or checkpoint.get("data_epoch") != data_epoch
        or type(checkpoint.get("applied_sequence")) is not int or type(sequence) is not int
        or sequence < checkpoint["applied_sequence"]
        or not isinstance(concepts, list) or not all(isinstance(value, dict) for value in concepts)
        or not isinstance(arrows, list) or not all(isinstance(value, dict) for value in arrows)):
        raise KbTransferControlError("Invalid accepted graph snapshot response")
    if sequence < minimum:
        raise KbTransferControlError("Accepted graph is older than the acceptance receipt", code="RECEIPT_NOT_REACHED")
    return {"concepts": concepts, "arrows": arrows, "checkpoint": checkpoint, "accepted_sequence": sequence}


def convert_wikis(
    direction: Literal["export", "import"],
    documents: Sequence[Mapping[str, Any]],
    targets: Sequence[Mapping[str, Any]],
) -> list[WikiConversion]:
    """Convert wiki Markdown; results follow ``documents`` order, one per document.

    ``documents`` are ``{id, markdown}``: stored Markdown for ``export``, portable Markdown for ``import``.
    Send only the wikis to convert. ``targets`` are every title fact needed to resolve links:
    ``{title, file_id?, id?}``. A target with a ``file_id`` is part of the file; one without is a concept
    that exists but is excluded (export) or a title already taken (import). Each result is ``ok`` with
    Markdown, or ``error`` with closed-code issues; warnings name excluded, unresolved and ambiguous links.
    """
    if direction not in ("export", "import"):
        raise ValueError("direction must be 'export' or 'import'")
    if isinstance(documents, (str, bytes)) or isinstance(targets, (str, bytes)):
        raise ValueError("documents and targets must be sequences of mappings")
    sent_documents: list[dict[str, str]] = []
    for document in documents:
        identity, markdown = document.get("id"), document.get("markdown")
        if not isinstance(identity, str) or not identity or not isinstance(markdown, str):
            raise ValueError("each document needs a string id and markdown")
        sent_documents.append({"id": identity, "markdown": markdown})
    if len({document["id"] for document in sent_documents}) != len(sent_documents):
        raise ValueError("document ids must be unique")
    sent_targets: list[dict[str, str | None]] = []
    for target in targets:
        title = target.get("title")
        if not isinstance(title, str):
            raise ValueError("each target needs a string title")
        sent: dict[str, str | None] = {"title": title}
        for key in ("id", "file_id"):
            value = target.get(key)
            if value is not None and not isinstance(value, str):
                raise ValueError(f"target {key} must be a string or null")
            if key in target:
                sent[key] = value
        sent_targets.append(sent)
    result = _post_control("/wiki-conversion", {"direction": direction, "documents": sent_documents, "targets": sent_targets})
    returned = result.get("documents")
    if (result.get("status") != "ok" or result.get("direction") != direction or not isinstance(returned, list)
        or [entry.get("id") if isinstance(entry, dict) else None for entry in returned] != [document["id"] for document in sent_documents]
        or not all(_valid_conversion(entry) for entry in returned)):
        raise KbTransferControlError("Invalid wiki conversion response")
    return returned


def _valid_conversion(entry: dict[str, Any]) -> bool:
    status = entry.get("status")
    markdown = entry.get("markdown")
    return ((status == "ok" and isinstance(markdown, str)) or (status == "error" and markdown is None)) \
        and isinstance(entry.get("warnings"), list) and isinstance(entry.get("errors"), list) \
        and type(entry.get("links_converted")) is int
