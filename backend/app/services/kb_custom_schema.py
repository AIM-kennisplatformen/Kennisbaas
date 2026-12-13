"""Server-owned compilation of restricted schema templates.

A ``kennisbaas.schema-template`` (see ``plans/custom-schema-templates.md``) is
author data. It never reaches TypeQL, Python source, a filesystem path or an
import. This module turns a *semantically checked, normalized* template into

* a Split-YAML workspace (shared graph schema + the selected generic arrow +
  one lowered custom fragment) built from validated identifiers only,
* the migration chain and Python bindings TypeBridge generates from it, and
* the :class:`~app.models.schemas.GraphSchema` (editor metadata) that pairs the
  generated package with labels, form order, subtitles, completion rules and
  wiki starters.

Everything is deterministic: the normalized template plus the platform
revision fully determine the workspace bytes, so a restart or restore rebuilds
the same migration chain and the same package from the persisted template.

Three identities, all derived, none author-controlled:

``template_digest``
    ``sha256:`` of the normalized template.
``platform_revision``
    ``sha256:`` of the compiler version, the pinned TypeBridge/Core versions,
    the semantic profile and the shared Split-YAML bytes. Opaque to callers.
``schema_name``
    ``custom_`` + the first 32 hex digits of ``sha256`` over both. It names
    the workspace, the migration ``app-label`` and the Python module, so two
    templates that reuse a label with different scalar types never share a
    package or a journal.

Compiling does not make a schema resolvable by name. ``get_graph_schema`` finds
a custom schema only after :func:`activate_custom_schema` (trusted provisioning
worker) or through the loader set with :func:`set_custom_schema_loader` (the
registry, filtered to ready knowledgebases). The caches here are not an
authorization boundary.
"""

from __future__ import annotations

import hashlib
import importlib.metadata
import importlib.util
import json
import logging
import os
import re
import shutil
import sys
import tempfile
import threading
from dataclasses import dataclass
from functools import cached_property, lru_cache
from pathlib import Path
from types import ModuleType
from typing import Any, Callable, Mapping

from type_bridge.reserved_words import TYPEQL_RESERVED_WORDS

from app.models.schemas import (
    CUSTOM_SCHEMA_PREFIX,
    GRAPH_SCHEMAS,
    ConceptTypeMeta,
    DisplayMeta,
    GraphSchema,
    field_label,
)
from app.services import schema_provisioning

logger = logging.getLogger(__name__)

TEMPLATE_FORMAT = "kennisbaas.schema-template"
TEMPLATE_VERSION = 1

# Bump when the lowering below or the editor metadata mapping changes in a way
# that must not silently apply to databases provisioned by an older compiler.
COMPILER_REVISION = 1
SEMANTIC_PROFILE = "typedb-3.12.1/v1"
DEFAULT_ARROW_TYPE = "generic_arrow"
ROOT_ENVIRONMENT_VARIABLE = "KENNISBAAS_CUSTOM_SCHEMA_ROOT"

MAX_CONCEPT_TYPES = 32
MAX_FIELDS_PER_TYPE = 32
MAX_FIELD_DECLARATIONS = 256
MAX_LABEL_CHARACTERS = 120
MAX_CHOICES = 64
MAX_WIKI_TEMPLATE_CHARACTERS = 16_384
MAX_WIKI_TEMPLATE_BYTES = 16 * 1024
MAX_ISSUES = 50

SCALAR_TYPES = ("string", "integer", "double", "boolean")
_IDENTIFIER = re.compile(r"[a-z][a-z0-9_]{0,47}")
_COLOR = re.compile(r"#[0-9A-Fa-f]{6}")
_REVISION = re.compile(r"sha256:[0-9a-f]{64}")
_LINE_BREAKS = re.compile(r"[\r\n\u0085\u2028\u2029]")

_ROOT_KEYS = frozenset({"format", "version", "name", "concept_types", "arrow_type", "graph_subset"})
_TYPE_KEYS = frozenset(
    {"display", "attributes", "form_attributes", "subtitle_attributes", "needed_to_finish", "wiki_template"}
)
_ATTRIBUTE_KEYS = frozenset({"type", "label", "multiple", "options"})

# Labels owned by the shared graph schema (common/*.yaml, generic-arrow) plus
# every name the API, the editor or TypeQL gives a meaning. ``activity_*`` is a
# prefix. ``generic_arrow`` is reserved except as the default arrow type.
_SHARED_LABELS = frozenset(
    {
        "concept_uuid", "arrow_uuid", "label_value", "label_forward", "label_backward",
        "description", "wiki_content", "position_x", "position_y", "is_unplaced",
        "flipped_direction", "created_at", "updated_at", "stream_kb_id", "data_epoch",
        "applied_sequence", "applied_batch_id", "concept", "arrow", "unidentified_flying_concept",
        "graph_stream", "graph_applied_batch", "generic_arrow",
    }
)  # fmt: skip
_API_NAMES = frozenset(
    {
        "label", "duration", "duration_value", "type_name", "source", "target", "id", "attributes",
        "has_wiki", "wiki", "source_concept_uuid", "target_concept_uuid", "schema_name",
        "graph_subset",
    }
)  # fmt: skip
_RESERVED_PREFIXES = ("activity_",)
_MIGRATION_NAME = "initial"
_MANIFEST = "typebridge.yaml"
_DEFINITION = "definition.json"
_PACKAGE_DIRECTORY = Path("generated") / "models"

# Same accent as the built-in fallback; custom types carry no icon.
_UNTYPED_DISPLAY = DisplayMeta(icon="🛸", color="#607D8B", bg_color="#ECEFF1")
_FALLBACK_DISPLAY = DisplayMeta(icon="", color="#607D8B", bg_color="#ECEFF1")


class CustomSchemaError(ValueError):
    """The template or a pinned revision cannot be used. Author-visible."""

    def __init__(self, issues: list[dict[str, str]]):
        self.issues = issues
        super().__init__("; ".join(f"{issue['path'] or '/'}: {issue['message']}" for issue in issues[:5]))


class CustomSchemaUnavailableError(CustomSchemaError):
    """A pinned platform revision or stored definition is not installed."""


class CustomSchemaBuildError(RuntimeError):
    """The server toolchain failed on a valid template (infrastructure, not author)."""


# ── validation and normalization ─────────────────────────────────


class _Issues:
    def __init__(self) -> None:
        self.items: list[dict[str, str]] = []

    def add(self, code: str, path: str, message: str) -> None:
        if len(self.items) < MAX_ISSUES:
            self.items.append({"code": code, "path": path, "message": message})

    def raise_if_any(self) -> None:
        if self.items:
            raise CustomSchemaError(self.items)


def _pointer(*parts: str) -> str:
    return "".join("/" + part.replace("~", "~0").replace("/", "~1") for part in parts)


def _label(value: Any, path: str, issues: _Issues, what: str) -> str | None:
    if not isinstance(value, str):
        issues.add("invalid_type", path, f"expected {what} to be a string")
        return None
    text = value.strip()
    try:
        value.encode("utf-8")
    except UnicodeEncodeError:
        issues.add("invalid_value", path, f"{what} must be valid UTF-8 text")
        return None
    if not text or _LINE_BREAKS.search(value) or len(text) > MAX_LABEL_CHARACTERS:
        issues.add(
            "invalid_value",
            path,
            f"{what} must be nonblank, single-line text of at most {MAX_LABEL_CHARACTERS} characters",
        )
        return None
    return text


def _choices(value: Any, path: str, issues: _Issues, what: str) -> list[str] | None:
    if not isinstance(value, list):
        issues.add("invalid_type", path, f"expected {what} to be a list")
        return None
    if not 1 <= len(value) <= MAX_CHOICES:
        issues.add("invalid_value", path, f"{what} needs between 1 and {MAX_CHOICES} entries")
        return None
    clean: list[str] = []
    seen: dict[str, int] = {}
    for index, raw in enumerate(value):
        item = _label(raw, f"{path}/{index}", issues, f"{what} entry")
        if item is None:
            continue
        key = item.casefold()
        if key in seen:
            issues.add("duplicate_value", f"{path}/{index}", f"duplicates entry {seen[key]} (trimmed, case-insensitive)")
            continue
        seen[key] = index
        clean.append(item)
    return clean


def _identifier(value: Any, path: str, issues: _Issues, what: str) -> str | None:
    if not isinstance(value, str) or _IDENTIFIER.fullmatch(value) is None:
        issues.add("invalid_identifier", path, f"{what} must match [a-z][a-z0-9_]{{0,47}}")
        return None
    return value


def _is_reserved(name: str) -> bool:
    return (
        name in _SHARED_LABELS
        or name in _API_NAMES
        or name in TYPEQL_RESERVED_WORDS
        or name.startswith(_RESERVED_PREFIXES)
    )


def _class_name(label: str) -> str:
    return "".join(part.title() for part in label.split("_"))


@lru_cache(maxsize=1)
def _reserved_class_names() -> frozenset[str]:
    """Names the generated package already exports that are not model classes."""

    package = GRAPH_SCHEMAS["music"].package
    names = {
        name
        for name in package.__all__
        if not (isinstance(getattr(package, name), type) and hasattr(getattr(package, name), "__type_id__"))
    }
    for label in _SHARED_LABELS | {"activity_group"}:
        names.update({_class_name(label), _class_name(label) + "Ref"})
    return frozenset(names)


def normalize_template(template: Any) -> dict[str, Any]:
    """Check the template semantically and return its canonical form.

    The result contains only meaningful settings: defaults are dropped,
    identifiers and choices are validated, labels are trimmed, subset labels
    are sorted case-insensitively, colors are upper-case, wiki starters use
    ``\\n`` line endings. Normalizing a normalized template returns it
    unchanged. Every unsupported or ineffective setting is an issue rather
    than being ignored. Raises :class:`CustomSchemaError` with path-bearing
    issues (JSON pointers into the template).
    """

    issues = _Issues()
    result = _normalize(template, issues)
    issues.raise_if_any()
    assert result is not None
    return result


def _normalize(template: Any, issues: _Issues) -> dict[str, Any] | None:  # noqa: C901 - one linear checklist
    if not isinstance(template, Mapping):
        issues.add("invalid_type", "", "expected a template mapping")
        return None
    for key in template:
        if key not in _ROOT_KEYS:
            issues.add("unknown_field", _pointer(str(key)), "unsupported setting; remove it")
    for key in ("format", "version", "name", "concept_types"):
        if key not in template:
            issues.add("missing_field", _pointer(key), "required")
    if template.get("format", TEMPLATE_FORMAT) != TEMPLATE_FORMAT:
        issues.add("invalid_value", "/format", f"expected {TEMPLATE_FORMAT}")
    version = template.get("version", TEMPLATE_VERSION)
    if type(version) is not int or version != TEMPLATE_VERSION:
        issues.add("unsupported_version", "/version", f"expected the integer {TEMPLATE_VERSION}")

    name = _label(template["name"], "/name", issues, "name") if "name" in template else None

    arrow_type = DEFAULT_ARROW_TYPE
    if "arrow_type" in template:
        parsed = _identifier(template["arrow_type"], "/arrow_type", issues, "arrow_type")
        if parsed is not None:
            arrow_type = parsed
            if _is_reserved(arrow_type) and arrow_type != DEFAULT_ARROW_TYPE:
                issues.add("reserved_name", "/arrow_type", f"{arrow_type} is reserved by the platform")

    raw_types = template.get("concept_types")
    concept_types: dict[str, dict[str, Any]] = {}
    if "concept_types" in template:
        if not isinstance(raw_types, Mapping):
            issues.add("invalid_type", "/concept_types", "expected a mapping of concept types")
        elif not 1 <= len(raw_types) <= MAX_CONCEPT_TYPES:
            issues.add("invalid_value", "/concept_types", f"needs between 1 and {MAX_CONCEPT_TYPES} concept types")
        else:
            for type_id, definition in raw_types.items():
                path = _pointer("concept_types", str(type_id))
                if _identifier(type_id, path, issues, "concept type identifier") is None:
                    continue
                if _is_reserved(type_id):
                    issues.add("reserved_name", path, f"{type_id} is reserved by the platform")
                normalized_type = _normalize_type(type_id, definition, path, issues)
                if normalized_type is not None:
                    concept_types[type_id] = normalized_type

    field_types: dict[str, tuple[str, str, str]] = {}
    declarations = 0
    for type_id, definition in concept_types.items():
        for field_id, attribute in definition.get("attributes", {}).items():
            declarations += 1
            path = _pointer("concept_types", type_id, "attributes", field_id)
            if _is_reserved(field_id):
                issues.add("reserved_name", path, f"{field_id} is reserved by the platform")
            if field_id in concept_types:
                issues.add("duplicate_name", path, f"{field_id} is already a concept type identifier")
            if field_id == arrow_type:
                issues.add("duplicate_name", path, f"{field_id} is already the arrow type identifier")
            known = field_types.get(field_id)
            if known is None:
                field_types[field_id] = (attribute["type"], type_id, path)
            elif known[0] != attribute["type"]:
                issues.add(
                    "conflicting_field_type",
                    path + "/type",
                    f"expected {known[0]} because {known[1]} already declares {field_id} as {known[0]}",
                )
    if declarations > MAX_FIELD_DECLARATIONS:
        issues.add("limit_exceeded", "/concept_types", f"at most {MAX_FIELD_DECLARATIONS} field declarations in total")
    if arrow_type in concept_types:
        issues.add("duplicate_name", "/arrow_type", f"{arrow_type} is already a concept type identifier")

    subset = _normalize_subset(template.get("graph_subset"), concept_types, issues) if "graph_subset" in template else None
    if subset is not None:
        for type_id, definition in concept_types.items():
            if subset["field"] in definition.get("form_attributes", ()):
                issues.add(
                    "unsupported_control",
                    _pointer("concept_types", type_id, "form_attributes"),
                    f"{subset['field']} is the subset field with its own control; remove it from form_attributes",
                )
    for type_id, definition in concept_types.items():
        _check_completion(type_id, definition, subset["field"] if subset else None, issues)

    _check_generated_names(concept_types, field_types, arrow_type, issues)

    if issues.items or name is None:
        return None
    result: dict[str, Any] = {
        "format": TEMPLATE_FORMAT,
        "version": TEMPLATE_VERSION,
        "name": name,
        "arrow_type": arrow_type,
        "concept_types": concept_types,
    }
    if subset is not None:
        result["graph_subset"] = subset
    return result


def _normalize_type(type_id: str, definition: Any, path: str, issues: _Issues) -> dict[str, Any] | None:
    if not isinstance(definition, Mapping):
        issues.add("invalid_type", path, "expected a mapping; use {} for a type without settings")
        return None
    for key in definition:
        if key not in _TYPE_KEYS:
            issues.add("unknown_field", f"{path}/{key}", "unsupported setting; remove it")
    result: dict[str, Any] = {}

    if "display" in definition:
        display = definition["display"]
        if not isinstance(display, Mapping):
            issues.add("invalid_type", f"{path}/display", "expected a mapping")
        else:
            for key in display:
                if key != "color":
                    issues.add("unknown_field", f"{path}/display/{key}", "the editor honors only display.color")
            if "color" in display:
                color = display["color"]
                if not isinstance(color, str) or _COLOR.fullmatch(color) is None:
                    issues.add("invalid_value", f"{path}/display/color", "expected a six-digit hex color such as #496D89")
                else:
                    result["display"] = {"color": color.upper()}

    attributes: dict[str, dict[str, Any]] = {}
    if "attributes" in definition:
        raw = definition["attributes"]
        if not isinstance(raw, Mapping):
            issues.add("invalid_type", f"{path}/attributes", "expected a mapping of fields")
        elif len(raw) > MAX_FIELDS_PER_TYPE:
            issues.add("limit_exceeded", f"{path}/attributes", f"at most {MAX_FIELDS_PER_TYPE} fields per type")
        else:
            for field_id, attribute in raw.items():
                parsed = _normalize_attribute(field_id, attribute, f"{path}/attributes/{field_id}", issues)
                if parsed is not None:
                    attributes[field_id] = parsed
    if attributes:
        result["attributes"] = attributes

    for key in ("form_attributes", "subtitle_attributes", "needed_to_finish"):
        if key in definition:
            refs = _field_references(definition[key], f"{path}/{key}", attributes, issues)
            if refs is not None and (refs or key == "form_attributes"):
                result[key] = refs

    if "wiki_template" in definition:
        wiki = definition["wiki_template"]
        wiki_path = f"{path}/wiki_template"
        if not isinstance(wiki, str):
            issues.add("invalid_type", wiki_path, "expected Markdown text")
        else:
            try:
                size = len(wiki.encode("utf-8"))
            except UnicodeEncodeError:
                issues.add("invalid_value", wiki_path, "must be valid UTF-8 text")
                size = 0
            if not wiki.strip():
                issues.add("invalid_value", wiki_path, "must not be blank; omit it for no starter")
            elif len(wiki) > MAX_WIKI_TEMPLATE_CHARACTERS or size > MAX_WIKI_TEMPLATE_BYTES:
                issues.add("limit_exceeded", wiki_path, "at most 16 KiB")
            else:
                result["wiki_template"] = wiki.replace("\r\n", "\n").replace("\r", "\n")
    return result


def _normalize_attribute(field_id: Any, attribute: Any, path: str, issues: _Issues) -> dict[str, Any] | None:
    if _identifier(field_id, path, issues, "field identifier") is None:
        return None
    if not isinstance(attribute, Mapping):
        issues.add("invalid_type", path, "expected a mapping with at least a type")
        return None
    for key in attribute:
        if key not in _ATTRIBUTE_KEYS:
            issues.add("unknown_field", f"{path}/{key}", "unsupported setting; remove it")
    scalar = attribute.get("type")
    if scalar not in SCALAR_TYPES:
        issues.add("invalid_value", f"{path}/type", f"expected one of {', '.join(SCALAR_TYPES)}")
        return None
    result: dict[str, Any] = {"type": scalar}
    multiple = attribute.get("multiple", False)
    if not isinstance(multiple, bool):
        issues.add("invalid_type", f"{path}/multiple", "expected true or false")
        multiple = False
    if multiple:
        result["multiple"] = True
    if "label" in attribute:
        text = _label(attribute["label"], f"{path}/label", issues, "label")
        if text is not None and text != field_label(field_id):
            result["label"] = text
    if "options" in attribute:
        options = _choices(attribute["options"], f"{path}/options", issues, "options")
        if scalar != "string":
            issues.add(
                "unsupported_control",
                f"{path}/options",
                "dropdown choices are editor options for string fields only",
            )
        elif options is not None:
            result["options"] = options
    return result


def _field_references(
    value: Any, path: str, attributes: Mapping[str, Any], issues: _Issues
) -> list[str] | None:
    if not isinstance(value, list):
        issues.add("invalid_type", path, "expected a list of field identifiers")
        return None
    if len(value) > MAX_FIELDS_PER_TYPE:
        issues.add("limit_exceeded", path, f"at most {MAX_FIELDS_PER_TYPE} entries")
        return None
    refs: list[str] = []
    for index, item in enumerate(value):
        if _identifier(item, f"{path}/{index}", issues, "field identifier") is None:
            continue
        if item in refs:
            issues.add("duplicate_value", f"{path}/{index}", f"{item} is listed twice")
        elif item not in attributes:
            issues.add("unknown_reference", f"{path}/{index}", f"{item} is not declared in this type's attributes")
        else:
            refs.append(item)
    return refs


def _normalize_subset(
    value: Any, concept_types: Mapping[str, Mapping[str, Any]], issues: _Issues
) -> dict[str, Any] | None:
    if not isinstance(value, Mapping):
        issues.add("invalid_type", "/graph_subset", "expected a mapping with field and values")
        return None
    for key in value:
        if key not in {"field", "values"}:
            issues.add("unknown_field", f"/graph_subset/{key}", "unsupported setting; remove it")
    for key in ("field", "values"):
        if key not in value:
            issues.add("missing_field", f"/graph_subset/{key}", "required")
    field_id = _identifier(value["field"], "/graph_subset/field", issues, "field") if "field" in value else None
    values = _choices(value["values"], "/graph_subset/values", issues, "subset values") if "values" in value else None
    if field_id is not None:
        owners = [
            (type_id, definition["attributes"][field_id])
            for type_id, definition in concept_types.items()
            if field_id in definition.get("attributes", {})
        ]
        if not owners:
            issues.add("unknown_reference", "/graph_subset/field", f"{field_id} is not declared by any concept type")
        for type_id, attribute in owners:
            where = _pointer("concept_types", type_id, "attributes", field_id)
            if attribute["type"] != "string" or not attribute.get("multiple"):
                issues.add("invalid_value", where, "the subset field must be a multi-valued string field (type: string, multiple: true)")
            if "options" in attribute:
                issues.add("unsupported_control", where + "/options", "the subset field uses the domain tag control, not dropdown options")
    if field_id is None or values is None:
        return None
    return {"field": field_id, "values": sorted(values, key=lambda item: (item.casefold(), item))}


def _check_completion(type_id: str, definition: Mapping[str, Any], subset_field: str | None, issues: _Issues) -> None:
    form = definition.get("form_attributes")
    for index, field_id in enumerate(definition.get("needed_to_finish", ())):
        if field_id == subset_field:
            continue
        if form is not None and field_id not in form:
            issues.add(
                "unsupported_control",
                _pointer("concept_types", type_id, "needed_to_finish", str(index)),
                f"{field_id} has no form control; add it to form_attributes",
            )


def _check_generated_names(
    concept_types: Mapping[str, Any], field_types: Mapping[str, Any], arrow_type: str, issues: _Issues
) -> None:
    reserved = _reserved_class_names()
    claimed: dict[str, str] = {}
    labels = [(label, True) for label in concept_types] + [(arrow_type, True)] + [(label, False) for label in field_types]
    for label, is_type in labels:
        if label == DEFAULT_ARROW_TYPE:
            continue
        names = {_class_name(label)} | ({_class_name(label) + "Ref"} if is_type else set())
        path = _pointer("concept_types", label) if label in concept_types else (
            "/arrow_type" if label == arrow_type else _pointer("concept_types", "*", "attributes", label)
        )
        for generated in names:
            other = claimed.get(generated)
            if generated in reserved or (other is not None and other != label):
                issues.add(
                    "reserved_name",
                    path,
                    f"{label} would generate the Python name {generated}, already used by "
                    f"{other if other and other != label else 'the generated package'}",
                )
            claimed.setdefault(generated, label)


def canonical_json(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def template_digest(normalized: Mapping[str, Any]) -> str:
    return "sha256:" + hashlib.sha256(canonical_json(normalized).encode("utf-8")).hexdigest()


# ── revisions ────────────────────────────────────────────────────


def _shared_sources() -> dict[str, Path]:
    graph = schema_provisioning.WORKSPACE_ROOT / "schema" / "graph"
    return {
        f"{directory}/{path.name}": path
        for directory in ("common", "generic-arrow")
        for path in sorted((graph / directory).glob("*.yaml"))
    }


@lru_cache(maxsize=1)
def current_platform_revision() -> str:
    """Opaque ``sha256:`` revision of the compiler, toolchain and shared schema."""

    payload = {
        "compiler": COMPILER_REVISION,
        "semantic_profile": SEMANTIC_PROFILE,
        "type_bridge": importlib.metadata.version("type-bridge"),
        "type_bridge_core": importlib.metadata.version("type-bridge-core"),
        "shared": {name: hashlib.sha256(path.read_bytes()).hexdigest() for name, path in _shared_sources().items()},
    }
    return "sha256:" + hashlib.sha256(canonical_json(payload).encode("utf-8")).hexdigest()


def schema_name_for(normalized: Mapping[str, Any], platform_revision: str) -> str:
    digest = hashlib.sha256(
        canonical_json({"platform_revision": platform_revision, "template": normalized}).encode("utf-8")
    ).hexdigest()
    return f"{CUSTOM_SCHEMA_PREFIX}{digest[:32]}"


# ── lowering ─────────────────────────────────────────────────────


_VALUE_KEYWORD = {"string": "string", "integer": "integer", "double": "double", "boolean": "boolean"}


def _lower_custom(normalized: Mapping[str, Any]) -> str:
    """Split-YAML fragment built only from validated identifiers and fixed tokens."""

    types: Mapping[str, Mapping[str, Any]] = normalized["concept_types"]
    scalars: dict[str, str] = {}
    for definition in types.values():
        for field_id, attribute in definition.get("attributes", {}).items():
            scalars[field_id] = attribute["type"]
    lines = ["format: typebridge.schema/v2", ""]
    if scalars:
        lines.append("attributes:")
        lines.extend(f"  {field_id}: {{value: {_VALUE_KEYWORD[scalars[field_id]]}}}" for field_id in sorted(scalars))
        lines.append("")
    lines.append("entities:")
    for type_id in sorted(types):
        lines.append(f"  {type_id}:")
        lines.append("    sub: concept")
        attributes = types[type_id].get("attributes", {})
        if attributes:
            lines.append("    owns:")
            for field_id in sorted(attributes):
                card = "{min: 0}" if attributes[field_id].get("multiple") else "{min: 0, max: 1}"
                lines.append(f"      {field_id}: {{card: {card}}}")
    if normalized["arrow_type"] != DEFAULT_ARROW_TYPE:
        lines.extend(["", "relations:", f"  {normalized['arrow_type']}:", "    sub: arrow"])
    return "\n".join(lines) + "\n"


def _lower_workspace(normalized: Mapping[str, Any], schema_name: str) -> dict[str, bytes]:
    """Relative path -> bytes of every file of the pre-``make`` workspace."""

    default_arrow = normalized["arrow_type"] == DEFAULT_ARROW_TYPE
    sources = ["graph/common/*.yaml"] + (["graph/generic-arrow/*.yaml"] if default_arrow else []) + ["graph/custom/*.yaml"]
    files: dict[str, bytes] = {
        _MANIFEST: (
            "format: typebridge.workspace/v1\n\n"
            "schema:\n"
            "  root: schema/custom.set.yaml\n"
            "  ownership: exclusive\n"
            f"  managed-scope: {schema_name}\n\n"
            "compatibility:\n"
            f"  semantic-profile: {SEMANTIC_PROFILE}\n\n"
            "migrations:\n"
            "  directory: migrations/v2\n"
            f"  app-label: {schema_name}\n"
            "  destructive: require-approval\n\n"
            "bindings:\n"
            "  python:\n"
            f"    output: {_PACKAGE_DIRECTORY.as_posix()}\n"
        ).encode(),
        "schema/custom.set.yaml": (
            "format: typebridge.schema-set/v1\nsources:\n" + "".join(f"  - {source}\n" for source in sources)
        ).encode(),
        "schema/graph/custom/custom.yaml": _lower_custom(normalized).encode(),
    }
    for name, path in _shared_sources().items():
        if default_arrow or not name.startswith("generic-arrow/"):
            files[f"schema/graph/{name}"] = path.read_bytes()
    return files


# ── workspace store ──────────────────────────────────────────────

_build_lock = threading.RLock()  # serializes workspace builds and package imports
_state_lock = threading.Lock()  # guards the in-process caches below
_verified: set[str] = set()


def workspace_root() -> Path:
    configured = os.environ.get(ROOT_ENVIRONMENT_VARIABLE)
    return Path(configured) if configured else Path(tempfile.gettempdir()) / "kennisbaas-custom-schemas"


def _tree_digests(directory: Path) -> dict[str, str]:
    digests: dict[str, str] = {}
    for path in sorted(directory.rglob("*")):
        relative = path.relative_to(directory)
        if (
            not path.is_file()
            or "__pycache__" in relative.parts
            or relative.name == _DEFINITION
            or relative.name.startswith(".runtime-")
        ):
            continue
        digests[relative.as_posix()] = hashlib.sha256(path.read_bytes()).hexdigest()
    return digests


def _is_installed(directory: Path, schema_name: str, platform_revision: str) -> bool:
    try:
        recorded = json.loads((directory / _DEFINITION).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return False
    if recorded.get("schema_name") != schema_name or recorded.get("platform_revision") != platform_revision:
        return False
    if str(directory) in _verified:
        return True
    if recorded.get("files") != _tree_digests(directory):
        return False
    _verified.add(str(directory))
    return True


def _toolchain(directory: Path, *args: str) -> str:
    try:
        return schema_provisioning.run_offline(directory, _MANIFEST, *args)
    except schema_provisioning.SchemaProvisioningError as exc:
        if "invalid_contract" in exc.output:
            raise CustomSchemaError(
                [{"code": "unsupported_schema", "path": "", "message": f"the schema compiler rejected the template: {exc.output}"}]
            ) from exc
        raise CustomSchemaBuildError(str(exc)) from exc


def _ensure_workspace(normalized: Mapping[str, Any], schema_name: str, platform_revision: str) -> Path:
    final = workspace_root() / schema_name
    with _build_lock:
        if _is_installed(final, schema_name, platform_revision):
            return final
        if platform_revision != current_platform_revision():
            raise CustomSchemaUnavailableError(
                [
                    {
                        "code": "unavailable_revision",
                        "path": "/platform_revision",
                        "message": "this platform revision is not installed on the server",
                    }
                ]
            )
        workspace_root().mkdir(parents=True, exist_ok=True)
        staging = Path(tempfile.mkdtemp(prefix=f".build-{schema_name}-", dir=workspace_root()))
        try:
            for relative, content in _lower_workspace(normalized, schema_name).items():
                target = staging / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(content)
            _toolchain(staging, "schema", "check")
            _toolchain(staging, "migration", "make", "--name", _MIGRATION_NAME)
            _toolchain(staging, "schema", "generate")
            plan = _toolchain(staging, "migration", "plan")
            migrations = sorted(path.name for path in (staging / "migrations" / "v2").glob("*.tbmigration.json"))
            if migrations != [f"0001_{_MIGRATION_NAME}.tbmigration.json"] or f"{schema_name}/0001_{_MIGRATION_NAME}" not in plan:
                raise CustomSchemaBuildError("the toolchain did not produce exactly one fresh-database migration")
            (staging / _DEFINITION).write_text(
                canonical_json(
                    {
                        "schema_name": schema_name,
                        "platform_revision": platform_revision,
                        "template_digest": template_digest(normalized),
                        "files": _tree_digests(staging),
                    }
                ),
                encoding="utf-8",
            )
            if final.exists():
                shutil.rmtree(final)
            try:
                staging.rename(final)
            except OSError:
                # Another process published the same deterministic workspace first.
                if not _is_installed(final, schema_name, platform_revision):
                    raise
        finally:
            shutil.rmtree(staging, ignore_errors=True)
        _verified.discard(str(final))
        return final


# ── package loading and editor metadata ──────────────────────────


def _load_package(schema_name: str, directory: Path) -> ModuleType:
    package_directory = directory / _PACKAGE_DIRECTORY
    module_name = f"kennisbaas_custom_{schema_name}"
    with _build_lock:
        existing = sys.modules.get(module_name)
        if existing is not None:
            return existing
        spec = importlib.util.spec_from_file_location(
            module_name, package_directory / "__init__.py", submodule_search_locations=[str(package_directory)]
        )
        assert spec is not None and spec.loader is not None
        module = importlib.util.module_from_spec(spec)
        sys.modules[module_name] = module
        try:
            spec.loader.exec_module(module)
        except BaseException:
            for name in [name for name in sys.modules if name == module_name or name.startswith(module_name + ".")]:
                del sys.modules[name]
            raise
        return module


def _tint(color: str) -> str:
    """Card background for an accent color: the color mixed 88 % toward white."""

    channels = (int(color[index : index + 2], 16) for index in (1, 3, 5))
    return "#" + "".join(f"{round(channel + (255 - channel) * 0.88):02X}" for channel in channels)


def _concept_meta(definition: Mapping[str, Any]) -> ConceptTypeMeta:
    attributes: Mapping[str, Mapping[str, Any]] = definition.get("attributes", {})
    color = definition.get("display", {}).get("color")
    display = DisplayMeta(icon="", color=color, bg_color=_tint(color)) if color else _FALLBACK_DISPLAY
    return ConceptTypeMeta(
        display=display,
        attribute_order=tuple(sorted(attributes)),
        form_attributes=tuple(definition["form_attributes"]) if "form_attributes" in definition else None,
        needed_attributes=tuple(definition.get("needed_to_finish", ())),
        subtitle_attributes=tuple(definition["subtitle_attributes"]) if "subtitle_attributes" in definition else None,
        wiki_template=definition.get("wiki_template", ""),
        options={name: tuple(attribute["options"]) for name, attribute in attributes.items() if "options" in attribute},
        labels={name: attribute["label"] for name, attribute in attributes.items() if "label" in attribute},
    )


def _graph_schema(normalized: Mapping[str, Any], schema_name: str, package: ModuleType) -> GraphSchema:
    concept_meta = {type_id: _concept_meta(definition) for type_id, definition in sorted(normalized["concept_types"].items())}
    concept_meta["unidentified_flying_concept"] = ConceptTypeMeta(display=_UNTYPED_DISPLAY)
    subset = normalized.get("graph_subset")
    schema = GraphSchema(
        schema_name=schema_name,
        label=normalized["name"],
        description="Custom schema.",
        package=package,
        concept_meta=concept_meta,
        arrow_labels=(normalized["arrow_type"],),
        graph_subset_field=subset["field"] if subset else None,
        default_graph_subset_values=tuple(subset["values"]) if subset else (),
    )
    # The generated package and the metadata must agree (same check built-ins pass at import).
    schema.to_payload()
    for label in (*concept_meta, normalized["arrow_type"]):
        if schema.concept_class(label) is None and schema.arrow_class(label) is None:
            raise CustomSchemaBuildError(f"the generated package has no model for {label}")
    return schema


# ── compiled template ────────────────────────────────────────────


@dataclass(frozen=True, eq=False)
class CompiledTemplate:
    """A normalized template bound to one platform revision."""

    template: dict[str, Any]
    platform_revision: str
    schema_name: str

    @cached_property
    def template_json(self) -> str:
        """Canonical JSON of the normalized template, as the registry persists it."""

        return canonical_json(self.template)

    @cached_property
    def template_digest(self) -> str:
        return template_digest(self.template)

    def workspace(self) -> Path:
        """Installed workspace directory (rebuilt deterministically when missing)."""

        return _ensure_workspace(self.template, self.schema_name, self.platform_revision)

    @cached_property
    def schema(self) -> GraphSchema:
        """Editor metadata paired with this revision's isolated generated package."""

        return _graph_schema(self.template, self.schema_name, _load_package(self.schema_name, self.workspace()))

    def provision(self, db_name: str, *, lock_fd: int | None = None) -> None:
        """Create ``db_name`` if needed, apply the one-migration chain and verify it.

        Idempotent. For a trusted server path with an allocated database name;
        cleanup of a database this call created is the caller's. ``lock_fd`` is
        an open descriptor (a held workspace lock) inherited by the apply and
        verify subprocesses so it stays held until they exit.
        """

        directory = self.workspace()
        schema_provisioning.apply_workspace(self.schema_name, directory, _MANIFEST, db_name, lock_fd=lock_fd)
        schema_provisioning.verify_workspace(self.schema_name, directory, _MANIFEST, db_name, lock_fd=lock_fd)


_compiled: dict[str, CompiledTemplate] = {}


def compile_template(template: Any, platform_revision: str | None = None) -> CompiledTemplate:
    """Normalize ``template`` and build (or reuse) its workspace and package.

    ``platform_revision`` pins the compiler and shared schema; ``None`` means
    the current one. A pin that is neither current nor already installed raises
    :class:`CustomSchemaUnavailableError`; it is never silently upgraded.
    Compiling has no database effect and does not make the schema resolvable
    by name (see :func:`activate_custom_schema`).
    """

    normalized = normalize_template(template)
    revision = current_platform_revision() if platform_revision is None else platform_revision
    if not isinstance(revision, str) or _REVISION.fullmatch(revision) is None:
        raise CustomSchemaError(
            [{"code": "invalid_value", "path": "/platform_revision", "message": "expected sha256:<64 hex digits>"}]
        )
    schema_name = schema_name_for(normalized, revision)
    with _state_lock:
        compiled = _compiled.get(schema_name)
    if compiled is None:
        compiled = CompiledTemplate(normalized, revision, schema_name)
    compiled.schema  # noqa: B018 - build and load now so problems surface at compile time
    with _state_lock:
        return _compiled.setdefault(schema_name, compiled)


def compile_persisted(schema_template: str, schema_revision: str) -> CompiledTemplate:
    """Rebuild the compiled schema of a registry row (canonical JSON + pinned revision)."""

    try:
        stored = json.loads(schema_template)
    except ValueError as exc:
        raise CustomSchemaError([{"code": "invalid_value", "path": "", "message": "stored template is not JSON"}]) from exc
    compiled = compile_template(stored, schema_revision)
    if compiled.template_json != schema_template:
        raise CustomSchemaError(
            [{"code": "invalid_value", "path": "", "message": "stored template is not in normalized form"}]
        )
    return compiled


# ── activation: how a compiled schema becomes resolvable by name ─


CustomSchemaLoader = Callable[[str], "tuple[str, str] | None"]
"""``schema_name -> (schema_template, schema_revision)`` for a ready knowledgebase, else ``None``."""

_activated: dict[str, CompiledTemplate] = {}
_loader: CustomSchemaLoader | None = None


def set_custom_schema_loader(loader: CustomSchemaLoader | None) -> None:
    """Install the registry-backed lookup used for names that are not activated."""

    global _loader
    _loader = loader


def activate_custom_schema(compiled: CompiledTemplate) -> GraphSchema:
    """Make ``compiled.schema_name`` resolvable by name in this process (trusted callers only)."""

    schema = compiled.schema
    with _state_lock:
        _activated[compiled.schema_name] = compiled
    return schema


def deactivate_custom_schema(schema_name: str) -> None:
    with _state_lock:
        _activated.pop(schema_name, None)


def activated_compiled(schema_name: str) -> CompiledTemplate:
    """The compiled schema behind an activated or loader-vouched name; ``ValueError`` if unknown."""

    with _state_lock:
        compiled = _activated.get(schema_name)
    if compiled is None and _loader is not None:
        found = _loader(schema_name)
        if found is not None:
            candidate = compile_persisted(*found)
            if candidate.schema_name == schema_name:
                with _state_lock:
                    compiled = _activated.setdefault(schema_name, candidate)
    if compiled is None:
        raise ValueError(f"Unknown schema '{schema_name}'")
    return compiled


def resolve_custom_schema(schema_name: str) -> GraphSchema | None:
    """``get_graph_schema`` hook: activated/loader-vouched custom schema, else ``None``."""

    try:
        return activated_compiled(schema_name).schema
    except CustomSchemaError:
        logger.warning("Custom schema %s is not available", schema_name, exc_info=True)
        return None
    except ValueError:
        return None
