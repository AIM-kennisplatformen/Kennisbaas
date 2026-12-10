"""Emit per-test progress for the test:all wrapper without replacing pytest output."""

import json
import os
from pathlib import Path

from pytest import Item, Session, TestReport

_status: dict[str, str] = {}


def _report(event: dict[str, str | int | bool | list[str] | dict]) -> None:
    if filename := os.getenv("TEST_ALL_EVENT_FILE"):
        with Path(filename).open("a", encoding="utf-8") as stream:
            stream.write(json.dumps(event) + "\n")


def _marked_to_skip(item: Item) -> bool:
    return item.get_closest_marker("skip") is not None or any(
        condition is True
        for mark in item.iter_markers("skipif")
        for condition in mark.args
    )


def pytest_collection_finish(session: Session) -> None:
    _report({"collection": {
        "selected": len(session.items),
        "skipped": [item.nodeid for item in session.items if _marked_to_skip(item)],
        "complete": True,
    }})


def pytest_runtest_logstart(nodeid: str) -> None:
    _status[nodeid] = "PASS"
    _report({"id": nodeid, "name": nodeid, "status": "RUNNING"})


def pytest_runtest_logreport(report: TestReport) -> None:
    if report.failed:
        _status[report.nodeid] = "FAIL"
    elif report.skipped and _status.get(report.nodeid) != "FAIL":
        _status[report.nodeid] = "SKIP"


def pytest_runtest_logfinish(nodeid: str) -> None:
    _report({"id": nodeid, "name": nodeid, "status": _status.pop(nodeid)})
