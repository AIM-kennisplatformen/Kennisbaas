"""Path-to-source-location index for a parsed document.

The parser records one packed ``(line, column)`` integer per node instead of a
dict keyed by path strings, so the index stays small for 10,000-record graphs.
A node is an ``int`` (scalar) or ``(position, items)`` where ``items`` is a
list (sequence) or a dict mapping each key to ``(key_position, child)``.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from .errors import Issue, make_issue

_SHIFT = 32
_MASK = (1 << _SHIFT) - 1

Node = Any  # int | tuple[int, list | dict]

# Codes whose location is the offending key, not the value it carries.
_KEY_CODES = frozenset({"unknown_key", "unknown_field", "invalid_key"})


def pack(line: int, column: int) -> int:
    """Pack 0-based ruamel marks into one int holding 1-based line and column."""

    return ((line + 1) << _SHIFT) | (column + 1)


def unpack(position: int) -> tuple[int, int]:
    return position >> _SHIFT, position & _MASK


def pointer(parts: Sequence[str | int]) -> str:
    """JSON Pointer for ``parts``; the document root is ``/``."""

    if not parts:
        return "/"
    return "".join("/" + str(part).replace("~", "~0").replace("/", "~1") for part in parts)


def split_pointer(path: str) -> list[str]:
    if path in ("", "/"):
        return []
    return [part.replace("~1", "/").replace("~0", "~") for part in path[1:].split("/")]


class Locations:
    """Resolve a JSON Pointer to the 1-based ``(line, column)`` where it starts.

    ``legacy`` marks an adapted ``kennisbaas.graph`` v1 file: normalized paths
    under ``/graph`` live at the file root, and issues are reported in the
    file's own coordinates.
    """

    __slots__ = ("_root", "legacy")

    def __init__(self, root: Node | None, *, legacy: bool = False) -> None:
        self._root: Node | None = root
        self.legacy: bool = legacy

    def as_legacy(self) -> Locations:
        """The same index, reporting issues in a legacy file's own coordinates."""

        return Locations(self._root, legacy=True)

    def _source_parts(self, path: str | Sequence[str | int]) -> list[str]:
        parts = split_pointer(path) if isinstance(path, str) else [str(part) for part in path]
        if self.legacy and parts[:1] == ["graph"]:
            parts = parts[1:]
        return parts

    def source_path(self, path: str | Sequence[str | int]) -> str:
        """The pointer as the uploaded file spells it."""

        return pointer(self._source_parts(path))

    def lookup(
        self, path: str | Sequence[str | int], *, key: bool = False
    ) -> tuple[int, int] | None:
        """Position of ``path``, or of its nearest existing ancestor.

        With ``key`` the position of the mapping key that holds the value.
        """

        if self._root is None:
            return None
        parts = self._source_parts(path)
        node = self._root
        key_position: int | None = None
        complete = True
        for part in parts:
            if not isinstance(node, tuple):
                complete = False
                break
            items = node[1]
            if isinstance(items, dict):
                entry = items.get(part)
                if entry is None:
                    complete = False
                    break
                key_position, node = entry
            else:
                try:
                    index = int(part)
                except ValueError:
                    complete = False
                    break
                if not 0 <= index < len(items):
                    complete = False
                    break
                key_position = None
                node = items[index]
        if key and complete and key_position is not None:
            return unpack(key_position)
        return unpack(node if isinstance(node, int) else node[0])

    def issue(self, code: str, path: str | Sequence[str | int], message: str) -> Issue:
        """An issue for a normalized path, in source coordinates with a location when known."""

        found = self.lookup(path, key=code in _KEY_CODES)
        return make_issue(
            code,
            self.source_path(path),
            message,
            line=found[0] if found else None,
            column=found[1] if found else None,
        )


NO_LOCATIONS = Locations(None)
