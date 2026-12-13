"""Record compatibility of a ``.kb.yaml`` graph with a destination schema.

The codec only proves *shape*. ``validate_graph`` is the one semantic check every
importer shares: topology, type and field identifiers, storage-required values,
scalar types, cardinalities and (optionally) allowed subset tags. It returns the
normalized graph both write adapters work from and never coerces, drops or
invents a value.

What counts as required is what *storage* requires. ``needed_to_finish`` and
static dropdown options are editor metadata; a value outside an editor option
list is accepted, an empty required field is not.

Only a type's own domain attributes may appear under ``attributes``. The base
concept fields (label, description, position, wiki) and the arrow base fields
(labels, description, flip) are portable top-level keys only.
"""

from __future__ import annotations

from collections.abc import Collection, Iterator, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from app.portable.codec import Document
from app.portable.errors import Issue, TransferError
from app.portable.limits import MAX_ISSUES, MAX_SAFE_INTEGER
from app.portable.topology import graph_topology_issues
from app.services.graph_service import _normalize_datetime_for_typedb
from app.services.kb_import_registry import MAX_FIELD_BYTES

__all__ = ["MAX_STRING_BYTES", "graph_summary", "validate_graph"]

# One TypeDB string attribute holds at most this many UTF-8 bytes.
MAX_STRING_BYTES = MAX_FIELD_BYTES

_ARROW_BASE_FIELDS = frozenset({"label_forward", "label_backward", "description", "flipped_direction"})
# Portable top-level keys (and storage names) that are never domain attributes.
_TOP_LEVEL_NAMES = frozenset(
    {
        "id", "type", "label", "description", "position", "unplaced", "wiki", "attributes",
        "concept_uuid", "arrow_uuid", "label_value", "wiki_content", "position_x", "position_y",
        "is_unplaced", "created_at", "updated_at", "source", "target",
        "label_forward", "label_backward", "flipped_direction",
    }
)  # fmt: skip


@dataclass(frozen=True, slots=True)
class _Field:
    kind: str  # string | integer | double | boolean | datetime
    required: bool  # required by storage, not by the editor
    multiple: bool


class _Issues:
    def __init__(self, document: Document) -> None:
        self._locations = document.locations
        self.items: list[Issue] = []
        self.truncated = False

    def add(self, code: str, parts: Sequence[str | int], message: str) -> None:
        if len(self.items) >= MAX_ISSUES:
            self.truncated = True
        else:
            self.items.append(self._locations.issue(code, parts, message))

    @property
    def full(self) -> bool:
        return self.truncated or len(self.items) >= MAX_ISSUES


def _catalog(definition: Any) -> tuple[dict[str, dict[str, _Field]], dict[str, dict[str, _Field]]]:
    payload = definition.to_payload()
    concepts: dict[str, dict[str, _Field]] = {}
    for item in payload["concept_types"]:
        concepts[item["type_name"]] = {
            a["name"]: _Field(a["value_type"], bool(a["required"]), bool(a.get("multi_valued")))
            for a in item["attributes"]
        }
    arrows: dict[str, dict[str, _Field]] = {}
    for item in payload["arrow_types"]:
        arrows[item["type_name"]] = {
            a["name"]: _Field(
                a["value_type"],
                bool(a.get("persisted_required", a["required"])),
                bool(a.get("multi_valued")),
            )
            for a in item["attributes"]
            if a["name"] not in _ARROW_BASE_FIELDS
        }
    return concepts, arrows


def _describe(value: Any) -> str:
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "a boolean"
    if isinstance(value, int):
        return "an integer"
    if isinstance(value, float):
        return "a number"
    if isinstance(value, str):
        return "a string"
    if isinstance(value, Mapping):
        return "a mapping"
    return "a list"


_KIND_WORDS = {
    "string": "a string",
    "integer": "an integer",
    "double": "a number",
    "boolean": "true or false",
    "datetime": "an ISO 8601 date-time string",
}


def _text_problem(text: str) -> tuple[str, str] | None:
    if text.isascii():
        too_long = len(text) > MAX_STRING_BYTES
    else:
        try:
            too_long = len(text.encode("utf-8")) > MAX_STRING_BYTES
        except UnicodeEncodeError:
            return "invalid_string", "Text must be valid Unicode."
    if too_long:
        return "string_too_long", f"Text is longer than {MAX_STRING_BYTES // 1024} KiB (UTF-8)."
    return None


def _scalar(kind: str, value: Any) -> tuple[Any, tuple[str, str] | None]:
    """``(identity key, None)`` for a storable value, else ``(None, (code, message))``."""

    def wrong() -> tuple[None, tuple[str, str]]:
        return None, ("invalid_type", f"Expected {_KIND_WORDS[kind]}, found {_describe(value)}.")

    if kind == "string":
        if type(value) is not str:
            return wrong()
        return value, _text_problem(value)
    if kind == "integer":
        if type(value) is not int:
            return wrong()
        if abs(value) > MAX_SAFE_INTEGER:
            return None, ("integer_out_of_range", f"Integers must be within ±{MAX_SAFE_INTEGER}.")
        return value, None
    if kind == "double":
        if type(value) is int:
            if abs(value) > MAX_SAFE_INTEGER:
                return None, ("integer_out_of_range", f"Numbers must be within ±{MAX_SAFE_INTEGER}.")
            return float(value), None
        if type(value) is not float:
            return wrong()
        if value != value or value in (float("inf"), float("-inf")):
            return None, ("non_finite_number", "Infinity and NaN are not supported.")
        return value, None
    if kind == "boolean":
        return (value, None) if type(value) is bool else wrong()
    if kind == "datetime":
        if type(value) is not str:
            return wrong()
        try:
            return _normalize_datetime_for_typedb(value), None
        except (ValueError, TypeError, OverflowError):
            return None, ("invalid_datetime", "Expected an ISO 8601 date-time string such as 2026-01-31T12:00:00Z.")
    return None, ("invalid_type", f"Unsupported value type '{kind}'.")


def _attributes(
    raw: Mapping[str, Any],
    fields: Mapping[str, _Field],
    base: Sequence[str | int],
    issues: _Issues,
    *,
    owner: str,
) -> None:
    """Check one record's ``attributes`` against its type's fields."""

    attributes = raw.get("attributes", {})
    where = [*base, "attributes"]
    for name, value in attributes.items():
        path = [*where, name]
        field = fields.get(name)
        if field is None:
            hint = " It is a top-level key, not an attribute." if name in _TOP_LEVEL_NAMES else ""
            issues.add("unknown_field", path, f"'{name[:60]}' is not a field of {owner}.{hint}")
            continue
        if field.multiple:
            if not isinstance(value, list):
                issues.add("invalid_cardinality", path, f"'{name}' takes a list of values.")
                continue
            seen: set[Any] = set()
            for index, item in enumerate(value):
                key, problem = _scalar(field.kind, item)
                if problem is not None:
                    issues.add(problem[0], [*path, index], problem[1])
                elif key in seen:
                    issues.add("duplicate_value", [*path, index], f"'{name}' already holds this value; storage keeps each once.")
                else:
                    seen.add(key)
        else:
            if isinstance(value, list):
                issues.add("invalid_cardinality", path, f"'{name}' takes a single value, not a list.")
                continue
            _, problem = _scalar(field.kind, value)
            if problem is not None:
                issues.add(problem[0], path, problem[1])
    for name, field in fields.items():
        if field.required and (name not in attributes or (field.multiple and attributes[name] == [])):
            issues.add("missing_required", [*where, name], f"'{name}' is required by {owner}.")


def _text(raw: Mapping[str, Any], key: str, base: Sequence[str | int], issues: _Issues) -> None:
    value = raw.get(key)
    if isinstance(value, str):
        problem = _text_problem(value)
        if problem is not None:
            issues.add(problem[0], [*base, key], problem[1])


def _finite(raw: Mapping[str, Any], base: Sequence[str | int], issues: _Issues) -> None:
    position = raw.get("position")
    if position is None:
        return
    for axis in ("x", "y"):
        value = position[axis]
        if type(value) is float and (value != value or value in (float("inf"), float("-inf"))):
            issues.add("non_finite_number", [*base, "position", axis], "Coordinates must be finite.")
        elif type(value) is int and abs(value) > MAX_SAFE_INTEGER:
            issues.add("integer_out_of_range", [*base, "position", axis], f"Coordinates must be within ±{MAX_SAFE_INTEGER}.")


def validate_graph(
    document: Document,
    definition: Any,
    *,
    subset_values: Collection[str] | None = None,
) -> dict[str, Any]:
    """Validate ``document.graph`` against ``definition`` and return the normalized graph.

    Returns ``{scope, concepts, arrows}`` in the portable record shape with defaults
    filled in: concept ``description`` ``''``, ``attributes`` ``{}`` and a boolean
    ``unplaced`` (explicit, else ``position`` absent); arrow labels and description
    ``''`` and ``flipped_direction`` ``False``. ``position`` and ``wiki`` appear only
    when the file has them. Values are exactly the file's, including ``0``, ``false``,
    ``''`` and ``[]``; wiki Markdown stays portable (file-local ``#concept-`` links).

    ``subset_values`` limits the tags a concept may carry in the schema's subset
    field to exactly these labels (``None``: unrestricted; empty: no tags). An
    untagged concept stays untagged.

    Raises :class:`TransferError` (422) with issues located in the uploaded file.
    """

    graph = document.graph
    if graph is None:
        raise TransferError([document.issue("missing_graph", "/graph", "The file has no graph section.")])

    issues = _Issues(document)
    topology, truncated = graph_topology_issues(graph, document.locations.issue)
    issues.items.extend(topology)
    issues.truncated = truncated

    concept_fields, arrow_fields = _catalog(definition)
    allowed = None if subset_values is None else frozenset(subset_values)
    subset_field = getattr(definition, "graph_subset_field", None)

    concepts: list[dict[str, Any]] = []
    for index, raw in enumerate(graph["concepts"]):
        base = ("graph", "concepts", index)
        type_name = raw["type"]
        fields = concept_fields.get(type_name)
        if fields is None:
            issues.add("unknown_type", [*base, "type"], f"'{type_name[:60]}' is not a concept type of the destination schema.")
        else:
            _attributes(raw, fields, base, issues, owner=f"concept type '{type_name}'")
            if allowed is not None and subset_field and subset_field in fields:
                tags = raw.get("attributes", {}).get(subset_field)
                for position, tag in _tags(tags):
                    if tag not in allowed:
                        path = [*base, "attributes", subset_field, *([position] if position is not None else [])]
                        issues.add("disallowed_tag", path, f"'{str(tag)[:60]}' is not a {subset_field} value available here.")
        for key in ("label", "description", "wiki"):
            _text(raw, key, base, issues)
        _finite(raw, base, issues)
        concept: dict[str, Any] = {
            "id": raw["id"],
            "type": type_name,
            "label": raw["label"],
            "description": raw.get("description", ""),
        }
        if "position" in raw:
            concept["position"] = {"x": raw["position"]["x"], "y": raw["position"]["y"]}
        concept["unplaced"] = raw.get("unplaced", "position" not in raw)
        concept["attributes"] = dict(raw.get("attributes", {}))
        if "wiki" in raw:
            concept["wiki"] = raw["wiki"]
        concepts.append(concept)

    arrows: list[dict[str, Any]] = []
    for index, raw in enumerate(graph["arrows"]):
        base = ("graph", "arrows", index)
        type_name = raw["type"]
        fields = arrow_fields.get(type_name)
        if fields is None:
            issues.add("unknown_type", [*base, "type"], f"'{type_name[:60]}' is not an arrow type of the destination schema.")
        else:
            _attributes(raw, fields, base, issues, owner=f"arrow type '{type_name}'")
        for key in ("label_forward", "label_backward", "description"):
            _text(raw, key, base, issues)
        arrows.append(
            {
                "id": raw["id"],
                "type": type_name,
                "source": raw["source"],
                "target": raw["target"],
                "label_forward": raw.get("label_forward", ""),
                "label_backward": raw.get("label_backward", ""),
                "description": raw.get("description", ""),
                "flipped_direction": raw.get("flipped_direction", False),
                "attributes": dict(raw.get("attributes", {})),
            }
        )

    if issues.items:
        raise TransferError(issues.items, truncated=issues.truncated)
    return {"scope": graph["scope"], "concepts": concepts, "arrows": arrows}


def _tags(value: Any) -> Iterator[tuple[int | None, Any]]:
    """Subset tags of a field value that already passed the type checks."""

    if isinstance(value, list):
        yield from ((index, tag) for index, tag in enumerate(value) if isinstance(tag, str))
    elif isinstance(value, str):
        yield None, value


def graph_summary(graph: Mapping[str, Any]) -> dict[str, int]:
    """Counts of concepts, arrows and wiki documents in a normalized graph."""

    concepts = graph["concepts"]
    return {
        "concepts": len(concepts),
        "arrows": len(graph["arrows"]),
        "wikis": sum(1 for concept in concepts if "wiki" in concept),
    }
