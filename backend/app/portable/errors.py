"""Error type shared by every part of the transfer codec."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

Issue = dict[str, Any]


def make_issue(
    code: str,
    path: str,
    message: str,
    *,
    line: int | None = None,
    column: int | None = None,
) -> Issue:
    """Build ``{code, path, line?, column?, message}``; line and column are 1-based."""

    issue: Issue = {"code": code, "path": path}
    if line is not None and column is not None:
        issue["line"] = line
        issue["column"] = column
    issue["message"] = message
    return issue


class TransferError(Exception):
    """A transfer file was rejected.

    ``status`` is 413 for oversized input and 422 for everything else.
    ``issues`` holds at most :data:`app.portable.limits.MAX_ISSUES` dicts;
    ``truncated`` is true when more were found.
    """

    def __init__(
        self,
        issues: Sequence[Issue],
        status: int = 422,
        *,
        truncated: bool = False,
    ) -> None:
        self.issues: list[Issue] = list(issues)
        self.status: int = status
        self.truncated: bool = truncated
        super().__init__(self.issues[0]["message"] if self.issues else "Invalid transfer file.")
