"""Authenticated ``.kb.yaml`` export: schema, selection and whole knowledgebase.

One operation, three scopes. Every file carries the same full schema (pinned
source, resolved catalogue and the complete subset vocabulary), including types
and fields the exported records never use.

========== ============================================== ===========================
scope      graph section                                  file name
========== ============================================== ===========================
schema     none; no graph read and no receipt             ``<slug>-schema.kb.yaml``
selection  ``fragment``: selected, visible concepts and   ``<slug>-selection.kb.yaml``
           the arrows between them, as the active team
           sees them; the editor's acceptance receipt
           is mandatory
full       ``full``: every concept and arrow, unplaced    ``<slug>.kb.yaml``
           ones included; administrators only, no team
           filter, receipt optional
========== ============================================== ===========================

Concept IDs are selectors, never authority to read: the caller is authorized
and the active team resolved before any record is read, and an ID that does not
exist or is not visible only appears in a content-free warning. Data comes from
one accepted checkpoint (TypeDB snapshot plus the accepted journal tail). The
destination (identity, epoch, schema pin, vocabulary, team assignments and
access) is read before and after the capture; any difference rejects the export
instead of returning a stale or unfiltered file.

Failures: :class:`TransferError` (422/413) for a request or data the format
cannot represent; ``HTTPException`` for authorization (403) and for a
destination that changed or whose accepted edits are not durable yet (409);
transport failures of the collaboration server propagate as
:class:`KbTransferControlError`.
"""

from __future__ import annotations

import math
import re
from collections import Counter
from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass
from typing import Any, Literal

from fastapi import HTTPException, status

from app.models.schemas import is_custom_schema_name, type_label
from app.portable.codec import FORMAT, VERSION, decode, encode
from app.portable.errors import Issue, TransferError, make_issue
from app.portable.limits import MAX_FILE_BYTES, MAX_GRAPH_RECORDS, MAX_ISSUES
from app.services.kb_canvas_import import get_destination
from app.services.kb_custom_schema import compile_persisted
from app.services.kb_schema_catalogue import builtin_source, catalogue
from app.services.kb_transfer_control import KbTransferControlError, accepted_snapshot, convert_wikis
from app.services.kb_transfer_records import validate_graph
from app.services.user_registry import UserRecord

Scope = Literal["schema", "selection", "full"]

SCOPES: tuple[Scope, ...] = ("schema", "selection", "full")
_SUFFIX: dict[str, str] = {"schema": "-schema.kb.yaml", "selection": "-selection.kb.yaml", "full": ".kb.yaml"}

MAX_ID_CHARACTERS = 128
# The collaboration server converts at most this much Markdown per wiki.
MAX_WIKI_BYTES = 4 * 1024 * 1024
# Selected IDs echoed back in the content-free "not available" warning.
MAX_REPORTED_IDS = 100

# Stored fields that are bookkeeping, never portable attributes.
_CONCEPT_BOOKKEEPING = frozenset(
    {"concept_uuid", "type_name", "label", "description", "wiki_content", "position_x", "position_y",
     "is_unplaced", "created_at", "updated_at", "has_wiki", "iid"}
)  # fmt: skip
_ARROW_BASE = ("label_forward", "label_backward", "description", "flipped_direction")
_ARROW_BOOKKEEPING = frozenset(
    {"arrow_uuid", "type_name", "source_concept_uuid", "target_concept_uuid", "created_at", "updated_at", "iid",
     *_ARROW_BASE}
)  # fmt: skip
_UNIDENTIFIED = "unidentified_flying_concept"

_WARNING_MESSAGES = {
    "selection_unavailable": "Some selected concepts no longer exist or are not visible to this team; they were skipped.",
    "subset_tags_trimmed": "Domain tags outside this team's assigned values were left out.",
    "link_excluded": "Wiki links to concepts outside the file were exported as plain text.",
    "link_unresolved": "Wiki links to concepts that do not exist were exported as plain text.",
    "link_ambiguous": "Wiki links to titles shared by several concepts were exported as plain text.",
    "link_url_unsupported": "Links with an unsupported destination were exported as plain text.",
    "wiki_warning": "Some wiki content was adjusted for export.",
}


@dataclass(frozen=True, slots=True)
class ExportResult:
    payload: bytes
    filename: str
    # ``{code, count, message}`` per category (plus ``ids`` for unavailable selections).
    # Never carries titles, labels or other record content.
    warnings: list[dict[str, Any]]


def export_knowledgebase(
    kb_id: str,
    user: UserRecord,
    *,
    scope: Scope,
    team_id: str | None = None,
    concept_ids: Iterable[str] = (),
    receipt: Mapping[str, Any] | None = None,
) -> ExportResult:
    """Export ``kb_id`` as one ``.kb.yaml`` file for ``user``; see the module docstring."""

    selectors = _selectors(scope, concept_ids, receipt)
    if scope == "full":
        if not user.is_admin:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only administrators can export a whole knowledgebase.")
        # A team view is not the whole knowledgebase: no team context applies.
        team_id = None
    with_data = scope != "schema"

    before = get_destination(kb_id, user, team_id, checkpoint=with_data)
    snapshot = None
    if with_data:
        snapshot = _accepted_snapshot(before, receipt)
    after = get_destination(kb_id, user, team_id, checkpoint=with_data)
    if _fingerprint(before) != _fingerprint(after):
        raise _conflict("The knowledgebase changed while it was being exported. Try again.")

    definition = before.schema
    field = definition.graph_subset_field
    vocabulary = _vocabulary(before) if field else None
    resolved = catalogue(definition)
    schema_section: dict[str, Any] = {"source": _source(before), "catalogue": resolved}
    if vocabulary is not None:
        schema_section["subset_values"] = vocabulary
    value: dict[str, Any] = {"format": FORMAT, "version": VERSION, "schema": schema_section}
    warnings: list[dict[str, Any]] = []
    if snapshot is not None:
        graph, warnings = _graph(
            scope, before, snapshot, selectors, resolved,
            restrict_to_team=team_id is not None, vocabulary=vocabulary,
        )
        value["graph"] = graph

    payload = encode(value)
    if snapshot is not None:
        # The file must pass the importer's own checks against this knowledgebase.
        validate_graph(decode(payload), definition, subset_values=vocabulary)
    return ExportResult(payload, _filename(before.kb.slug, scope), warnings)


# ── request ──────────────────────────────────────────────────────


def _selectors(scope: object, concept_ids: object, receipt: object) -> list[str]:
    if scope not in SCOPES:
        raise _invalid("invalid_scope", "/scope", "The scope must be schema, selection or full.")
    if isinstance(concept_ids, (str, bytes)) or not isinstance(concept_ids, Iterable):
        raise _invalid("invalid_selection", "/concept_ids", "Concept IDs must be a list of strings.")
    ids = list(concept_ids)
    if scope != "selection":
        if ids:
            raise _invalid("unexpected_selection", "/concept_ids", f"A {scope} export does not take concept IDs.")
        return []
    if not ids:
        raise _invalid("invalid_selection", "/concept_ids", "Select at least one concept to export.")
    if len(ids) > MAX_GRAPH_RECORDS:
        raise _invalid("invalid_selection", "/concept_ids", f"Select at most {MAX_GRAPH_RECORDS} concepts.")
    if not all(isinstance(item, str) and 0 < len(item) <= MAX_ID_CHARACTERS for item in ids):
        raise _invalid("invalid_selection", "/concept_ids", "Concept IDs must be non-empty strings.")
    ids = list(dict.fromkeys(ids))
    if receipt is None:
        raise _invalid(
            "receipt_required", "/receipt", "Exporting a selection needs the editor's acceptance receipt."
        )
    if not isinstance(receipt, Mapping):
        raise _invalid("invalid_receipt", "/receipt", "The acceptance receipt must be an object.")
    return sorted(ids)


def _invalid(code: str, path: str, message: str) -> TransferError:
    return TransferError([make_issue(code, path, message)])


def _conflict(message: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=message)


# ── destination ──────────────────────────────────────────────────


def _epoch(destination: Any) -> tuple[str, str]:
    checkpoint = destination.checkpoint
    kb_id, epoch = (checkpoint.get("kb_id"), checkpoint.get("data_epoch")) if isinstance(checkpoint, Mapping) else (None, None)
    if not isinstance(kb_id, str) or not isinstance(epoch, str) or kb_id != destination.kb.kb_id:
        raise RuntimeError("The destination checkpoint does not identify this knowledgebase stream.")
    return kb_id, epoch


def _accepted_snapshot(destination: Any, receipt: Mapping[str, Any] | None) -> dict[str, Any]:
    kb_id, epoch = _epoch(destination)
    try:
        return accepted_snapshot({"slug": destination.kb.slug, "kb_id": kb_id, "data_epoch": epoch}, receipt)
    except KbTransferControlError as exc:
        if exc.code == "CHECKPOINT_MISMATCH":
            raise _conflict("The knowledgebase changed since it was opened. Reopen it and export again.") from exc
        if exc.code == "RECEIPT_NOT_REACHED":
            raise _conflict("The latest edits are not saved yet. Wait for saving to finish and export again.") from exc
        raise


def _fingerprint(destination: Any) -> tuple[Any, ...]:
    """Everything that must not change between the two reads around a capture."""

    kb, subset = destination.kb, destination.subset
    return (
        kb.kb_id, kb.slug, kb.schema_name, kb.schema_revision, kb.schema_template, kb.subset_initialized,
        destination.schema.schema_name,
        subset.field_name, tuple(item.value for item in subset.values), tuple(subset.assigned_values),
        _epoch(destination) if destination.checkpoint is not None else None,
    )  # fmt: skip


def _vocabulary(destination: Any) -> list[str]:
    labels = [item.value for item in destination.subset.values]
    if not labels and not destination.kb.subset_initialized:
        # A legacy knowledgebase whose vocabulary was never initialized reads as empty;
        # its effective vocabulary is what initialization would seed.
        labels = list(destination.schema.default_graph_subset_values)
    return labels


def _source(destination: Any) -> dict[str, Any]:
    kb = destination.kb
    if not is_custom_schema_name(kb.schema_name):
        return builtin_source(destination.schema)
    if not kb.schema_template or not kb.schema_revision:
        raise _conflict("This knowledgebase has no exportable schema source.")
    compiled = compile_persisted(kb.schema_template, kb.schema_revision)
    if compiled.schema_name != kb.schema_name:
        raise _conflict("This knowledgebase's stored schema source does not match its schema.")
    return {"kind": "template", "template": compiled.template, "platform_revision": compiled.platform_revision}


def _filename(slug: str, scope: str) -> str:
    safe = re.sub(r"[^a-z0-9_-]+", "-", slug.lower()).strip("-") or "knowledgebase"
    return safe + _SUFFIX[scope]


# ── graph ────────────────────────────────────────────────────────


class _Issues:
    """Located problems that block an export; bounded like every other issue list."""

    def __init__(self) -> None:
        self.items: list[Issue] = []
        self.truncated = False

    def add(self, code: str, path: str, message: str) -> None:
        if len(self.items) < MAX_ISSUES:
            self.items.append(make_issue(code, path, message))
        else:
            self.truncated = True

    def raise_if_any(self) -> None:
        if self.items:
            raise TransferError(self.items, truncated=self.truncated)


def _visible(concept: Mapping[str, Any], field: str, allowed: Collection[str]) -> bool:
    """The editor's team visibility rule (``getVisibleGraphEntities``).

    A subset-enabled team without assigned values sees nothing; otherwise a
    concept is visible when untagged or when one of its tags is assigned.
    """

    if not allowed:
        return False
    values = _tags(concept.get(field))
    return not values or any(value in allowed for value in values)


def _tags(raw: Any) -> list[str]:
    if isinstance(raw, (list, tuple)):
        return [value for value in raw if isinstance(value, str)]
    return [raw] if isinstance(raw, str) and raw else []


def _graph(
    scope: str,
    destination: Any,
    snapshot: Mapping[str, Any],
    selectors: list[str],
    types: Mapping[str, Any],
    *,
    restrict_to_team: bool,
    vocabulary: list[str] | None,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    definition = destination.schema
    field = definition.graph_subset_field
    concepts = sorted(snapshot["concepts"], key=lambda record: str(record.get("concept_uuid")))
    arrows = sorted(snapshot["arrows"], key=lambda record: str(record.get("arrow_uuid")))
    warnings = _Warnings()
    issues = _Issues()

    if scope == "selection":
        allowed = frozenset(destination.subset.assigned_values) if restrict_to_team and field else None
        visible = {
            str(record.get("concept_uuid")): record
            for record in concepts
            if allowed is None or _visible(record, field, allowed)
        }
        selected = [visible[item] for item in selectors if item in visible]
        missing = [item for item in selectors if item not in visible]
        if not selected:
            raise _invalid(
                "selection_unavailable", "/concept_ids", "None of the selected concepts exist or are visible to this team."
            )
        if missing:
            warnings.count("selection_unavailable", len(missing))
            warnings.ids = [item[:MAX_ID_CHARACTERS] for item in missing[:MAX_REPORTED_IDS]]
        selected.sort(key=lambda record: str(record.get("concept_uuid")))
        file_scope = "fragment"
    else:
        allowed = None
        selected = concepts
        file_scope = "full"

    ids = {str(record.get("concept_uuid")): f"c{number}" for number, record in enumerate(selected, 1)}
    vocabulary_set = frozenset(vocabulary) if vocabulary is not None else None
    out_concepts: list[dict[str, Any]] = []
    for index, record in enumerate(selected):
        converted = _concept(record, ids[str(record.get("concept_uuid"))], index, types, field, allowed, vocabulary_set, warnings, issues)
        if converted is not None:
            out_concepts.append(converted)

    out_arrows: list[dict[str, Any]] = []
    for record in arrows:
        source, target = ids.get(str(record.get("source_concept_uuid"))), ids.get(str(record.get("target_concept_uuid")))
        if source is None or target is None:
            if scope == "full":
                issues.add(
                    "dangling_arrow", f"/graph/arrows/{len(out_arrows)}",
                    f"The arrow {record.get('arrow_uuid')} has a missing endpoint; repair or delete it before exporting.",
                )
            continue
        converted = _arrow(record, f"a{len(out_arrows) + 1}", source, target, len(out_arrows), definition, types, issues)
        if converted is not None:
            out_arrows.append(converted)
    issues.raise_if_any()

    _attach_wikis(selected, out_concepts, ids, concepts, warnings, issues)
    issues.raise_if_any()
    return {"scope": file_scope, "concepts": out_concepts, "arrows": out_arrows}, warnings.render()


def _text(value: Any) -> str:
    return value if isinstance(value, str) else ""


def _finite(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def _concept(
    record: Mapping[str, Any],
    file_id: str,
    index: int,
    types: Mapping[str, Any],
    field: str | None,
    allowed: frozenset[str] | None,
    vocabulary: frozenset[str] | None,
    warnings: _Warnings,
    issues: _Issues,
) -> dict[str, Any] | None:
    where = f"/graph/concepts/{index}"
    type_name = _text(record.get("type_name")) or _UNIDENTIFIED
    known = types["concept_types"].get(type_name)
    if known is None:
        issues.add("unknown_type", f"{where}/type", f"Concept type “{type_name}” is not part of this schema.")
        return None
    result: dict[str, Any] = {"id": file_id, "type": type_name, "label": _text(record.get("label"))}
    result["description"] = _text(record.get("description"))
    x, y = record.get("position_x"), record.get("position_y")
    placed = _finite(x) and _finite(y)
    if placed:
        result["position"] = {"x": x, "y": y}
    result["unplaced"] = record.get("is_unplaced") is True or not placed

    attributes = _attributes(record, known["attributes"], where, field, allowed, vocabulary, _CONCEPT_BOOKKEEPING, warnings, issues)
    if attributes:
        result["attributes"] = attributes
    return result


def _arrow(
    record: Mapping[str, Any],
    file_id: str,
    source: str,
    target: str,
    index: int,
    definition: Any,
    types: Mapping[str, Any],
    issues: _Issues,
) -> dict[str, Any] | None:
    where = f"/graph/arrows/{index}"
    type_name = _text(record.get("type_name")) or type_label(definition.default_arrow_class)
    known = types["arrow_types"].get(type_name)
    if known is None:
        issues.add("unknown_type", f"{where}/type", f"Arrow type “{type_name}” is not part of this schema.")
        return None
    result: dict[str, Any] = {
        "id": file_id, "type": type_name, "source": source, "target": target,
        "label_forward": _text(record.get("label_forward")), "label_backward": _text(record.get("label_backward")),
        "flipped_direction": record.get("flipped_direction") is True,
        "description": _text(record.get("description")),
    }  # fmt: skip
    fields = {name: spec for name, spec in known["attributes"].items() if name not in _ARROW_BASE}
    attributes = _attributes(record, fields, where, None, None, None, _ARROW_BOOKKEEPING, None, issues)
    if attributes:
        result["attributes"] = attributes
    return result


def _attributes(
    record: Mapping[str, Any],
    fields: Mapping[str, Mapping[str, Any]],
    where: str,
    subset_field: str | None,
    allowed: frozenset[str] | None,
    vocabulary: frozenset[str] | None,
    bookkeeping: Collection[str],
    warnings: _Warnings | None,
    issues: _Issues,
) -> dict[str, Any]:
    """Catalogued, present values of a record; flattened TypeDB nulls and empty lists are omitted."""

    attributes: dict[str, Any] = {}
    for name, spec in fields.items():
        raw = record.get(name)
        if raw is None or raw == []:
            continue
        multiple = spec.get("multiple") is True
        if isinstance(raw, (list, tuple)) and not multiple:
            issues.add("invalid_value", f"{where}/attributes/{name}", f"“{name}” holds several values but takes one.")
            continue
        values = [_scalar(spec["type"], item) for item in (raw if isinstance(raw, (list, tuple)) else [raw])]
        if name == subset_field:
            if allowed is not None:
                kept = [item for item in values if item in allowed]
                if warnings is not None and len(kept) != len(values):
                    warnings.count("subset_tags_trimmed", len(values) - len(kept))
                values = kept
            for item in values:
                if vocabulary is not None and item not in vocabulary:
                    issues.add(
                        "subset_value_removed", f"{where}/attributes/{name}",
                        f"{_label(record)} uses the {name} label “{_clip(item)}”, which is no longer in the vocabulary. "
                        "Restore the label or remove it from the record, then export again.",
                    )
        if not values:
            continue
        attributes[name] = values if multiple else values[0]
    for name, raw in record.items():
        if name not in fields and name not in bookkeeping and raw is not None and raw != "" and raw != []:
            issues.add(
                "unknown_field", f"{where}/attributes/{name}",
                f"{_label(record)} has a value for “{_clip(str(name))}”, which is not a field of this schema, so it cannot be exported.",
            )
    return attributes


def _scalar(value_type: str, value: Any) -> Any:
    if value_type == "double" and isinstance(value, int) and not isinstance(value, bool):
        return float(value)
    if value_type == "integer" and isinstance(value, float) and value.is_integer():
        return int(value)
    return value


def _clip(text: str, limit: int = 80) -> str:
    return text if len(text) <= limit else text[: limit - 1] + "…"


def _label(record: Mapping[str, Any]) -> str:
    identity = record.get("concept_uuid") or record.get("arrow_uuid")
    title = _text(record.get("label"))
    return f"Concept “{_clip(title)}” ({identity})" if "concept_uuid" in record else f"Arrow {identity}"


# ── wiki ─────────────────────────────────────────────────────────


def _attach_wikis(
    selected: list[Mapping[str, Any]],
    out_concepts: list[dict[str, Any]],
    ids: Mapping[str, str],
    every_concept: list[Mapping[str, Any]],
    warnings: _Warnings,
    issues: _Issues,
) -> None:
    """Convert the selected concepts' stored wikis to the portable link form.

    The link target map covers the whole graph so a link to a hidden or
    unselected concept is reported as excluded rather than unresolved; only
    the selected concepts get file IDs, and nothing but the wiki prose of
    selected concepts is written.
    """

    documents: list[dict[str, str]] = []
    positions: dict[str, int] = {}
    total = 0
    for position, (record, converted) in enumerate(zip(selected, out_concepts, strict=True)):
        wiki = record.get("wiki_content")
        if not isinstance(wiki, str) or not wiki.strip():
            continue
        size = len(wiki.encode("utf-8"))
        total += size
        if total > MAX_FILE_BYTES:
            raise TransferError(
                [make_issue("file_too_large", "/", f"The exported file would be larger than {MAX_FILE_BYTES // (1024 * 1024)} MiB.")],
                status=413,
            )
        if size > MAX_WIKI_BYTES:
            issues.add("wiki_too_large", f"/graph/concepts/{position}/wiki", f"{_label(record)} has a wiki larger than {MAX_WIKI_BYTES // (1024 * 1024)} MiB.")
            continue
        documents.append({"id": converted["id"], "markdown": wiki})
        positions[converted["id"]] = position
    issues.raise_if_any()
    if not documents:
        return
    targets = [
        {"title": _text(record.get("label")), "file_id": ids[str(record.get("concept_uuid"))]}
        if str(record.get("concept_uuid")) in ids
        else {"title": _text(record.get("label"))}
        for record in every_concept
    ]
    for result in convert_wikis("export", documents, targets):
        position = positions[result["id"]]
        if result["status"] != "ok":
            for error in result["errors"]:
                code = error.get("code") if isinstance(error, Mapping) else None
                message = error.get("message") if isinstance(error, Mapping) else None
                issues.add(
                    code if isinstance(code, str) and re.fullmatch(r"[a-z][a-z_]{0,47}", code) else "wiki_not_exportable",
                    f"/graph/concepts/{position}/wiki",
                    _clip(message, 300) if isinstance(message, str) else "The wiki cannot be exported.",
                )
            continue
        for warning in result["warnings"]:
            code = warning.get("code") if isinstance(warning, Mapping) else None
            warnings.count(code if code in _WARNING_MESSAGES else "wiki_warning")
        if result["markdown"]:
            out_concepts[position]["wiki"] = result["markdown"]


class _Warnings:
    """Counts by category; the only content that ever leaves is the category and its count."""

    def __init__(self) -> None:
        self._counts: Counter[str] = Counter()
        self.ids: list[str] = []

    def count(self, code: str, amount: int = 1) -> None:
        self._counts[code] += amount

    def render(self) -> list[dict[str, Any]]:
        result: list[dict[str, Any]] = []
        for code in sorted(self._counts):
            warning: dict[str, Any] = {"code": code, "count": self._counts[code], "message": _WARNING_MESSAGES[code]}
            if code == "selection_unavailable":
                warning["ids"] = self.ids
            result.append(warning)
        return result
