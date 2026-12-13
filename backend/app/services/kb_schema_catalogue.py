"""Canonical schema catalogue and immutable built-in schema pins for ``.kb.yaml``.

The catalogue is the portable, readable description of what a schema produces.
It is derived from a ``GraphSchema`` (generated TypeBridge projection plus the
editor metadata), never from the team-specific editor response, so built-in and
compiled custom schemas share one projection and can be compared structurally.

A built-in schema is pinned by an opaque ``sha256:<hex>`` revision derived from
the complete immutable provisioning contract: the generated authority and
projection fingerprints, the migration history, the canonical catalogue (editor
metadata) and the pinned subset defaults. Human keys (schema name, label) are
not inputs, so renaming never changes a revision while any change to the
installed bindings, metadata or defaults does.
"""

from __future__ import annotations

import hashlib
import importlib
import json
import re
from collections.abc import Mapping
from functools import lru_cache
from pathlib import Path
from types import ModuleType
from typing import Any

from app.models.schemas import GRAPH_SCHEMAS, GraphSchema

BUILTIN_KIND = "builtin"
_REVISION_FORMAT = "kennisbaas.builtin-schema-revision/v2"
_REVISION_PATTERN = re.compile(r"^sha256:[0-9a-f]{64}$")


class SchemaCatalogueError(ValueError):
    """A built-in pin or schema catalogue cannot be accepted.

    ``code`` is stable: ``invalid_source``, ``unknown_builtin``,
    ``revision_mismatch``, ``not_builtin``, ``invalid_catalogue`` or
    ``catalogue_mismatch``. ``path`` is a JSON Pointer into the supplied value.
    """

    def __init__(self, code: str, path: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.path = path
        self.message = message


# ── Catalogue ────────────────────────────────────────────────────


def catalogue(schema: GraphSchema) -> dict[str, Any]:
    """Return the canonical version-1 catalogue of ``schema``.

    Compact canonical form: ``multiple`` appears only when true,
    ``persisted_required`` only when it differs from ``required``,
    ``needed_to_finish`` and ``wiki_template`` only when non-empty, while
    ``form_attributes`` and ``subtitle_attributes`` are present whenever the
    editor defines them, including as an explicitly empty list.
    """

    payload = schema.to_payload()
    result: dict[str, Any] = {
        "base_concept_attributes": {
            item["name"]: _field(item) for item in payload["base_attributes"]
        },
        "concept_types": {item["type_name"]: _type(item) for item in payload["concept_types"]},
        "arrow_types": {item["type_name"]: _type(item) for item in payload["arrow_types"]},
    }
    if payload.get("graph_subset_field"):
        result["subset_field"] = payload["graph_subset_field"]
    return result


def _field(item: Mapping[str, Any]) -> dict[str, Any]:
    descriptor: dict[str, Any] = {"type": item["value_type"], "required": item["required"]}
    persisted = item.get("persisted_required")
    if persisted is not None and persisted != item["required"]:
        descriptor["persisted_required"] = persisted
    if item.get("multi_valued"):
        descriptor["multiple"] = True
    if item.get("label"):
        descriptor["label"] = item["label"]
    if "options" in item:
        descriptor["options"] = list(item["options"])
    return descriptor


def _type(item: Mapping[str, Any]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    if item.get("parent"):
        result["extends"] = item["parent"]
    if "roles" in item:
        result["roles"] = list(item["roles"])
    color = (item.get("display") or {}).get("color")
    if color:
        result["display"] = {"color": color}
    result["attributes"] = {attribute["name"]: _field(attribute) for attribute in item["attributes"]}
    result["attribute_order"] = [attribute["name"] for attribute in item["attributes"]]
    if item.get("form_attributes") is not None:
        result["form_attributes"] = list(item["form_attributes"])
    if item.get("subtitle_attributes") is not None:
        result["subtitle_attributes"] = list(item["subtitle_attributes"])
    if item.get("needed_attributes"):
        result["needed_to_finish"] = list(item["needed_attributes"])
    if item.get("wiki_template"):
        result["wiki_template"] = item["wiki_template"]
    return result


def normalize_catalogue(value: Any) -> dict[str, Any]:
    """Return ``value`` in canonical form so it can be compared with ``catalogue``.

    Only default-valued optional keys are elided (``multiple: false``,
    ``persisted_required`` equal to ``required``, an empty ``needed_to_finish``
    or ``wiki_template``). Unknown keys and wrong types are kept so that they
    show up as differences; maps are unordered, lists keep their order.
    """

    if not isinstance(value, Mapping):
        raise SchemaCatalogueError("invalid_catalogue", "", "The catalogue must be a mapping.")
    result: dict[str, Any] = {}
    for key, item in value.items():
        if key == "base_concept_attributes" and isinstance(item, Mapping):
            result[key] = {name: _normalize_field(field) for name, field in item.items()}
        elif key in ("concept_types", "arrow_types") and isinstance(item, Mapping):
            result[key] = {name: _normalize_type(entry) for name, entry in item.items()}
        else:
            result[key] = _plain(item)
    return result


def _normalize_field(value: Any) -> Any:
    if not isinstance(value, Mapping):
        return _plain(value)
    result = {key: _plain(item) for key, item in value.items()}
    if result.get("multiple") is False:
        del result["multiple"]
    persisted = result.get("persisted_required")
    required = result.get("required")
    if isinstance(persisted, bool) and persisted is required:
        del result["persisted_required"]
    return result


def _normalize_type(value: Any) -> Any:
    if not isinstance(value, Mapping):
        return _plain(value)
    result: dict[str, Any] = {}
    for key, item in value.items():
        if key == "attributes" and isinstance(item, Mapping):
            result[key] = {name: _normalize_field(field) for name, field in item.items()}
        else:
            result[key] = _plain(item)
    if result.get("needed_to_finish") == []:
        del result["needed_to_finish"]
    if result.get("wiki_template") == "":
        del result["wiki_template"]
    return result


def _plain(value: Any) -> Any:
    if isinstance(value, Mapping):
        return {key: _plain(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_plain(item) for item in value]
    return value


def catalogue_difference(expected: Any, actual: Any, path: str = "") -> tuple[str, str] | None:
    """First structural difference as ``(json_pointer, reason)``, or ``None`` when equal.

    Types are compared strictly: ``1`` is not ``true`` and ``0`` is not ``false``.
    """

    if isinstance(expected, Mapping) and isinstance(actual, Mapping):
        for key in sorted(expected.keys() | actual.keys(), key=str):
            child = f"{path}/{_escape(key)}"
            if key not in actual:
                return child, "missing"
            if key not in expected:
                return child, "unexpected"
            difference = catalogue_difference(expected[key], actual[key], child)
            if difference:
                return difference
        return None
    if isinstance(expected, (list, tuple)) and isinstance(actual, (list, tuple)):
        if len(expected) != len(actual):
            return path, f"expected {len(expected)} items, found {len(actual)}"
        for index, (left, right) in enumerate(zip(expected, actual)):
            difference = catalogue_difference(left, right, f"{path}/{index}")
            if difference:
                return difference
        return None
    if type(expected) is type(actual) and expected == actual:
        return None
    return path, f"expected {expected!r}, found {actual!r}"


def _escape(key: Any) -> str:
    return str(key).replace("~", "~0").replace("/", "~1")


def check_catalogue(schema: GraphSchema, supplied: Any) -> None:
    """Raise ``catalogue_mismatch`` unless ``supplied`` normalizes to ``schema``'s catalogue."""

    difference = catalogue_difference(catalogue(schema), normalize_catalogue(supplied))
    if difference is not None:
        path, reason = difference
        raise SchemaCatalogueError(
            "catalogue_mismatch",
            path,
            f"The catalogue does not match the schema it describes ({reason}).",
        )


# ── Built-in pins ────────────────────────────────────────────────


def builtin_revision(schema: GraphSchema) -> str:
    """Opaque ``sha256:<hex>`` identity of ``schema``'s complete provisioning contract.

    It binds the installed generated authority and migrations, the canonical
    catalogue (editor metadata) and the pinned subset defaults. Maps are
    unordered; ordered lists such as attribute and form order are pinned.
    """

    return _revision(_package_base(schema.package), _metadata(schema))


def builtin_source(schema: GraphSchema) -> dict[str, str]:
    """The ``schema.source`` that pins an installed built-in schema."""

    if GRAPH_SCHEMAS.get(schema.schema_name) is not schema:
        raise SchemaCatalogueError("not_builtin", "", "The schema is not a built-in schema.")
    return {"kind": BUILTIN_KIND, "name": schema.schema_name, "revision": builtin_revision(schema)}


def resolve_builtin(source: Any) -> GraphSchema:
    """Resolve a ``builtin`` source to the installed schema, never upgrading or falling back."""

    if not isinstance(source, Mapping):
        raise SchemaCatalogueError("invalid_source", "", "The schema source must be a mapping.")
    for key in sorted(source.keys() - {"kind", "name", "revision"}, key=str):
        raise SchemaCatalogueError("invalid_source", f"/{_escape(key)}", "Unsupported key.")
    if source.get("kind") != BUILTIN_KIND:
        raise SchemaCatalogueError("invalid_source", "/kind", "Expected a built-in schema source.")
    name, revision = source.get("name"), source.get("revision")
    if not isinstance(name, str):
        raise SchemaCatalogueError("invalid_source", "/name", "A schema name is required.")
    if not isinstance(revision, str) or not _REVISION_PATTERN.match(revision):
        raise SchemaCatalogueError(
            "invalid_source", "/revision", "A sha256:<hex> revision is required."
        )
    schema = GRAPH_SCHEMAS.get(name)
    if schema is None:
        raise SchemaCatalogueError(
            "unknown_builtin", "/name", "This built-in schema is not installed."
        )
    if builtin_revision(schema) != revision:
        raise SchemaCatalogueError(
            "revision_mismatch",
            "/revision",
            "The installed built-in schema is a different revision than the file pins.",
        )
    return schema


def _metadata(schema: GraphSchema) -> dict[str, Any]:
    return {
        "catalogue": catalogue(schema),
        "subset_defaults": list(schema.default_graph_subset_values),
    }


@lru_cache(maxsize=None)
def _package_base(package: ModuleType) -> dict[str, Any]:
    authority = importlib.import_module(f"{package.__name__}._authority").SCHEMA_AUTHORITY_BYTES
    history = (Path(str(package.__file__)).parent / package.MIGRATION_HISTORY_RESOURCE).read_bytes()
    return _authority_base(
        authority,
        package.PROJECTION_FINGERPRINT_JSON,
        package.SEMANTIC_SCHEMA_FINGERPRINT_JSON,
        history,
    )


def _authority_base(
    authority: bytes | str, projection: str, semantic: str, history: bytes | str
) -> dict[str, Any]:
    authority_document = json.loads(authority)
    history_document = json.loads(history)
    return {
        "authority": authority_document["authority_fingerprint"]["digest"],
        "declared_identity": authority_document["content"]["declared_identity"]["digest"],
        "projection": json.loads(projection)["digest"],
        "semantic": json.loads(semantic)["digest"],
        "migration_history": history_document["fingerprint"]["digest"],
        "migrations": [
            entry["manifest_digest"] for entry in history_document["content"]["entries"]
        ],
    }


def _revision(base: Mapping[str, Any], metadata: Mapping[str, Any]) -> str:
    payload = {"format": _REVISION_FORMAT, **base, "metadata": metadata}
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return "sha256:" + hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def revision_from_authority(
    authority: bytes | str,
    projection: str,
    semantic: str,
    history: bytes | str,
    metadata: Mapping[str, Any],
) -> str:
    """Revision from immutable authority inputs plus the metadata the pin must also fix."""

    return _revision(_authority_base(authority, projection, semantic, history), metadata)
