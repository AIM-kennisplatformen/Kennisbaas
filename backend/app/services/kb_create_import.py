"""Create a knowledgebase from a ``.kb.yaml`` file: preview and confirmation.

``preview_create`` decodes the uploaded bytes, resolves and checks the schema
the file asks for *without* allocating a database, validates the graph when it
will be used, converts the wikis to stored Markdown through the headless
serializer, and retains the final plan privately in the registry. Nothing the
preview returns or retains depends on the browser's own parsing.

``confirm_create`` first proves the pinned schema revision is still installed
and only then turns the preview into one durable creation job. The registry
makes that idempotent, so a lost response is recovered by repeating it. The
job itself is run by :class:`~app.services.kb_create_worker.ImportCreationWorker`.

Validation failures are :class:`~app.portable.errors.TransferError` (422, or 409
when a pin that was valid at preview time is gone). Failures of infrastructure
(the collaboration server, TypeDB, the schema toolchain) are never turned into
file errors; they propagate as the exceptions they are.
"""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass
from typing import Any

from app.models.schemas import GRAPH_SCHEMAS, GraphSchema
from app.portable.codec import Document, decode
from app.portable.errors import Issue, TransferError, make_issue
from app.portable.limits import MAX_ISSUES
from app.services import kb_import_registry as registry_module
from app.services.kb_custom_schema import (
    CustomSchemaError,
    compile_persisted,
    compile_template,
)
from app.services.kb_import_registry import (
    MODES,
    CreatePreview,
    ImportJobStatus,
    KbImportError,
    KbImportRegistry,
    PreviewNotFoundError,
)
from app.services.kb_schema_catalogue import (
    SchemaCatalogueError,
    builtin_revision,
    catalogue,
    check_catalogue,
    resolve_builtin,
)
from app.services.kb_transfer_control import convert_wikis
from app.services.kb_transfer_records import graph_summary, validate_graph

logger = logging.getLogger(__name__)

PLAN_VERSION = 1
MODE_SCHEMA_ONLY = "schema_only"
MODE_SCHEMA_AND_DATA = "schema_and_data"

# One TypeDB string attribute holds at most 1 MiB of UTF-8.
MAX_STORED_BYTES = registry_module.MAX_FIELD_BYTES
# The headless serializer rejects longer titles, so reject them here with a path.
MAX_TITLE_CHARACTERS = 4_096
MAX_NAME_CHARACTERS = 200
MAX_WARNINGS = 50

_COPY_SUFFIX = re.compile(r" \(copy(?: [0-9]+)?\)\Z")
_CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f]")
_EMPTY_COUNTS = {"concepts": 0, "arrows": 0, "wikis": 0}


# ── Resolution of the destination contract ───────────────────────


@dataclass(frozen=True)
class ResolvedSchema:
    """What a file's ``schema`` section produces, resolved without any database effect."""

    schema: GraphSchema
    schema_name: str
    display_name: str
    revision: str
    template_json: str | None
    subset_field: str | None
    subset_values: tuple[str, ...] | None

    @property
    def source(self) -> dict[str, str]:
        if self.template_json is None:
            return {"kind": "builtin", "name": self.schema_name, "revision": self.revision}
        return {"kind": "template", "platform_revision": self.revision}


def _reject(*issues: Issue, status: int = 422, truncated: bool = False) -> TransferError:
    return TransferError(list(issues)[:MAX_ISSUES], status=status, truncated=truncated or len(issues) > MAX_ISSUES)


def _template_path(path: str) -> str:
    if path == "/platform_revision" or path.startswith("/platform_revision/"):
        return "/schema/source" + path
    return "/schema/source/template" + path


def _vocabulary(values: Any) -> tuple[str, ...]:
    """Trim labels and drop case-insensitive repeats, as the registry does."""

    clean: list[str] = []
    seen: set[str] = set()
    for raw in values:
        value = str(raw or "").strip()
        if value and value.casefold() not in seen:
            seen.add(value.casefold())
            clean.append(value)
    return tuple(clean)


def _explicit_vocabulary(document: Document, values: list[str]) -> tuple[str, ...]:
    seen: dict[str, int] = {}
    issues: list[Issue] = []
    for index, value in enumerate(values):
        key = value.strip().casefold()
        if key in seen:
            issues.append(
                document.issue(
                    "duplicate_value",
                    f"/schema/subset_values/{index}",
                    f"Repeats the label at position {seen[key]} (labels are compared without case).",
                )
            )
        else:
            seen[key] = index
    if issues:
        raise _reject(*issues)
    return _vocabulary(values)


def resolve_schema(document: Document) -> ResolvedSchema:
    """Resolve and cross-check ``document.schema``; raises ``TransferError`` (422)."""

    section = document.schema
    if section is None:
        raise _reject(
            document.issue(
                "schema_required",
                "/schema",
                "A schema is required to create a knowledgebase. Choose a schema in the form instead, "
                "or upload a file that includes one.",
            )
        )
    source = section["source"]
    supplied = section.get("catalogue")
    template_json: str | None = None

    if source["kind"] == "builtin":
        try:
            schema = resolve_builtin(source)
        except SchemaCatalogueError as exc:
            raise _reject(document.issue(exc.code, "/schema/source" + exc.path, exc.message)) from None
        schema_name, display, revision = schema.schema_name, schema.schema_name, source["revision"]
    else:
        try:
            compiled = compile_template(source["template"], source.get("platform_revision"))
        except CustomSchemaError as exc:
            # An unknown or unavailable pin is a file error as well: never silently upgraded.
            raise _reject(
                *(document.issue(item["code"], _template_path(item["path"]), item["message"]) for item in exc.issues)
            ) from None
        schema, schema_name = compiled.schema, compiled.schema_name
        display, revision, template_json = compiled.template["name"], compiled.platform_revision, compiled.template_json

    if supplied is not None:
        try:
            check_catalogue(schema, supplied)
        except SchemaCatalogueError as exc:
            raise _reject(document.issue(exc.code, "/schema/catalogue" + exc.path, exc.message)) from None

    field = schema.graph_subset_field
    explicit = section.get("subset_values")
    if explicit is not None and field is None:
        raise _reject(
            document.issue(
                "unsupported_subset", "/schema/subset_values", "This schema has no subset field, so it has no vocabulary."
            )
        )
    values: tuple[str, ...] | None = None
    if field is not None:
        # Omission takes the immutable source defaults; an explicit list, even
        # an empty one, is the whole vocabulary.
        values = (
            _explicit_vocabulary(document, explicit) if explicit is not None else _vocabulary(schema.default_graph_subset_values)
        )
    return ResolvedSchema(schema, schema_name, display, revision, template_json, field, values)


# ── Titles and wikis ─────────────────────────────────────────────


def assign_unique_titles(labels: list[str]) -> list[str]:
    """The editor's ``assignUniqueTitles`` against an empty target.

    Case-insensitive with ``toLowerCase`` semantics (``str.lower``, never the
    wider ``casefold``); empty titles and ``????`` placeholders stay as they are.
    """

    taken: set[str] = set()
    next_suffix: dict[str, int] = {}
    result: list[str] = []
    for label in labels:
        if not label or "????" in label:
            result.append(label)
            continue
        if label.lower() not in taken:
            taken.add(label.lower())
            result.append(label)
            continue
        base = _COPY_SUFFIX.sub("", label, count=1)
        key = base.lower()
        count = next_suffix.get(key, 1)
        while True:
            candidate = f"{base} (copy)" if count == 1 else f"{base} (copy {count})"
            if candidate.lower() not in taken:
                break
            count += 1
        taken.add(candidate.lower())
        next_suffix[key] = count + 1
        result.append(candidate)
    return result


def _too_long(document: Document, path: str, what: str) -> Issue:
    return document.issue("value_too_long", path, f"The {what} is too long to store.")


def _plan_graph(document: Document, graph: dict[str, Any]) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Final titles and stored wiki Markdown for ``graph``; the converted plan and its warnings.

    Raises ``TransferError`` when a title or wiki cannot be stored or a wiki
    cannot be converted; nothing has been written at that point.
    """

    concepts = graph["concepts"]
    labels = [concept["label"] for concept in concepts]
    titles = assign_unique_titles(labels)
    issues: list[Issue] = []
    for index, title in enumerate(titles):
        if len(title) > MAX_TITLE_CHARACTERS or len(title.encode("utf-8")) > MAX_STORED_BYTES:
            issues.append(_too_long(document, f"/graph/concepts/{index}/label", "title"))
    wikis = [(index, concept) for index, concept in enumerate(concepts) if concept.get("wiki")]
    results = []
    if not issues and wikis:
        results = convert_wikis(
            "import",
            [{"id": concept["id"], "markdown": concept["wiki"]} for _, concept in wikis],
            [{"file_id": concept["id"], "title": title} for concept, title in zip(concepts, titles)],
        )
    converted: dict[int, str] = {}
    warnings: list[dict[str, Any]] = []
    for (index, _), result in zip(wikis, results):
        path = f"/graph/concepts/{index}/wiki"
        if result["status"] != "ok":
            for error in result["errors"] or [{"code": "wiki_conversion_failed", "message": "The wiki cannot be converted."}]:
                issues.append(document.issue(str(error.get("code", "wiki_conversion_failed")), path, str(error.get("message", ""))[:300]))
            continue
        markdown = result["markdown"] or ""
        if len(markdown.encode("utf-8")) > MAX_STORED_BYTES:
            issues.append(_too_long(document, path, "wiki"))
            continue
        converted[index] = markdown
        for warning in result["warnings"]:
            warnings.append({"code": str(warning.get("code", "wiki_warning")), "path": path, "message": str(warning.get("message", ""))[:300]})
    if issues:
        raise _reject(*issues, truncated=len(issues) > MAX_ISSUES)
    renamed = sum(1 for label, title in zip(labels, titles) if label != title)
    if renamed:
        warnings.insert(
            0,
            {
                "code": "titles_renamed",
                "path": "/graph/concepts",
                "message": f"{renamed} concept title(s) were already taken and received a copy suffix.",
            },
        )
    planned = []
    for index, concept in enumerate(concepts):
        record = {**concept, "label": titles[index]}
        record.pop("wiki", None)
        if index in converted:
            record["wiki"] = converted[index]
        planned.append(record)
    return {"concepts": planned, "arrows": graph["arrows"]}, warnings


def _cap_warnings(warnings: list[dict[str, Any]]) -> list[dict[str, Any]]:
    if len(warnings) <= MAX_WARNINGS:
        return warnings
    kept = warnings[: MAX_WARNINGS - 1]
    kept.append({"code": "warnings_truncated", "path": "/", "message": f"{len(warnings) - len(kept)} more warning(s)."})
    return kept


# ── Preview ──────────────────────────────────────────────────────


def _clean_name(name: str) -> str:
    clean = (name or "").strip() if isinstance(name, str) else ""
    if not clean:
        raise _reject(make_issue("invalid_value", "/name", "Knowledgebase name is required."))
    if len(clean) > MAX_NAME_CHARACTERS or _CONTROL.search(clean):
        raise _reject(
            make_issue(
                "invalid_value",
                "/name",
                f"The name must be at most {MAX_NAME_CHARACTERS} characters without control characters.",
            )
        )
    return clean


def _skipped(graph: dict[str, Any] | None) -> dict[str, int]:
    if graph is None:
        return dict(_EMPTY_COUNTS)
    concepts = graph.get("concepts", ())
    return {
        "concepts": len(concepts),
        "arrows": len(graph.get("arrows", ())),
        "wikis": sum(1 for concept in concepts if "wiki" in concept),
    }


def preview_create(
    raw: bytes,
    name: str,
    mode: str,
    user_id: str,
    *,
    registry: KbImportRegistry | None = None,
) -> dict[str, Any]:
    """Validate ``raw`` for creation and retain the plan; changes no knowledgebase.

    The caller has already authorized an admin. Returns ``{preview_id, mode,
    schema_name, catalogue, subset_values, counts, skipped, warnings}`` (plus
    ``schema_revision``): ``counts`` are the records that will be created,
    ``skipped`` the records a schema-only import ignores.
    """

    registry = registry or registry_module.kb_import_registry
    clean_name = _clean_name(name)
    if mode not in MODES:
        raise _reject(make_issue("invalid_value", "/mode", "The mode must be schema_only or schema_and_data."))
    document = decode(raw)
    resolved = resolve_schema(document)
    graph = document.graph
    warnings: list[dict[str, Any]] = []

    if mode == MODE_SCHEMA_AND_DATA:
        if graph is None:
            raise _reject(
                make_issue("graph_required", "/graph", "This file has no graph section, so it has no data to create.")
            )
        # Shape was checked by decode; this is the semantic and storage check
        # against the resolved destination, including topology and tags.
        validated = validate_graph(document, resolved.schema, subset_values=resolved.subset_values)
        planned, warnings = _plan_graph(document, validated)
        counts = graph_summary(validated)
        skipped = dict(_EMPTY_COUNTS)
        plan: dict[str, Any] = {"plan_version": PLAN_VERSION, "mode": mode, "graph": planned}
    else:
        # A schema-only import never uses the graph, so a shape-valid but
        # semantically wrong graph is not this import's problem.
        counts = dict(_EMPTY_COUNTS)
        skipped = _skipped(graph)
        plan = {"plan_version": PLAN_VERSION, "mode": mode}
        if graph is not None and any(skipped.values()):
            warnings.append(
                {
                    "code": "graph_skipped",
                    "path": "/graph",
                    "message": f"{skipped['concepts']} concept(s) and {skipped['arrows']} arrow(s) in the file will not be imported.",
                }
            )

    try:
        preview = registry.create_preview(
            user_id,
            clean_name,
            mode,
            resolved.schema_name,
            json.dumps(plan, ensure_ascii=False, separators=(",", ":")),
            schema_revision=resolved.revision,
            schema_template=resolved.template_json,
            subset_field=resolved.subset_field,
            subset_values=resolved.subset_values,
        )
    except KbImportError as exc:
        raise _reject(make_issue("invalid_value", "/", str(exc))) from None
    return {
        "preview_id": preview.preview_id,
        "mode": mode,
        "schema_name": resolved.display_name,
        "schema_revision": resolved.revision,
        "catalogue": catalogue(resolved.schema),
        "subset_values": None if resolved.subset_values is None else list(resolved.subset_values),
        "counts": counts,
        "skipped": skipped,
        "warnings": _cap_warnings(warnings),
    }


# ── Confirmation ─────────────────────────────────────────────────


def _pin_available(preview: CreatePreview) -> bool:
    if preview.schema_template is None:
        schema = GRAPH_SCHEMAS.get(preview.schema_name)
        return schema is not None and preview.schema_revision == builtin_revision(schema)
    try:
        compiled = compile_persisted(preview.schema_template, preview.schema_revision or "")
    except CustomSchemaError:
        return False
    return compiled.schema_name == preview.schema_name


def confirm_create(
    preview_id: str,
    user_id: str,
    *,
    registry: KbImportRegistry | None = None,
) -> ImportJobStatus:
    """Turn a preview into one durable creation job (idempotent), if its pin is still installed.

    A preview that already started a job (the confirmation response was lost)
    returns that operation without rechecking anything: the pin was proven
    before it was created. A new job requires the exact pinned revision;
    it is never re-resolved to the current head.
    """

    registry = registry or registry_module.kb_import_registry
    try:
        preview = registry.get_create_preview(preview_id, user_id)
    except PreviewNotFoundError:
        # Consumed by an earlier confirmation, or never this user's preview:
        # the registry returns the existing operation or refuses.
        return registry.confirm_create(preview_id, user_id)
    if not _pin_available(preview):
        raise _reject(
            make_issue(
                "revision_unavailable",
                "/schema/source",
                "The schema revision pinned by this preview is no longer installed. Upload the file again.",
            ),
            status=409,
        )
    return registry.confirm_create(preview_id, user_id)
