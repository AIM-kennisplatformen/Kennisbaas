"""Model validation of the action shapes a collaborative undo or redo produces.

Epic #141 / #145: undoing a create is a delete and undoing a delete is a create, sent by the
invoking account. Hocuspocus derives the stored action from the effects, so these are the same
shapes as ordinary lifecycle actions. This file only validates the models; application to the
graph and retained Changes is owned by `tests/bdd/features/changes-api.feature`.
"""
from __future__ import annotations

from copy import deepcopy
from typing import Any

import pytest
from pydantic import ValidationError

from app.models.changes import ContentInput, parse_activity_inputs

ALICE = {"user_id": "1f50f919-6ef8-4673-b20e-21b92e311271", "name": "Alice Vermeer",
         "avatar": {"initials": "Al", "color": "#14B8A6"}}
NODE = {"concept_uuid": "node-2", "type_name": "person", "label": "Node two", "description": "", "position_x": 7.0,
        "position_y": 8.0, "is_unplaced": False}
INCOMING = {"arrow_uuid": "arrow-in", "type_name": "generic_arrow", "source_concept_uuid": "node-1",
            "target_concept_uuid": "node-2", "label_forward": "knows", "label_backward": "known by",
            "description": "", "flipped_direction": False}
OUTGOING = {**INCOMING, "arrow_uuid": "arrow-out", "source_concept_uuid": "node-2", "target_concept_uuid": "node-1"}


def record_change(kind: str, record: dict[str, Any], *, deleted: bool) -> dict[str, Any]:
    return {
        "object_id": record["concept_uuid" if kind == "concept" else "arrow_uuid"], "object_kind": kind,
        "label": record.get("label", ""), "property": "record",
        "before": deepcopy(record) if deleted else None, "after": None if deleted else deepcopy(record),
    }


def action(command_kind: str, targets: list[str], changes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [{
        "kind": "action", "capture_id": "ba52d81e-a3b8-4636-b066-edaa25f31290", "capture_ordinal": 1,
        "action_id": "3b0f3e0c-0a8a-4a8e-9d3f-5a3f1f6a8b01", "command_id": "5f3f1c4e-93a2-4d57-8d58-0b0f6f1a2c02",
        "command_kind": command_kind, "target_ids": targets, "actor": ALICE,
        "occurred_at": "2026-11-12T12:00:00Z", "changes": changes,
    }]


def test_validates_the_deletion_of_a_created_concept_and_arrow_that_an_undo_saves() -> None:
    inputs = action("delete", ["arrow-in", "node-2"], [
        record_change("concept", NODE, deleted=True), record_change("arrow", INCOMING, deleted=True),
    ])
    (parsed,) = parse_activity_inputs(inputs)
    assert isinstance(parsed, ContentInput)
    assert parsed.command_kind == "delete"
    assert parsed.actor.user_id == ALICE["user_id"]


def test_validates_the_creation_of_a_concept_and_its_arrows_that_undoing_a_cascaded_deletion_saves() -> None:
    inputs = action("create", ["arrow-in", "arrow-out", "node-2"], [
        record_change("concept", NODE, deleted=False),
        record_change("arrow", INCOMING, deleted=False), record_change("arrow", OUTGOING, deleted=False),
    ])
    (parsed,) = parse_activity_inputs(inputs)
    assert isinstance(parsed, ContentInput)
    assert parsed.command_kind == "create"


def test_validates_the_cascaded_deletion_that_a_redo_saves() -> None:
    inputs = action("delete", ["node-2"], [
        record_change("concept", NODE, deleted=True),
        record_change("arrow", INCOMING, deleted=True), record_change("arrow", OUTGOING, deleted=True),
    ])
    (parsed,) = parse_activity_inputs(inputs)
    assert parsed.command_kind == "delete"


def test_rejects_a_creation_whose_arrows_are_outside_its_targets() -> None:
    """Only deletions may name incident arrows implicitly, so Hocuspocus repairs undo targets from the effects."""
    inputs = action("create", ["node-2"], [
        record_change("concept", NODE, deleted=False), record_change("arrow", INCOMING, deleted=False),
    ])
    with pytest.raises(ValidationError, match="incident deletion arrows"):
        parse_activity_inputs(inputs)
