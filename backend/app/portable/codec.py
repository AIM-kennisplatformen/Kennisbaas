"""Decode and encode ``.kb.yaml`` transfer files.

``decode(raw)`` reads one native file (or a legacy ``kennisbaas.graph`` v1
fragment, adapted to a data-only envelope) and checks its *shape* against the
bundled Draft 2020-12 schemas. It never checks graph topology or anything about
a destination: call :func:`check_topology` only for an import that will use the
graph, so a schema-only import ignores graph semantic errors.

``encode(value)`` validates, emits and re-reads the file, so Kennisbaas never
writes a file that this decoder rejects.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from .emit import dump
from .errors import Issue, TransferError, make_issue
from .limits import (
    MAX_DEPTH,
    MAX_FILE_BYTES,
    MAX_GRAPH_RECORDS,
    MAX_ISSUES,
    MAX_NODES,
    MAX_SAFE_INTEGER,
)
from .locations import NO_LOCATIONS, Locations, pointer
from .source import parse
from .topology import check_topology, graph_topology_issues, topology_issues
from .validation import ENVELOPE_SCHEMA, shape_issues

__all__ = [
    "Document",
    "TransferError",
    "check_topology",
    "decode",
    "encode",
    "topology_issues",
]

FORMAT = "kennisbaas.kb"
LEGACY_GRAPH_FORMAT = "kennisbaas.graph"
LEGACY_SCHEMA_FORMAT = "kennisbaas.schema"
TEMPLATE_FORMAT = "kennisbaas.schema-template"
VERSION = 1

_LEGACY_KEYS = ("format", "version", "scope", "concepts", "arrows")
_MISSING = object()


@dataclass(slots=True)
class Document:
    """A decoded, shape-valid transfer file.

    ``value`` is always the native envelope ``{format, version, schema?, graph?}``;
    a legacy fragment file appears as ``graph`` only, with ``legacy`` set.
    ``locations`` maps envelope paths to line and column in the uploaded file.
    """

    value: dict[str, Any]
    locations: Locations
    legacy: bool = False

    @property
    def schema(self) -> dict[str, Any] | None:
        return self.value.get("schema")

    @property
    def graph(self) -> dict[str, Any] | None:
        return self.value.get("graph")

    def issue(self, code: str, path: str, message: str) -> Issue:
        """A located issue for a semantic check made against this document."""

        return self.locations.issue(code, path, message)


def decode(raw: bytes) -> Document:
    """Decode an uploaded file; raises :class:`TransferError` (413 or 422)."""

    if len(raw) > MAX_FILE_BYTES:
        raise TransferError(
            [make_issue("file_too_large", "/", f"The file is larger than {MAX_FILE_BYTES // (1024 * 1024)} MiB.")],
            status=413,
        )
    value, root = parse(_utf8(raw))
    envelope, legacy = _check_envelope(value, Locations(root), allow_legacy=True)
    return Document(envelope, Locations(root, legacy=legacy), legacy)


def encode(value: dict[str, Any], *, topology: bool = True) -> bytes:
    """Validate ``value`` and emit it as UTF-8 YAML.

    Checks plain-data types and limits, the envelope shape and (unless
    ``topology`` is false) graph topology; then reads the output back and
    requires an identical value. Raises :class:`TransferError`.
    """

    _check_plain(value)
    _check_envelope(value, NO_LOCATIONS, allow_legacy=False)
    graph = value.get("graph")
    if topology and graph is not None:
        issues, truncated = graph_topology_issues(graph, NO_LOCATIONS.issue)
        if issues:
            raise TransferError(issues, truncated=truncated)
    raw = dump(value).encode("utf-8")
    if not _identical(decode(raw).value, value):
        raise RuntimeError("The emitted .kb.yaml did not read back as the exported value.")
    return raw


def _utf8(raw: bytes) -> str:
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError as exc:
        line = raw.count(b"\n", 0, exc.start) + 1
        column = exc.start - (raw.rfind(b"\n", 0, exc.start) + 1) + 1
        raise TransferError(
            [make_issue("invalid_encoding", "/", "The file is not valid UTF-8.", line=line, column=column)]
        ) from None


def _check_envelope(value: Any, locations: Locations, *, allow_legacy: bool) -> tuple[dict[str, Any], bool]:
    """Dispatch on format and version, then validate the envelope shape.

    Returns the native envelope and whether it was adapted from a legacy file.
    """

    def fail(code: str, parts: list[str], message: str) -> None:
        raise TransferError([locations.issue(code, parts, message)])

    if not isinstance(value, dict):
        fail("invalid_type", [], "A transfer file must be a mapping with format and version.")
    fmt = value.get("format", _MISSING)
    if fmt is _MISSING:
        fail("missing_key", ["format"], "Missing required key 'format'.")
    if not isinstance(fmt, str):
        fail("invalid_type", ["format"], "format must be a string.")
    legacy = False
    if fmt == FORMAT:
        pass
    elif fmt == LEGACY_GRAPH_FORMAT and allow_legacy:
        legacy = True
        locations = locations.as_legacy()
    elif fmt == LEGACY_SCHEMA_FORMAT:
        fail(
            "legacy_schema_file",
            ["format"],
            "A kennisbaas.schema file is a read-only catalogue reference and cannot create a "
            "knowledgebase. Export the schema again to get a .kb.yaml file.",
        )
    elif fmt == TEMPLATE_FORMAT:
        fail(
            "unsupported_format",
            ["format"],
            "A standalone schema template is not a transfer file. Put it under "
            "schema.source.template in a kennisbaas.kb file.",
        )
    else:
        fail("unsupported_format", ["format"], f"Unsupported format '{str(fmt)[:60]}'; expected '{FORMAT}'.")

    version = value.get("version", _MISSING)
    if version is _MISSING:
        fail("missing_key", ["version"], "Missing required key 'version'.")
    if type(version) is not int:
        fail("invalid_type", ["version"], f"version must be the integer {VERSION}.")
    if version != VERSION:
        fail("unsupported_version", ["version"], f"Unsupported version {version}; this server reads version {VERSION}.")

    extra: list[tuple[str, list[str | int], str]] = []
    envelope: dict[str, Any] = value
    if legacy:
        extra = [
            ("unknown_key", [key], f"Unknown key '{str(key)[:60]}'.") for key in value if key not in _LEGACY_KEYS
        ]
        scope = value.get("scope")
        if isinstance(scope, str) and scope != "fragment":
            extra.append(("invalid_value", ["graph", "scope"], 'Expected "fragment".'))
        envelope = {
            "format": FORMAT,
            "version": VERSION,
            "graph": {key: value[key] for key in ("scope", "concepts", "arrows") if key in value},
        }

    graph = envelope.get("graph")
    if isinstance(graph, dict):
        concepts, arrows = graph.get("concepts"), graph.get("arrows")
        if isinstance(concepts, list) and isinstance(arrows, list) and len(concepts) + len(arrows) > MAX_GRAPH_RECORDS:
            fail(
                "graph_limit_exceeded",
                ["graph"],
                f"A graph holds at most {MAX_GRAPH_RECORDS:,} concepts and arrows combined; "
                f"the file has {len(concepts) + len(arrows):,}.",
            )

    issues, truncated = shape_issues(envelope, ENVELOPE_SCHEMA)
    issues = [*extra, *issues]
    if issues:
        raise TransferError(
            [locations.issue(code, parts, message) for code, parts, message in issues[:MAX_ISSUES]],
            truncated=truncated or len(issues) > MAX_ISSUES,
        )
    return envelope, legacy


def _check_plain(value: Any) -> None:
    """Require JSON-like plain data within the format limits (fail on the first problem)."""

    path: list[str | int] = []
    nodes = 0

    def fail(code: str, message: str) -> None:
        raise TransferError([make_issue(code, pointer(path), message)])

    def walk(item: Any, depth: int) -> None:
        nonlocal nodes
        nodes += 1
        if nodes > MAX_NODES:
            fail("node_limit_exceeded", f"The value has more than {MAX_NODES:,} nodes.")
        kind = type(item)
        if isinstance(item, dict):
            if depth > MAX_DEPTH:
                fail("depth_limit_exceeded", f"Nesting is deeper than {MAX_DEPTH} levels.")
            for key, child in item.items():
                if type(key) is not str:
                    fail("non_string_key", "Mapping keys must be strings.")
                path.append(key)
                _text(key)
                walk(child, depth + 1)
                path.pop()
        elif isinstance(item, list):
            if depth > MAX_DEPTH:
                fail("depth_limit_exceeded", f"Nesting is deeper than {MAX_DEPTH} levels.")
            for index, child in enumerate(item):
                path.append(index)
                walk(child, depth + 1)
                path.pop()
        elif kind is str:
            _text(item)
        elif kind is bool:
            pass
        elif kind is int:
            if abs(item) > MAX_SAFE_INTEGER:
                fail("integer_out_of_range", f"Integers must be within ±{MAX_SAFE_INTEGER}.")
        elif kind is float:
            if item != item or item in (float("inf"), float("-inf")):
                fail("non_finite_number", "Infinity and NaN are not supported.")
        else:
            fail("invalid_type", f"{kind.__name__} values cannot be written to a transfer file.")

    def _text(text: str) -> None:
        if not text.isascii():
            try:
                text.encode("utf-8")
            except UnicodeEncodeError:
                fail("invalid_string", "Text must be valid Unicode.")

    if not isinstance(value, dict):
        fail("invalid_type", "A transfer file must be a mapping.")
    walk(value, 1)


def _identical(left: Any, right: Any) -> bool:
    """Equality that also requires equal types (so 1, 1.0 and True differ)."""

    if type(left) is not type(right):
        return False
    if isinstance(left, dict):
        return left.keys() == right.keys() and all(_identical(left[key], right[key]) for key in left)
    if isinstance(left, list):
        return len(left) == len(right) and all(_identical(a, b) for a, b in zip(left, right))
    return left == right
