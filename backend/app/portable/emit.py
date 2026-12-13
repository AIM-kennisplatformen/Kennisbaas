"""Deterministic block-style YAML 1.2 emitter for validated transfer values.

Only ``dict`` (string keys), ``list``, ``str``, ``bool``, ``int`` and finite
``float`` are supported, and the caller must already have validated the value.
Strings that would resolve to another type under YAML 1.2 Core (or under
YAML 1.1 readers) are quoted; multi-line text is written as a literal block
so wiki Markdown stays readable. ``codec.encode`` parses the output again and
compares it with the input, so an emitter mistake cannot ship a file.
"""

from __future__ import annotations

import re
from typing import Any

from .source import resolve_plain

# Characters YAML allows unescaped in a single-line scalar (no tab, no breaks).
_SAFE = "\\x20-\\x7e\\xa0-\\u2027\\u202a-\\ud7ff\\ue000-\\ufefe\\uff00-\\ufffd\\U00010000-\\U0010ffff"
_SINGLE_LINE = re.compile(f"[{_SAFE}]*")
_LITERAL = re.compile(f"[\\n{_SAFE}]*")
_SPACE_ONLY_LINE = re.compile(r"^ +$", re.MULTILINE)
_ESCAPE = re.compile('["\\\\\\x00-\\x1f\\x7f-\\x9f\\u2028\\u2029\\ufeff\\ufffe\\uffff]')
# Numbers, dates and sexagesimals a YAML 1.1 reader would not keep as text.
_NUMBERISH = re.compile(r"[-+]?(?:\.[0-9]|[0-9])[0-9A-Za-z_.:,+\-]*")
_TIMESTAMP = re.compile(r"[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}")
_YAML11_WORDS = frozenset({"y", "n", "yes", "no", "on", "off", "true", "false", "null", "~"})
_UNSAFE_FIRST = frozenset(" -?:,[]{}#&*!|>'\"%@`=~")
_NAMED_ESCAPES = {'"': '\\"', "\\": "\\\\", "\n": "\\n", "\t": "\\t", "\r": "\\r"}


def dump(value: dict[str, Any]) -> str:
    out: list[str] = []
    _mapping(value, 0, out)
    return "\n".join(out) + "\n"


def _escape(match: re.Match[str]) -> str:
    char = match.group()
    named = _NAMED_ESCAPES.get(char)
    if named is not None:
        return named
    code = ord(char)
    if code <= 0xFF:
        return f"\\x{code:02x}"
    if code <= 0xFFFF:
        return f"\\u{code:04x}"
    return f"\\U{code:08x}"


def _double_quoted(text: str) -> str:
    return '"' + _ESCAPE.sub(_escape, text) + '"'


def _plain_ok(text: str) -> bool:
    if not text or text[0] in _UNSAFE_FIRST or text[-1] in " :" or text.startswith("..."):
        return False
    if ": " in text or " #" in text or not _SINGLE_LINE.fullmatch(text):
        return False
    if text.lower() in _YAML11_WORDS or text == "<<":
        return False
    if _NUMBERISH.fullmatch(text) or _TIMESTAMP.match(text):
        return False
    try:
        return isinstance(resolve_plain(text), str)
    except OverflowError:
        return False


def _string(text: str) -> str:
    if _plain_ok(text):
        return text
    if _SINGLE_LINE.fullmatch(text):
        return "'" + text.replace("'", "''") + "'"
    return _double_quoted(text)


def _literal(text: str) -> tuple[str, list[str]] | None:
    """A literal block header and its lines, or ``None`` when quoting is safer."""

    if "\n" not in text or not text.strip("\n") or text.lstrip("\n")[:1] == " ":
        return None
    if _SPACE_ONLY_LINE.search(text) or not _LITERAL.fullmatch(text):
        return None
    if text.endswith("\n\n"):
        return "|+", text[:-1].split("\n")
    if text.endswith("\n"):
        return "|", text[:-1].split("\n")
    return "|-", text.split("\n")


def _float(value: float) -> str:
    text = repr(value)
    if "e" in text and "." not in text:
        mantissa, exponent = text.split("e")
        text = f"{mantissa}.0e{exponent}"
    return text


def _scalar_token(value: Any) -> str:
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, int):
        return str(value)
    return _float(value)


def _value(head: str, value: Any, indent: int, out: list[str]) -> None:
    """Emit ``value`` after ``head`` (``key:`` or ``-``) at ``indent``."""

    if isinstance(value, dict):
        if value:
            out.append(head)
            _mapping(value, indent + 2, out)
        else:
            out.append(f"{head} {{}}")
    elif isinstance(value, list):
        if value:
            out.append(head)
            _sequence(value, indent + 2, out)
        else:
            out.append(f"{head} []")
    elif isinstance(value, str):
        block = _literal(value)
        if block is None:
            out.append(f"{head} {_string(value)}")
        else:
            header, lines = block
            out.append(f"{head} {header}")
            pad = " " * (indent + 2)
            out.extend(pad + line if line else "" for line in lines)
    else:
        out.append(f"{head} {_scalar_token(value)}")


def _mapping(mapping: dict[str, Any], indent: int, out: list[str]) -> None:
    pad = " " * indent
    for key, value in mapping.items():
        _value(f"{pad}{_string(key)}:", value, indent, out)


def _sequence(items: list[Any], indent: int, out: list[str]) -> None:
    pad = " " * indent
    for item in items:
        if isinstance(item, (dict, list)) and item:
            start = len(out)
            if isinstance(item, dict):
                _mapping(item, indent + 2, out)
            else:
                _sequence(item, indent + 2, out)
            out[start] = f"{pad}- {out[start][indent + 2 :]}"
        else:
            _value(f"{pad}-", item, indent, out)
