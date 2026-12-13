"""Strict, bounded YAML 1.2 Core reader.

ruamel.yaml's parser produces events; this module builds the value itself so
every restriction is enforced before anything is materialized:

* one document, no directives;
* string mapping keys, no duplicate keys, no merge keys;
* no anchors, aliases or explicit tags;
* nesting, node-count and nested-template limits;
* YAML 1.2 Core scalar resolution (no YAML 1.1 booleans, sexagesimals, dates).
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from typing import Any, NoReturn

from ruamel.yaml import YAML
from ruamel.yaml.error import YAMLError
from ruamel.yaml.events import (
    AliasEvent,
    DocumentEndEvent,
    DocumentStartEvent,
    MappingEndEvent,
    MappingStartEvent,
    ScalarEvent,
    SequenceEndEvent,
    StreamEndEvent,
    StreamStartEvent,
)

from .errors import TransferError, make_issue
from .limits import (
    MAX_DEPTH,
    MAX_NODES,
    MAX_SAFE_INTEGER,
    TEMPLATE_MAX_BYTES,
    TEMPLATE_MAX_DEPTH,
    TEMPLATE_MAX_NODES,
)
from .locations import Node, pack, pointer, unpack

_NULLS = frozenset({"", "~", "null", "Null", "NULL"})
_TRUE = frozenset({"true", "True", "TRUE"})
_FALSE = frozenset({"false", "False", "FALSE"})
_INT = re.compile(r"[-+]?[0-9]+")
_OCTAL = re.compile(r"0o[0-7]+")
_HEX = re.compile(r"0x[0-9a-fA-F]+")
_FLOAT = re.compile(r"[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?")
_INFINITY = re.compile(r"[-+]?\.(?:inf|Inf|INF)")
_NAN = frozenset({".nan", ".NaN", ".NAN"})
_DIRECTIVE = re.compile(r"^%", re.MULTILINE)
_TEMPLATE_PATH = ("schema", "source", "template")


def resolve_plain(text: str) -> Any:
    """Resolve a plain scalar with the YAML 1.2 Core schema.

    Raises ``OverflowError`` for an integer outside the safe range.
    """

    if text in _NULLS:
        return None
    if text in _TRUE:
        return True
    if text in _FALSE:
        return False
    first = text[0]
    if first.isdigit() or first in "+-.":
        if _INT.fullmatch(text):
            return _checked_int(text, 10)
        if _OCTAL.fullmatch(text):
            return _checked_int(text[2:], 8)
        if _HEX.fullmatch(text):
            return _checked_int(text[2:], 16)
        if _FLOAT.fullmatch(text):
            return float(text)
        if _INFINITY.fullmatch(text):
            return -math.inf if text[0] == "-" else math.inf
        if text in _NAN:
            return math.nan
    return text


def _checked_int(digits: str, base: int) -> int:
    if len(digits) > 40:
        raise OverflowError(digits[:20])
    value = int(digits, base)
    if abs(value) > MAX_SAFE_INTEGER:
        raise OverflowError(digits[:20])
    return value


@dataclass(slots=True)
class _Frame:
    is_map: bool
    value: Any
    loc: Any
    key: str | None = None
    key_position: int = 0


@dataclass(slots=True)
class _Template:
    depth: int  # collection depth of the stack before the template mapping is pushed
    start: int  # source index
    nodes: int
    line: int
    column: int


def _raise(
    code: str,
    message: str,
    parts: list[Any],
    mark: Any = None,
    *,
    position: tuple[int, int] | None = None,
) -> NoReturn:
    line = column = None
    if mark is not None:
        line, column = mark.line + 1, mark.column + 1
    elif position is not None:
        line, column = position
    raise TransferError(
        [make_issue(code, pointer(parts), message, line=line, column=column)]
    )


def _shorten(text: str, limit: int = 60) -> str:
    return text if len(text) <= limit else text[: limit - 1] + "…"


def _scalar(event: ScalarEvent, parts: list[Any]) -> Any:
    if event.style is not None:
        return event.value
    try:
        value = resolve_plain(event.value)
    except OverflowError:
        return _raise(
            "integer_out_of_range",
            f"Integers must be within ±{MAX_SAFE_INTEGER}; quote the value to keep it as text.",
            parts,
            event.start_mark,
        )
    if isinstance(value, float) and not math.isfinite(value):
        return _raise(
            "non_finite_number",
            "Infinity and NaN are not supported; quote the value to keep it as text.",
            parts,
            event.start_mark,
        )
    return value


def _syntax_error(text: str, exc: YAMLError) -> TransferError:
    mark = getattr(exc, "problem_mark", None)
    problem = getattr(exc, "problem", None) or getattr(exc, "reason", None) or "invalid YAML"
    line = column = None
    if mark is not None:
        line, column = mark.line + 1, mark.column + 1
    elif isinstance(getattr(exc, "position", None), int):
        index = exc.position  # type: ignore[attr-defined]
        line = text.count("\n", 0, index) + 1
        column = index - (text.rfind("\n", 0, index) + 1) + 1
    return TransferError(
        [make_issue("yaml_syntax", "/", f"Invalid YAML: {_shorten(str(problem), 200)}.", line=line, column=column)]
    )


def parse(text: str) -> tuple[Any, Node]:
    """Parse ``text`` into ``(value, root_location_node)`` or raise ``TransferError``."""

    events = YAML(typ="safe", pure=True).parse(text)
    stack: list[_Frame] = []
    path: list[Any] = []
    documents = 0
    nodes = 0
    template: _Template | None = None
    root: Any = None
    root_loc: Node = 0
    try:
        for event in events:
            kind = type(event)
            if kind is StreamStartEvent or kind is DocumentEndEvent:
                continue
            if kind is StreamEndEvent:
                break
            if kind is DocumentStartEvent:
                documents += 1
                if documents > 1:
                    _raise(
                        "multiple_documents",
                        "A transfer file holds exactly one YAML document.",
                        [],
                        event.start_mark,
                    )
                if event.explicit:
                    directive = _DIRECTIVE.search(text, 0, event.start_mark.index)
                    if directive or event.version or event.tags:
                        index = directive.start() if directive else event.start_mark.index
                        _raise(
                            "directive_not_allowed",
                            "YAML directives (%YAML, %TAG) are not allowed.",
                            [],
                            position=(
                                text.count("\n", 0, index) + 1,
                                index - (text.rfind("\n", 0, index) + 1) + 1,
                            ),
                        )
                continue
            if kind is MappingEndEvent or kind is SequenceEndEvent:
                stack.pop()
                path.pop()
                if template is not None and len(stack) == template.depth:
                    _close_template(text, template, event.end_mark.index, path)
                    template = None
                continue

            depth = len(stack)
            frame = stack[-1] if stack else None
            mark = event.start_mark
            if frame is not None and not frame.is_map:
                path[depth - 1] = len(frame.value)
            if kind is AliasEvent:
                _raise("alias_not_allowed", "YAML aliases are not allowed.", path[:depth], mark)
            if event.anchor:
                _raise("anchor_not_allowed", "YAML anchors are not allowed.", path[:depth], mark)
            if event.tag is not None:
                _raise("tag_not_allowed", "Explicit YAML tags are not allowed.", path[:depth], mark)
            nodes += 1
            if nodes > MAX_NODES:
                _raise(
                    "node_limit_exceeded",
                    f"The document has more than {MAX_NODES:,} values.",
                    path[:depth],
                    mark,
                )
            if template is not None:
                if mark.index - template.start > TEMPLATE_MAX_BYTES:
                    _template_too_large(template)
                if nodes - template.nodes > TEMPLATE_MAX_NODES:
                    _raise(
                        "template_limit_exceeded",
                        f"The template has more than {TEMPLATE_MAX_NODES:,} values.",
                        list(_TEMPLATE_PATH),
                        position=(template.line, template.column),
                    )
            position = pack(mark.line, mark.column)

            if frame is not None and frame.is_map and frame.key is None:
                # This event is a mapping key.
                parent = path[: depth - 1]
                if kind is not ScalarEvent:
                    _raise("non_string_key", "Mapping keys must be plain strings.", parent, mark)
                if event.style is None and event.value == "<<":
                    _raise("merge_key_not_allowed", "YAML merge keys (<<) are not allowed.", parent, mark)
                key = _scalar(event, parent)
                if not isinstance(key, str):
                    _raise(
                        "non_string_key",
                        'Mapping keys must be strings; quote the key (for example "true") to use it as text.',
                        parent,
                        mark,
                    )
                if key in frame.value:
                    first = unpack(frame.loc[key][0])
                    _raise(
                        "duplicate_key",
                        f"Duplicate key '{_shorten(key)}'; first defined at line {first[0]}.",
                        [*parent, key],
                        mark,
                    )
                frame.key = key
                frame.key_position = position
                path[depth - 1] = key
                continue

            items: Any = None
            if kind is ScalarEvent:
                value = _scalar(event, path[:depth])
                location: Node = position
            else:
                if depth + 1 > MAX_DEPTH:
                    _raise(
                        "depth_limit_exceeded",
                        f"Nesting is deeper than {MAX_DEPTH} levels.",
                        path[:depth],
                        mark,
                    )
                is_map = kind is MappingStartEvent
                value = {} if is_map else []
                items = {} if is_map else []
                location = (position, items)
                if (
                    template is None
                    and depth == 3
                    and tuple(path[:3]) == _TEMPLATE_PATH
                ):
                    template = _Template(depth, mark.index, nodes - 1, mark.line + 1, mark.column + 1)
                elif template is not None and depth + 1 - template.depth > TEMPLATE_MAX_DEPTH:
                    _raise(
                        "template_depth_exceeded",
                        f"The template is nested deeper than {TEMPLATE_MAX_DEPTH} levels.",
                        path[:depth],
                        mark,
                    )

            if frame is None:
                root, root_loc = value, location
            elif frame.is_map:
                frame.value[frame.key] = value
                frame.loc[frame.key] = (frame.key_position, location)
                frame.key = None
            else:
                frame.value.append(value)
                frame.loc.append(location)
            if kind is not ScalarEvent:
                stack.append(_Frame(kind is MappingStartEvent, value, items))
                path.append(None)
    except YAMLError as exc:
        raise _syntax_error(text, exc) from None
    finally:
        events.close()

    if documents == 0:
        _raise("empty_document", "The file contains no YAML document.", [])
    return root, root_loc


def _template_too_large(template: _Template) -> NoReturn:
    _raise(
        "template_too_large",
        f"The template is larger than {TEMPLATE_MAX_BYTES // 1024} KiB.",
        list(_TEMPLATE_PATH),
        position=(template.line, template.column),
    )


def _close_template(text: str, template: _Template, end: int, path: list[Any]) -> None:
    raw = text[template.start : end].rstrip()
    if len(raw) * 4 > TEMPLATE_MAX_BYTES and len(raw.encode("utf-8")) > TEMPLATE_MAX_BYTES:
        _template_too_large(template)
