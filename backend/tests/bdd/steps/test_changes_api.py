from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from io import BytesIO
import json
import urllib.request
from types import SimpleNamespace
from typing import Any
from uuid import NAMESPACE_URL, uuid4, uuid5

import pytest
from fastapi.testclient import TestClient
from pytest_bdd import given, parsers, scenarios, then, when

from app.routers.graph_v2 import ACTIVITY_CAPTURE_FORMAT
from app.models.schemas import require_graph_schema
from app.services import changes, graph_service


scenarios("../features/changes-api.feature")


@dataclass
class ChangesClock:
    instant: datetime

    def now(self) -> datetime:
        return self.instant


@pytest.fixture
def changes_clock(monkeypatch: pytest.MonkeyPatch) -> ChangesClock:
    clock = ChangesClock(datetime(2026, 11, 8, 12, tzinfo=timezone.utc))
    monkeypatch.setattr(graph_service, "_utc_now", lambda: clock.now().replace(tzinfo=None))
    monkeypatch.setattr(changes, "utc_now", clock.now)
    return clock


@pytest.fixture
def changes_state() -> dict[str, Any]:
    return {}


def service_headers(state: SimpleNamespace) -> dict[str, str]:
    return {"Authorization": f"Bearer {state.settings.hocuspocus_service_token}"}


def batch(checkpoint: dict[str, Any], batch_id: str) -> dict[str, Any]:
    return {
        "format_version": 1,
        "kb_id": checkpoint["kb_id"],
        "data_epoch": checkpoint["data_epoch"],
        "sequence": checkpoint["applied_sequence"] + 1,
        "batch_id": batch_id,
        "concepts": [],
        "arrows": [],
        "wikis": [],
        "deleted_concepts": [],
        "deleted_arrows": [],
    }


@given("an isolated music knowledgebase with Alice Vermeer and an authorized reader")
def authorized_knowledgebase(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    state = real_backend_state
    alice = state.users.create_user("alice@example.com", "alice-password", "Alice Vermeer")
    state.team_memberships.add_member(state.team_a.team_id, alice.user_id)
    login = real_api_client.post(
        "/auth/login",
        json={"email": state.member.email, "password": state.member_password},
    )
    assert login.status_code == 200, login.text
    assert login.json()["is_admin"] is False
    changes_state["alice"] = alice
    changes_state["reader_headers"] = {"Authorization": f"Bearer {login.json()['token']}"}
    response = real_api_client.get(
        f"/internal/knowledgebases/{state.music.slug}/graph", headers=service_headers(state),
    )
    assert response.status_code == 200, response.text
    changes_state["checkpoint"] = response.json()["checkpoint"]
    assert changes_state["checkpoint"]["kb_id"] == state.music.kb_id


@given(parsers.parse('concept "{concept_id}" named "{label}" is stored at ({x:g}, {y:g})'))
def stored_concept(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    concept_id: str,
    label: str,
    x: float,
    y: float,
) -> None:
    payload = batch(changes_state["checkpoint"], f"changes-seed-{uuid4()}")
    payload["concepts"] = [{
        "concept_uuid": concept_id,
        "type_name": "musician",
        "label": label,
        "position_x": x,
        "position_y": y,
    }]
    response = real_api_client.post(
        f"/internal/knowledgebases/{real_backend_state.music.slug}/delta",
        headers=service_headers(real_backend_state), json=payload,
    )
    assert response.status_code == 200, response.text
    changes_state.update(
        checkpoint=response.json()["checkpoint"], concept_id=concept_id,
        label=label, before={"x": x, "y": y},
    )
    changes_state.setdefault("concepts", {})[concept_id] = {
        "label": label, "position": {"x": x, "y": y},
    }


@when(parsers.parse('the Changes clock reads "{instant}"'))
@given(parsers.parse('the Changes clock reads "{instant}"'))
def set_changes_clock(changes_clock: ChangesClock, instant: str) -> None:
    changes_clock.instant = datetime.fromisoformat(instant.replace("Z", "+00:00"))


@when(parsers.parse("the trusted collaboration service projects Alice Vermeer's completed movement to ({x:g}, {y:g})"))
def project_completed_movement(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    x: float,
    y: float,
) -> None:
    project_movement(
        real_backend_state, real_api_client, changes_state, changes_clock,
        actor=changes_state["alice"], concept_id=changes_state["concept_id"], x=x, y=y,
    )


def project_movement(
    state: SimpleNamespace, client: TestClient, scenario: dict[str, Any], clock: ChangesClock,
    *, actor: Any, concept_id: str, x: float, y: float,
    avatar: dict[str, str] | None = None,
    occurred_at: datetime | None = None,
) -> None:
    concept = scenario["concepts"][concept_id]
    ordinal = scenario.get("action_ordinal", 0) + 1
    batch_id = "changes-movement" if ordinal == 1 else f"changes-movement-{ordinal}"
    payload = batch(scenario["checkpoint"], batch_id)
    payload.update(
        format_version=2,
        concepts=[{"concept_uuid": concept_id, "position_x": x, "position_y": y}],
        actions=[{
            "action_id": str(uuid4()),
            "capture_id": scenario.get("capture_id", "ba52d81e-a3b8-4636-b066-edaa25f3d37b"),
            "action_ordinal": ordinal,
            "command_id": str(uuid4()),
            "command_kind": "move",
            "target_ids": [concept_id],
            "actor": {
                "user_id": actor.user_id,
                "name": actor.name,
                "avatar": avatar if avatar is not None else {"initials": "Al", "color": "#14B8A6"},
            },
            "occurred_at": (clock.now() if occurred_at is None else occurred_at).isoformat(),
            "changes": [{
                "object_id": concept_id,
                "object_kind": "concept",
                "label": concept["label"],
                "property": "position",
                "before": concept["position"],
                "after": {"x": x, "y": y},
            }],
        }],
    )
    response = client.post(
        f"/internal/knowledgebases/{state.music.slug}/delta",
        headers=service_headers(state), json=payload,
    )
    assert response.status_code == 200, response.text
    scenario.update(projection=response, action_ordinal=ordinal, checkpoint=response.json()["checkpoint"], last_payload=payload)
    concept["position"] = {"x": x, "y": y}


@then("the movement and its activity are accepted at the next checkpoint")
def accepted_movement(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    response = changes_state["projection"]
    assert response.status_code == 200, response.text
    checkpoint = response.json()["checkpoint"]
    assert checkpoint["applied_sequence"] == 2
    assert checkpoint["applied_batch_id"] == "changes-movement"
    graph = real_api_client.get(
        f"/internal/knowledgebases/{real_backend_state.music.slug}/graph",
        headers=service_headers(real_backend_state),
    )
    assert graph.status_code == 200, graph.text
    assert graph.json()["checkpoint"] == checkpoint
    concept, = graph.json()["concepts"]
    assert concept["concept_uuid"] == "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
    assert (concept["position_x"], concept["position_y"]) == (37, 25)


@then(parsers.parse('the authorized reader sees Alice Vermeer\'s movement of "{label}" from ({before_x:g}, {before_y:g}) to ({after_x:g}, {after_y:g}) with displacement ({dx:g}, {dy:g})'))
def read_exact_movement(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    label: str,
    before_x: float,
    before_y: float,
    after_x: float,
    after_y: float,
    dx: float,
    dy: float,
) -> None:
    response = real_api_client.get(
        f"/knowledgebases/{real_backend_state.music.slug}/changes",
        headers=changes_state["reader_headers"],
    )
    assert response.status_code == 200, response.text
    feed = response.json()
    assert feed["kb_id"] == real_backend_state.music.kb_id
    entry, = feed["items"]
    assert entry["kb_id"] == real_backend_state.music.kb_id
    assert entry["category"] == "movement"
    assert entry["command_kind"] == "move"
    assert entry["targets"] == [{
        "object_id": "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270",
        "object_kind": "concept",
        "label": "Miles Davis",
    }]
    contributor, = entry["contributors"]
    assert contributor["user_id"] == changes_state["alice"].user_id
    assert contributor["user_id"] != real_backend_state.member.user_id
    assert contributor["name"] == "Alice Vermeer"
    assert contributor["avatar"] == {"initials": "Al", "color": "#14B8A6"}
    assert entry["details"]["changes"] == [{
        "object_id": "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270",
        "object_kind": "concept",
        "label": label,
        "property": "position",
        "before": {"x": before_x, "y": before_y},
        "after": {"x": after_x, "y": after_y},
        "displacement": {"x": dx, "y": dy},
    }]
    assert datetime.fromisoformat(entry["first_content_at"].replace("Z", "+00:00")) == datetime(2026, 11, 8, 12, tzinfo=timezone.utc)
    assert datetime.fromisoformat(entry["latest_content_at"].replace("Z", "+00:00")) == datetime(2026, 11, 8, 12, tzinfo=timezone.utc)


def read_changes(
    client: TestClient, state: SimpleNamespace, scenario: dict[str, Any],
) -> dict[str, Any]:
    response = client.get(
        f"/knowledgebases/{state.music.slug}/changes",
        headers=scenario["reader_headers"],
    )
    assert response.status_code == 200, response.text
    assert response.json()["kb_id"] == state.music.kb_id
    return response.json()


@then(parsers.parse('the renamed concept "{label}" is checkpointed at ({x:g}, {y:g}) with unchanged wiki "{wiki}"'))
def read_checkpointed_concept_rename(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    label: str,
    x: float,
    y: float,
    wiki: str,
) -> None:
    checkpoint = changes_state["projection"].json()["checkpoint"]
    previous = changes_state["previous_checkpoint"]
    assert checkpoint["kb_id"] == previous["kb_id"] == real_backend_state.music.kb_id
    assert checkpoint["data_epoch"] == previous["data_epoch"]
    assert checkpoint["applied_sequence"] == previous["applied_sequence"] + 1
    assert checkpoint["applied_batch_id"] == changes_state["last_payload"]["batch_id"]
    slug = real_backend_state.music.slug
    graph = real_api_client.get(
        f"/internal/knowledgebases/{slug}/graph", headers=service_headers(real_backend_state),
    )
    assert graph.status_code == 200, graph.text
    assert graph.json()["checkpoint"] == checkpoint
    concept, = [
        item for item in graph.json()["concepts"]
        if item["concept_uuid"] == "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
    ]
    assert concept["concept_uuid"] == "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
    assert concept["type_name"] == "musician"
    assert concept["label"] == label
    assert (concept["position_x"], concept["position_y"]) == (x, y)
    assert concept["wiki_content"] == wiki
    content = real_api_client.get(
        f"/knowledgebases/{slug}/concepts/2d6c7c1d-3fd4-4d65-87ec-c3cf11021270/wiki",
        headers=changes_state["reader_headers"],
    )
    assert content.status_code == 200, content.text
    assert content.json() == {"wiki_content": wiki}


@then(parsers.parse('the authorized reader sees Alice Vermeer\'s concept rename from "{before}" to "{after}"'))
def read_exact_concept_rename(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    before: str,
    after: str,
) -> None:
    feed = read_changes(real_api_client, real_backend_state, changes_state)
    entry, = feed["items"]
    assert_concept_rename(entry, real_backend_state, changes_state, before=before, after=after)
    assert datetime.fromisoformat(entry["first_content_at"].replace("Z", "+00:00")) == datetime(2026, 11, 8, 12, tzinfo=timezone.utc)
    assert datetime.fromisoformat(entry["latest_content_at"].replace("Z", "+00:00")) == datetime(2026, 11, 8, 12, tzinfo=timezone.utc)


def assert_concept_rename(
    entry: dict[str, Any], state: SimpleNamespace, scenario: dict[str, Any],
    *, before: str, after: str, actor: str = "alice",
) -> None:
    assert entry["kb_id"] == state.music.kb_id
    assert entry["category"] == "rename"
    assert entry["command_kind"] == "set-field"
    assert entry["targets"] == [{
        "object_id": "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270",
        "object_kind": "concept", "label": before,
    }]
    contributor, = entry["contributors"]
    assert contributor["user_id"] == scenario[actor].user_id
    assert contributor["user_id"] != state.member.user_id
    assert contributor["name"] == "Alice Vermeer"
    assert contributor["avatar"] == {"initials": "Al", "color": "#14B8A6"}
    assert entry["details"]["changes"] == [{
        "object_id": "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270",
        "object_kind": "concept", "label": before, "property": "label",
        "before": before, "after": after,
    }]


def assert_rename_contribution_markers(
    entry: dict[str, Any], *, first_at: datetime, latest_at: datetime, sequence: int,
) -> None:
    assert datetime.fromisoformat(entry["first_content_at"].replace("Z", "+00:00")) == first_at
    assert datetime.fromisoformat(entry["latest_content_at"].replace("Z", "+00:00")) == latest_at
    assert entry["content_sequence"] == sequence
    contributor, = entry["contributors"]
    assert datetime.fromisoformat(contributor["first_content_at"].replace("Z", "+00:00")) == first_at
    assert datetime.fromisoformat(contributor["latest_content_at"].replace("Z", "+00:00")) == latest_at
    assert contributor["last_content_sequence"] == sequence


@when("the authorized reader records the first concept rename group's identity and contribution markers")
def remember_first_concept_rename(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    first, = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    assert_concept_rename(
        first, real_backend_state, changes_state, before="Miles Davis", after="Miles Dewey Davis",
    )
    start = datetime(2026, 11, 8, 12, tzinfo=timezone.utc)
    assert_rename_contribution_markers(first, first_at=start, latest_at=start, sequence=1)
    changes_state["first_rename"] = first


@when(parsers.parse('the trusted collaboration service projects Alice\'s open concept label input from "{before}" to "{after}"'))
def project_live_concept_label_input(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    before: str,
    after: str,
) -> None:
    alice = changes_state["alice"]
    ordinal = changes_state.get("label_capture_ordinal", 0) + 1
    capture_id = changes_state.get("label_capture_id") or str(uuid4())
    generation = changes_state.get("label_room_generation") or str(uuid4())
    scope = {
        "label_input_id": str(uuid4()), "room_generation": generation,
        "object_id": "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270",
        "object_kind": "concept", "property": "label",
    }
    common = {
        "capture_id": capture_id,
        "actor": {
            "user_id": alice.user_id, "name": alice.name,
            "avatar": {"initials": "Al", "color": "#14B8A6"},
        },
    }
    instant = changes_clock.now().isoformat()
    payload = batch(changes_state["checkpoint"], f"changes-live-label-input-{uuid4()}")
    payload.update(
        format_version=3,
        concepts=[{"concept_uuid": scope["object_id"], "label": after}],
        inputs=[{
            **common, **scope, "kind": "label-input-start", "capture_ordinal": ordinal,
            "occurred_at": instant, "before": before, "intervened_before_first_edit": False,
        }, {
            **common, "kind": "action", "capture_ordinal": ordinal + 1, "occurred_at": instant,
            "action_id": str(uuid4()), "command_id": str(uuid4()), "command_kind": "set-field",
            "target_ids": [scope["object_id"]], "label_input_id": scope["label_input_id"],
            "changes": [{
                "object_id": scope["object_id"], "object_kind": "concept", "label": before,
                "property": "label", "before": before, "after": after,
            }],
        }],
    )
    response = real_api_client.post(
        f"/internal/knowledgebases/{real_backend_state.music.slug}/delta",
        headers=service_headers(real_backend_state), json=payload,
    )
    assert response.status_code == 200, response.text
    changes_state.update(
        previous_checkpoint=changes_state["checkpoint"], projection=response, last_payload=payload,
        checkpoint=response.json()["checkpoint"], label_input_scope=scope, label_input_common=common,
        label_input_before=before, label_input_after=after, label_current_value=after,
        label_capture_id=capture_id, label_capture_ordinal=ordinal + 1, label_room_generation=generation,
        label_input_ids=[*changes_state.get("label_input_ids", []), scope["label_input_id"]],
    )


@when("the authorized reader sees the open input's rename completed by the read clock alone")
def read_open_label_input_after_display_deadline(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    first = changes_state["first_rename"]
    feed = read_changes(real_api_client, real_backend_state, changes_state)
    entry, = [item for item in feed["items"] if item["group_id"] == first["group_id"]]
    assert_concept_rename(
        entry, real_backend_state, changes_state, before="Miles Davis", after="Miles Dewey Davis",
    )
    assert entry["status"] == "completed"
    assert entry["revision"] == first["revision"]
    start = datetime(2026, 11, 8, 12, tzinfo=timezone.utc)
    assert_rename_contribution_markers(entry, first_at=start, latest_at=start, sequence=1)
    changes_state["input_deadline_revision"] = feed["revision"]


@when("the trusted collaboration service commits Alice's current label input without a content action")
def commit_current_label_input_without_content(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
) -> None:
    ordinal = changes_state["label_capture_ordinal"] + 1
    payload = batch(changes_state["checkpoint"], f"changes-label-input-commit-{uuid4()}")
    payload.update(format_version=3, inputs=[{
        **changes_state["label_input_common"], **changes_state["label_input_scope"],
        "kind": "label-input-commit", "capture_ordinal": ordinal,
        "occurred_at": changes_clock.now().isoformat(),
    }])
    response = real_api_client.post(
        f"/internal/knowledgebases/{real_backend_state.music.slug}/delta",
        headers=service_headers(real_backend_state), json=payload,
    )
    assert response.status_code == 200, response.text
    changes_state.update(
        previous_checkpoint=changes_state["checkpoint"], projection=response, last_payload=payload,
        checkpoint=response.json()["checkpoint"], label_capture_ordinal=ordinal,
    )


@when("the authorized reader sees the later input continue the committed rename group")
def read_later_input_continuing_committed_rename(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    first = changes_state["first_rename"]
    assert datetime.fromisoformat(first["expires_at"].replace("Z", "+00:00")) == datetime(2027, 2, 6, 12, tzinfo=timezone.utc)
    feed = read_changes(real_api_client, real_backend_state, changes_state)
    draft, = [
        entry for entry in feed["items"]
        if entry["category"] == "rename" and any(
            target["object_id"] == "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
            for target in entry["targets"]
        )
    ]
    assert draft["group_id"] == first["group_id"]
    assert_concept_rename(
        draft, real_backend_state, changes_state,
        before="Miles Davis", after="Miles Dewey Davis III",
    )
    assert_rename_contribution_markers(
        draft, first_at=datetime(2026, 11, 8, 12, tzinfo=timezone.utc),
        latest_at=datetime(2026, 11, 8, 12, 0, 2, tzinfo=timezone.utc), sequence=2,
    )
    assert datetime.fromisoformat(draft["expires_at"].replace("Z", "+00:00")) == datetime(2027, 2, 6, 12, 0, 2, tzinfo=timezone.utc)
    assert draft["revision"] > first["revision"]
    changes_state["continued_input_rename"] = draft


@when("the trusted collaboration service projects Alice's Escape restoration and correlated input cancellation")
def project_concept_label_input_cancellation(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
) -> None:
    project_label_input_cancel_inputs(
        real_backend_state, real_api_client, changes_state, changes_clock,
    )


def project_label_input_cancel_inputs(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    *, prefix: list[dict[str, Any]] | None = None,
) -> None:
    scope = changes_state["label_input_scope"]
    common = {**changes_state["label_input_common"], "occurred_at": changes_clock.now().isoformat()}
    restoration_id = str(uuid4())
    before = changes_state["label_current_value"]
    restored = changes_state["label_input_before"]
    ordinal = changes_state["label_capture_ordinal"] + 1
    payload = batch(changes_state["checkpoint"], f"changes-label-input-cancel-{uuid4()}")
    payload.update(
        format_version=3,
        concepts=[{"concept_uuid": scope["object_id"], "label": restored}],
        inputs=[{
            **common, "kind": "action", "capture_ordinal": ordinal,
            "action_id": restoration_id, "command_id": str(uuid4()), "command_kind": "set-field",
            "target_ids": [scope["object_id"]], "label_input_id": scope["label_input_id"],
            "changes": [{
                "object_id": scope["object_id"], "object_kind": "concept", "label": before,
                "property": "label", "before": before, "after": restored,
            }],
        }, {
            **common, **scope, "kind": "label-input-cancel", "capture_ordinal": ordinal + 1,
            "restoration": {"result": "applied", "action_id": restoration_id, "value": restored},
        }],
    )
    if prefix is not None:
        payload["inputs"] = [*deepcopy(prefix), *payload["inputs"]]
    response = real_api_client.post(
        f"/internal/knowledgebases/{real_backend_state.music.slug}/delta",
        headers=service_headers(real_backend_state), json=payload,
    )
    assert response.status_code == 200, response.text
    changes_state.update(
        previous_checkpoint=changes_state["checkpoint"], projection=response, last_payload=payload,
        checkpoint=response.json()["checkpoint"], label_capture_ordinal=ordinal + 1,
        label_current_value=restored,
    )


@then("the canceled input's draft activity is absent without phantom contributors or unrelated content loss")
def canceled_label_input_activity_is_removed(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    state = real_backend_state
    identity = changes_state["first_rename"]["group_id"]
    feed = read_changes(real_api_client, state, changes_state)
    assert [
        entry for entry in feed["items"]
        if entry["category"] == "rename" and any(
            target["object_id"] == "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
            for target in entry["targets"]
        )
    ] == []
    assert feed["revision"] > changes_state["input_deadline_revision"]
    known = real_api_client.get(
        f"/knowledgebases/{state.music.slug}/changes/entries",
        headers=changes_state["reader_headers"], params=[("group_ids", identity)],
    )
    assert known.status_code == 200, known.text
    assert known.json()["kb_id"] == state.music.kb_id
    assert known.json()["items"] == []
    assert known.json()["missing_ids"] == [identity]
    # A hidden row cannot prove that canceled contributor records were removed.
    with state.typedb.open_database(state.typedb.config.database_name(state.music.slug)) as db:
        with db.transaction("read") as tx:
            groups = tx.execute(
                f'match $group isa activity_group, has activity_group_id "{identity}"; '
                'fetch {"group_id": $group.activity_group_id};'
            )
            contributors = tx.execute(
                'match $contributor isa activity_contributor, '
                f'has activity_user_id "{changes_state["alice"].user_id}"; '
                'fetch {"group_id": $contributor.activity_group_id};'
            )
    assert groups == [], groups
    assert contributors == [], contributors
    graph = real_api_client.get(
        f"/internal/knowledgebases/{state.music.slug}/graph", headers=service_headers(state),
    )
    assert graph.status_code == 200, graph.text
    assert graph.json()["checkpoint"] == changes_state["checkpoint"]
    concepts = {concept["concept_uuid"]: concept for concept in graph.json()["concepts"]}
    artist = concepts["2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"]
    assert artist["birth_year"] == 1970
    assert artist["description"] == "Trumpeter."
    other = concepts["8e7b41f6-20e6-4053-8655-f9fe96b21270"]
    assert other["label"] == "Nina Simone"
    assert (other["position_x"], other["position_y"]) == (100, 34)
    assert other["wiki_content"] == "A jazz pianist and singer."
    arrow, = graph.json()["arrows"]
    assert arrow["arrow_uuid"] == "80e452c0-c85d-4df8-b71c-468d56021270"
    assert arrow["source_concept_uuid"] == "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
    assert arrow["target_concept_uuid"] == "8e7b41f6-20e6-4053-8655-f9fe96b21270"
    assert arrow["label_forward"] == "performs with"
    assert arrow["label_backward"] == "plays alongside"


@then("cancellation preserves the original committed rename values and markers without input support")
def canceled_later_input_preserves_committed_rename(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    state = real_backend_state
    first = changes_state["first_rename"]
    feed = read_changes(real_api_client, state, changes_state)
    retained, = [
        entry for entry in feed["items"]
        if entry["category"] == "rename" and any(
            target["object_id"] == "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
            for target in entry["targets"]
        )
    ]
    assert retained["group_id"] == first["group_id"]
    assert retained["revision"] > changes_state["continued_input_rename"]["revision"]
    assert feed["revision"] >= retained["revision"]
    assert retained["status"] == "completed"
    assert_concept_rename(
        retained, state, changes_state, before="Miles Davis", after="Miles Dewey Davis",
    )
    start = datetime(2026, 11, 8, 12, tzinfo=timezone.utc)
    assert_rename_contribution_markers(retained, first_at=start, latest_at=start, sequence=1)
    assert retained["contributors"] == first["contributors"]
    assert retained["expires_at"] == first["expires_at"]
    assert set(retained["details"]) == {"changes"}
    known = real_api_client.get(
        f"/knowledgebases/{state.music.slug}/changes/entries",
        headers=changes_state["reader_headers"], params=[("group_ids", first["group_id"])],
    )
    assert known.status_code == 200, known.text
    assert known.json()["kb_id"] == state.music.kb_id
    assert known.json()["items"] == [retained]
    assert known.json()["missing_ids"] == []
    identities = " or ".join(
        f'{{ $input has activity_label_input_id "{identity}"; }}'
        for identity in changes_state["label_input_ids"]
    )
    with state.typedb.open_database(state.typedb.config.database_name(state.music.slug)) as db:
        with db.transaction("read") as tx:
            inputs = tx.execute(
                f'match $input isa activity_label_input; {identities}; '
                'fetch {"input_id": $input.activity_label_input_id};'
            )
            associations = tx.execute(
                f'match $group isa activity_group, has activity_group_id "{first["group_id"]}", '
                'has activity_label_input_id $input; fetch {"input_id": $input};'
            )
            private_support = tx.execute(
                f'match $group isa activity_group, has activity_group_id "{first["group_id"]}", '
                'has activity_label_support_json $support; fetch {"support": $support};'
            )
    assert inputs == [], inputs
    assert associations == [], associations
    assert private_support == [], private_support


def project_format3_label_action(
    state: SimpleNamespace, client: TestClient, scenario: dict[str, Any], clock: ChangesClock,
    *, actor: str, before: str, after: str, label_input_id: str | None = None,
) -> None:
    contributor = scenario[actor]
    ordinal = scenario["label_capture_ordinal"] + 1
    payload = batch(scenario["checkpoint"], f"changes-unscoped-label-{uuid4()}")
    payload.update(
        format_version=3,
        concepts=[{"concept_uuid": "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270", "label": after}],
        inputs=[{
            "kind": "action", "capture_id": scenario["label_capture_id"], "capture_ordinal": ordinal,
            "occurred_at": clock.now().isoformat(),
            "actor": {
                "user_id": contributor.user_id, "name": contributor.name,
                "avatar": {"initials": "Al", "color": "#14B8A6"},
            },
            "action_id": str(uuid4()), "command_id": str(uuid4()), "command_kind": "set-field",
            "target_ids": ["2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"],
            "changes": [{
                "object_id": "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270",
                "object_kind": "concept", "label": before, "property": "label",
                "before": before, "after": after,
            }],
        }],
    )
    if label_input_id is not None:
        payload["inputs"][0]["label_input_id"] = label_input_id
    response = client.post(
        f"/internal/knowledgebases/{state.music.slug}/delta", headers=service_headers(state), json=payload,
    )
    assert response.status_code == 200, response.text
    scenario.update(
        previous_checkpoint=scenario["checkpoint"], projection=response, last_payload=payload,
        checkpoint=response.json()["checkpoint"], label_capture_ordinal=ordinal, label_current_value=after,
    )


@when(parsers.parse('Bob makes a "{case}" same-field intervention in the open input'))
def bob_edits_around_open_label_input(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    case: str,
) -> None:
    project_format3_label_action(
        real_backend_state, real_api_client, changes_state, changes_clock,
        actor="bob", before="Miles Dewey Davis", after="Miles D. Davis",
    )
    if case == "value-cycle/noop":
        changes_clock.instant += timedelta(seconds=1)
        project_format3_label_action(
            real_backend_state, real_api_client, changes_state, changes_clock,
            actor="bob", before="Miles D. Davis", after="Miles Davis",
        )
    else:
        assert case == "applied"


@when(parsers.parse('Alice cancels the open input after the "{case}" intervention'))
def cancel_label_input_after_bob_intervention(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    case: str,
) -> None:
    if case == "applied":
        project_concept_label_input_cancellation(
            real_backend_state, real_api_client, changes_state, changes_clock,
        )
        return
    assert case == "value-cycle/noop"
    ordinal = changes_state["label_capture_ordinal"] + 1
    payload = batch(changes_state["checkpoint"], f"changes-unchanged-label-cancel-{uuid4()}")
    payload.update(format_version=3, inputs=[{
        **changes_state["label_input_common"], **changes_state["label_input_scope"],
        "kind": "label-input-cancel", "capture_ordinal": ordinal,
        "occurred_at": changes_clock.now().isoformat(),
        "restoration": {"result": "unchanged", "action_id": None, "value": "Miles Davis"},
    }])
    response = real_api_client.post(
        f"/internal/knowledgebases/{real_backend_state.music.slug}/delta",
        headers=service_headers(real_backend_state), json=payload,
    )
    assert response.status_code == 200, response.text
    changes_state.update(
        previous_checkpoint=changes_state["checkpoint"], projection=response, last_payload=payload,
        checkpoint=response.json()["checkpoint"], label_capture_ordinal=ordinal,
    )


@then(parsers.parse('the authorized reader preserves Bob\'s "{case}" contribution and only Alice\'s actual restoration'))
def read_cancellation_after_bob_intervention(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    case: str,
) -> None:
    state = real_backend_state
    feed = read_changes(real_api_client, state, changes_state)
    entries = [
        entry for entry in feed["items"]
        if entry["category"] == "rename" and any(
            target["object_id"] == "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
            for target in entry["targets"]
        )
    ]
    old_id = changes_state["first_rename"]["group_id"]
    recorded_bob = changes_state["bob_contribution"]
    assert old_id not in {entry["group_id"] for entry in entries}
    bob, = [entry for entry in entries if entry["contributors"][0]["user_id"] == changes_state["bob"].user_id]
    assert bob["group_id"] == recorded_bob["group_id"]
    assert bob["contributors"] == recorded_bob["contributors"]
    assert bob["expires_at"] == recorded_bob["expires_at"]
    if case == "applied":
        restoration, preserved_bob = entries
        assert preserved_bob["group_id"] == bob["group_id"]
        assert restoration["group_id"] not in {old_id, bob["group_id"]}
        assert bob["status"] == "completed"
        assert_concept_rename(
            bob, state, changes_state, actor="bob", before="Miles Dewey Davis", after="Miles D. Davis",
        )
        bob_at = datetime(2026, 11, 8, 12, 0, 1, tzinfo=timezone.utc)
        assert_rename_contribution_markers(bob, first_at=bob_at, latest_at=bob_at, sequence=2)
        assert_concept_rename(
            restoration, state, changes_state, before="Miles D. Davis", after="Miles Davis",
        )
        restored_at = datetime(2026, 11, 8, 12, 0, 2, tzinfo=timezone.utc)
        assert_rename_contribution_markers(restoration, first_at=restored_at, latest_at=restored_at, sequence=3)
        assert restoration["status"] == "active"
    else:
        assert case == "value-cycle/noop"
        only_bob, = entries
        assert only_bob["group_id"] == bob["group_id"]
        assert bob["status"] == "active"
        assert_concept_rename(
            bob, state, changes_state, actor="bob", before="Miles Dewey Davis", after="Miles Davis",
        )
        assert_rename_contribution_markers(
            bob, first_at=datetime(2026, 11, 8, 12, 0, 1, tzinfo=timezone.utc),
            latest_at=datetime(2026, 11, 8, 12, 0, 2, tzinfo=timezone.utc), sequence=3,
        )
    assert feed["revision"] > recorded_bob["revision"]
    assert all(set(entry["details"]) == {"changes"} for entry in entries)
    known = real_api_client.get(
        f"/knowledgebases/{state.music.slug}/changes/entries", headers=changes_state["reader_headers"],
        params=[("group_ids", old_id), ("group_ids", bob["group_id"])],
    )
    assert known.status_code == 200, known.text
    assert known.json()["kb_id"] == state.music.kb_id
    assert known.json()["missing_ids"] == [old_id]
    assert known.json()["items"] == [bob]
    with state.typedb.open_database(state.typedb.config.database_name(state.music.slug)) as db:
        with db.transaction("read") as tx:
            inputs = tx.execute(
                'match $input isa activity_label_input, '
                f'has activity_label_input_id "{changes_state["label_input_scope"]["label_input_id"]}"; '
                'fetch {"input_id": $input.activity_label_input_id};'
            )
    assert inputs == [], inputs


@when(parsers.parse('Alice keeps the current open label input as "{reference}"'))
def remember_open_label_input(changes_state: dict[str, Any], reference: str) -> None:
    changes_state.setdefault("named_label_inputs", {})[reference] = {
        "scope": dict(changes_state["label_input_scope"]),
        "common": dict(changes_state["label_input_common"]),
        "before": changes_state["label_input_before"],
    }


@when("the authorized reader sees both same-account inputs sharing the original rename group")
def read_two_same_account_inputs_in_group(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    feed = read_changes(real_api_client, real_backend_state, changes_state)
    shared, = [
        entry for entry in feed["items"]
        if entry["category"] == "rename" and any(
            target["object_id"] == "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
            for target in entry["targets"]
        )
    ]
    assert shared["group_id"] == changes_state["first_rename"]["group_id"]
    assert_concept_rename(
        shared, real_backend_state, changes_state,
        before="Miles Davis", after="Miles Dewey Davis III",
    )
    assert_rename_contribution_markers(
        shared, first_at=datetime(2026, 11, 8, 12, tzinfo=timezone.utc),
        latest_at=datetime(2026, 11, 8, 12, 0, 1, tzinfo=timezone.utc), sequence=2,
    )
    changes_state["two_input_rename"] = shared


@when(parsers.parse('Alice resumes label input "{reference}" from "{before}" to "{after}"'))
def resume_named_label_input(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    reference: str,
    before: str,
    after: str,
) -> None:
    saved = changes_state["named_label_inputs"][reference]
    changes_state.update(
        label_input_scope=saved["scope"], label_input_common=saved["common"],
        label_input_before=saved["before"], label_input_after=after,
    )
    project_format3_label_action(
        real_backend_state, real_api_client, changes_state, changes_clock,
        actor="alice", before=before, after=after, label_input_id=saved["scope"]["label_input_id"],
    )


@then("the authorized reader retains the second input's committed baseline and the first input's actual restoration")
def read_cancellation_preserving_other_same_account_input(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    state = real_backend_state
    feed = read_changes(real_api_client, state, changes_state)
    retained, = [
        entry for entry in feed["items"]
        if entry["category"] == "rename" and any(
            target["object_id"] == "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
            for target in entry["targets"]
        )
    ]
    assert retained["group_id"] == changes_state["first_rename"]["group_id"]
    assert retained["revision"] > changes_state["two_input_rename"]["revision"]
    assert retained["status"] == "active"
    assert_concept_rename(
        retained, state, changes_state, before="Miles Dewey Davis", after="Miles Davis",
    )
    assert_rename_contribution_markers(
        retained, first_at=datetime(2026, 11, 8, 12, 0, 1, tzinfo=timezone.utc),
        latest_at=datetime(2026, 11, 8, 12, 0, 4, tzinfo=timezone.utc), sequence=4,
    )
    assert datetime.fromisoformat(retained["expires_at"].replace("Z", "+00:00")) == datetime(2027, 2, 6, 12, 0, 4, tzinfo=timezone.utc)
    assert set(retained["details"]) == {"changes"}
    known = real_api_client.get(
        f"/knowledgebases/{state.music.slug}/changes/entries", headers=changes_state["reader_headers"],
        params=[("group_ids", retained["group_id"])],
    )
    assert known.status_code == 200, known.text
    assert known.json()["kb_id"] == state.music.kb_id
    assert known.json()["items"] == [retained]
    assert known.json()["missing_ids"] == []


@when(parsers.parse('the edited label target is "{target}" before finalization'))
def prepare_label_target_for_finalization(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    target: str,
) -> None:
    state = real_backend_state
    slug = state.music.slug
    identity = changes_state["label_input_scope"]["object_id"]
    graph = real_api_client.get(f"/internal/knowledgebases/{slug}/graph", headers=service_headers(state))
    assert graph.status_code == 200, graph.text
    concept, = [item for item in graph.json()["concepts"] if item["concept_uuid"] == identity]
    assert concept["label"] == "Miles Dewey Davis"
    if target == "deleted":
        excluded = {"wiki_content", "has_wiki", "created_at", "updated_at"}
        incident = [
            arrow for arrow in graph.json()["arrows"]
            if identity in (arrow["source_concept_uuid"], arrow["target_concept_uuid"])
        ]
        captured = [{
            "object_id": identity, "object_kind": "concept", "label": "Miles Dewey Davis",
            "property": "record", "before": {key: value for key, value in concept.items() if key not in excluded},
            "after": None,
        }, *[{
            "object_id": arrow["arrow_uuid"], "object_kind": "arrow", "label": arrow["label_forward"],
            "property": "record", "before": {key: value for key, value in arrow.items() if key not in excluded},
            "after": None,
        } for arrow in incident]]
        ordinal = changes_state["label_capture_ordinal"] + 1
        payload = batch(changes_state["checkpoint"], f"changes-delete-input-target-{uuid4()}")
        payload.update(
            format_version=3, deleted_concepts=[identity],
            deleted_arrows=[arrow["arrow_uuid"] for arrow in incident],
            inputs=[{
                **changes_state["label_input_common"], "kind": "action", "capture_ordinal": ordinal,
                "occurred_at": changes_clock.now().isoformat(),
                "action_id": str(uuid4()), "command_id": str(uuid4()), "command_kind": "delete",
                "target_ids": [identity], "changes": captured,
            }],
        )
        response = real_api_client.post(
            f"/internal/knowledgebases/{slug}/delta", headers=service_headers(state), json=payload,
        )
        assert response.status_code == 200, response.text
        changes_state.update(
            checkpoint=response.json()["checkpoint"], label_capture_ordinal=ordinal, label_current_value=None,
        )
        graph = real_api_client.get(f"/internal/knowledgebases/{slug}/graph", headers=service_headers(state))
        assert graph.status_code == 200, graph.text
        assert identity not in {item["concept_uuid"] for item in graph.json()["concepts"]}
        assert graph.json()["arrows"] == []
    else:
        assert target == "present"
    changes_state["graph_before_finalization"] = {
        "concepts": {item["concept_uuid"]: item for item in graph.json()["concepts"]},
        "arrows": {item["arrow_uuid"]: item for item in graph.json()["arrows"]},
    }
    feed = read_changes(real_api_client, state, changes_state)
    saved, = [item for item in feed["items"] if item["group_id"] == changes_state["first_rename"]["group_id"]]
    changes_state["rename_before_finalization"] = saved
    changes_state["revision_before_finalization"] = feed["revision"]


@when(parsers.parse('the trusted collaboration service finalizes the input with "{completion}" and no successful restoration'))
def finalize_label_input_without_restoration(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    completion: str,
) -> None:
    if completion == "commit":
        commit_current_label_input_without_content(
            real_backend_state, real_api_client, changes_state, changes_clock,
        )
        return
    assert completion == "rejected"
    ordinal = changes_state["label_capture_ordinal"] + 1
    payload = batch(changes_state["checkpoint"], f"changes-rejected-label-cancel-{uuid4()}")
    payload.update(format_version=3, inputs=[{
        **changes_state["label_input_common"], **changes_state["label_input_scope"],
        "kind": "label-input-cancel", "capture_ordinal": ordinal,
        "occurred_at": changes_clock.now().isoformat(),
        "restoration": {"result": "rejected", "action_id": None, "value": changes_state["label_current_value"]},
    }])
    response = real_api_client.post(
        f"/internal/knowledgebases/{real_backend_state.music.slug}/delta",
        headers=service_headers(real_backend_state), json=payload,
    )
    assert response.status_code == 200, response.text
    changes_state.update(
        previous_checkpoint=changes_state["checkpoint"], projection=response, last_payload=payload,
        checkpoint=response.json()["checkpoint"], label_capture_ordinal=ordinal,
    )


@then(parsers.parse('finalization preserves the accepted rename and the "{target}" target state without private input support'))
def read_finalized_label_input_without_restoration(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    target: str,
) -> None:
    state = real_backend_state
    first = changes_state["first_rename"]
    feed = read_changes(real_api_client, state, changes_state)
    retained, = [
        entry for entry in feed["items"]
        if entry["category"] == "rename" and any(
            item["object_id"] == "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270" for item in entry["targets"]
        )
    ]
    assert retained == changes_state["rename_before_finalization"]
    assert feed["revision"] == changes_state["revision_before_finalization"]
    assert retained["group_id"] == first["group_id"]
    assert retained["contributors"] == first["contributors"]
    assert retained["expires_at"] == first["expires_at"]
    assert_concept_rename(retained, state, changes_state, before="Miles Davis", after="Miles Dewey Davis")
    start = datetime(2026, 11, 8, 12, tzinfo=timezone.utc)
    assert_rename_contribution_markers(retained, first_at=start, latest_at=start, sequence=1)
    assert set(retained["details"]) == {"changes"}
    graph = real_api_client.get(
        f"/internal/knowledgebases/{state.music.slug}/graph", headers=service_headers(state),
    )
    assert graph.status_code == 200, graph.text
    checkpoint = graph.json()["checkpoint"]
    previous = changes_state["previous_checkpoint"]
    assert checkpoint == changes_state["checkpoint"]
    assert checkpoint["kb_id"] == previous["kb_id"] == state.music.kb_id
    assert checkpoint["data_epoch"] == previous["data_epoch"]
    assert checkpoint["applied_sequence"] == previous["applied_sequence"] + 1
    assert checkpoint["applied_batch_id"] == changes_state["last_payload"]["batch_id"]
    assert {
        "concepts": {item["concept_uuid"]: item for item in graph.json()["concepts"]},
        "arrows": {item["arrow_uuid"]: item for item in graph.json()["arrows"]},
    } == changes_state["graph_before_finalization"]
    wiki = real_api_client.get(
        f'/knowledgebases/{state.music.slug}/concepts/{changes_state["label_input_scope"]["object_id"]}/wiki',
        headers=changes_state["reader_headers"],
    )
    if target == "deleted":
        assert wiki.status_code == 404, wiki.text
    else:
        assert target == "present"
        assert wiki.status_code == 200, wiki.text
        assert wiki.json() == {"wiki_content": "A jazz trumpeter."}
    with state.typedb.open_database(state.typedb.config.database_name(state.music.slug)) as db:
        with db.transaction("read") as tx:
            inputs = tx.execute(
                'match $input isa activity_label_input, '
                f'has activity_label_input_id "{changes_state["label_input_scope"]["label_input_id"]}"; '
                'fetch {"input_id": $input.activity_label_input_id};'
            )
            associations = tx.execute(
                f'match $group isa activity_group, has activity_group_id "{first["group_id"]}", '
                'has activity_label_input_id $input; fetch {"input_id": $input};'
            )
            support = tx.execute(
                f'match $group isa activity_group, has activity_group_id "{first["group_id"]}", '
                'has activity_label_support_json $support; fetch {"support": $support};'
            )
            streams = tx.execute(
                f'match $stream isa activity_stream, has activity_kb_id "{state.music.kb_id}"; '
                'fetch {"capture_id": $stream.activity_capture_id, '
                '"capture_ordinal": $stream.activity_capture_ordinal, '
                '"content_sequence": $stream.activity_content_sequence};'
            )
    assert inputs == [], inputs
    assert associations == [], associations
    assert support == [], support
    assert streams == [{
        "capture_id": changes_state["label_capture_id"],
        "capture_ordinal": 4 if target == "deleted" else 3,
        "content_sequence": 2 if target == "deleted" else 1,
    }]


def read_label_replay_support(
    state: SimpleNamespace, scenario: dict[str, Any],
) -> dict[str, Any]:
    group_id = scenario["first_rename"]["group_id"]
    input_id = scenario["label_input_scope"]["label_input_id"]
    with state.typedb.open_database(state.typedb.config.database_name(state.music.slug)) as db:
        with db.transaction("read") as tx:
            inputs = tx.execute(
                f'match $input isa activity_label_input, has activity_label_input_id "{input_id}"; '
                'fetch {"input_id": $input.activity_label_input_id, '
                '"state": $input.activity_label_input_state_json, '
                '"latest": $input.activity_latest_content_at, "expiry": $input.activity_expires_at};'
            )
            groups = tx.execute(
                'match $group isa activity_group, has activity_group_id $identity; '
                f'{{ $identity == "{group_id}"; }} or {{ $group has activity_label_input_id "{input_id}"; }}; '
                'sort $identity asc; fetch {"group_id": $identity, '
                '"input_ids": [$group.activity_label_input_id], "support": [$group.activity_label_support_json]};'
            )
            contributors = tx.execute(
                'match $contributor isa activity_contributor, has activity_contributor_id $identity, '
                f'has activity_user_id "{scenario["alice"].user_id}"; '
                'sort $identity asc; fetch {"contributor_id": $identity, '
                '"group_id": $contributor.activity_group_id, "content_sequence": $contributor.activity_content_sequence};'
            )
            stream, = tx.execute(
                f'match $stream isa activity_stream, has activity_kb_id "{state.music.kb_id}"; '
                'fetch {"capture_id": $stream.activity_capture_id, '
                '"capture_ordinal": $stream.activity_capture_ordinal, '
                '"content_sequence": $stream.activity_content_sequence, "revision": $stream.activity_revision};'
            )
    return {"inputs": inputs, "groups": groups, "contributors": contributors, "stream": stream}


@when(parsers.parse('the collaboration service freezes the current format-3 batch as "{reference}"'))
def freeze_label_input_batch(changes_state: dict[str, Any], reference: str) -> None:
    changes_state.setdefault("frozen_label_batches", {})[reference] = deepcopy(changes_state["last_payload"])


@when(parsers.parse('the collaboration service retries format-3 batch "{reference}" without changing current content or activity'))
def retry_immutable_label_input_batch(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    reference: str,
) -> None:
    state = real_backend_state
    before_graph = read_projection_snapshot(real_api_client, state)
    before_feed = read_changes(real_api_client, state, changes_state)
    before_support = read_label_replay_support(state, changes_state)
    response = real_api_client.post(
        f"/internal/knowledgebases/{state.music.slug}/delta", headers=service_headers(state),
        json=deepcopy(changes_state["frozen_label_batches"][reference]),
    )
    assert response.status_code == 200, response.text
    assert response.json()["checkpoint"] == before_graph["checkpoint"]
    assert response.json()["activity_revision"] == before_feed["revision"]
    assert read_projection_snapshot(real_api_client, state) == before_graph
    assert read_changes(real_api_client, state, changes_state) == before_feed
    assert read_label_replay_support(state, changes_state) == before_support


@when("the collaboration service projects a new cancellation tail after the accepted start prefix")
def project_overlapping_label_input_prefix_and_cancel(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
) -> None:
    project_label_input_cancel_inputs(
        real_backend_state, real_api_client, changes_state, changes_clock,
        prefix=changes_state["frozen_label_batches"]["start"]["inputs"],
    )


@then("only the new cancellation tail has advanced durable activity input ordering")
def read_deduplicated_label_input_prefix_and_cancel(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    support = read_label_replay_support(real_backend_state, changes_state)
    assert support["inputs"] == []
    assert support["groups"] == []
    assert support["contributors"] == []
    assert support["stream"]["capture_id"] == changes_state["label_capture_id"]
    assert support["stream"]["capture_ordinal"] == 4
    assert support["stream"]["content_sequence"] == 2
    feed = read_changes(real_api_client, real_backend_state, changes_state)
    assert support["stream"]["revision"] == feed["revision"]
    assert all(entry["group_id"] != changes_state["first_rename"]["group_id"] for entry in feed["items"])


@when(parsers.parse('the collaboration service attempts a graph and wiki batch with an invalid "{binding}" input binding'))
def attempt_atomic_batch_with_invalid_input_binding(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    binding: str,
) -> None:
    state = real_backend_state
    miles = "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
    nina = "8e7b41f6-20e6-4053-8655-f9fe96b21270"
    arrow = "80e452c0-c85d-4df8-b71c-468d56021270"
    changes_state["invalid_input_before"] = {
        "graph": read_projection_snapshot(real_api_client, state),
        "feed": read_changes(real_api_client, state, changes_state),
        "support": read_label_replay_support(state, changes_state),
    }
    common = {**changes_state["label_input_common"], "occurred_at": changes_clock.now().isoformat()}
    bad_common = dict(common)
    bad_scope = dict(changes_state["label_input_scope"])
    changed_concept = {"concept_uuid": miles, "position_x": 37, "position_y": 25}
    changed_arrows = []
    target_id, object_kind, property_name = miles, "concept", "label"
    before, after, historical_label = "Miles Dewey Davis", "Miles Davis", "Miles Dewey Davis"
    if binding == "contributor":
        bob = changes_state["bob"]
        bad_common["actor"] = {
            "user_id": bob.user_id, "name": bob.name,
            "avatar": {"initials": "Al", "color": "#14B8A6"},
        }
    elif binding == "field":
        target_id, object_kind, property_name = arrow, "arrow", "label_backward"
        before, after, historical_label = "plays alongside", "must not persist", "performs with"
        bad_scope.update(object_id=arrow, object_kind="arrow", property="label_backward")
        changed_arrows = [{"arrow_uuid": arrow, "label_backward": after}]
    else:
        assert binding == "generation"
        bad_scope["room_generation"] = str(uuid4())
    if binding != "field":
        changed_concept["label"] = after
    ordinal = changes_state["label_capture_ordinal"] + 1
    restoration_id = str(uuid4())
    wiki_after = "A wiki write that must roll back."
    payload = batch(changes_state["checkpoint"], f"changes-invalid-input-binding-{uuid4()}")
    payload.update(
        format_version=3, concepts=[changed_concept], arrows=changed_arrows,
        wikis=[{"concept_uuid": nina, "wiki_content": wiki_after}],
        inputs=[{
            **common, "kind": "action", "capture_ordinal": ordinal,
            "action_id": str(uuid4()), "command_id": str(uuid4()), "command_kind": "move",
            "target_ids": [miles], "changes": [{
                "object_id": miles, "object_kind": "concept", "label": "Miles Dewey Davis",
                "property": "position", "before": {"x": 12, "y": 34}, "after": {"x": 37, "y": 25},
            }],
        }, {
            **common, "kind": "action", "capture_ordinal": ordinal + 1,
            "action_id": str(uuid4()), "command_id": str(uuid4()), "command_kind": "wiki-edit",
            "target_ids": [nina], "changes": [{
                "object_id": nina, "object_kind": "wiki", "label": "Nina Simone", "property": "content",
                "before": {"sha256": sha256(b"A jazz pianist and singer.").hexdigest()},
                "after": {"sha256": sha256(wiki_after.encode()).hexdigest()},
            }],
        }, {
            **bad_common, "kind": "action", "capture_ordinal": ordinal + 2,
            "action_id": restoration_id, "command_id": str(uuid4()), "command_kind": "set-field",
            "target_ids": [target_id], "label_input_id": bad_scope["label_input_id"], "changes": [{
                "object_id": target_id, "object_kind": object_kind, "label": historical_label,
                "property": property_name, "before": before, "after": after,
            }],
        }, {
            **bad_common, **bad_scope, "kind": "label-input-cancel", "capture_ordinal": ordinal + 3,
            "restoration": {"result": "applied", "action_id": restoration_id, "value": after},
        }],
    )
    changes_state["invalid_input_response"] = real_api_client.post(
        f"/internal/knowledgebases/{state.music.slug}/delta", headers=service_headers(state), json=payload,
    )


@then("the authoritative input rejection returns 422 and preserves the complete pre-batch state")
def read_atomic_rejection_of_invalid_input_binding(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    response = changes_state["invalid_input_response"]
    assert response.status_code == 422, response.text
    # Request-shape errors have a list detail; this must reach authoritative
    # persisted-scope validation inside the graph write transaction instead.
    assert isinstance(response.json()["detail"], str), response.text
    before = changes_state["invalid_input_before"]
    assert read_projection_snapshot(real_api_client, real_backend_state) == before["graph"]
    assert read_changes(real_api_client, real_backend_state, changes_state) == before["feed"]
    assert read_label_replay_support(real_backend_state, changes_state) == before["support"]


@when("Alice saves an unrelated movement while the label inputs stay open")
def move_while_label_inputs_age(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
) -> None:
    ordinal = changes_state["label_capture_ordinal"] + 1
    identity = "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
    payload = batch(changes_state["checkpoint"], f"changes-unrelated-input-movement-{uuid4()}")
    payload.update(
        format_version=3, concepts=[{"concept_uuid": identity, "position_x": 22, "position_y": 34}],
        inputs=[{
            **changes_state["label_input_common"], "kind": "action", "capture_ordinal": ordinal,
            "occurred_at": changes_clock.now().isoformat(),
            "action_id": str(uuid4()), "command_id": str(uuid4()), "command_kind": "move",
            "target_ids": [identity], "changes": [{
                "object_id": identity, "object_kind": "concept", "label": "Miles Davis Quartet",
                "property": "position", "before": {"x": 12, "y": 34}, "after": {"x": 22, "y": 34},
            }],
        }],
    )
    response = real_api_client.post(
        f"/internal/knowledgebases/{real_backend_state.music.slug}/delta",
        headers=service_headers(real_backend_state), json=payload,
    )
    assert response.status_code == 200, response.text
    changes_state.update(checkpoint=response.json()["checkpoint"], label_capture_ordinal=ordinal)


def retained_label_group_during_input_expiry(
    client: TestClient, state: SimpleNamespace, scenario: dict[str, Any],
) -> dict[str, Any]:
    feed = read_changes(client, state, scenario)
    identity = scenario["first_rename"]["group_id"]
    retained, = [entry for entry in feed["items"] if entry["group_id"] == identity]
    assert_concept_rename(retained, state, scenario, before="Miles Davis", after="Miles Davis Quartet")
    assert_rename_contribution_markers(
        retained, first_at=datetime(2026, 11, 8, 12, tzinfo=timezone.utc),
        latest_at=datetime(2026, 11, 8, 12, 0, 11, tzinfo=timezone.utc), sequence=3,
    )
    assert datetime.fromisoformat(retained["expires_at"].replace("Z", "+00:00")) == datetime(2027, 2, 6, 12, 0, 11, tzinfo=timezone.utc)
    assert retained["status"] == "completed"
    return retained


@when("the authorized reader checks the older input's own ninety-day deadline")
def read_own_label_input_retention_deadline(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    state = real_backend_state
    retained = retained_label_group_during_input_expiry(real_api_client, state, changes_state)
    old_id = changes_state["named_label_inputs"]["old"]["scope"]["label_input_id"]
    with state.typedb.open_database(state.typedb.config.database_name(state.music.slug)) as db:
        with db.transaction("read") as tx:
            inputs = tx.execute(
                f'match $input isa activity_label_input, has activity_label_input_id "{old_id}", '
                'has activity_latest_content_at 2026-11-08T12:00:10, '
                'has activity_expires_at 2027-02-06T12:00:10; '
                'fetch {"input_id": $input.activity_label_input_id};'
            )
    assert inputs == [{"input_id": old_id}]
    changes_state["retention_label_group"] = retained
    movement, = [entry for entry in read_changes(real_api_client, state, changes_state)["items"] if entry["category"] == "movement"]
    assert_horizontal_movement(
        movement, state, changes_state, before_x=12, after_x=22, dx=10, label="Miles Davis Quartet",
    )
    changes_state["retention_movement"] = movement


@when("the backend sweeps expired input support in the inactive knowledgebase with batches of one")
def sweep_expired_label_input_support(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    before = read_projection_snapshot(real_api_client, real_backend_state)
    checkpoint = before["checkpoint"]

    def drain_current_prefix(request: urllib.request.Request, **_kwargs: Any) -> BytesIO:
        assert request.full_url.endswith(f"/retention-barrier/kb-{real_backend_state.music.slug}"), request.full_url
        assert request.get_header("Authorization") == f"Bearer {real_backend_state.settings.hocuspocus_service_token}"
        return BytesIO(json.dumps({
            "status": "ok", "kb_id": checkpoint["kb_id"], "data_epoch": checkpoint["data_epoch"],
            "accepted_sequence": checkpoint["applied_sequence"], "cutoff": changes_clock.now().isoformat(),
        }).encode())

    with monkeypatch.context() as patch:
        patch.setattr(urllib.request, "urlopen", drain_current_prefix)
        result = changes.sweep_expired(
            knowledgebases=real_backend_state.knowledgebases, typedb=real_backend_state.typedb,
            clock=changes_clock.now, batch_size=1,
        )
    assert result["failures"] == [], result
    assert result["removed_label_inputs"] == 1
    assert read_projection_snapshot(real_api_client, real_backend_state) == before


def assert_older_input_support_removed(state: SimpleNamespace, scenario: dict[str, Any]) -> None:
    old_id = scenario["named_label_inputs"]["old"]["scope"]["label_input_id"]
    group_id = scenario["first_rename"]["group_id"]
    with state.typedb.open_database(state.typedb.config.database_name(state.music.slug)) as db:
        with db.transaction("read") as tx:
            inputs = tx.execute(
                f'match $input isa activity_label_input, has activity_label_input_id "{old_id}"; '
                'fetch {"input_id": $input.activity_label_input_id};'
            )
            associations = tx.execute(
                f'match $group isa activity_group, has activity_label_input_id "{old_id}"; '
                'fetch {"group_id": $group.activity_group_id};'
            )
            support = tx.execute(
                f'match $group isa activity_group, has activity_group_id "{group_id}", '
                'has activity_label_support_json $support; fetch {"support": $support};'
            )
    assert inputs == [], inputs
    assert associations == [], associations
    assert support == [], support


@then("the older input support is physically expired while its retained rename survives")
def read_label_input_expired_before_group(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    assert_older_input_support_removed(real_backend_state, changes_state)
    retained = retained_label_group_during_input_expiry(real_api_client, real_backend_state, changes_state)
    before = changes_state["retention_label_group"]
    assert {key: value for key, value in retained.items() if key != "revision"} == {
        key: value for key, value in before.items() if key != "revision"
    }
    assert retained["revision"] >= before["revision"]


@when(parsers.parse('Alice returns to label input "{reference}" without editing'))
def return_to_named_label_input_without_edit(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    reference: str,
) -> None:
    saved = changes_state["named_label_inputs"][reference]
    graph = read_projection_snapshot(real_api_client, real_backend_state)
    concept, = [item for item in graph["concepts"] if item["concept_uuid"] == saved["scope"]["object_id"]]
    changes_state.update(
        label_input_scope=saved["scope"], label_input_common=saved["common"],
        label_input_before=saved["before"], label_input_after=concept["label"], label_current_value=concept["label"],
    )


@then("the late Escape is fresh attributed content without resurrecting expired input support")
def read_fresh_restoration_after_input_expiry(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    state = real_backend_state
    retained = retained_label_group_during_input_expiry(real_api_client, state, changes_state)
    feed = read_changes(real_api_client, state, changes_state)
    fresh, older = [
        entry for entry in feed["items"]
        if entry["category"] == "rename" and any(
            target["object_id"] == "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270" for target in entry["targets"]
        )
    ]
    assert older == retained
    assert fresh["group_id"] != retained["group_id"]
    assert_concept_rename(fresh, state, changes_state, before="Miles Davis Quartet", after="Miles Davis")
    restored_at = datetime(2027, 2, 6, 12, 0, 10, 500000, tzinfo=timezone.utc)
    assert_rename_contribution_markers(fresh, first_at=restored_at, latest_at=restored_at, sequence=5)
    assert fresh["status"] == "active"
    assert datetime.fromisoformat(fresh["expires_at"].replace("Z", "+00:00")) == datetime(2027, 5, 7, 12, 0, 10, 500000, tzinfo=timezone.utc)
    movement, = [entry for entry in feed["items"] if entry["group_id"] == changes_state["retention_movement"]["group_id"]]
    assert {key: value for key, value in movement.items() if key != "revision"} == {
        key: value for key, value in changes_state["retention_movement"].items() if key != "revision"
    }
    assert_older_input_support_removed(state, changes_state)
    known = real_api_client.get(
        f"/knowledgebases/{state.music.slug}/changes/entries", headers=changes_state["reader_headers"],
        params=[("group_ids", retained["group_id"]), ("group_ids", fresh["group_id"])],
    )
    assert known.status_code == 200, known.text
    assert known.json()["missing_ids"] == []
    assert {item["group_id"]: item for item in known.json()["items"]} == {
        retained["group_id"]: retained, fresh["group_id"]: fresh,
    }


@when("the backend sweeps support while the capture source is unchanged")
def sweep_same_capture_source_without_finalizing_input(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
) -> None:
    state = real_backend_state
    before_graph = read_projection_snapshot(real_api_client, state)
    before_feed = read_changes(real_api_client, state, changes_state)
    before_support = read_label_replay_support(state, changes_state)
    original, = before_support["inputs"]
    assert original["input_id"] == changes_state["label_input_scope"]["label_input_id"]
    result = changes.sweep_expired(
        knowledgebases=state.knowledgebases, typedb=state.typedb, clock=changes_clock.now, batch_size=1,
    )
    assert result["failures"] == [], result
    assert result["removed_label_inputs"] == 0
    assert read_projection_snapshot(real_api_client, state) == before_graph
    assert read_changes(real_api_client, state, changes_state) == before_feed
    assert read_label_replay_support(state, changes_state) == before_support


@when("the authorized reader records the accepted old-source label tail")
def record_accepted_old_source_label_tail(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    state = real_backend_state
    feed = read_changes(real_api_client, state, changes_state)
    tail, = [entry for entry in feed["items"] if entry["group_id"] == changes_state["first_rename"]["group_id"]]
    assert_concept_rename(tail, state, changes_state, before="Miles Davis", after="Miles Dewey Davis III")
    assert_rename_contribution_markers(
        tail, first_at=datetime(2026, 11, 8, 12, tzinfo=timezone.utc),
        latest_at=datetime(2026, 11, 8, 12, 0, 2, tzinfo=timezone.utc), sequence=2,
    )
    support = read_label_replay_support(state, changes_state)
    old_input, = support["inputs"]
    assert old_input["input_id"] == changes_state["label_input_scope"]["label_input_id"]
    assert support["stream"]["capture_id"] == changes_state["label_capture_id"]
    assert support["stream"]["capture_ordinal"] == 3
    assert support["stream"]["content_sequence"] == 2
    graph = read_projection_snapshot(real_api_client, state)
    assert graph["checkpoint"] == changes_state["checkpoint"]
    concept, = [item for item in graph["concepts"] if item["concept_uuid"] == changes_state["label_input_scope"]["object_id"]]
    assert concept["label"] == "Miles Dewey Davis III"
    assert concept["wiki_content"] == "A jazz trumpeter."
    changes_state["accepted_old_source_tail"] = tail


@when("a replacement capture source begins at ordinal one with a saved movement")
def begin_replacement_capture_source(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
) -> None:
    capture_id = str(uuid4())
    identity = "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
    payload = batch(changes_state["checkpoint"], f"changes-replacement-source-{uuid4()}")
    payload.update(
        format_version=3, concepts=[{"concept_uuid": identity, "position_x": 22, "position_y": 34}],
        inputs=[{
            **changes_state["label_input_common"], "kind": "action", "capture_id": capture_id,
            "capture_ordinal": 1, "occurred_at": changes_clock.now().isoformat(),
            "action_id": str(uuid4()), "command_id": str(uuid4()), "command_kind": "move",
            "target_ids": [identity], "changes": [{
                "object_id": identity, "object_kind": "concept", "label": "Miles Dewey Davis III",
                "property": "position", "before": {"x": 12, "y": 34}, "after": {"x": 22, "y": 34},
            }],
        }],
    )
    response = real_api_client.post(
        f"/internal/knowledgebases/{real_backend_state.music.slug}/delta",
        headers=service_headers(real_backend_state), json=payload,
    )
    assert response.status_code == 200, response.text
    changes_state.update(
        previous_checkpoint=changes_state["checkpoint"], projection=response, last_payload=payload,
        checkpoint=response.json()["checkpoint"], replacement_capture_id=capture_id,
    )


@when("the backend sweeps superseded input support in bounded inactive-knowledgebase batches")
def sweep_superseded_capture_source_support(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
) -> None:
    before = read_projection_snapshot(real_api_client, real_backend_state)
    result = changes.sweep_expired(
        knowledgebases=real_backend_state.knowledgebases, typedb=real_backend_state.typedb,
        clock=changes_clock.now, batch_size=1,
    )
    assert result["failures"] == [], result
    assert read_projection_snapshot(real_api_client, real_backend_state) == before


@then("source finalization preserves the accepted label tail without new label content markers")
def read_finalized_old_capture_source(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    state = real_backend_state
    assert_older_input_support_removed(state, changes_state)
    feed = read_changes(real_api_client, state, changes_state)
    before = changes_state["accepted_old_source_tail"]
    retained, = [entry for entry in feed["items"] if entry["group_id"] == before["group_id"]]
    assert {key: value for key, value in retained.items() if key not in {"revision", "status"}} == {
        key: value for key, value in before.items() if key not in {"revision", "status"}
    }
    assert retained["status"] == "completed"
    movement, = [entry for entry in feed["items"] if entry["category"] == "movement"]
    assert_horizontal_movement(
        movement, state, changes_state, before_x=12, after_x=22, dx=10, label="Miles Dewey Davis III",
    )
    support = read_label_replay_support(state, changes_state)
    assert support["stream"]["capture_id"] == changes_state["replacement_capture_id"]
    assert support["stream"]["capture_ordinal"] == 1
    assert support["stream"]["content_sequence"] == 3


@when("the superseded source attempts its next restoration and cancellation")
def attempt_stale_source_restoration_and_cancel(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
) -> None:
    state = real_backend_state
    changes_state["stale_source_before"] = {
        "graph": read_projection_snapshot(real_api_client, state),
        "feed": read_changes(real_api_client, state, changes_state),
        "support": read_label_replay_support(state, changes_state),
    }
    common = {**changes_state["label_input_common"], "occurred_at": changes_clock.now().isoformat()}
    scope = changes_state["label_input_scope"]
    restoration_id = str(uuid4())
    ordinal = changes_state["label_capture_ordinal"] + 1
    payload = batch(changes_state["checkpoint"], f"changes-obsolete-source-cancel-{uuid4()}")
    payload.update(
        format_version=3, concepts=[{"concept_uuid": scope["object_id"], "label": "Miles Davis"}],
        inputs=[{
            **common, "kind": "action", "capture_ordinal": ordinal,
            "action_id": restoration_id, "command_id": str(uuid4()), "command_kind": "set-field",
            "target_ids": [scope["object_id"]], "label_input_id": scope["label_input_id"], "changes": [{
                "object_id": scope["object_id"], "object_kind": "concept", "label": "Miles Dewey Davis III",
                "property": "label", "before": "Miles Dewey Davis III", "after": "Miles Davis",
            }],
        }, {
            **common, **scope, "kind": "label-input-cancel", "capture_ordinal": ordinal + 1,
            "restoration": {"result": "applied", "action_id": restoration_id, "value": "Miles Davis"},
        }],
    )
    changes_state["stale_source_response"] = real_api_client.post(
        f"/internal/knowledgebases/{state.music.slug}/delta", headers=service_headers(state), json=payload,
    )


@then("the obsolete-source write is atomically rejected without changing retained activity or current content")
def read_rejected_stale_capture_source(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    response = changes_state["stale_source_response"]
    assert response.status_code == 422, response.text
    assert isinstance(response.json()["detail"], str), response.text
    before = changes_state["stale_source_before"]
    assert read_projection_snapshot(real_api_client, real_backend_state) == before["graph"]
    assert read_changes(real_api_client, real_backend_state, changes_state) == before["feed"]
    assert read_label_replay_support(real_backend_state, changes_state) == before["support"]


@then(parsers.parse('the authorized reader sees "{grouping}" with exact concept rename values and contribution markers'))
def read_grouped_concept_renames(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    grouping: str,
) -> None:
    items = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    first = changes_state["first_rename"]
    start = datetime(2026, 11, 8, 12, tzinfo=timezone.utc)
    if grouping == "one continuing group":
        latest, = items
        assert latest["group_id"] == first["group_id"]
        assert latest["revision"] > first["revision"]
        assert_concept_rename(
            latest, real_backend_state, changes_state,
            before="Miles Davis", after="Miles Dewey Davis III",
        )
        assert_rename_contribution_markers(
            latest, first_at=start, latest_at=changes_clock.now(), sequence=2,
        )
    else:
        assert grouping == "two separate groups"
        latest, earlier = items
        assert earlier["group_id"] == first["group_id"]
        assert latest["group_id"] != first["group_id"]
        assert_concept_rename(
            earlier, real_backend_state, changes_state,
            before="Miles Davis", after="Miles Dewey Davis",
        )
        assert_rename_contribution_markers(earlier, first_at=start, latest_at=start, sequence=1)
        assert_concept_rename(
            latest, real_backend_state, changes_state,
            before="Miles Dewey Davis", after="Miles Dewey Davis III",
        )
        assert_rename_contribution_markers(
            latest, first_at=changes_clock.now(), latest_at=changes_clock.now(), sequence=2,
        )


@then("the authorized reader sees the original concept rename absent from the feed and known-ID refresh")
def concept_rename_disappears_at_original_value(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    first = changes_state["first_rename"]
    feed = read_changes(real_api_client, real_backend_state, changes_state)
    assert [
        entry for entry in feed["items"]
        if entry["category"] == "rename" and any(
            target["object_id"] == "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
            for target in entry["targets"]
        )
    ] == []
    assert feed["revision"] > first["revision"]
    known = real_api_client.get(
        f"/knowledgebases/{real_backend_state.music.slug}/changes/entries",
        headers=changes_state["reader_headers"], params=[("group_ids", first["group_id"])],
    )
    assert known.status_code == 200, known.text
    assert known.json()["kb_id"] == real_backend_state.music.kb_id
    assert known.json()["items"] == []
    assert known.json()["missing_ids"] == [first["group_id"]]
    assert known.json()["revision"] == feed["revision"]
    changes_state["suppressed_rename_revision"] = feed["revision"]


@then("the authorized reader sees the original concept rename group revived with exact values and contribution markers")
def original_concept_rename_group_revives(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    feed = read_changes(real_api_client, real_backend_state, changes_state)
    revived, = [entry for entry in feed["items"] if entry["category"] == "rename"]
    identity = changes_state["first_rename"]["group_id"]
    assert revived["group_id"] == identity
    assert feed["items"][0]["group_id"] == identity
    assert revived["revision"] > changes_state["suppressed_rename_revision"]
    assert revived["status"] == "active"
    assert_concept_rename(
        revived, real_backend_state, changes_state,
        before="Miles Davis", after="Miles Dewey Davis III",
    )
    assert_rename_contribution_markers(
        revived, first_at=datetime(2026, 11, 8, 12, tzinfo=timezone.utc),
        latest_at=datetime(2026, 11, 8, 12, 0, 10, tzinfo=timezone.utc), sequence=3,
    )
    known = real_api_client.get(
        f"/knowledgebases/{real_backend_state.music.slug}/changes/entries",
        headers=changes_state["reader_headers"], params=[("group_ids", identity)],
    )
    assert known.status_code == 200, known.text
    assert known.json()["kb_id"] == real_backend_state.music.kb_id
    assert known.json()["items"] == [revived]
    assert known.json()["missing_ids"] == []


@when(parsers.parse('Bob saves an intervening "{edit}" before Alice resumes the concept rename'))
def bob_intervenes_in_concept_rename(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    edit: str,
) -> None:
    if edit == "same label":
        project_saved_non_movement_edit(
            real_backend_state, real_api_client, changes_state, changes_clock,
            edit="concept label", label="Miles D. Davis", actor="bob",
        )
    else:
        assert edit == "unrelated position"
        project_movement(
            real_backend_state, real_api_client, changes_state, changes_clock,
            actor=changes_state["bob"], concept_id=changes_state["concept_id"], x=22, y=34,
        )


@when("the authorized reader records Bob's intervening contribution identity")
def remember_bob_intervening_contribution(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    latest = read_changes(real_api_client, real_backend_state, changes_state)["items"][0]
    contributor, = latest["contributors"]
    assert contributor["user_id"] == changes_state["bob"].user_id
    changes_state["bob_contribution"] = latest


@then(parsers.parse('the authorized reader sees exact author-specific rename boundaries after Bob\'s "{edit}"'))
def read_concept_rename_contributor_boundaries(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    edit: str,
) -> None:
    items = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    first = changes_state["first_rename"]
    recorded_bob = changes_state["bob_contribution"]
    start = datetime(2026, 11, 8, 12, tzinfo=timezone.utc)
    bob_at = datetime(2026, 11, 8, 12, 0, 1, tzinfo=timezone.utc)
    latest_at = datetime(2026, 11, 8, 12, 0, 2, tzinfo=timezone.utc)
    assert recorded_bob["group_id"] != first["group_id"]
    if edit == "same label":
        latest, bob, earlier = items
        assert earlier["group_id"] == first["group_id"]
        assert latest["group_id"] not in {first["group_id"], recorded_bob["group_id"]}
        assert earlier["status"] == "completed"
        assert bob["status"] == "completed"
        assert_concept_rename(
            earlier, real_backend_state, changes_state,
            before="Miles Davis", after="Miles Dewey Davis",
        )
        assert_rename_contribution_markers(earlier, first_at=start, latest_at=start, sequence=1)
        assert_concept_rename(
            bob, real_backend_state, changes_state,
            before="Miles Dewey Davis", after="Miles D. Davis", actor="bob",
        )
        assert_concept_rename(
            latest, real_backend_state, changes_state,
            before="Miles D. Davis", after="Miles Dewey Davis III",
        )
        assert_rename_contribution_markers(latest, first_at=latest_at, latest_at=latest_at, sequence=3)
    else:
        assert edit == "unrelated position"
        latest, bob = items
        assert latest["group_id"] == first["group_id"]
        assert latest["revision"] > first["revision"]
        assert_concept_rename(
            latest, real_backend_state, changes_state,
            before="Miles Davis", after="Miles Dewey Davis III",
        )
        assert_rename_contribution_markers(latest, first_at=start, latest_at=latest_at, sequence=3)
        assert_horizontal_movement(
            bob, real_backend_state, changes_state, actor="bob",
            before_x=12, after_x=22, dx=10, label="Miles Dewey Davis",
        )
        assert bob["status"] == "active"
    assert bob["group_id"] == recorded_bob["group_id"]
    assert_rename_contribution_markers(bob, first_at=bob_at, latest_at=bob_at, sequence=2)


@when(parsers.parse('Alice saves an intervening "{edit}" before resuming the concept rename'))
def alice_saves_between_concept_renames(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    edit: str,
) -> None:
    if edit == "movement":
        project_movement(
            real_backend_state, real_api_client, changes_state, changes_clock,
            actor=changes_state["alice"], concept_id=changes_state["concept_id"], x=22, y=34,
        )
    elif edit == "wiki content":
        project_saved_non_movement_edit(
            real_backend_state, real_api_client, changes_state, changes_clock, edit="wiki content",
        )
    else:
        assert edit == "other concept label"
        project_saved_non_movement_edit(
            real_backend_state, real_api_client, changes_state, changes_clock,
            edit="concept label", label="Nina Simone Ross",
            concept_id="8e7b41f6-20e6-4053-8655-f9fe96b21270",
        )


@then(parsers.parse('the authorized reader sees two exact Miles rename groups and Nina named "{other_label}"'))
def read_concept_renames_around_own_saved_work(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    other_label: str,
) -> None:
    feed = read_changes(real_api_client, real_backend_state, changes_state)
    latest, earlier = [
        entry for entry in feed["items"]
        if entry["category"] == "rename" and any(
            target["object_id"] == "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
            for target in entry["targets"]
        )
    ]
    first = changes_state["first_rename"]
    assert earlier["group_id"] == first["group_id"]
    assert latest["group_id"] != first["group_id"]
    assert earlier["revision"] > first["revision"]
    assert earlier["status"] == "completed"
    assert latest["status"] == "active"
    assert_concept_rename(
        earlier, real_backend_state, changes_state, before="Miles Davis", after="Miles Dewey Davis",
    )
    assert_concept_rename(
        latest, real_backend_state, changes_state,
        before="Miles Dewey Davis", after="Miles Dewey Davis III",
    )
    start = datetime(2026, 11, 8, 12, tzinfo=timezone.utc)
    final = datetime(2026, 11, 8, 12, 0, 2, tzinfo=timezone.utc)
    assert_rename_contribution_markers(earlier, first_at=start, latest_at=start, sequence=1)
    assert_rename_contribution_markers(latest, first_at=final, latest_at=final, sequence=3)
    graph = real_api_client.get(
        f"/knowledgebases/{real_backend_state.music.slug}/graph", headers=changes_state["reader_headers"],
    )
    assert graph.status_code == 200, graph.text
    other, = [
        concept for concept in graph.json()["concepts"]
        if concept["concept_uuid"] == "8e7b41f6-20e6-4053-8655-f9fe96b21270"
    ]
    assert other["label"] == other_label
    assert other["type_name"] == "musician"
    assert other["birth_year"] == 1933
    assert (other["position_x"], other["position_y"]) == (100, 34)
    assert other["wiki_content"] == "A jazz pianist and singer."


def assert_horizontal_movement(
    entry: dict[str, Any], state: SimpleNamespace, scenario: dict[str, Any],
    *, before_x: float, after_x: float, dx: float, actor: str = "alice",
    concept_id: str = "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270", label: str = "Miles Davis",
) -> None:
    assert entry["kb_id"] == state.music.kb_id
    assert entry["category"] == "movement"
    assert entry["command_kind"] == "move"
    assert entry["targets"] == [{
        "object_id": concept_id,
        "object_kind": "concept",
        "label": label,
    }]
    contributor, = entry["contributors"]
    assert contributor["user_id"] == scenario[actor].user_id
    assert contributor["name"] == "Alice Vermeer"
    assert contributor["avatar"] == {"initials": "Al", "color": "#14B8A6"}
    assert entry["details"]["changes"] == [{
        "object_id": concept_id,
        "object_kind": "concept",
        "label": label,
        "property": "position",
        "before": {"x": before_x, "y": 34},
        "after": {"x": after_x, "y": 34},
        "displacement": {"x": dx, "y": 0},
    }]


@when("the authorized reader records the first movement group's identity")
def remember_first_movement(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    projection = changes_state["projection"]
    assert projection.status_code == 200, projection.text
    checkpoint = projection.json()["checkpoint"]
    first, = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    assert_horizontal_movement(
        first, real_backend_state, changes_state, before_x=12, after_x=22, dx=10,
    )
    assert first["group_id"]
    assert first["content_sequence"] == 1
    changes_state.update(first_group=first, checkpoint=checkpoint, before={"x": 22, "y": 34})


@when(parsers.parse("the Changes clock advances by {seconds:g} seconds"))
def advance_changes_clock(changes_clock: ChangesClock, seconds: float) -> None:
    changes_clock.instant += timedelta(seconds=seconds)


@then(parsers.parse('the authorized reader sees "{grouping}" with exact movement values'))
def read_grouped_movements(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    grouping: str,
) -> None:
    projection = changes_state["projection"]
    assert projection.status_code == 200, projection.text
    assert projection.json()["checkpoint"]["applied_sequence"] == 3
    assert projection.json()["checkpoint"]["applied_batch_id"] == "changes-movement-2"
    items = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    first = changes_state["first_group"]
    start = datetime(2026, 11, 8, 12, tzinfo=timezone.utc)
    if grouping == "one continuing group":
        assert len(items) == 1, items
        latest, = items
        assert latest["group_id"] == first["group_id"]
        assert_horizontal_movement(
            latest, real_backend_state, changes_state, before_x=12, after_x=37, dx=25,
        )
        assert datetime.fromisoformat(latest["first_content_at"].replace("Z", "+00:00")) == start
        assert latest["revision"] > first["revision"]
    else:
        assert grouping == "two separate groups"
        assert len(items) == 2, items
        latest, earlier = items
        assert latest["group_id"] != first["group_id"]
        assert earlier["group_id"] == first["group_id"]
        assert_horizontal_movement(
            latest, real_backend_state, changes_state, before_x=22, after_x=37, dx=15,
        )
        assert_horizontal_movement(
            earlier, real_backend_state, changes_state, before_x=12, after_x=22, dx=10,
        )
        assert earlier["content_sequence"] == 1
        assert datetime.fromisoformat(earlier["first_content_at"].replace("Z", "+00:00")) == start
        assert datetime.fromisoformat(earlier["latest_content_at"].replace("Z", "+00:00")) == start
        assert datetime.fromisoformat(latest["first_content_at"].replace("Z", "+00:00")) == changes_clock.now()
    assert latest["content_sequence"] == 2
    assert datetime.fromisoformat(latest["latest_content_at"].replace("Z", "+00:00")) == changes_clock.now()


@given(parsers.parse('Bob is a different authorized account also named "{name}"'))
def same_named_contributor(
    real_backend_state: SimpleNamespace, changes_state: dict[str, Any], name: str,
) -> None:
    assert name == "Alice Vermeer"
    bob = real_backend_state.users.create_user("bob@example.com", "bob-password", name)
    real_backend_state.team_memberships.add_member(real_backend_state.team_a.team_id, bob.user_id)
    assert bob.user_id != changes_state["alice"].user_id
    changes_state["bob"] = bob


@when(parsers.parse('{actor} completes a movement of "{label}" to ({x:g}, {y:g})'))
def contributor_moves_concept(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    actor: str,
    label: str,
    x: float,
    y: float,
) -> None:
    concept_id, = [
        identity for identity, concept in changes_state["concepts"].items()
        if concept["label"] == label
    ]
    project_movement(
        real_backend_state, real_api_client, changes_state, changes_clock,
        actor=changes_state[actor.lower()], concept_id=concept_id, x=x, y=y,
    )


@when(parsers.parse('the authorized reader records the latest movement as "{reference}"'))
def remember_latest_movement(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    reference: str,
) -> None:
    latest = read_changes(real_api_client, real_backend_state, changes_state)["items"][0]
    assert latest["group_id"]
    assert latest["content_sequence"] == changes_state["action_ordinal"]
    changes_state[f"{reference}_movement"] = latest


@then(parsers.parse('the authorized reader sees "{outcome}" with exact actors and movement boundaries'))
def read_interrupted_movements(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    outcome: str,
) -> None:
    assert changes_state["projection"].json()["checkpoint"]["applied_sequence"] == 5
    items = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    first = changes_state["first_movement"]
    middle = changes_state["middle_movement"]
    assert first["group_id"] != middle["group_id"]
    start = datetime(2026, 11, 8, 12, tzinfo=timezone.utc)
    if outcome == "Alice continues around unrelated Bob":
        assert len(items) == 2, items
        latest, intervening = items
        assert latest["group_id"] == first["group_id"]
        assert intervening["group_id"] == middle["group_id"]
        assert [entry["content_sequence"] for entry in items] == [3, 2]
        assert [entry["status"] for entry in items] == ["active", "active"]
        assert_horizontal_movement(
            latest, real_backend_state, changes_state, before_x=12, after_x=37, dx=25,
        )
        assert_horizontal_movement(
            intervening, real_backend_state, changes_state, before_x=100, after_x=110, dx=10,
            actor="bob", concept_id="8e7b41f6-20e6-4053-8655-f9fe96b21270", label="Nina Simone",
        )
        assert datetime.fromisoformat(latest["first_content_at"].replace("Z", "+00:00")) == start
    else:
        assert len(items) == 3, items
        latest, intervening, earliest = items
        assert len({entry["group_id"] for entry in items}) == 3
        assert latest["group_id"] not in {first["group_id"], middle["group_id"]}
        assert intervening["group_id"] == middle["group_id"]
        assert earliest["group_id"] == first["group_id"]
        assert [entry["content_sequence"] for entry in items] == [3, 2, 1]
        assert [entry["status"] for entry in items] == ["active", "completed", "completed"]
        assert_horizontal_movement(
            earliest, real_backend_state, changes_state, before_x=12, after_x=22, dx=10,
        )
        if outcome == "three Alice groups":
            assert_horizontal_movement(
                latest, real_backend_state, changes_state, before_x=22, after_x=37, dx=15,
            )
            assert_horizontal_movement(
                intervening, real_backend_state, changes_state, before_x=100, after_x=110, dx=10,
                concept_id="8e7b41f6-20e6-4053-8655-f9fe96b21270", label="Nina Simone",
            )
        else:
            assert outcome == "three alternating-account groups"
            assert_horizontal_movement(
                latest, real_backend_state, changes_state, before_x=27, after_x=37, dx=10,
            )
            assert_horizontal_movement(
                intervening, real_backend_state, changes_state, before_x=22, after_x=27, dx=5,
                actor="bob",
            )
        assert datetime.fromisoformat(latest["first_content_at"].replace("Z", "+00:00")) == start + timedelta(seconds=2)
        assert datetime.fromisoformat(earliest["latest_content_at"].replace("Z", "+00:00")) == start
    assert datetime.fromisoformat(latest["latest_content_at"].replace("Z", "+00:00")) == start + timedelta(seconds=2)
    assert datetime.fromisoformat(intervening["latest_content_at"].replace("Z", "+00:00")) == start + timedelta(seconds=1)
    contributor, = latest["contributors"]
    assert contributor["last_content_sequence"] == 3


@when("the authorized reader sees the recorded movement disappear at its original position")
def movement_disappears_at_original_position(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    checkpoint = changes_state["projection"].json()["checkpoint"]
    assert checkpoint["applied_sequence"] == 3
    graph = real_api_client.get(
        f"/internal/knowledgebases/{real_backend_state.music.slug}/graph",
        headers=service_headers(real_backend_state),
    )
    assert graph.status_code == 200, graph.text
    assert graph.json()["checkpoint"] == checkpoint
    concept, = graph.json()["concepts"]
    assert concept["concept_uuid"] == "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
    assert (concept["position_x"], concept["position_y"]) == (12, 34)
    feed = read_changes(real_api_client, real_backend_state, changes_state)
    original_id = changes_state["first_group"]["group_id"]
    assert original_id not in {entry["group_id"] for entry in feed["items"]}
    assert feed["items"] == []
    assert feed["revision"] > changes_state["first_group"]["revision"]
    changes_state["suppressed_revision"] = feed["revision"]


@then("the authorized reader sees the original movement group revived with net displacement (5, 0)")
def original_movement_group_revived(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    assert changes_state["projection"].json()["checkpoint"]["applied_sequence"] == 4
    feed = read_changes(real_api_client, real_backend_state, changes_state)
    revived, = feed["items"]
    assert revived["group_id"] == changes_state["first_group"]["group_id"]
    assert_horizontal_movement(
        revived, real_backend_state, changes_state, before_x=12, after_x=17, dx=5,
    )
    assert revived["content_sequence"] == 3
    assert feed["revision"] > changes_state["suppressed_revision"]
    assert revived["revision"] == feed["revision"]
    assert datetime.fromisoformat(revived["first_content_at"].replace("Z", "+00:00")) == datetime(2026, 11, 8, 12, tzinfo=timezone.utc)
    assert datetime.fromisoformat(revived["latest_content_at"].replace("Z", "+00:00")) == datetime(2026, 11, 8, 12, 0, 10, tzinfo=timezone.utc)
    contributor, = revived["contributors"]
    assert contributor["last_content_sequence"] == 3
    assert datetime.fromisoformat(contributor["first_content_at"].replace("Z", "+00:00")) == datetime(2026, 11, 8, 12, tzinfo=timezone.utc)
    assert datetime.fromisoformat(contributor["latest_content_at"].replace("Z", "+00:00")) == datetime(2026, 11, 8, 12, 0, 10, tzinfo=timezone.utc)


@then("the suppressed movement's retained details are removed without losing saved content")
def suppressed_movement_details_retired(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    state = real_backend_state
    identity = changes_state["first_group"]["group_id"]
    database = state.typedb.config.database_name(state.music.slug)
    # Physical retirement is a storage contract: hidden feed rows alone cannot prove it.
    with state.typedb.open_database(database) as db:
        with db.transaction("read") as tx:
            groups = tx.execute(
                f'match $group isa activity_group, has activity_group_id "{identity}"; '
                'fetch {"group_id": $group.activity_group_id, "details": $group.activity_details_json};'
            )
            contributors = tx.execute(
                f'match $contributor isa activity_contributor, has activity_group_id "{identity}"; '
                'fetch {"contributor_id": $contributor.activity_contributor_id};'
            )
    assert groups == [], groups
    assert contributors == [], contributors
    graph = real_api_client.get(
        f"/internal/knowledgebases/{state.music.slug}/graph", headers=service_headers(state),
    )
    assert graph.status_code == 200, graph.text
    assert graph.json()["checkpoint"] == changes_state["checkpoint"]
    concept, = graph.json()["concepts"]
    assert concept["concept_uuid"] == "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
    assert concept["label"] == "Miles Dewey Davis"
    assert (concept["position_x"], concept["position_y"]) == (12, 34)
    wiki = real_api_client.get(
        f"/knowledgebases/{state.music.slug}/concepts/{concept['concept_uuid']}/wiki",
        headers=changes_state["reader_headers"],
    )
    assert wiki.status_code == 200, wiki.text
    assert wiki.json() == {"wiki_content": "A jazz trumpeter."}
    feed = read_changes(real_api_client, state, changes_state)
    assert identity not in {entry["group_id"] for entry in feed["items"]}
    assert [entry for entry in feed["items"] if entry["category"] == "movement"] == []
    assert feed["revision"] > changes_state["first_group"]["revision"]


@given(parsers.parse('the concept has saved wiki content "{content}"'))
def saved_wiki_content(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    content: str,
) -> None:
    payload = batch(changes_state["checkpoint"], f"changes-wiki-seed-{uuid4()}")
    payload["wikis"] = [{"concept_uuid": changes_state["concept_id"], "wiki_content": content}]
    response = real_api_client.post(
        f"/internal/knowledgebases/{real_backend_state.music.slug}/delta",
        headers=service_headers(real_backend_state), json=payload,
    )
    assert response.status_code == 200, response.text
    changes_state.update(checkpoint=response.json()["checkpoint"], wiki_content=content)


@when(parsers.parse('Alice saves a "{edit}" before moving again'))
@when(parsers.parse('the trusted collaboration service projects Alice Vermeer\'s saved "{edit}"'))
def save_non_movement_edit(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    edit: str,
) -> None:
    project_saved_non_movement_edit(
        real_backend_state, real_api_client, changes_state, changes_clock, edit=edit,
    )


@when(parsers.parse('the trusted collaboration service projects Alice Vermeer\'s concept label to "{label}"'))
def project_saved_concept_label(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    label: str,
) -> None:
    project_saved_non_movement_edit(
        real_backend_state, real_api_client, changes_state, changes_clock,
        edit="concept label", label=label,
    )


def project_saved_non_movement_edit(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    *, edit: str, label: str = "Miles Dewey Davis", actor: str = "alice",
    concept_id: str | None = None,
) -> None:
    concept_id = changes_state["concept_id"] if concept_id is None else concept_id
    concept = changes_state["concepts"][concept_id]
    contributor = changes_state[actor]
    ordinal = changes_state.get("action_ordinal", 0) + 1
    payload = batch(changes_state["checkpoint"], f"changes-boundary-{uuid4()}")
    change = {"object_id": concept_id, "label": concept["label"]}
    if edit == "concept label":
        command_kind = "set-field"
        payload["concepts"] = [{"concept_uuid": concept_id, "label": label}]
        change.update(
            object_kind="concept", property="label",
            before=concept["label"], after=label,
        )
    else:
        assert edit == "wiki content"
        command_kind = "wiki-edit"
        payload["wikis"] = [{"concept_uuid": concept_id, "wiki_content": "A jazz trumpeter and composer."}]
        change.update(
            object_kind="wiki", property="content",
            before={"sha256": sha256(changes_state["wiki_content"].encode()).hexdigest()},
            after={"sha256": sha256(b"A jazz trumpeter and composer.").hexdigest()},
        )
    payload.update(format_version=2, actions=[{
        "action_id": str(uuid4()),
        "capture_id": "ba52d81e-a3b8-4636-b066-edaa25f3d37b",
        "action_ordinal": ordinal,
        "command_id": str(uuid4()),
        "command_kind": command_kind,
        "target_ids": [concept_id],
        "actor": {
            "user_id": contributor.user_id, "name": contributor.name,
            "avatar": {"initials": "Al", "color": "#14B8A6"},
        },
        "occurred_at": changes_clock.now().isoformat(),
        "changes": [change],
    }])
    response = real_api_client.post(
        f"/internal/knowledgebases/{real_backend_state.music.slug}/delta",
        headers=service_headers(real_backend_state), json=payload,
    )
    assert response.status_code == 200, response.text
    changes_state.update(
        previous_checkpoint=changes_state["checkpoint"], projection=response, last_payload=payload,
        checkpoint=response.json()["checkpoint"], action_ordinal=ordinal,
    )
    if edit == "concept label":
        concept["label"] = label


@when(parsers.parse('the authorized reader confirms label "{label}" and wiki "{wiki}" while preserving the recorded movement'))
def read_saved_non_movement_edit(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    label: str,
    wiki: str,
) -> None:
    slug = real_backend_state.music.slug
    headers = changes_state["reader_headers"]
    graph = real_api_client.get(f"/knowledgebases/{slug}/graph", headers=headers)
    assert graph.status_code == 200, graph.text
    concept, = graph.json()["concepts"]
    assert concept["concept_uuid"] == "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
    assert concept["label"] == label
    assert (concept["position_x"], concept["position_y"]) == (22, 34)
    content = real_api_client.get(
        f"/knowledgebases/{slug}/concepts/2d6c7c1d-3fd4-4d65-87ec-c3cf11021270/wiki", headers=headers,
    )
    assert content.status_code == 200, content.text
    assert content.json() == {"wiki_content": wiki}
    feed = read_changes(real_api_client, real_backend_state, changes_state)
    retained, = [entry for entry in feed["items"] if entry["category"] == "movement"]
    assert retained["group_id"] == changes_state["first_movement"]["group_id"]
    assert_horizontal_movement(
        retained, real_backend_state, changes_state, before_x=12, after_x=22, dx=10,
    )


@then(parsers.parse('the authorized reader sees distinct movements around the saved edit with latest historical label "{label}"'))
def read_movements_around_saved_edit(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    label: str,
) -> None:
    feed = read_changes(real_api_client, real_backend_state, changes_state)
    items = [entry for entry in feed["items"] if entry["category"] == "movement"]
    assert len(items) == 2, items
    latest, earlier = items
    assert earlier["group_id"] == changes_state["first_movement"]["group_id"]
    assert latest["group_id"] != earlier["group_id"]
    assert [entry["content_sequence"] for entry in items] == [3, 1]
    assert_horizontal_movement(
        earlier, real_backend_state, changes_state, before_x=12, after_x=22, dx=10,
    )
    assert_horizontal_movement(
        latest, real_backend_state, changes_state, before_x=22, after_x=37, dx=15, label=label,
    )
    assert datetime.fromisoformat(earlier["latest_content_at"].replace("Z", "+00:00")) == datetime(2026, 11, 8, 12, tzinfo=timezone.utc)
    assert datetime.fromisoformat(latest["first_content_at"].replace("Z", "+00:00")) == datetime(2026, 11, 8, 12, 0, 2, tzinfo=timezone.utc)


@when("the authorized reader sees the retained movement without extending its lifetime")
def read_without_extending_retention(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    captured = changes_state["retained_movement"]
    assert captured["group_id"] == changes_state["first_movement"]["group_id"]
    first, = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    second, = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    for entry in (first, second):
        assert entry["group_id"] == captured["group_id"]
        assert_horizontal_movement(
            entry, real_backend_state, changes_state, before_x=12, after_x=37, dx=25,
        )
        assert entry["content_sequence"] == 2
        assert datetime.fromisoformat(entry["first_content_at"].replace("Z", "+00:00")) == datetime(2026, 11, 8, 12, tzinfo=timezone.utc)
        assert datetime.fromisoformat(entry["latest_content_at"].replace("Z", "+00:00")) == datetime(2026, 11, 8, 12, 0, 10, tzinfo=timezone.utc)
        assert datetime.fromisoformat(entry["expires_at"].replace("Z", "+00:00")) == datetime(2027, 2, 6, 12, 0, 10, tzinfo=timezone.utc)
        contributor, = entry["contributors"]
        assert contributor["last_content_sequence"] == 2
        assert contributor["first_content_at"] == captured["contributors"][0]["first_content_at"]
        assert contributor["latest_content_at"] == captured["contributors"][0]["latest_content_at"]


@when("the backend retention sweep runs without an open collaboration room")
def sweep_inactive_knowledgebases(
    real_backend_state: SimpleNamespace,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
) -> None:
    result = changes.sweep_expired(
        knowledgebases=real_backend_state.knowledgebases,
        typedb=real_backend_state.typedb,
        clock=changes_clock.now,
        batch_size=1,
    )
    assert result["removed_groups"] == 1
    assert result["removed_contributors"] == 1
    changes_state["retention_sweep"] = result


@then("the expired movement remains absent while current graph and wiki content stay intact")
def expired_movement_stays_physically_absent(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    feed = read_changes(real_api_client, real_backend_state, changes_state)
    expired_id = changes_state["retained_movement"]["group_id"]
    assert expired_id not in {entry["group_id"] for entry in feed["items"]}
    assert feed["items"] == []
    graph = real_api_client.get(
        f"/internal/knowledgebases/{real_backend_state.music.slug}/graph",
        headers=service_headers(real_backend_state),
    )
    assert graph.status_code == 200, graph.text
    assert graph.json()["checkpoint"] == changes_state["checkpoint"]
    concept, = graph.json()["concepts"]
    assert concept["concept_uuid"] == "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
    assert concept["label"] == "Miles Davis"
    assert (concept["position_x"], concept["position_y"]) == (37, 34)
    assert concept["wiki_content"] == "A jazz trumpeter."
    assert graph.json()["arrows"] == []


@given(parsers.parse('another authorized editor is named "{name}" with recorded initials "{initials}"'))
def emoji_named_editor(
    real_backend_state: SimpleNamespace,
    changes_state: dict[str, Any],
    name: str,
    initials: str,
) -> None:
    assert (name, initials) == ("😀 Alice", "😀")
    editor = real_backend_state.users.create_user("emoji@example.com", "emoji-password", name)
    real_backend_state.team_memberships.add_member(real_backend_state.team_a.team_id, editor.user_id)
    assert editor.user_id != changes_state["alice"].user_id
    changes_state["emoji_editor"] = editor
    changes_state["emoji_avatar"] = {"initials": initials, "color": "#14B8A6"}


@when(parsers.parse("the emoji-named editor completes a movement to ({x:g}, {y:g})"))
def emoji_editor_moves(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    x: float,
    y: float,
) -> None:
    project_movement(
        real_backend_state, real_api_client, changes_state, changes_clock,
        actor=changes_state["emoji_editor"], avatar=changes_state["emoji_avatar"],
        concept_id=changes_state["concept_id"], x=x, y=y,
    )


@then(parsers.parse('the authorized reader sees the saved movement by "{name}" with recorded initials "{initials}"'))
def read_emoji_editor_movement(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    name: str,
    initials: str,
) -> None:
    entry, = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    contributor, = entry["contributors"]
    assert contributor["user_id"] == changes_state["emoji_editor"].user_id
    assert contributor["user_id"] not in {changes_state["alice"].user_id, real_backend_state.member.user_id}
    assert contributor["name"] == name == "😀 Alice"
    assert contributor["avatar"] == {"initials": initials, "color": "#14B8A6"}
    assert initials == "😀"
    assert entry["category"] == "movement"
    assert entry["command_kind"] == "move"
    assert entry["targets"] == [{
        "object_id": "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270",
        "object_kind": "concept", "label": "Miles Davis",
    }]
    assert entry["details"]["changes"] == [{
        "object_id": "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270",
        "object_kind": "concept", "label": "Miles Davis", "property": "position",
        "before": {"x": 12, "y": 34}, "after": {"x": 37, "y": 25},
        "displacement": {"x": 25, "y": -9},
    }]
    assert entry["content_sequence"] == contributor["last_content_sequence"] == 1


@given("a musician pair with saved wikis and an arrow is ready for graph boundary edits")
def graph_boundary_baseline(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    artist = {
        "concept_uuid": "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270", "type_name": "musician",
        "label": "Miles Davis", "description": "Trumpeter.",
        "position_x": 12, "position_y": 34, "birth_year": 1970,
    }
    other = {
        "concept_uuid": "8e7b41f6-20e6-4053-8655-f9fe96b21270", "type_name": "musician",
        "label": "Nina Simone", "description": "Pianist and singer.",
        "position_x": 100, "position_y": 34, "birth_year": 1933,
    }
    arrow = {
        "arrow_uuid": "80e452c0-c85d-4df8-b71c-468d56021270", "type_name": "generic_arrow",
        "source_concept_uuid": artist["concept_uuid"], "target_concept_uuid": other["concept_uuid"],
        "label_forward": "performs with", "label_backward": "plays alongside",
        "description": "Shared performance.", "flipped_direction": False,
    }
    payload = batch(changes_state["checkpoint"], f"changes-graph-baseline-{uuid4()}")
    payload.update(concepts=[artist, other], arrows=[arrow], wikis=[
        {"concept_uuid": artist["concept_uuid"], "wiki_content": "A jazz trumpeter."},
        {"concept_uuid": other["concept_uuid"], "wiki_content": "A jazz pianist and singer."},
    ])
    response = real_api_client.post(
        f"/internal/knowledgebases/{real_backend_state.music.slug}/delta",
        headers=service_headers(real_backend_state), json=payload,
    )
    assert response.status_code == 200, response.text
    changes_state.update(
        checkpoint=response.json()["checkpoint"], concept_id=artist["concept_uuid"],
        concepts={
            artist["concept_uuid"]: {"label": "Miles Davis", "position": {"x": 12, "y": 34}},
            other["concept_uuid"]: {"label": "Nina Simone", "position": {"x": 100, "y": 34}},
        },
        boundary_other=other, boundary_arrow=arrow, wiki_content="A jazz trumpeter.",
    )


@when(parsers.parse('the trusted collaboration service projects Alice Vermeer\'s arrow field "{field}" from "{before}" to "{after}" alongside a concept move'))
def project_arrow_rename_with_independent_move(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    field: str,
    before: str,
    after: str,
) -> None:
    project_saved_arrow_label(
        real_backend_state, real_api_client, changes_state, changes_clock,
        field=field, before=before, after=after, include_move=True,
    )


@when(parsers.parse('the trusted collaboration service projects Alice Vermeer\'s arrow field "{field}" from "{before}" to "{after}"'))
def project_arrow_rename(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    field: str,
    before: str,
    after: str,
) -> None:
    project_saved_arrow_label(
        real_backend_state, real_api_client, changes_state, changes_clock,
        field=field, before=before, after=after,
    )


def project_saved_arrow_label(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    *, field: str, before: str, after: str, include_move: bool = False,
) -> None:
    arrow_id = "80e452c0-c85d-4df8-b71c-468d56021270"
    concept_id = "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
    arrow = changes_state["boundary_arrow"]
    assert arrow[field] == before
    alice = changes_state["alice"]
    ordinal = changes_state.get("action_ordinal", 0) + 1
    common = {
        "capture_id": "ba52d81e-a3b8-4636-b066-edaa25f3d37b",
        "actor": {
            "user_id": alice.user_id, "name": alice.name,
            "avatar": {"initials": "Al", "color": "#14B8A6"},
        },
        "occurred_at": changes_clock.now().isoformat(),
    }
    payload = batch(changes_state["checkpoint"], f"changes-arrow-rename-{uuid4()}")
    payload.update(format_version=2, arrows=[{"arrow_uuid": arrow_id, field: after}], actions=[])
    if include_move:
        payload["concepts"] = [{"concept_uuid": concept_id, "position_x": 37, "position_y": 25}]
        payload["actions"].append({
            **common,
            "action_id": str(uuid4()), "action_ordinal": ordinal, "command_id": str(uuid4()),
            "command_kind": "move", "target_ids": [concept_id],
            "changes": [{
                "object_id": concept_id, "object_kind": "concept", "label": "Miles Davis",
                "property": "position", "before": {"x": 12, "y": 34}, "after": {"x": 37, "y": 25},
            }],
        })
        ordinal += 1
    payload["actions"].append({
        **common,
        "action_id": str(uuid4()), "action_ordinal": ordinal, "command_id": str(uuid4()),
        "command_kind": "set-field", "target_ids": [arrow_id],
        "changes": [{
            "object_id": arrow_id, "object_kind": "arrow", "label": arrow["label_forward"],
            "property": field, "before": before, "after": after,
        }],
    })
    response = real_api_client.post(
        f"/internal/knowledgebases/{real_backend_state.music.slug}/delta",
        headers=service_headers(real_backend_state), json=payload,
    )
    assert response.status_code == 200, response.text
    changes_state.update(
        previous_checkpoint=changes_state["checkpoint"], projection=response, last_payload=payload,
        checkpoint=response.json()["checkpoint"], action_ordinal=ordinal,
    )
    arrow[field] = after


@then(parsers.parse('the saved arrow field "{field}" is "{after}" while "{other_field}" remains "{other_label}" with both endpoints and wikis preserved'))
def read_checkpointed_arrow_rename(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    field: str,
    after: str,
    other_field: str,
    other_label: str,
) -> None:
    graph = real_api_client.get(
        f"/internal/knowledgebases/{real_backend_state.music.slug}/graph",
        headers=service_headers(real_backend_state),
    )
    assert graph.status_code == 200, graph.text
    checkpoint = graph.json()["checkpoint"]
    previous = changes_state["previous_checkpoint"]
    assert checkpoint == changes_state["checkpoint"]
    assert checkpoint["kb_id"] == previous["kb_id"] == real_backend_state.music.kb_id
    assert checkpoint["data_epoch"] == previous["data_epoch"]
    assert checkpoint["applied_sequence"] == previous["applied_sequence"] + 1
    assert checkpoint["applied_batch_id"] == changes_state["last_payload"]["batch_id"]
    arrow, = graph.json()["arrows"]
    assert arrow["arrow_uuid"] == "80e452c0-c85d-4df8-b71c-468d56021270"
    assert arrow["type_name"] == "generic_arrow"
    assert arrow["source_concept_uuid"] == "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
    assert arrow["target_concept_uuid"] == "8e7b41f6-20e6-4053-8655-f9fe96b21270"
    assert arrow[field] == after
    assert arrow[other_field] == other_label
    assert arrow["description"] == "Shared performance."
    assert arrow["flipped_direction"] is False
    concepts = {concept["concept_uuid"]: concept for concept in graph.json()["concepts"]}
    assert set(concepts) == {
        "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270", "8e7b41f6-20e6-4053-8655-f9fe96b21270",
    }
    artist = concepts["2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"]
    assert artist["label"] == "Miles Davis"
    assert artist["type_name"] == "musician"
    assert artist["birth_year"] == 1970
    assert artist["description"] == "Trumpeter."
    assert (artist["position_x"], artist["position_y"]) == (37, 25)
    assert artist["wiki_content"] == "A jazz trumpeter."
    other = concepts["8e7b41f6-20e6-4053-8655-f9fe96b21270"]
    assert other["label"] == "Nina Simone"
    assert other["type_name"] == "musician"
    assert other["birth_year"] == 1933
    assert other["description"] == "Pianist and singer."
    assert (other["position_x"], other["position_y"]) == (100, 34)
    assert other["wiki_content"] == "A jazz pianist and singer."


@then(parsers.parse('the authorized reader sees Alice Vermeer\'s exact arrow rename of "{field}" from "{before}" to "{after}"'))
def read_exact_arrow_rename(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    field: str,
    before: str,
    after: str,
) -> None:
    feed = read_changes(real_api_client, real_backend_state, changes_state)
    entry, = [item for item in feed["items"] if item["category"] == "rename"]
    assert_arrow_rename(
        entry, real_backend_state, changes_state, field=field, before=before, after=after,
        historical_label="performs with",
    )
    assert_rename_contribution_markers(
        entry, first_at=changes_clock.now(), latest_at=changes_clock.now(), sequence=2,
    )


def assert_arrow_rename(
    entry: dict[str, Any], state: SimpleNamespace, scenario: dict[str, Any],
    *, field: str, before: str, after: str, historical_label: str,
) -> None:
    assert entry["kb_id"] == state.music.kb_id
    assert entry["category"] == "rename"
    assert entry["command_kind"] == "set-field"
    assert entry["targets"] == [{
        "object_id": "80e452c0-c85d-4df8-b71c-468d56021270",
        "object_kind": "arrow", "label": historical_label,
    }]
    contributor, = entry["contributors"]
    assert contributor["user_id"] == scenario["alice"].user_id
    assert contributor["user_id"] != state.member.user_id
    assert contributor["name"] == "Alice Vermeer"
    assert contributor["avatar"] == {"initials": "Al", "color": "#14B8A6"}
    assert entry["details"]["changes"] == [{
        "object_id": "80e452c0-c85d-4df8-b71c-468d56021270",
        "object_kind": "arrow", "label": historical_label, "property": field,
        "before": before, "after": after,
    }]


@when(parsers.parse('the authorized reader records the latest arrow rename as "{reference}"'))
def remember_latest_arrow_rename(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    reference: str,
) -> None:
    latest = read_changes(real_api_client, real_backend_state, changes_state)["items"][0]
    assert latest["category"] == "rename"
    changes_state[f"{reference}_arrow_rename"] = latest


@then("the authorized reader sees three exact arrow rename groups around the opposite direction edit")
def read_arrow_renames_around_opposite_direction(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    feed = read_changes(real_api_client, real_backend_state, changes_state)
    latest, middle, earlier = [entry for entry in feed["items"] if entry["category"] == "rename"]
    assert earlier["group_id"] == changes_state["first_arrow_rename"]["group_id"]
    assert middle["group_id"] == changes_state["middle_arrow_rename"]["group_id"]
    assert len({latest["group_id"], middle["group_id"], earlier["group_id"]}) == 3
    assert earlier["status"] == middle["status"] == "completed"
    assert latest["status"] == "active"
    assert_arrow_rename(
        earlier, real_backend_state, changes_state, field="label_forward",
        before="performs with", after="records with", historical_label="performs with",
    )
    assert_arrow_rename(
        middle, real_backend_state, changes_state, field="label_backward",
        before="plays alongside", after="was recorded by", historical_label="records with",
    )
    assert_arrow_rename(
        latest, real_backend_state, changes_state, field="label_forward",
        before="records with", after="tours with", historical_label="records with",
    )
    start = datetime(2026, 11, 8, 12, tzinfo=timezone.utc)
    middle_at = datetime(2026, 11, 8, 12, 0, 1, tzinfo=timezone.utc)
    latest_at = datetime(2026, 11, 8, 12, 0, 2, tzinfo=timezone.utc)
    assert_rename_contribution_markers(earlier, first_at=start, latest_at=start, sequence=1)
    assert_rename_contribution_markers(middle, first_at=middle_at, latest_at=middle_at, sequence=2)
    assert_rename_contribution_markers(latest, first_at=latest_at, latest_at=latest_at, sequence=3)


@then(parsers.parse('the saved arrow retains forward "{forward}" and backward "{backward}" without changing its endpoints'))
def read_arrow_after_directional_edits(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    forward: str,
    backward: str,
) -> None:
    graph = real_api_client.get(
        f"/internal/knowledgebases/{real_backend_state.music.slug}/graph",
        headers=service_headers(real_backend_state),
    )
    assert graph.status_code == 200, graph.text
    assert graph.json()["checkpoint"] == changes_state["checkpoint"]
    arrow, = graph.json()["arrows"]
    assert arrow["arrow_uuid"] == "80e452c0-c85d-4df8-b71c-468d56021270"
    assert arrow["source_concept_uuid"] == "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
    assert arrow["target_concept_uuid"] == "8e7b41f6-20e6-4053-8655-f9fe96b21270"
    assert arrow["type_name"] == "generic_arrow"
    assert arrow["description"] == "Shared performance."
    assert arrow["flipped_direction"] is False
    assert arrow["label_forward"] == forward
    assert arrow["label_backward"] == backward
    concepts = {concept["concept_uuid"]: concept for concept in graph.json()["concepts"]}
    artist = concepts["2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"]
    other = concepts["8e7b41f6-20e6-4053-8655-f9fe96b21270"]
    assert (artist["position_x"], artist["position_y"]) == (12, 34)
    assert (other["position_x"], other["position_y"]) == (100, 34)
    assert artist["wiki_content"] == "A jazz trumpeter."
    assert other["wiki_content"] == "A jazz pianist and singer."


@when(parsers.parse('Alice saves the existing graph operation "{operation}"'))
def save_existing_graph_operation(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    operation: str,
) -> None:
    artist_id = "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
    payload = batch(changes_state["checkpoint"], f"changes-graph-boundary-{uuid4()}")
    command_kind = "set-field"
    change = {"object_id": artist_id, "object_kind": "concept", "label": "Miles Davis"}
    target_ids = [artist_id]
    if operation == "birth year 1970 to 1971":
        payload["concepts"] = [{"concept_uuid": artist_id, "birth_year": 1971}]
        change.update(property="birth_year", before=1970, after=1971)
    elif operation == "arrow direction false to true":
        arrow_id = "80e452c0-c85d-4df8-b71c-468d56021270"
        target_ids = [arrow_id]
        payload["arrows"] = [{"arrow_uuid": arrow_id, "flipped_direction": True}]
        change.update(
            object_id=arrow_id, object_kind="arrow", label="performs with",
            property="flipped_direction", before=False, after=True,
        )
    elif operation == "musician to band formed in 2000":
        payload["concepts"] = [{
            "concept_uuid": artist_id, "type_name": "band", "birth_year": None, "formed_year": 2000,
        }]
        change.update(
            property="typed", before={"type_name": "musician", "birth_year": 1970},
            after={"type_name": "band", "formed_year": 2000},
        )
    elif operation == "create John Coltrane":
        command_kind = "create"
        created = {
            "concept_uuid": "4e85aac7-87c8-4431-9ce4-5ed5e8021270", "type_name": "musician",
            "label": "John Coltrane", "description": "Tenor saxophonist.",
            "position_x": 200, "position_y": 34, "birth_year": 1926,
        }
        target_ids = [created["concept_uuid"]]
        payload["concepts"] = [created]
        change.update(object_id=created["concept_uuid"], label="John Coltrane", property="record", before=None, after=created)
    else:
        assert operation == "delete Nina Simone"
        command_kind = "delete"
        other_id = "8e7b41f6-20e6-4053-8655-f9fe96b21270"
        target_ids = [other_id]
        payload["deleted_concepts"] = [other_id]
        change.update(object_id=other_id, label="Nina Simone", property="record", before=changes_state["boundary_other"], after=None)
    captured_changes = [change]
    if operation == "delete Nina Simone":
        # The real node-delete command also removes its incident arrow inside
        # the same transaction; the original requested target remains the node.
        captured_changes.append({
            "object_id": "80e452c0-c85d-4df8-b71c-468d56021270", "object_kind": "arrow",
            "label": "performs with", "property": "record",
            "before": changes_state["boundary_arrow"], "after": None,
        })
    alice = changes_state["alice"]
    ordinal = changes_state["action_ordinal"] + 1
    payload.update(format_version=2, actions=[{
        "action_id": str(uuid4()), "capture_id": "ba52d81e-a3b8-4636-b066-edaa25f3d37b",
        "action_ordinal": ordinal, "command_id": str(uuid4()), "command_kind": command_kind,
        "target_ids": target_ids,
        "actor": {"user_id": alice.user_id, "name": alice.name, "avatar": {"initials": "Al", "color": "#14B8A6"}},
        "occurred_at": changes_clock.now().isoformat(), "changes": captured_changes,
    }])
    response = real_api_client.post(
        f"/internal/knowledgebases/{real_backend_state.music.slug}/delta",
        headers=service_headers(real_backend_state), json=payload,
    )
    assert response.status_code == 200, response.text
    changes_state.update(checkpoint=response.json()["checkpoint"], action_ordinal=ordinal, graph_boundary_action=payload["actions"][0])


@when(parsers.parse('the authorized reader verifies "{operation}" with its supported activity'))
def verify_existing_graph_operation(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    operation: str,
) -> None:
    response = real_api_client.get(
        f"/knowledgebases/{real_backend_state.music.slug}/graph", headers=changes_state["reader_headers"],
    )
    assert response.status_code == 200, response.text
    graph = response.json()
    concepts = {concept["concept_uuid"]: concept for concept in graph["concepts"]}
    artist = concepts["2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"]
    assert artist["label"] == "Miles Davis"
    assert artist["description"] == "Trumpeter."
    assert artist["wiki_content"] == "A jazz trumpeter."
    assert (artist["position_x"], artist["position_y"]) == (22, 34)
    if operation == "musician to band formed in 2000":
        assert artist["type_name"] == "band"
        assert artist["formed_year"] == 2000
        assert "birth_year" not in artist
    else:
        assert artist["type_name"] == "musician"
        assert artist["birth_year"] == (1971 if operation == "birth year 1970 to 1971" else 1970)
    if operation == "delete Nina Simone":
        assert set(concepts) == {"2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"}
        assert graph["arrows"] == []
    else:
        other = concepts["8e7b41f6-20e6-4053-8655-f9fe96b21270"]
        assert other["type_name"] == "musician"
        assert other["label"] == "Nina Simone"
        assert other["birth_year"] == 1933
        assert other["wiki_content"] == "A jazz pianist and singer."
        arrow, = graph["arrows"]
        assert arrow["arrow_uuid"] == "80e452c0-c85d-4df8-b71c-468d56021270"
        assert arrow["source_concept_uuid"] == "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
        assert arrow["target_concept_uuid"] == "8e7b41f6-20e6-4053-8655-f9fe96b21270"
        assert arrow["label_forward"] == "performs with"
        assert arrow["label_backward"] == "plays alongside"
        assert arrow["description"] == "Shared performance."
        assert arrow["flipped_direction"] is (operation == "arrow direction false to true")
        if operation == "create John Coltrane":
            assert set(concepts) == {
                "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270", "8e7b41f6-20e6-4053-8655-f9fe96b21270",
                "4e85aac7-87c8-4431-9ce4-5ed5e8021270",
            }
            created = concepts["4e85aac7-87c8-4431-9ce4-5ed5e8021270"]
            assert created["type_name"] == "musician"
            assert created["label"] == "John Coltrane"
            assert created["description"] == "Tenor saxophonist."
            assert created["birth_year"] == 1926
            assert (created["position_x"], created["position_y"]) == (200, 34)
        else:
            assert set(concepts) == {"2d6c7c1d-3fd4-4d65-87ec-c3cf11021270", "8e7b41f6-20e6-4053-8655-f9fe96b21270"}
    items = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    saved, retained = items
    expected_category = {
        "create John Coltrane": "creation", "delete Nina Simone": "deletion",
        "birth year 1970 to 1971": "property", "arrow direction false to true": "direction",
        "musician to band formed in 2000": "type-change",
    }[operation]
    assert saved["category"] == expected_category
    assert saved["details"]["command_id"] == changes_state["graph_boundary_action"]["command_id"]
    assert saved["details"]["action_id"] == changes_state["graph_boundary_action"]["action_id"]
    assert retained["group_id"] == changes_state["first_movement"]["group_id"]
    assert_horizontal_movement(retained, real_backend_state, changes_state, before_x=12, after_x=22, dx=10)


def changes_account_headers(client: TestClient, email: str, password: str) -> dict[str, str]:
    response = client.post("/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['token']}"}


@then(parsers.parse('a "{visitor}" cannot read the retained movement'))
def unauthenticated_visitor_cannot_read_changes(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    visitor: str,
) -> None:
    state = real_backend_state
    client = real_api_client
    if visitor == "public visitor":
        admin = changes_account_headers(client, state.admin_email, state.admin_password)
        published = client.put(
            f"/registry/knowledgebases/{state.music.kb_id}/publication",
            headers=admin, json={"is_published": True},
        )
        assert published.status_code == 200, published.text
        graph = client.get(f"/public/knowledgebases/{state.music.slug}/graph")
        assert graph.status_code == 200, graph.text
        concept, = graph.json()["concepts"]
        assert concept["concept_uuid"] == "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
        assert concept["label"] == "Miles Davis"
        assert (concept["position_x"], concept["position_y"]) == (22, 34)
        public_feed = client.get(f"/public/knowledgebases/{state.music.slug}/changes")
        assert public_feed.status_code == 404, public_feed.text
        assert changes_state["first_movement"]["group_id"] not in public_feed.text
    else:
        assert visitor == "anonymous reader"
    denied = client.get(f"/knowledgebases/{state.music.slug}/changes")
    assert denied.status_code == 401, denied.text
    assert denied.headers["X-Auth-Error-Code"] == "MISSING_TOKEN"
    assert changes_state["first_movement"]["group_id"] not in denied.text
    assert changes_state["alice"].user_id not in denied.text
    retained, = read_changes(client, state, changes_state)["items"]
    assert retained["group_id"] == changes_state["first_movement"]["group_id"]
    assert_horizontal_movement(retained, state, changes_state, before_x=12, after_x=22, dx=10)


@when("an outsider signs in and is denied the retained movement")
def outsider_denied_before_grant(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    state = real_backend_state
    headers = changes_account_headers(real_api_client, state.outsider.email, state.outsider_password)
    changes_state["outsider_headers"] = headers
    denied = real_api_client.get(f"/knowledgebases/{state.music.slug}/changes", headers=headers)
    assert denied.status_code == 403, denied.text
    assert denied.headers["X-Auth-Error-Code"] == "KB_ACCESS_DENIED"
    assert changes_state["first_movement"]["group_id"] not in denied.text
    assert changes_state["alice"].user_id not in denied.text


@when("an administrator grants the outsider's team knowledgebase access")
def grant_current_history_access(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    state = real_backend_state
    admin = changes_account_headers(real_api_client, state.admin_email, state.admin_password)
    changes_state["access_admin_headers"] = admin
    response = real_api_client.post(
        f"/registry/knowledgebases/{state.music.kb_id}/teams",
        headers=admin, json={"team_id": state.team_b.team_id},
    )
    assert response.status_code == 201, response.text
    assert response.json()["team_id"] == state.team_b.team_id


@then("the newly authorized account immediately reads the recorded pre-grant movement")
def read_pre_grant_history(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    response = real_api_client.get(
        f"/knowledgebases/{real_backend_state.music.slug}/changes",
        headers=changes_state["outsider_headers"],
    )
    assert response.status_code == 200, response.text
    assert response.json()["kb_id"] == real_backend_state.music.kb_id
    entry, = response.json()["items"]
    assert entry["group_id"] == changes_state["first_movement"]["group_id"]
    assert_horizontal_movement(entry, real_backend_state, changes_state, before_x=12, after_x=22, dx=10)
    assert datetime.fromisoformat(entry["latest_content_at"].replace("Z", "+00:00")) == datetime(2026, 11, 8, 12, tzinfo=timezone.utc)


@when("an administrator revokes that team's knowledgebase access")
def revoke_current_history_access(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    response = real_api_client.delete(
        f"/registry/knowledgebases/{real_backend_state.music.kb_id}/teams/{real_backend_state.team_b.team_id}",
        headers=changes_state["access_admin_headers"],
    )
    assert response.status_code == 204, response.text


@then("the same account token loses Changes access without deleting the retained movement")
def revoked_token_cannot_read_history(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    headers = changes_state["outsider_headers"]
    account = real_api_client.get("/auth/me", headers=headers)
    assert account.status_code == 200, account.text
    assert account.json()["user_id"] == real_backend_state.outsider.user_id
    denied = real_api_client.get(f"/knowledgebases/{real_backend_state.music.slug}/changes", headers=headers)
    assert denied.status_code == 403, denied.text
    assert denied.headers["X-Auth-Error-Code"] == "KB_ACCESS_DENIED"
    assert changes_state["first_movement"]["group_id"] not in denied.text
    retained, = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    assert retained["group_id"] == changes_state["first_movement"]["group_id"]
    assert_horizontal_movement(retained, real_backend_state, changes_state, before_x=12, after_x=22, dx=10)


@when("an administrator removes Alice's account")
def remove_contributor_account(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    admin = changes_account_headers(real_api_client, real_backend_state.admin_email, real_backend_state.admin_password)
    response = real_api_client.delete(f"/admin/users/{changes_state['alice'].user_id}", headers=admin)
    assert response.status_code == 204, response.text
    assert real_backend_state.users.get_user_by_id(changes_state["alice"].user_id) is None


@then("the authorized reader still sees Alice's exact historical movement and contributor snapshot")
def read_removed_contributor_snapshot(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    entry, = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    assert entry["group_id"] == changes_state["first_movement"]["group_id"]
    assert_horizontal_movement(entry, real_backend_state, changes_state, before_x=12, after_x=22, dx=10)
    assert entry["contributors"] == changes_state["first_movement"]["contributors"]


@when("an administrator deletes the knowledgebase and recreates its slug for the same reader")
def replace_knowledgebase_slug(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    state = real_backend_state
    old = state.music
    changes_state["deleted_kb_id"] = old.kb_id
    admin = changes_account_headers(real_api_client, state.admin_email, state.admin_password)
    deleted = real_api_client.delete(f"/registry/knowledgebases/{old.kb_id}", headers=admin)
    assert deleted.status_code == 204, deleted.text
    assert state.knowledgebases.get_kb(old.kb_id) is None
    created = real_api_client.post(
        "/registry/knowledgebases", headers=admin, json={"name": old.name, "schema_name": "music"},
    )
    assert created.status_code == 201, created.text
    replacement = created.json()
    assert replacement["slug"] == old.slug
    assert replacement["kb_id"] != old.kb_id
    assigned = real_api_client.post(
        f"/registry/knowledgebases/{replacement['kb_id']}/teams",
        headers=admin, json={"team_id": state.team_a.team_id},
    )
    assert assigned.status_code == 201, assigned.text
    state.music = state.knowledgebases.get_kb(replacement["kb_id"])
    assert state.music is not None


@then("the replacement knowledgebase exposes none of the recorded history")
def replacement_has_no_old_activity(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    feed = read_changes(real_api_client, real_backend_state, changes_state)
    assert feed["kb_id"] != changes_state["deleted_kb_id"]
    assert feed["kb_id"] == real_backend_state.music.kb_id
    assert feed["revision"] == 0
    assert feed["next_cursor"] is None
    assert changes_state["first_movement"]["group_id"] not in {entry["group_id"] for entry in feed["items"]}
    assert feed["items"] == []


@when("Alice moves the same concept identity in the replacement knowledgebase")
def move_replacement_concept(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
) -> None:
    state = real_backend_state
    initial = real_api_client.get(f"/internal/knowledgebases/{state.music.slug}/graph", headers=service_headers(state))
    assert initial.status_code == 200, initial.text
    assert initial.json()["concepts"] == []
    checkpoint = initial.json()["checkpoint"]
    assert checkpoint["kb_id"] == state.music.kb_id
    assert checkpoint["kb_id"] != changes_state["deleted_kb_id"]
    concept_id = "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
    payload = batch(checkpoint, f"changes-replacement-seed-{uuid4()}")
    payload["concepts"] = [{
        "concept_uuid": concept_id, "type_name": "musician", "label": "Miles Davis",
        "position_x": 12, "position_y": 34,
    }]
    seeded = real_api_client.post(
        f"/internal/knowledgebases/{state.music.slug}/delta", headers=service_headers(state), json=payload,
    )
    assert seeded.status_code == 200, seeded.text
    changes_state.update(
        checkpoint=seeded.json()["checkpoint"], action_ordinal=0, capture_id=str(uuid4()),
        concepts={concept_id: {"label": "Miles Davis", "position": {"x": 12, "y": 34}}},
    )
    project_movement(state, real_api_client, changes_state, changes_clock, actor=changes_state["alice"], concept_id=concept_id, x=17, y=34)


@then("the authorized reader sees only the new knowledgebase's distinct movement")
def read_replacement_movement(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    entry, = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    assert entry["group_id"] != changes_state["first_movement"]["group_id"]
    assert entry["kb_id"] == real_backend_state.music.kb_id
    assert entry["kb_id"] != changes_state["deleted_kb_id"]
    assert entry["content_sequence"] == 1
    assert_horizontal_movement(entry, real_backend_state, changes_state, before_x=12, after_x=17, dx=5)


def create_authorized_changes_kb(
    client: TestClient, state: SimpleNamespace, name: str,
) -> Any:
    admin = changes_account_headers(client, state.admin_email, state.admin_password)
    created = client.post("/registry/knowledgebases", headers=admin, json={"name": name, "schema_name": "music"})
    assert created.status_code == 201, created.text
    record = created.json()
    assigned = client.post(
        f"/registry/knowledgebases/{record['kb_id']}/teams", headers=admin,
        json={"team_id": state.team_a.team_id},
    )
    assert assigned.status_code == 201, assigned.text
    kb = state.knowledgebases.get_kb(record["kb_id"])
    assert kb is not None
    return kb


@then("the authorized reader browses all five exact movements in three bounded keyset pages")
def browse_equal_time_movements(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    items = []
    cursor = None
    for size in (2, 2, 1):
        params = {"limit": 2}
        if cursor is not None:
            params["cursor"] = cursor
        response = real_api_client.get(
            f"/knowledgebases/{real_backend_state.music.slug}/changes",
            headers=changes_state["reader_headers"], params=params,
        )
        assert response.status_code == 200, response.text
        page = response.json()
        assert page["kb_id"] == real_backend_state.music.kb_id
        assert page["revision"] == 5
        assert len(page["items"]) == size
        items.extend(page["items"])
        cursor = page["next_cursor"]
        if size == 2:
            assert isinstance(cursor, str) and cursor
            changes_state.setdefault("changes_page_cursor", cursor)
    assert cursor is None
    expected = [
        ("page_five", "alice", 5, 42, 47, 5),
        ("page_four", "bob", 4, 37, 42, 5),
        ("page_three", "alice", 3, 27, 37, 10),
        ("page_two", "bob", 2, 22, 27, 5),
        ("page_one", "alice", 1, 12, 22, 10),
    ]
    assert len({entry["group_id"] for entry in items}) == 5
    for entry, (reference, actor, sequence, before_x, after_x, dx) in zip(items, expected, strict=True):
        assert entry["group_id"] == changes_state[f"{reference}_movement"]["group_id"]
        assert entry["content_sequence"] == sequence
        assert_horizontal_movement(
            entry, real_backend_state, changes_state, actor=actor, before_x=before_x, after_x=after_x, dx=dx,
        )
        assert datetime.fromisoformat(entry["latest_content_at"].replace("Z", "+00:00")) == datetime(2026, 11, 8, 12, tzinfo=timezone.utc)


@then("the page cursor cannot be used for another immutable knowledgebase")
def reject_foreign_knowledgebase_cursor(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    other = create_authorized_changes_kb(real_api_client, real_backend_state, "Cursor scope")
    assert other.kb_id != real_backend_state.music.kb_id
    response = real_api_client.get(
        f"/knowledgebases/{other.slug}/changes", headers=changes_state["reader_headers"],
        params={"limit": 2, "cursor": changes_state["changes_page_cursor"]},
    )
    assert response.status_code == 422, response.text
    assert "items" not in response.json()


@when("another authorized knowledgebase has its own retained movement")
def foreign_scope_retained_movement(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
) -> None:
    other = create_authorized_changes_kb(real_api_client, real_backend_state, "Refresh scope")
    initial = real_api_client.get(
        f"/internal/knowledgebases/{other.slug}/graph", headers=service_headers(real_backend_state),
    )
    assert initial.status_code == 200, initial.text
    concept_id = "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
    payload = batch(initial.json()["checkpoint"], f"changes-foreign-seed-{uuid4()}")
    payload["concepts"] = [{
        "concept_uuid": concept_id, "type_name": "musician", "label": "Foreign concept",
        "position_x": 0, "position_y": 0,
    }]
    seeded = real_api_client.post(
        f"/internal/knowledgebases/{other.slug}/delta", headers=service_headers(real_backend_state), json=payload,
    )
    assert seeded.status_code == 200, seeded.text
    foreign_state = SimpleNamespace(music=other, settings=real_backend_state.settings)
    foreign_scenario = {
        "checkpoint": seeded.json()["checkpoint"], "capture_id": str(uuid4()),
        "concepts": {concept_id: {"label": "Foreign concept", "position": {"x": 0, "y": 0}}},
    }
    project_movement(
        foreign_state, real_api_client, foreign_scenario, changes_clock,
        actor=changes_state["alice"], concept_id=concept_id, x=20, y=0,
    )
    response = real_api_client.get(f"/knowledgebases/{other.slug}/changes", headers=changes_state["reader_headers"])
    assert response.status_code == 200, response.text
    entry, = response.json()["items"]
    assert entry["kb_id"] == other.kb_id != real_backend_state.music.kb_id
    assert entry["targets"] == [{"object_id": concept_id, "object_kind": "concept", "label": "Foreign concept"}]
    changes_state["foreign_group_id"] = entry["group_id"]


@then("the authorized reader refreshes the current movement and receives explicit hidden expired foreign and nonexistent identities")
def refresh_known_movement_identities(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    current_id = changes_state["refresh_a_movement"]["group_id"]
    missing = [
        changes_state["refresh_b_movement"]["group_id"],
        changes_state["expired_movement"]["group_id"],
        changes_state["foreign_group_id"],
        "d5850176-0dcc-4fc9-bf4f-38c932021270",
    ]
    params = [("group_ids", identity) for identity in [current_id, *missing]]
    changes_state["refresh_params"] = params
    response = real_api_client.get(
        f"/knowledgebases/{real_backend_state.music.slug}/changes/entries",
        headers=changes_state["reader_headers"], params=params,
    )
    assert response.status_code == 200, response.text
    result = response.json()
    assert set(result) == {"kb_id", "revision", "items", "missing_ids"}
    assert result["kb_id"] == real_backend_state.music.kb_id
    assert result["revision"] == 5
    assert result["missing_ids"] == missing
    entry, = result["items"]
    assert entry["group_id"] == current_id
    assert entry["content_sequence"] == 4
    assert entry["content_sequence"] > changes_state["refresh_a_movement"]["content_sequence"]
    assert_horizontal_movement(entry, real_backend_state, changes_state, before_x=12, after_x=37, dx=25)
    contributor, = entry["contributors"]
    assert contributor["last_content_sequence"] == 4
    assert datetime.fromisoformat(entry["latest_content_at"].replace("Z", "+00:00")) == datetime(2026, 11, 9, 12, tzinfo=timezone.utc)


@then("known-entry refresh still denies anonymous and unauthorized accounts")
def reject_unauthorized_known_entry_refresh(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    route = f"/knowledgebases/{real_backend_state.music.slug}/changes/entries"
    anonymous = real_api_client.get(route, params=changes_state["refresh_params"])
    assert anonymous.status_code == 401, anonymous.text
    assert "items" not in anonymous.json()
    outsider = changes_account_headers(real_api_client, real_backend_state.outsider.email, real_backend_state.outsider_password)
    denied = real_api_client.get(route, headers=outsider, params=changes_state["refresh_params"])
    assert denied.status_code == 403, denied.text
    assert denied.headers["X-Auth-Error-Code"] == "KB_ACCESS_DENIED"
    assert "items" not in denied.json()


def assert_status_content_metadata(
    entry: dict[str, Any], state: SimpleNamespace, scenario: dict[str, Any],
    *, after_x: float, dx: float, marker: int, latest: str, expiry: str,
) -> None:
    assert entry["group_id"] == scenario["first_movement"]["group_id"]
    assert_horizontal_movement(entry, state, scenario, before_x=12, after_x=after_x, dx=dx)
    assert entry["content_sequence"] == marker
    assert datetime.fromisoformat(entry["first_content_at"].replace("Z", "+00:00")) == datetime(2026, 11, 8, 12, tzinfo=timezone.utc)
    assert datetime.fromisoformat(entry["latest_content_at"].replace("Z", "+00:00")) == datetime.fromisoformat(latest.replace("Z", "+00:00"))
    assert datetime.fromisoformat(entry["expires_at"].replace("Z", "+00:00")) == datetime.fromisoformat(expiry.replace("Z", "+00:00"))
    contributor, = entry["contributors"]
    assert contributor["last_content_sequence"] == marker
    assert contributor["first_content_at"] == entry["first_content_at"]
    assert contributor["latest_content_at"] == entry["latest_content_at"]


@when("the authorized reader sees the idle movement completed without a content change")
@then("the authorized reader sees the idle movement completed without a content change")
def read_completed_idle_movement(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    entry, = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    assert entry["status"] == "completed"
    assert_status_content_metadata(
        entry, real_backend_state, changes_state, after_x=22, dx=10, marker=1,
        latest="2026-11-08T12:00:00Z", expiry="2027-02-06T12:00:00Z",
    )
    assert entry["contributors"] == changes_state["first_movement"]["contributors"]


@when(parsers.parse('the trusted collaboration service projects Alice\'s earlier move to ({x:g}, {y:g}) captured at "{instant}"'))
def project_earlier_captured_movement(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    x: float,
    y: float,
    instant: str,
) -> None:
    assert changes_clock.now() == datetime(2026, 11, 8, 12, 0, 31, tzinfo=timezone.utc)
    project_movement(
        real_backend_state, real_api_client, changes_state, changes_clock,
        actor=changes_state["alice"], concept_id=changes_state["concept_id"], x=x, y=y,
        occurred_at=datetime.fromisoformat(instant.replace("Z", "+00:00")),
    )
    assert changes_clock.now() == datetime(2026, 11, 8, 12, 0, 31, tzinfo=timezone.utc)


@then("the authorized reader sees the same group active with the earlier captured latest edit")
def read_delayed_continuation(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    entry, = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    assert entry["status"] == "active"
    assert_status_content_metadata(
        entry, real_backend_state, changes_state, after_x=37, dx=25, marker=2,
        latest="2026-11-08T12:00:29.999Z", expiry="2027-02-06T12:00:29.999Z",
    )
    changes_state["delayed_continuation"] = entry


@then("the continued movement completes without advancing its content markers")
def read_completed_continuation(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    entry, = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    assert entry["status"] == "completed"
    assert_status_content_metadata(
        entry, real_backend_state, changes_state, after_x=37, dx=25, marker=2,
        latest="2026-11-08T12:00:29.999Z", expiry="2027-02-06T12:00:29.999Z",
    )
    assert entry["contributors"] == changes_state["delayed_continuation"]["contributors"]


def read_projection_snapshot(client: TestClient, state: SimpleNamespace) -> dict[str, Any]:
    response = client.get(f"/internal/knowledgebases/{state.music.slug}/graph", headers=service_headers(state))
    assert response.status_code == 200, response.text
    return response.json()


@when("the collaboration service freezes the first accepted action for replay")
def freeze_first_accepted_action(changes_state: dict[str, Any]) -> None:
    action, = changes_state["last_payload"]["actions"]
    assert action["action_ordinal"] == 1
    assert action["actor"]["user_id"] == changes_state["alice"].user_id
    changes_state["frozen_first_action"] = deepcopy(action)


@when("the collaboration service retries the immutable batch and repeats its frozen action prefix in a new batch")
def replay_accepted_batch_and_prefix(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    state = real_backend_state
    client = real_api_client
    before_graph = read_projection_snapshot(client, state)
    before_feed = read_changes(client, state, changes_state)
    assert before_graph["checkpoint"]["applied_sequence"] == 4
    bob_batch = deepcopy(changes_state["last_payload"])
    assert bob_batch["actions"][0]["actor"]["user_id"] == changes_state["bob"].user_id
    repeated = client.post(
        f"/internal/knowledgebases/{state.music.slug}/delta", headers=service_headers(state), json=bob_batch,
    )
    assert repeated.status_code == 200, repeated.text
    assert repeated.json()["checkpoint"] == before_graph["checkpoint"]
    assert read_projection_snapshot(client, state) == before_graph
    assert read_changes(client, state, changes_state) == before_feed
    cumulative = deepcopy(bob_batch)
    cumulative.update(
        sequence=5, batch_id=f"changes-prefix-recapture-{uuid4()}",
        actions=[changes_state["frozen_first_action"], bob_batch["actions"][0]],
    )
    accepted = client.post(
        f"/internal/knowledgebases/{state.music.slug}/delta", headers=service_headers(state), json=cumulative,
    )
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["checkpoint"]["applied_sequence"] == 5
    assert accepted.json()["checkpoint"]["applied_batch_id"] == cumulative["batch_id"]
    changes_state.update(
        checkpoint=accepted.json()["checkpoint"], replay_graph=before_graph, replay_feed=before_feed,
    )


@then("exact graph wiki and Changes content stays unchanged while only the new batch checkpoint advances")
def read_unchanged_replayed_content(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    graph = read_projection_snapshot(real_api_client, real_backend_state)
    assert graph["checkpoint"] == changes_state["checkpoint"]
    assert {key: value for key, value in graph.items() if key != "checkpoint"} == {
        key: value for key, value in changes_state["replay_graph"].items() if key != "checkpoint"
    }
    assert read_changes(real_api_client, real_backend_state, changes_state) == changes_state["replay_feed"]
    latest, earlier = changes_state["replay_feed"]["items"]
    assert latest["group_id"] == changes_state["replay_bob_movement"]["group_id"]
    assert earlier["group_id"] == changes_state["replay_alice_movement"]["group_id"]
    assert [entry["content_sequence"] for entry in (latest, earlier)] == [2, 1]
    assert_horizontal_movement(latest, real_backend_state, changes_state, actor="bob", before_x=22, after_x=27, dx=5)
    assert_horizontal_movement(earlier, real_backend_state, changes_state, before_x=12, after_x=22, dx=10)


@then("Bob continues his original movement group despite the replayed prefix")
def continue_after_prefix_replay(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    latest, earlier = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    assert latest["group_id"] == changes_state["replay_bob_movement"]["group_id"]
    assert earlier["group_id"] == changes_state["replay_alice_movement"]["group_id"]
    assert_horizontal_movement(latest, real_backend_state, changes_state, actor="bob", before_x=22, after_x=37, dx=15)
    assert_horizontal_movement(earlier, real_backend_state, changes_state, before_x=12, after_x=22, dx=10)
    assert latest["content_sequence"] == latest["contributors"][0]["last_content_sequence"] == 3
    assert earlier["content_sequence"] == earlier["contributors"][0]["last_content_sequence"] == 1
    assert changes_state["checkpoint"]["applied_sequence"] == 6


@when("the collaboration service projects a valid movement followed by a gapped wiki action in one batch")
def project_runtime_action_gap(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
) -> None:
    state = real_backend_state
    changes_state["before_gap_graph"] = read_projection_snapshot(real_api_client, state)
    changes_state["before_gap_feed"] = read_changes(real_api_client, state, changes_state)
    movement = deepcopy(changes_state["last_payload"]["actions"][0])
    movement.update(action_id=str(uuid4()), command_id=str(uuid4()), action_ordinal=2)
    movement["changes"][0].update(before={"x": 22, "y": 34}, after={"x": 37, "y": 34})
    bob = changes_state["bob"]
    wiki = {
        "action_id": str(uuid4()), "capture_id": movement["capture_id"], "action_ordinal": 4,
        "command_id": str(uuid4()), "command_kind": "wiki-edit", "target_ids": movement["target_ids"],
        "actor": {"user_id": bob.user_id, "name": bob.name, "avatar": {"initials": "Al", "color": "#14B8A6"}},
        "occurred_at": changes_clock.now().isoformat(),
        "changes": [{
            "object_id": "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270", "object_kind": "wiki",
            "label": "Miles Davis", "property": "content",
            "before": {"sha256": sha256(b"A jazz trumpeter.").hexdigest()},
            "after": {"sha256": sha256(b"This wiki write must roll back.").hexdigest()},
        }],
    }
    payload = batch(changes_state["checkpoint"], f"changes-atomic-gap-{uuid4()}")
    payload.update(
        format_version=2,
        concepts=[{"concept_uuid": "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270", "position_x": 37, "position_y": 34}],
        wikis=[{"concept_uuid": "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270", "wiki_content": "This wiki write must roll back."}],
        actions=[movement, wiki],
    )
    changes_state["gap_response"] = real_api_client.post(
        f"/internal/knowledgebases/{state.music.slug}/delta", headers=service_headers(state), json=payload,
    )


@then("the entire invalid batch leaves graph wiki activity and checkpoint exactly unchanged")
def read_atomic_action_gap_rollback(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    rejected = changes_state["gap_response"]
    assert rejected.status_code == 422, rejected.text
    graph = read_projection_snapshot(real_api_client, real_backend_state)
    feed = read_changes(real_api_client, real_backend_state, changes_state)
    assert graph == changes_state["before_gap_graph"]
    assert feed == changes_state["before_gap_feed"]
    assert graph["checkpoint"]["applied_sequence"] == 3
    concept, = graph["concepts"]
    assert concept["concept_uuid"] == "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
    assert (concept["position_x"], concept["position_y"]) == (22, 34)
    assert concept["wiki_content"] == "A jazz trumpeter."
    retained, = feed["items"]
    assert retained["group_id"] == changes_state["first_movement"]["group_id"]
    assert retained["content_sequence"] == retained["contributors"][0]["last_content_sequence"] == 1
    assert_horizontal_movement(retained, real_backend_state, changes_state, before_x=12, after_x=22, dx=10)


@when("Alice and Bob enter the knowledgebase and the collaboration service verifies their real entry tokens")
def verify_real_contributor_entry_tokens(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    state = real_backend_state
    verified = {}
    for alias, password in (("alice", "alice-password"), ("bob", "bob-password")):
        actor = changes_state[alias]
        account = changes_account_headers(real_api_client, actor.email, password)
        entered = real_api_client.post(
            "/auth/kb-login", headers=account,
            json={"kb_slug": state.music.slug, "team_id": state.team_a.team_id, "admin_context": False},
        )
        assert entered.status_code == 200, entered.text
        assert entered.json()["kb_slug"] == state.music.slug
        assert entered.json()["team_id"] == state.team_a.team_id
        response = real_api_client.post(
            "/auth/verify",
            json={"token": entered.json()["token"], "document_name": f"kb-{state.music.slug}"},
        )
        assert response.status_code == 200, response.text
        verified[alias] = response.json()
    changes_state["verified_contributors"] = verified


@then("verification identifies each exact account and immutable knowledgebase despite identical display names")
def exact_verified_contributor_identities(
    real_backend_state: SimpleNamespace,
    changes_state: dict[str, Any],
) -> None:
    verified = changes_state["verified_contributors"]
    alice = verified["alice"]
    bob = verified["bob"]
    assert alice["user_id"] == changes_state["alice"].user_id
    assert bob["user_id"] == changes_state["bob"].user_id
    assert alice["user_id"] != bob["user_id"]
    assert alice["username"] == bob["username"] == "Alice Vermeer"
    for identity in (alice, bob):
        assert identity["kb_id"] == real_backend_state.music.kb_id
        assert identity["kb_slug"] == real_backend_state.music.slug
        assert identity["schema_name"] == "music"
        assert identity["team_id"] == real_backend_state.team_a.team_id
        assert identity["is_admin_context"] is False


@when("the trusted collaboration service inspects the real knowledgebase startup status")
def inspect_backend_projection_formats(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    changes_state["semantic_startup_response"] = real_api_client.get(
        f"/internal/knowledgebases/{real_backend_state.music.slug}/startup-status",
        params={"activity_capture_format": ACTIVITY_CAPTURE_FORMAT},
        headers=service_headers(real_backend_state),
    )


@then("the backend advertises semantic projection formats 1, 2 and 3 for that existing graph")
def supported_backend_semantic_formats(changes_state: dict[str, Any]) -> None:
    response = changes_state["semantic_startup_response"]
    assert response.status_code == 200, response.text
    status = response.json()
    assert status["status"] == "ok"
    assert status["has_graph_database"] is True
    assert status["has_graph_data"] is True
    assert status["supported_semantic_formats"] == [1, 2, 3]
    assert status["activity_capture_format"] == ACTIVITY_CAPTURE_FORMAT


@when("Alice saves one wiki-edit command with a birth-year correction in the same transaction")
def project_mixed_wiki_graph_command(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
) -> None:
    concept_id = "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
    alice = changes_state["alice"]
    payload = batch(changes_state["checkpoint"], f"changes-mixed-wiki-{uuid4()}")
    payload.update(
        format_version=2,
        concepts=[{"concept_uuid": concept_id, "birth_year": 1971}],
        wikis=[{"concept_uuid": concept_id, "wiki_content": "A jazz trumpeter and composer."}],
        actions=[{
            "action_id": str(uuid4()), "capture_id": "ba52d81e-a3b8-4636-b066-edaa25f3d37b",
            "action_ordinal": 2, "command_id": str(uuid4()), "command_kind": "wiki-edit",
            "target_ids": [concept_id],
            "actor": {"user_id": alice.user_id, "name": alice.name, "avatar": {"initials": "Al", "color": "#14B8A6"}},
            "occurred_at": changes_clock.now().isoformat(),
            "changes": [
                {"object_id": concept_id, "object_kind": "concept", "label": "Miles Davis",
                 "property": "birth_year", "before": 1970, "after": 1971},
                {"object_id": concept_id, "object_kind": "wiki", "label": "Miles Davis", "property": "content",
                 "before": {"sha256": sha256(b"A jazz trumpeter.").hexdigest()},
                 "after": {"sha256": sha256(b"A jazz trumpeter and composer.").hexdigest()}},
            ],
        }],
    )
    response = real_api_client.post(
        f"/internal/knowledgebases/{real_backend_state.music.slug}/delta",
        headers=service_headers(real_backend_state), json=payload,
    )
    assert response.status_code == 200, response.text
    changes_state.update(mixed_projection=response, checkpoint=response.json()["checkpoint"], action_ordinal=2)


@when("the authorized reader sees both mixed command effects at one unchanged movement boundary")
def read_atomic_mixed_wiki_graph_effects(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    checkpoint = changes_state["mixed_projection"].json()["checkpoint"]
    assert checkpoint["applied_sequence"] == 3
    snapshot = read_projection_snapshot(real_api_client, real_backend_state)
    assert snapshot["checkpoint"] == checkpoint
    artist = next(concept for concept in snapshot["concepts"] if concept["concept_uuid"] == "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270")
    assert artist["type_name"] == "musician"
    assert artist["label"] == "Miles Davis"
    assert artist["description"] == "Trumpeter."
    assert artist["birth_year"] == 1971
    assert artist["wiki_content"] == "A jazz trumpeter and composer."
    assert (artist["position_x"], artist["position_y"]) == (22, 34)
    assert {concept["concept_uuid"] for concept in snapshot["concepts"]} == {
        "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270", "8e7b41f6-20e6-4053-8655-f9fe96b21270",
    }
    arrow, = snapshot["arrows"]
    assert arrow["arrow_uuid"] == "80e452c0-c85d-4df8-b71c-468d56021270"
    assert arrow["label_forward"] == "performs with"
    current_wiki = real_api_client.get(
        f"/knowledgebases/{real_backend_state.music.slug}/concepts/2d6c7c1d-3fd4-4d65-87ec-c3cf11021270/wiki",
        headers=changes_state["reader_headers"],
    )
    assert current_wiki.status_code == 200, current_wiki.text
    assert current_wiki.json() == {"wiki_content": "A jazz trumpeter and composer."}
    entries = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    property_entry, = [entry for entry in entries if entry["category"] == "property"]
    retained, = [entry for entry in entries if entry["category"] == "movement"]
    wiki, = [entry for entry in entries if entry["category"] == "wiki"]
    assert len(entries) == 3
    assert_generic_wiki_entry(wiki, "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270", "Miles Davis")
    assert property_entry["category"] == "property"
    assert property_entry["command_kind"] == "wiki-edit"
    assert property_entry["details"]["changes"] == [{
        "object_id": "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270", "object_kind": "concept", "label": "Miles Davis",
        "property": "birth_year", "before": 1970, "after": 1971,
    }]
    assert "sha256" not in json.dumps(property_entry)
    assert "A jazz trumpeter and composer." not in json.dumps(property_entry)
    assert retained["group_id"] == changes_state["first_movement"]["group_id"]
    assert retained["content_sequence"] == retained["contributors"][0]["last_content_sequence"] == 1
    assert retained["latest_content_at"] == changes_state["first_movement"]["latest_content_at"]
    assert_horizontal_movement(retained, real_backend_state, changes_state, before_x=12, after_x=22, dx=10)


@when("Alice and the authorized reader each enter the same knowledgebase")
def enter_changes_with_authoritative_identity(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    state = real_backend_state
    alice_headers = changes_account_headers(real_api_client, changes_state["alice"].email, "alice-password")
    entries = {}
    for alias, headers in (("alice", alice_headers), ("reader", changes_state["reader_headers"])):
        response = real_api_client.post(
            "/auth/kb-login", headers=headers,
            json={"kb_slug": state.music.slug, "team_id": state.team_a.team_id, "admin_context": False},
        )
        assert response.status_code == 200, response.text
        entries[alias] = response.json()
    changes_state["authoritative_entries"] = entries


@then("each entry response identifies that exact registry knowledgebase and its own verified account")
def exact_changes_entry_identities(
    real_backend_state: SimpleNamespace,
    changes_state: dict[str, Any],
) -> None:
    state = real_backend_state
    alice = changes_state["authoritative_entries"]["alice"]
    reader = changes_state["authoritative_entries"]["reader"]
    assert changes_state["alice"].user_id != state.member.user_id
    for entry, user_id in ((alice, changes_state["alice"].user_id), (reader, state.member.user_id)):
        assert entry.get("kb_id") == state.music.kb_id
        assert entry.get("user_id") == user_id
        assert entry["kb_slug"] == state.music.slug
        assert entry["schema_name"] == "music"
        assert entry["team_id"] == state.team_a.team_id
        assert entry["is_admin_context"] is False
        assert entry["token"]

@when(parsers.parse('the trusted collaboration service projects Alice\'s scoped label correction to "{after}" captured at "{captured_at}"'))
def project_journal_delayed_label_input(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    after: str,
    captured_at: str,
) -> None:
    captured_clock = ChangesClock(datetime.fromisoformat(captured_at.replace("Z", "+00:00")))
    project_format3_label_action(
        real_backend_state, real_api_client, changes_state, captured_clock,
        actor="alice", before=changes_state["label_current_value"], after=after,
        label_input_id=changes_state["label_input_scope"]["label_input_id"],
    )


@then("the journal-delayed input leaves no retained provisional concept rename")
def journal_delayed_input_cancellation_retracts_its_renames(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    feed = read_changes(real_api_client, real_backend_state, changes_state)
    assert feed["items"] == [], feed

@when(parsers.parse('the journal accepts Alice\'s scoped correction to "{after}" without projecting it yet'))
def hold_accepted_input_renewal(
    changes_state: dict[str, Any], changes_clock: ChangesClock, after: str,
) -> None:
    payload = batch(changes_state["checkpoint"], f"queued-input-renewal-{uuid4()}")
    action = deepcopy(changes_state["last_payload"]["inputs"][-1])
    action.update(
        capture_ordinal=changes_state["label_capture_ordinal"] + 1,
        occurred_at=changes_clock.now().isoformat(), action_id=str(uuid4()), command_id=str(uuid4()),
    )
    action["changes"][0].update(
        label=changes_state["label_current_value"], before=changes_state["label_current_value"], after=after,
    )
    payload.update(format_version=3, concepts=[{
        "concept_uuid": changes_state["label_input_scope"]["object_id"], "label": after,
    }], inputs=[action])
    changes_state["accepted_input_renewal"] = payload


@when("input expiry cleanup runs while that accepted renewal is still unprojected")
def sweep_with_accepted_input_renewal(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    state = real_backend_state
    payload = changes_state["accepted_input_renewal"]

    def drain_accepted_prefix(request: urllib.request.Request, **_kwargs: Any) -> BytesIO:
        assert request.full_url.endswith(f"/retention-barrier/kb-{state.music.slug}"), request.full_url
        assert request.get_header("Authorization") == f"Bearer {state.settings.hocuspocus_service_token}"
        response = real_api_client.post(
            f"/internal/knowledgebases/{state.music.slug}/delta", headers=service_headers(state), json=payload,
        )
        assert response.status_code == 200, response.text
        checkpoint = response.json()["checkpoint"]
        return BytesIO(json.dumps({
            "status": "ok", "kb_id": checkpoint["kb_id"], "data_epoch": checkpoint["data_epoch"],
            "accepted_sequence": checkpoint["applied_sequence"], "cutoff": changes_clock.now().isoformat(),
        }).encode())

    with monkeypatch.context() as patch:
        patch.setattr(urllib.request, "urlopen", drain_accepted_prefix)
        result = changes.sweep_expired(
            knowledgebases=state.knowledgebases, typedb=state.typedb, clock=changes_clock.now, batch_size=1,
        )
    assert result["failures"] == [], result


@then("cleanup has checkpointed the renewal and preserved its renewed input support")
def read_drained_input_renewal(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    state = real_backend_state
    payload = changes_state["accepted_input_renewal"]
    graph = read_projection_snapshot(real_api_client, state)
    checkpoint = graph["checkpoint"]
    assert checkpoint == {
        **changes_state["checkpoint"],
        "applied_sequence": payload["sequence"],
        "applied_batch_id": payload["batch_id"],
    }
    concept = next(item for item in graph["concepts"] if item["concept_uuid"] == payload["concepts"][0]["concept_uuid"])
    assert concept["label"] == "Miles Dewey Davis III"
    input_id = changes_state["label_input_scope"]["label_input_id"]
    with state.typedb.open_database(state.typedb.config.database_name(state.music.slug)) as db:
        with db.transaction("read") as tx:
            inputs = tx.execute(
                f'match $input isa activity_label_input, has activity_label_input_id "{input_id}", '
                'has activity_latest_content_at 2027-02-06T11:59:59, '
                'has activity_expires_at 2027-05-07T11:59:59; '
                'fetch {"input_id": $input.activity_label_input_id};'
            )
    assert inputs == [{"input_id": input_id}]
    changes_state["drained_input_checkpoint"] = checkpoint


@when("the service retries the accepted input renewal after cleanup")
def finish_accepted_input_renewal(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
) -> None:
    payload = changes_state["accepted_input_renewal"]
    response = real_api_client.post(
        f"/internal/knowledgebases/{real_backend_state.music.slug}/delta",
        headers=service_headers(real_backend_state), json=payload,
    )
    assert response.status_code == 200, response.text
    assert response.json()["checkpoint"] == changes_state["drained_input_checkpoint"]
    changes_state.update(
        previous_checkpoint=changes_state["checkpoint"], checkpoint=response.json()["checkpoint"],
        projection=response, last_payload=payload, label_capture_ordinal=payload["inputs"][-1]["capture_ordinal"],
        label_current_value=payload["concepts"][0]["label"],
    )


LIFECYCLE_CONCEPT_ID = "4e85aac7-87c8-4431-9ce4-5ed5e8021290"
LIFECYCLE_ARROW_ID = "80e452c0-c85d-4df8-b71c-468d56021290"
LIFECYCLE_CONCEPT = {
    "concept_uuid": LIFECYCLE_CONCEPT_ID, "type_name": "musician", "label": "Nina Simone",
    "description": "A different artist with the same label.", "birth_year": 1926,
    "position_x": 200, "position_y": -34, "is_unplaced": True,
}
LIFECYCLE_ARROW = {
    "arrow_uuid": LIFECYCLE_ARROW_ID, "type_name": "generic_arrow",
    "source_concept_uuid": "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270",
    "target_concept_uuid": LIFECYCLE_CONCEPT_ID,
    "label_forward": "records with", "label_backward": "recorded alongside",
    "description": "One intentional related-concept creation.", "flipped_direction": False,
}


def lifecycle_record_change(kind: str, record: dict[str, Any], *, deleted: bool) -> dict[str, Any]:
    return {
        "object_id": record["concept_uuid" if kind == "concept" else "arrow_uuid"],
        "object_kind": kind, "label": record["label" if kind == "concept" else "label_forward"],
        "property": "record", "before": record if deleted else None, "after": None if deleted else record,
    }


@when(parsers.parse('Alice saves one intentional "{operation}" lifecycle command'))
def project_intentional_lifecycle(
    real_backend_state: SimpleNamespace, real_api_client: TestClient,
    changes_state: dict[str, Any], changes_clock: ChangesClock, operation: str,
) -> None:
    state, client, scenario = real_backend_state, real_api_client, changes_state
    before = read_projection_snapshot(client, state)
    payload = batch(scenario["checkpoint"], f"changes-lifecycle-{uuid4()}")
    deletion = operation in {"concept deletion", "arrow deletion", "created concept deletion"}
    if operation == "concept deletion":
        concept = scenario["boundary_other"]
        arrow = scenario["boundary_arrow"]
        captured = [lifecycle_record_change("concept", concept, deleted=True), lifecycle_record_change("arrow", arrow, deleted=True)]
        targets = [concept["concept_uuid"]]
        # Persistence can derive incident arrows: the intentional target set
        # must not depend on a redundant deleted_arrows transport array.
        payload["deleted_concepts"] = targets
    elif operation == "arrow deletion":
        arrow = scenario["boundary_arrow"]
        captured = [lifecycle_record_change("arrow", arrow, deleted=True)]
        targets = [arrow["arrow_uuid"]]
        payload["deleted_arrows"] = targets
    elif operation == "created concept deletion":
        captured = [lifecycle_record_change("concept", LIFECYCLE_CONCEPT, deleted=True)]
        arrows = {item["arrow_uuid"] for item in before["arrows"]}
        if LIFECYCLE_ARROW_ID in arrows:
            captured.append(lifecycle_record_change("arrow", LIFECYCLE_ARROW, deleted=True))
        targets = [LIFECYCLE_CONCEPT_ID]
        payload["deleted_concepts"] = targets
    elif operation == "restored concept creation":
        # What undoing a cascaded concept deletion saves: the concept and its arrow again, same identities.
        concept, arrow = scenario["boundary_other"], scenario["boundary_arrow"]
        payload["concepts"] = [deepcopy(concept)]
        payload["arrows"] = [deepcopy(arrow)]
        captured = [
            lifecycle_record_change("concept", deepcopy(concept), deleted=False),
            lifecycle_record_change("arrow", deepcopy(arrow), deleted=False),
        ]
        targets = [change["object_id"] for change in captured]
    else:
        assert operation in {"concept creation", "arrow creation", "related concept creation"}
        captured = []
        if operation != "arrow creation":
            payload["concepts"] = [deepcopy(LIFECYCLE_CONCEPT)]
            captured.append(lifecycle_record_change("concept", deepcopy(LIFECYCLE_CONCEPT), deleted=False))
        if operation != "concept creation":
            arrow = deepcopy(LIFECYCLE_ARROW)
            if operation == "arrow creation":
                arrow["target_concept_uuid"] = scenario["boundary_other"]["concept_uuid"]
            payload["arrows"] = [arrow]
            captured.append(lifecycle_record_change("arrow", arrow, deleted=False))
        targets = [change["object_id"] for change in captured]
    ordinal = scenario.get("lifecycle_ordinal", 0) + 1
    actor = scenario["alice"]
    action = {
        "kind": "action", "capture_id": "ba52d81e-a3b8-4636-b066-edaa25f31290",
        "capture_ordinal": ordinal, "action_id": str(uuid4()), "command_id": str(uuid4()),
        "command_kind": "delete" if deletion else "create", "target_ids": targets,
        "actor": {"user_id": actor.user_id, "name": actor.name, "avatar": {"initials": "Al", "color": "#14B8A6"}},
        "occurred_at": changes_clock.now().isoformat(), "changes": captured,
    }
    payload.update(format_version=3, inputs=[action])
    response = client.post(
        f"/internal/knowledgebases/{state.music.slug}/delta", headers=service_headers(state), json=payload,
    )
    assert response.status_code == 200, response.text
    scenario.update(
        lifecycle_before=before, lifecycle_action=action, lifecycle_ordinal=ordinal,
        lifecycle_operation=operation, lifecycle_payload=deepcopy(payload),
        checkpoint=response.json()["checkpoint"], projection=response,
    )


@then("the lifecycle content is checkpointed without changing unrelated graph or wiki content")
def checkpointed_lifecycle_preserves_survivors(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    graph = read_projection_snapshot(real_api_client, real_backend_state)
    previous = changes_state["lifecycle_before"]
    action = changes_state["lifecycle_action"]
    assert graph["checkpoint"] == changes_state["checkpoint"]
    assert graph["checkpoint"]["applied_sequence"] == previous["checkpoint"]["applied_sequence"] + 1
    concepts = {item["concept_uuid"]: item for item in graph["concepts"]}
    arrows = {item["arrow_uuid"]: item for item in graph["arrows"]}
    removed = {change["object_id"] for change in action["changes"] if change["after"] is None}
    added_concepts = {change["object_id"] for change in action["changes"] if change["object_kind"] == "concept" and change["before"] is None}
    added_arrows = {change["object_id"] for change in action["changes"] if change["object_kind"] == "arrow" and change["before"] is None}
    assert set(concepts) == ({item["concept_uuid"] for item in previous["concepts"]} - removed) | added_concepts
    assert set(arrows) == ({item["arrow_uuid"] for item in previous["arrows"]} - removed) | added_arrows
    for item in previous["concepts"]:
        if item["concept_uuid"] not in removed:
            assert concepts[item["concept_uuid"]] == item
    for item in previous["arrows"]:
        if item["arrow_uuid"] not in removed:
            assert arrows[item["arrow_uuid"]] == item
    for change in action["changes"]:
        identity = change["object_id"]
        if change["after"] is not None:
            saved = concepts[identity] if change["object_kind"] == "concept" else arrows[identity]
            assert {key: saved[key] for key in change["after"]} == change["after"]
        elif change["object_kind"] == "concept":
            wiki = real_api_client.get(
                f"/knowledgebases/{real_backend_state.music.slug}/concepts/{identity}/wiki",
                headers=changes_state["reader_headers"],
            )
            assert wiki.status_code == 404, wiki.text


def assert_lifecycle_entry(entry: dict[str, Any], scenario: dict[str, Any], kb_id: str) -> None:
    action = scenario["lifecycle_action"]
    deletion = action["command_kind"] == "delete" or scenario.get("mixed_lifecycle_category") == "deletion"
    graph_changes = [change for change in action["changes"] if change["property"] == "record"]
    assert entry["kb_id"] == kb_id
    assert entry["category"] == ("deletion" if deletion else "creation")
    assert entry["command_kind"] == action["command_kind"]
    assert entry["status"] == "completed"
    assert entry["details"] == {
        "action_id": action["action_id"], "command_id": action["command_id"],
        "target_ids": action["target_ids"], "changes": graph_changes,
    }
    expected_targets = [{key: change[key] for key in ("object_id", "object_kind", "label")} for change in graph_changes]
    if deletion:
        expected_targets += [
            {"object_id": change["object_id"], "object_kind": "wiki", "label": change["label"]}
            for change in action["changes"] if change["object_kind"] == "concept" and (
                change["object_id"] == "8e7b41f6-20e6-4053-8655-f9fe96b21270" or scenario.get("created_wiki_owned", False)
            )
        ]
    target_key = lambda target: (target["object_kind"], target["object_id"])
    assert sorted(entry["targets"], key=target_key) == sorted(expected_targets, key=target_key)
    assert sorted(entry["target_availability"], key=target_key) == sorted([
        {"object_id": target["object_id"], "object_kind": target["object_kind"], "available": not deletion}
        for target in expected_targets
    ], key=target_key)
    contributor, = entry["contributors"]
    assert contributor["user_id"] == scenario["alice"].user_id
    assert contributor["name"] == "Alice Vermeer"
    assert contributor["avatar"] == {"initials": "Al", "color": "#14B8A6"}
    assert entry["first_content_at"] == entry["latest_content_at"] == "2026-11-08T12:00:00Z"
    assert entry["expires_at"] == "2027-02-06T12:00:00Z"
    assert "wiki_content" not in json.dumps(entry)
    assert "A jazz pianist and singer." not in json.dumps(entry)
    assert "A jazz trumpeter." not in json.dumps(entry)


@then("the newest Changes entry is Alice's lifecycle command")
def newest_entry_is_alices_lifecycle_command(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    """An undo or redo is an ordinary command: the invoking account owns it as a fresh creation or deletion."""
    action = changes_state["lifecycle_action"]
    newest = read_changes(real_api_client, real_backend_state, changes_state)["items"][0]
    assert newest["category"] == ("deletion" if action["command_kind"] == "delete" else "creation")
    assert newest["status"] == "completed"
    contributor, = newest["contributors"]
    assert contributor["user_id"] == changes_state["alice"].user_id
    assert contributor["name"] == "Alice Vermeer"


@then("the reader sees one completed creation with the exact command identities and historical graph values")
@then("the reader sees one completed deletion with the exact command identities and historical cascade")
def read_one_complete_lifecycle(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    category = "deletion" if (
        changes_state["lifecycle_action"]["command_kind"] == "delete"
        or changes_state.get("mixed_lifecycle_category") == "deletion"
    ) else "creation"
    entry, = [item for item in read_changes(real_api_client, real_backend_state, changes_state)["items"]
              if item["category"] == category]
    assert_lifecycle_entry(entry, changes_state, real_backend_state.music.kb_id)
    changes_state["retained_lifecycle"] = deepcopy(entry)


@when("the service repeats the accepted lifecycle batch and cumulative input prefix")
def repeat_lifecycle_transport(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    state, client, scenario = real_backend_state, real_api_client, changes_state
    before_graph = read_projection_snapshot(client, state)
    before_feed = read_changes(client, state, scenario)
    payload = deepcopy(scenario["lifecycle_payload"])
    retry = client.post(f"/internal/knowledgebases/{state.music.slug}/delta", headers=service_headers(state), json=payload)
    assert retry.status_code == 200, retry.text
    assert read_projection_snapshot(client, state) == before_graph
    assert read_changes(client, state, scenario) == before_feed
    payload.update(sequence=before_graph["checkpoint"]["applied_sequence"] + 1, batch_id=f"lifecycle-recapture-{uuid4()}")
    repeated = client.post(f"/internal/knowledgebases/{state.music.slug}/delta", headers=service_headers(state), json=payload)
    assert repeated.status_code == 200, repeated.text
    scenario.update(checkpoint=repeated.json()["checkpoint"], lifecycle_replay_graph=before_graph, lifecycle_replay_feed=before_feed)


@then("lifecycle content and retained command identities remain unchanged")
def read_unchanged_lifecycle_transport(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    graph = read_projection_snapshot(real_api_client, real_backend_state)
    assert graph["checkpoint"] == changes_state["checkpoint"]
    assert {key: value for key, value in graph.items() if key != "checkpoint"} == {
        key: value for key, value in changes_state["lifecycle_replay_graph"].items() if key != "checkpoint"
    }
    assert read_changes(real_api_client, real_backend_state, changes_state) == changes_state["lifecycle_replay_feed"]


@then("the reader sees separate creation and deletion commands for the same affected identities")
@then("the creation keeps its recorded label and values but marks only its own missing target unavailable")
def read_lifecycle_after_same_label_target_removed(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    deletion, creation = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    original = changes_state["retained_lifecycle"]
    assert deletion["category"] == "deletion"
    assert creation["category"] == "creation"
    assert creation["group_id"] == original["group_id"] != deletion["group_id"]
    assert creation["details"] == original["details"]
    assert creation["targets"] == original["targets"]
    assert creation["contributors"] == original["contributors"]
    assert creation["latest_content_at"] == original["latest_content_at"]
    assert creation["expires_at"] == original["expires_at"]
    assert creation["details"]["command_id"] != deletion["details"]["command_id"]
    assert {target["object_id"] for target in creation["targets"]} == {
        target["object_id"] for target in deletion["targets"] if target["object_kind"] != "wiki"
    }
    assert all(target["available"] is False for target in creation["target_availability"])
    assert all(target["available"] is False for target in deletion["target_availability"])
    assert all(target["object_kind"] != "wiki" for target in deletion["targets"])
    graph = read_projection_snapshot(real_api_client, real_backend_state)
    nina, = [concept for concept in graph["concepts"] if concept["label"] == "Nina Simone"]
    assert nina["concept_uuid"] == "8e7b41f6-20e6-4053-8655-f9fe96b21270"
    assert nina["wiki_content"] == "A jazz pianist and singer."
    assert {arrow["arrow_uuid"] for arrow in graph["arrows"]} == {"80e452c0-c85d-4df8-b71c-468d56021270"}


@when("the service checkpoints a no-effect deletion without a captured content action")
def checkpoint_no_effect_deletion(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    changes_state["no_effect_before"] = read_projection_snapshot(real_api_client, real_backend_state)
    payload = batch(changes_state["checkpoint"], f"lifecycle-no-effect-{uuid4()}")
    payload.update(format_version=3, inputs=[], deleted_concepts=[LIFECYCLE_CONCEPT_ID])
    response = real_api_client.post(
        f"/internal/knowledgebases/{real_backend_state.music.slug}/delta", headers=service_headers(real_backend_state), json=payload,
    )
    assert response.status_code == 200, response.text
    changes_state["checkpoint"] = response.json()["checkpoint"]


@then("no deletion activity exists and both concepts their arrow and their wikis survive")
def read_no_effect_deletion(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    graph = read_projection_snapshot(real_api_client, real_backend_state)
    assert graph["checkpoint"] == changes_state["checkpoint"]
    assert graph["concepts"] == changes_state["no_effect_before"]["concepts"]
    assert graph["arrows"] == changes_state["no_effect_before"]["arrows"]
    assert read_changes(real_api_client, real_backend_state, changes_state)["items"] == []


@then("current access grants and revocations govern that exact retained deletion")
def lifecycle_access_uses_current_membership(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    state, client = real_backend_state, real_api_client
    outsider = changes_account_headers(client, state.outsider.email, state.outsider_password)
    path = f"/knowledgebases/{state.music.slug}/changes"
    assert client.get(path, headers=outsider).status_code == 403
    state.knowledgebases.assign_team(state.music.kb_id, state.team_b.team_id)
    granted = client.get(path, headers=outsider)
    assert granted.status_code == 200, granted.text
    assert granted.json()["items"] == [changes_state["retained_lifecycle"]]
    admin = changes_account_headers(client, state.admin_email, state.admin_password)
    revoked = client.delete(f"/registry/knowledgebases/{state.music.kb_id}/teams/{state.team_b.team_id}", headers=admin)
    assert revoked.status_code == 204, revoked.text
    assert client.get(path, headers=outsider).status_code == 403
    assert read_changes(client, state, changes_state)["items"] == [changes_state["retained_lifecycle"]]


@then("the exact deletion remains readable without extending its expiry")
def read_deletion_at_retention_boundary(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    assert read_changes(real_api_client, real_backend_state, changes_state)["items"] == [changes_state["retained_lifecycle"]]


@then("the deletion group and its contributors are physically removed while surviving content remains")
def read_physically_expired_deletion(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    state = real_backend_state
    assert read_changes(real_api_client, state, changes_state)["items"] == []
    identity = changes_state["retained_lifecycle"]["group_id"]
    with state.typedb.open_database(state.typedb.config.database_name(state.music.slug)) as db:
        with db.transaction("read") as tx:
            groups = tx.execute(f'match $group isa activity_group, has activity_group_id "{identity}"; fetch {{"id": $group.activity_group_id}};')
            contributors = tx.execute(f'match $actor isa activity_contributor, has activity_group_id "{identity}"; fetch {{"id": $actor.activity_group_id}};')
    assert groups == []
    assert contributors == []
    graph = read_projection_snapshot(real_api_client, state)
    survivor, = graph["concepts"]
    assert survivor["concept_uuid"] == "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
    assert survivor["wiki_content"] == "A jazz trumpeter."
    assert graph["arrows"] == []


@given(parsers.parse('a concept with "{ownership}" wiki ownership is ready for deletion'))
def seed_lifecycle_wiki_ownership(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any], ownership: str,
) -> None:
    assert ownership in {"absent", "empty"}
    payload = batch(changes_state["checkpoint"], f"lifecycle-wiki-ownership-{uuid4()}")
    payload["concepts"] = [deepcopy(LIFECYCLE_CONCEPT)]
    if ownership == "empty":
        payload["wikis"] = [{"concept_uuid": LIFECYCLE_CONCEPT_ID, "wiki_content": ""}]
    response = real_api_client.post(
        f"/internal/knowledgebases/{real_backend_state.music.slug}/delta", headers=service_headers(real_backend_state), json=payload,
    )
    assert response.status_code == 200, response.text
    changes_state.update(checkpoint=response.json()["checkpoint"], created_wiki_owned=ownership == "empty")


@when("the service projects pending wiki writing and concept deletion together")
def project_wiki_written_then_deleted_in_same_prefix(
    real_backend_state: SimpleNamespace, real_api_client: TestClient,
    changes_state: dict[str, Any], changes_clock: ChangesClock,
) -> None:
    state, client, scenario = real_backend_state, real_api_client, changes_state
    before = read_projection_snapshot(client, state)
    actor = scenario["alice"]
    common = {
        "kind": "action", "capture_id": "ba52d81e-a3b8-4636-b066-edaa25f31290",
        "actor": {"user_id": actor.user_id, "name": actor.name, "avatar": {"initials": "Al", "color": "#14B8A6"}},
        "occurred_at": changes_clock.now().isoformat(), "target_ids": [LIFECYCLE_CONCEPT_ID],
    }
    writing = {
        **common, "capture_ordinal": 1, "action_id": str(uuid4()), "command_id": str(uuid4()), "command_kind": "wiki-edit",
        "changes": [{"object_id": LIFECYCLE_CONCEPT_ID, "object_kind": "wiki", "label": "Nina Simone", "property": "content",
                     "before": {"sha256": sha256(b"").hexdigest()}, "after": {"sha256": sha256(b"Never retain this deleted wiki text.").hexdigest()}}],
    }
    deletion = {
        **common, "capture_ordinal": 2, "action_id": str(uuid4()), "command_id": str(uuid4()), "command_kind": "delete",
        "changes": [lifecycle_record_change("concept", deepcopy(LIFECYCLE_CONCEPT), deleted=True)],
    }
    payload = batch(scenario["checkpoint"], f"lifecycle-wiki-prefix-{uuid4()}")
    # The live concept is gone at capture, so no current wiki value survives in
    # the sparse delta. Earlier trusted input evidence still establishes scope.
    payload.update(format_version=3, inputs=[writing, deletion], deleted_concepts=[LIFECYCLE_CONCEPT_ID])
    response = client.post(f"/internal/knowledgebases/{state.music.slug}/delta", headers=service_headers(state), json=payload)
    assert response.status_code == 200, response.text
    scenario.update(
        checkpoint=response.json()["checkpoint"], lifecycle_before=before, lifecycle_action=deletion,
        lifecycle_ordinal=2, lifecycle_payload=payload, created_wiki_owned=True,
    )


@when(parsers.parse('the collaboration service requests startup with activity capture capability "{capability}"'))
def request_lifecycle_startup_capability(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any], capability: str,
) -> None:
    changes_state["capability_response"] = real_api_client.get(
        f"/internal/knowledgebases/{real_backend_state.music.slug}/startup-status",
        headers=service_headers(real_backend_state),
        params={} if capability == "missing" else {"activity_capture_format": capability},
    )


@then(parsers.parse('startup "{result}" the lifecycle-aware collaboration contract'))
def read_lifecycle_startup_capability(changes_state: dict[str, Any], result: str) -> None:
    response = changes_state["capability_response"]
    if result == "rejects":
        assert response.status_code == 409, response.text
        assert response.json() == {"detail": {"errorCode": "ACTIVITY_BACKEND_INCOMPATIBLE"}}
    else:
        assert result == "admits"
        assert response.status_code == 200, response.text
        assert response.json()["activity_capture_format"] == ACTIVITY_CAPTURE_FORMAT
        assert response.json()["supported_semantic_formats"] == [1, 2, 3]


@when(parsers.parse('Alice saves wiki writing and graph "{lifecycle}" in one mixed command'))
def project_mixed_wiki_lifecycle(
    real_backend_state: SimpleNamespace, real_api_client: TestClient,
    changes_state: dict[str, Any], changes_clock: ChangesClock, lifecycle: str,
) -> None:
    assert lifecycle in {"creation", "deletion"}
    state, client, scenario = real_backend_state, real_api_client, changes_state
    before = read_projection_snapshot(client, state)
    payload = batch(scenario["checkpoint"], f"changes-mixed-lifecycle-{uuid4()}")
    if lifecycle == "creation":
        captured = [lifecycle_record_change("concept", deepcopy(LIFECYCLE_CONCEPT), deleted=False),
                    lifecycle_record_change("arrow", deepcopy(LIFECYCLE_ARROW), deleted=False)]
        payload.update(concepts=[deepcopy(LIFECYCLE_CONCEPT)], arrows=[deepcopy(LIFECYCLE_ARROW)])
    else:
        captured = [lifecycle_record_change("concept", scenario["boundary_other"], deleted=True),
                    lifecycle_record_change("arrow", scenario["boundary_arrow"], deleted=True)]
        payload["deleted_concepts"] = ["8e7b41f6-20e6-4053-8655-f9fe96b21270"]
    wiki_id = "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
    writing = "A jazz trumpeter whose wiki survives the mixed command."
    captured.append({
        "object_id": wiki_id, "object_kind": "wiki", "label": "Miles Davis", "property": "content",
        "before": {"sha256": sha256(b"A jazz trumpeter.").hexdigest()},
        "after": {"sha256": sha256(writing.encode()).hexdigest()},
    })
    actor = scenario["alice"]
    action = {
        "kind": "action", "capture_id": "ba52d81e-a3b8-4636-b066-edaa25f31290", "capture_ordinal": 1,
        "action_id": str(uuid4()), "command_id": str(uuid4()), "command_kind": "wiki-edit",
        "target_ids": sorted({change["object_id"] for change in captured}),
        "actor": {"user_id": actor.user_id, "name": actor.name, "avatar": {"initials": "Al", "color": "#14B8A6"}},
        "occurred_at": changes_clock.now().isoformat(), "changes": captured,
    }
    payload.update(format_version=3, inputs=[action], wikis=[{"concept_uuid": wiki_id, "wiki_content": writing}])
    response = client.post(f"/internal/knowledgebases/{state.music.slug}/delta", headers=service_headers(state), json=payload)
    assert response.status_code == 200, response.text
    scenario.update(
        checkpoint=response.json()["checkpoint"], lifecycle_before=before, lifecycle_action=action,
        mixed_lifecycle_category=lifecycle, mixed_lifecycle_writing=writing,
    )


@then("the mixed command checkpoints its exact graph effects and preserves the surviving wiki writing")
def read_mixed_lifecycle_content(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    graph = read_projection_snapshot(real_api_client, real_backend_state)
    assert graph["checkpoint"] == changes_state["checkpoint"]
    assert graph["checkpoint"]["applied_sequence"] == changes_state["lifecycle_before"]["checkpoint"]["applied_sequence"] + 1
    concepts = {concept["concept_uuid"]: concept for concept in graph["concepts"]}
    arrows = {arrow["arrow_uuid"]: arrow for arrow in graph["arrows"]}
    miles_id = "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
    assert concepts[miles_id]["wiki_content"] == changes_state["mixed_lifecycle_writing"]
    original = next(concept for concept in changes_state["lifecycle_before"]["concepts"] if concept["concept_uuid"] == miles_id)
    assert {key: value for key, value in concepts[miles_id].items() if key not in {"wiki_content", "updated_at"}} == {
        key: value for key, value in original.items() if key not in {"wiki_content", "updated_at"}
    }
    if changes_state["mixed_lifecycle_category"] == "creation":
        assert set(concepts) == {miles_id, "8e7b41f6-20e6-4053-8655-f9fe96b21270", LIFECYCLE_CONCEPT_ID}
        assert set(arrows) == {"80e452c0-c85d-4df8-b71c-468d56021270", LIFECYCLE_ARROW_ID}
        assert {key: concepts[LIFECYCLE_CONCEPT_ID][key] for key in LIFECYCLE_CONCEPT} == LIFECYCLE_CONCEPT
        assert {key: arrows[LIFECYCLE_ARROW_ID][key] for key in LIFECYCLE_ARROW} == LIFECYCLE_ARROW
    else:
        assert set(concepts) == {miles_id}
        assert arrows == {}
        wiki = real_api_client.get(
            f"/knowledgebases/{real_backend_state.music.slug}/concepts/8e7b41f6-20e6-4053-8655-f9fe96b21270/wiki",
            headers=changes_state["reader_headers"],
        )
        assert wiki.status_code == 404, wiki.text


@then(parsers.parse('the reader sees the mixed command\'s one completed "{lifecycle}" summary without retaining wiki fingerprints'))
def read_one_mixed_lifecycle_summary(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any], lifecycle: str,
) -> None:
    assert lifecycle == changes_state["mixed_lifecycle_category"]
    entries = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    entry, = [item for item in entries if item["category"] == lifecycle]
    wiki, = [item for item in entries if item["category"] == "wiki"]
    assert len(entries) == 2
    assert_generic_wiki_entry(wiki, "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270", "Miles Davis")
    assert_lifecycle_entry(entry, changes_state, real_backend_state.music.kb_id)
    assert entry["command_kind"] == "wiki-edit"
    assert "sha256" not in json.dumps(entry)
    assert changes_state["mixed_lifecycle_writing"] not in json.dumps(entry)


PROPERTY_CONCEPT_ID = "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
PROPERTY_ARROW_ID = "80e452c0-c85d-4df8-b71c-468d56021270"


def submit_property_command(
    state: SimpleNamespace, client: TestClient, scenario: dict[str, Any], clock: ChangesClock,
    *, concepts: list[dict[str, Any]], arrows: list[dict[str, Any]], captured: list[dict[str, Any]],
) -> None:
    payload = batch(scenario["checkpoint"], f"changes-properties-{uuid4()}")
    ordinal = scenario.get("action_ordinal", 0) + 1
    actor = scenario["alice"]
    action = {
        "kind": "action", "capture_id": "ba52d81e-a3b8-4636-b066-edaa25f3d37b",
        "capture_ordinal": ordinal, "action_id": str(uuid4()), "command_id": str(uuid4()),
        "command_kind": "set-field", "target_ids": list(dict.fromkeys(change["object_id"] for change in captured)),
        "actor": {"user_id": actor.user_id, "name": actor.name, "avatar": {"initials": "Al", "color": "#14B8A6"}},
        "occurred_at": clock.now().isoformat(), "changes": captured,
    }
    payload.update(format_version=3, concepts=concepts, arrows=arrows, inputs=[action])
    response = client.post(
        f"/internal/knowledgebases/{state.music.slug}/delta", headers=service_headers(state), json=payload,
    )
    assert response.status_code == 200, response.text
    scenario.update(
        property_action=action, property_payload=payload, projection=response,
        checkpoint=response.json()["checkpoint"], action_ordinal=ordinal,
    )


def property_change(field: str, before: Any, after: Any, *, arrow: bool = False) -> dict[str, Any]:
    return {
        "object_id": PROPERTY_ARROW_ID if arrow else PROPERTY_CONCEPT_ID,
        "object_kind": "arrow" if arrow else "concept", "label": "performs with" if arrow else "Miles Davis",
        "property": field, "before": before, "after": after,
    }


@when(parsers.parse('Alice saves the supported property command "{operation}"'))
def save_supported_property_command(
    real_backend_state: SimpleNamespace, real_api_client: TestClient,
    changes_state: dict[str, Any], changes_clock: ChangesClock, operation: str,
) -> None:
    commands = {
        "birth year correction": ([{"concept_uuid": PROPERTY_CONCEPT_ID, "birth_year": 1971}], [],
                                  [property_change("birth_year", 1970, 1971)]),
        "optional birth year clear": ([{"concept_uuid": PROPERTY_CONCEPT_ID, "birth_year": None}], [],
                                     [property_change("birth_year", 1970, None)]),
        "concept description": ([{"concept_uuid": PROPERTY_CONCEPT_ID, "description": "Trumpeter and composer."}], [],
                                [property_change("description", "Trumpeter.", "Trumpeter and composer.")]),
        "arrow description empty": ([], [{"arrow_uuid": PROPERTY_ARROW_ID, "description": ""}],
                                    [property_change("description", "Shared performance.", "", arrow=True)]),
        "arrow direction flip": ([], [{"arrow_uuid": PROPERTY_ARROW_ID, "flipped_direction": True}],
                                 [property_change("flipped_direction", False, True, arrow=True)]),
        "saved unplaced appearance": ([{"concept_uuid": PROPERTY_CONCEPT_ID, "is_unplaced": True}], [],
                                      [property_change("is_unplaced", False, True)]),
        "multiple concept properties": ([{"concept_uuid": PROPERTY_CONCEPT_ID, "birth_year": 1971, "description": "Trumpeter and composer."}], [],
                                        [property_change("birth_year", 1970, 1971),
                                         property_change("description", "Trumpeter.", "Trumpeter and composer.")]),
        "musician to band": ([{"concept_uuid": PROPERTY_CONCEPT_ID, "type_name": "band", "birth_year": None, "formed_year": 2000}], [],
                             [property_change("typed", {"type_name": "musician", "birth_year": 1970},
                                              {"type_name": "band", "formed_year": 2000})]),
    }
    concepts, arrows, captured = commands[operation]
    changes_state["property_before"] = read_projection_snapshot(real_api_client, real_backend_state)
    submit_property_command(real_backend_state, real_api_client, changes_state, changes_clock,
                            concepts=concepts, arrows=arrows, captured=captured)


@then("its exact saved values are checkpointed without changing omitted graph or wiki fields")
def read_saved_property_values(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    graph = read_projection_snapshot(real_api_client, real_backend_state)
    assert graph["checkpoint"] == changes_state["checkpoint"]
    before = changes_state["property_before"]
    assert len(graph["concepts"]) == len(before["concepts"]) == 2
    assert len(graph["arrows"]) == len(before["arrows"]) == 1
    artist = next(record for record in graph["concepts"] if record["concept_uuid"] == PROPERTY_CONCEPT_ID)
    original = next(record for record in before["concepts"] if record["concept_uuid"] == PROPERTY_CONCEPT_ID)
    for field in ("concept_uuid", "label", "position_x", "position_y", "wiki_content", "created_at"):
        assert artist[field] == original[field]
    assert next(record for record in graph["concepts"] if record["concept_uuid"] != PROPERTY_CONCEPT_ID) == next(
        record for record in before["concepts"] if record["concept_uuid"] != PROPERTY_CONCEPT_ID)
    arrow, = graph["arrows"]
    original_arrow, = before["arrows"]
    for field in ("arrow_uuid", "type_name", "source_concept_uuid", "target_concept_uuid", "label_forward", "label_backward", "created_at"):
        assert arrow[field] == original_arrow[field]
    changes_by_field = {
        (change["object_kind"], change["object_id"], change["property"]): change
        for change in changes_state["property_action"]["changes"]
    }
    for change in changes_by_field.values():
        saved = arrow if change["object_kind"] == "arrow" else artist
        if change["property"] == "typed":
            assert saved["type_name"] == "band"
            assert saved["formed_year"] == 2000
            assert "birth_year" not in saved
        else:
            assert saved.get(change["property"]) == change["after"]
    if ("concept", PROPERTY_CONCEPT_ID, "description") not in changes_by_field:
        assert artist["description"] == original["description"]
    if ("arrow", PROPERTY_ARROW_ID, "description") not in changes_by_field:
        assert arrow["description"] == original_arrow["description"]
    if not {("concept", PROPERTY_CONCEPT_ID, field) for field in ("birth_year", "typed")} & changes_by_field.keys():
        assert artist["birth_year"] == original["birth_year"]
    if ("arrow", PROPERTY_ARROW_ID, "flipped_direction") not in changes_by_field:
        assert arrow["flipped_direction"] == original_arrow["flipped_direction"]


def assert_saved_property_entry(entry: dict[str, Any], scenario: dict[str, Any], category: str) -> None:
    action = scenario["property_action"]
    assert entry["category"] == category
    assert entry["command_kind"] == "set-field"
    assert entry["status"] == "completed"
    assert entry["details"]["action_id"] == action["action_id"]
    assert entry["details"]["command_id"] == action["command_id"]
    assert entry["details"]["target_ids"] == action["target_ids"]
    assert entry["details"]["changes"] == action["changes"]
    assert entry["targets"] == list({(change["object_kind"], change["object_id"]): {
        "object_id": change["object_id"], "object_kind": change["object_kind"], "label": change["label"],
    } for change in action["changes"]}.values())
    contributor, = entry["contributors"]
    assert contributor["user_id"] == scenario["alice"].user_id
    assert contributor["name"] == "Alice Vermeer"
    assert contributor["avatar"] == action["actor"]["avatar"]
    assert entry["latest_content_at"] == action["occurred_at"].replace("+00:00", "Z")
    assert "has_wiki" not in json.dumps(entry["details"])


@then(parsers.parse('the reader sees one completed "{category}" action with the original command and exact logical changes'))
def read_one_saved_property_action(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any], category: str,
) -> None:
    entry, = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    assert_saved_property_entry(entry, changes_state, category)


@when("the reader records that saved property action")
def remember_saved_property_action(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    entry, = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    assert_saved_property_entry(entry, changes_state, "type-change")
    changes_state["retained_property"] = entry


@when("the service replays the property input and repeats already-absent source-type tombstones")
def repeat_property_transport(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    payload = deepcopy(changes_state["property_payload"])
    url = f"/internal/knowledgebases/{real_backend_state.music.slug}/delta"
    replay = real_api_client.post(url, headers=service_headers(real_backend_state), json=payload)
    assert replay.status_code == 200, replay.text
    payload.update(sequence=changes_state["checkpoint"]["applied_sequence"] + 1, batch_id=f"changes-property-prefix-{uuid4()}")
    response = real_api_client.post(url, headers=service_headers(real_backend_state), json=payload)
    assert response.status_code == 200, response.text
    changes_state["checkpoint"] = response.json()["checkpoint"]


@then("only the original type-change action remains with its musician values and band values")
def read_repeated_type_property(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    entry, = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    assert entry == changes_state["retained_property"]
    assert_saved_property_entry(entry, changes_state, "type-change")


@when("Alice saves a sparse property transport with equal values and no description update")
def save_equal_property_transport(
    real_backend_state: SimpleNamespace, real_api_client: TestClient,
    changes_state: dict[str, Any], changes_clock: ChangesClock,
) -> None:
    submit_property_command(real_backend_state, real_api_client, changes_state, changes_clock,
                            concepts=[{"concept_uuid": PROPERTY_CONCEPT_ID, "birth_year": 1970}], arrows=[],
                            captured=[property_change("birth_year", 1970, 1970)])


@then("only one movement remains from (12, 34) to (37, 34) with the original saved properties")
def read_unchanged_property_movement(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    entry, = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    assert_horizontal_movement(entry, real_backend_state, changes_state, before_x=12, after_x=37, dx=25)
    graph = read_projection_snapshot(real_api_client, real_backend_state)
    artist = next(record for record in graph["concepts"] if record["concept_uuid"] == PROPERTY_CONCEPT_ID)
    assert artist["birth_year"] == 1970
    assert artist["description"] == "Trumpeter."
    assert artist["wiki_content"] == "A jazz trumpeter."


@given(parsers.parse('an authorized DEMAND problem has code "{code}" and domains "{first}" and "{second}"'))
def seed_property_collection(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
    code: str, first: str, second: str,
) -> None:
    kb = real_backend_state.knowledgebases.create_kb("Property collections", "demand")
    real_backend_state.knowledgebases.assign_team(kb.kb_id, real_backend_state.team_a.team_id)
    state = SimpleNamespace(**{**vars(real_backend_state), "music": kb})
    graph = real_api_client.get(f"/internal/knowledgebases/{kb.slug}/graph", headers=service_headers(state))
    assert graph.status_code == 200, graph.text
    payload = batch(graph.json()["checkpoint"], f"changes-collection-seed-{uuid4()}")
    payload["concepts"] = [{"concept_uuid": PROPERTY_CONCEPT_ID, "type_name": "problem", "label": "Miles Davis",
                            "code": code, "domain": [first, second], "description": "Preserved problem.",
                            "position_x": 12, "position_y": 34}]
    response = real_api_client.post(f"/internal/knowledgebases/{kb.slug}/delta", headers=service_headers(state), json=payload)
    assert response.status_code == 200, response.text
    changes_state.update(property_state=state, checkpoint=response.json()["checkpoint"])


@when(parsers.parse('Alice changes only the problem code to "{code}"'))
def save_collection_omission(
    real_api_client: TestClient, changes_state: dict[str, Any], changes_clock: ChangesClock, code: str,
) -> None:
    submit_property_command(changes_state["property_state"], real_api_client, changes_state, changes_clock,
                            concepts=[{"concept_uuid": PROPERTY_CONCEPT_ID, "code": code}], arrows=[],
                            captured=[property_change("code", "P1", code)])


@then("the saved domains remain unchanged and only the code change is retained")
def read_preserved_collection(real_api_client: TestClient, changes_state: dict[str, Any]) -> None:
    state = changes_state["property_state"]
    graph = read_projection_snapshot(real_api_client, state)
    problem, = graph["concepts"]
    assert problem["code"] == "P2"
    assert sorted(problem["domain"]) == ["Data Governance", "DataOps"]
    entry, = read_changes(real_api_client, state, changes_state)["items"]
    assert_saved_property_entry(entry, changes_state, "property")


@when("Alice clears the problem code and domain collection in one command")
def save_collection_clear(
    real_api_client: TestClient, changes_state: dict[str, Any], changes_clock: ChangesClock,
) -> None:
    submit_property_command(changes_state["property_state"], real_api_client, changes_state, changes_clock,
                            concepts=[{"concept_uuid": PROPERTY_CONCEPT_ID, "code": None, "domain": []}], arrows=[],
                            captured=[property_change("code", "P2", None),
                                      property_change("domain", ["DataOps", "Data Governance"], [])])


@then("the saved code is null and domains are empty in one completed action with both actual clears")
def read_cleared_collection(real_api_client: TestClient, changes_state: dict[str, Any]) -> None:
    state = changes_state["property_state"]
    graph = read_projection_snapshot(real_api_client, state)
    problem, = graph["concepts"]
    assert graph["checkpoint"] == changes_state["checkpoint"]
    assert problem["code"] is None
    assert problem["domain"] == []
    assert problem["description"] == "Preserved problem."
    assert (problem["position_x"], problem["position_y"]) == (12, 34)
    latest, earlier = read_changes(real_api_client, state, changes_state)["items"]
    assert_saved_property_entry(latest, changes_state, "property")
    assert earlier["details"]["changes"] == [property_change("code", "P1", "P2")]
    assert latest["group_id"] != earlier["group_id"]


@then(parsers.parse('startup "{result}" the property-aware collaboration contract'))
def read_property_startup_capability(changes_state: dict[str, Any], result: str) -> None:
    response = changes_state["capability_response"]
    if result == "rejects":
        assert response.status_code == 409, response.text
        assert response.json() == {"detail": {"errorCode": "ACTIVITY_BACKEND_INCOMPATIBLE"}}
    else:
        assert result == "admits"
        assert response.status_code == 200, response.text
        assert response.json()["activity_capture_format"] == ACTIVITY_CAPTURE_FORMAT
        assert response.json()["supported_semantic_formats"] == [1, 2, 3]


BULK_MILES_ID = "2d6c7c1d-3fd4-4d65-87ec-c3cf11021270"
BULK_NINA_ID = "8e7b41f6-20e6-4053-8655-f9fe96b21270"
BULK_SELECTIONS = {
    "Miles and Nina": [BULK_MILES_ID, BULK_NINA_ID],
    "Nina and Miles": [BULK_NINA_ID, BULK_MILES_ID],
    "Nina only": [BULK_NINA_ID],
}


@when(parsers.parse('Alice saves a "{kind}" position command for "{selection}" ending at ({mx:g}, {my:g}) and ({nx:g}, {ny:g})'))
def save_selected_position_command(
    real_backend_state: SimpleNamespace, real_api_client: TestClient,
    changes_state: dict[str, Any], changes_clock: ChangesClock,
    kind: str, selection: str, mx: float, my: float, nx: float, ny: float,
) -> None:
    state, client, scenario = real_backend_state, real_api_client, changes_state
    scenario.setdefault("position_graph_before", read_projection_snapshot(client, state))
    positions = {BULK_MILES_ID: {"x": mx, "y": my}, BULK_NINA_ID: {"x": nx, "y": ny}}
    targets = BULK_SELECTIONS[selection]
    ordinal = scenario.get("action_ordinal", 0) + 1
    action = {
        "kind": "action", "capture_id": "ba52d81e-a3b8-4636-b066-edaa25f3d37b",
        "capture_ordinal": ordinal, "action_id": str(uuid4()), "command_id": str(uuid4()),
        "command_kind": kind, "target_ids": targets,
        "actor": {"user_id": scenario["alice"].user_id, "name": "Alice Vermeer",
                  "avatar": {"initials": "Al", "color": "#14B8A6"}},
        "occurred_at": changes_clock.now().isoformat(),
        "changes": [{
            "object_id": identity, "object_kind": "concept", "label": scenario["concepts"][identity]["label"],
            "property": "position", "before": dict(scenario["concepts"][identity]["position"]),
            "after": positions[identity],
        } for identity in targets],
    }
    payload = batch(scenario["checkpoint"], f"changes-selected-position-{uuid4()}")
    payload.update(format_version=3, inputs=[action], concepts=[{
        "concept_uuid": identity, "position_x": positions[identity]["x"], "position_y": positions[identity]["y"],
    } for identity in targets])
    response = client.post(
        f"/internal/knowledgebases/{state.music.slug}/delta", headers=service_headers(state), json=payload,
    )
    assert response.status_code == 200, response.text
    scenario.update(checkpoint=response.json()["checkpoint"], projection=response, action_ordinal=ordinal,
                    position_payload=payload)
    scenario.setdefault("position_actions", []).append(action)
    for identity in targets:
        scenario["concepts"][identity]["position"] = positions[identity]


def assert_selected_positions(
    entry: dict[str, Any], actor_id: str, expected: list[tuple[str, str, float, float, float, float]],
    *, kind: str = "move",
) -> None:
    assert entry["command_kind"] == kind
    assert entry["category"] == ("layout" if kind == "layout" else "movement")
    contributor, = entry["contributors"]
    assert contributor["user_id"] == actor_id
    assert contributor["name"] == "Alice Vermeer"
    assert sorted(entry["targets"], key=lambda target: target["object_id"]) == sorted(
        [{"object_id": identity, "object_kind": "concept", "label": label} for identity, label, *_ in expected],
        key=lambda target: target["object_id"],
    )
    expected_changes = [{
        "object_id": identity, "object_kind": "concept", "label": label, "property": "position",
        "before": {"x": bx, "y": by}, "after": {"x": ax, "y": ay},
        "displacement": {"x": ax - bx, "y": ay - by},
    } for identity, label, bx, by, ax, ay in expected]
    assert sorted(entry["details"]["changes"], key=lambda change: change["object_id"]) == sorted(
        expected_changes, key=lambda change: change["object_id"],
    )


@when("the reader remembers the selected movement group")
def remember_selected_movement(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    entry, = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    changes_state["first_bulk"] = entry


@then(parsers.parse('the reader sees "{result}" with exact selected movement results'))
def read_selected_movement_grouping(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any], result: str,
) -> None:
    entries = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    actor_id = changes_state["alice"].user_id
    if result == "one original group":
        entry, = entries
        assert entry["group_id"] == changes_state["first_bulk"]["group_id"]
        assert_selected_positions(entry, actor_id, [
            (BULK_MILES_ID, "Miles Davis", 12, 34, 37, 25), (BULK_NINA_ID, "Nina Simone", 100, 34, 125, 25),
        ])
        assert entry["summary"].startswith("Moved 2 ")
    else:
        latest, first = entries
        assert first["group_id"] == changes_state["first_bulk"]["group_id"]
        assert latest["group_id"] != first["group_id"]
        assert_selected_positions(first, actor_id, [
            (BULK_MILES_ID, "Miles Davis", 12, 34, 22, 30), (BULK_NINA_ID, "Nina Simone", 100, 34, 110, 30),
        ])
        if result == "separate bulk":
            assert_selected_positions(latest, actor_id, [
                (BULK_MILES_ID, "Miles Davis", 22, 30, 37, 25), (BULK_NINA_ID, "Nina Simone", 110, 30, 125, 25),
            ])
        else:
            assert result == "separate subset"
            assert_selected_positions(latest, actor_id, [(BULK_NINA_ID, "Nina Simone", 110, 30, 125, 25)])


@then("all saved position pairs preserve unrelated graph and wiki values")
def selected_positions_preserve_unrelated_content(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    graph = read_projection_snapshot(real_api_client, real_backend_state)
    assert graph["checkpoint"] == changes_state["checkpoint"]
    before = {item["concept_uuid"]: item for item in changes_state["position_graph_before"]["concepts"]}
    for item in graph["concepts"]:
        assert {key: value for key, value in item.items() if key not in {"position_x", "position_y", "updated_at"}} == {
            key: value for key, value in before[item["concept_uuid"]].items()
            if key not in {"position_x", "position_y", "updated_at"}
        }
        assert {"x": item["position_x"], "y": item["position_y"]} == changes_state["concepts"][item["concept_uuid"]]["position"]
    assert graph["arrows"] == changes_state["position_graph_before"]["arrows"]


@then("the original bulk row shows only Nina's meaningful net movement")
def read_partial_zero_selected_movement(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    entry, = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    assert entry["group_id"] == changes_state["first_bulk"]["group_id"]
    assert entry["summary"] == "Moved Nina Simone"
    assert_selected_positions(entry, changes_state["alice"].user_id, [(BULK_NINA_ID, "Nina Simone", 100, 34, 125, 25)])


@then("Nina's new single-target drag does not continue the original bulk selection")
def read_subset_after_partial_zero(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    latest, first = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    assert latest["group_id"] != first["group_id"] == changes_state["first_bulk"]["group_id"]
    assert_selected_positions(latest, changes_state["alice"].user_id, [(BULK_NINA_ID, "Nina Simone", 125, 25, 130, 20)])
    assert_selected_positions(first, changes_state["alice"].user_id, [(BULK_NINA_ID, "Nina Simone", 100, 34, 125, 25)])


@then("the original bulk group is absent from the feed and known-ID refresh")
def read_hidden_zero_bulk(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    assert read_changes(real_api_client, real_backend_state, changes_state)["items"] == []
    identity = changes_state["first_bulk"]["group_id"]
    response = real_api_client.get(f"/knowledgebases/{real_backend_state.music.slug}/changes/entries",
                                   headers=changes_state["reader_headers"], params=[("group_ids", identity)])
    assert response.status_code == 200, response.text
    assert response.json()["items"] == []
    assert response.json()["missing_ids"] == [identity]


@when("Bob saves an intervening concept label while Alice's selected movement remains eligible")
def bob_renames_selected_member(
    real_backend_state: SimpleNamespace, real_api_client: TestClient,
    changes_state: dict[str, Any], changes_clock: ChangesClock,
) -> None:
    project_saved_non_movement_edit(real_backend_state, real_api_client, changes_state, changes_clock,
                                   edit="concept label", actor="bob")


@then("the original bulk group revives with both historical labels and net movement (5, -3)")
def read_revived_selected_movement(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    entry, rename = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    assert entry["group_id"] == changes_state["first_bulk"]["group_id"]
    assert entry["summary"].startswith("Moved 2 ")
    assert_selected_positions(entry, changes_state["alice"].user_id, [
        (BULK_MILES_ID, "Miles Davis", 12, 34, 17, 31), (BULK_NINA_ID, "Nina Simone", 100, 34, 105, 31),
    ])
    assert rename["contributors"][0]["user_id"] == changes_state["bob"].user_id
    graph = read_projection_snapshot(real_api_client, real_backend_state)
    miles, = [item for item in graph["concepts"] if item["concept_uuid"] == BULK_MILES_ID]
    assert miles["label"] == "Miles Dewey Davis"


@when(parsers.parse('"{actor}" saves an intervening selected-target "{property}"'))
def intervene_in_selected_movement(
    real_backend_state: SimpleNamespace, real_api_client: TestClient,
    changes_state: dict[str, Any], changes_clock: ChangesClock, actor: str, property: str,
) -> None:
    if property == "label":
        project_saved_non_movement_edit(real_backend_state, real_api_client, changes_state, changes_clock,
                                       edit="concept label", actor=actor.lower())
    else:
        assert property == "position"
        project_movement(real_backend_state, real_api_client, changes_state, changes_clock,
                         actor=changes_state[actor.lower()], concept_id=BULK_MILES_ID, x=27, y=30)


@then(parsers.parse('the selected movement has "{boundary}" around that saved action'))
def read_selected_interruption(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any], boundary: str,
) -> None:
    entries = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    if boundary == "one original group":
        latest, middle = entries
        assert latest["group_id"] == changes_state["first_bulk"]["group_id"]
        assert_selected_positions(latest, changes_state["alice"].user_id, [
            (BULK_MILES_ID, "Miles Davis", 12, 34, 37, 25), (BULK_NINA_ID, "Nina Simone", 100, 34, 125, 25),
        ])
        assert middle["category"] == "rename"
    else:
        assert boundary == "separate groups"
        latest, middle, first = entries
        assert latest["group_id"] != first["group_id"] == changes_state["first_bulk"]["group_id"]
        action = changes_state["position_actions"][-1]
        expected = [(change["object_id"], change["label"], change["before"]["x"], change["before"]["y"],
                     change["after"]["x"], change["after"]["y"]) for change in reversed(action["changes"])]
        assert_selected_positions(latest, changes_state["alice"].user_id, expected)
        assert_selected_positions(first, changes_state["alice"].user_id, [
            (BULK_MILES_ID, "Miles Davis", 12, 34, 22, 30), (BULK_NINA_ID, "Nina Simone", 100, 34, 110, 30),
        ])


@then("the reader sees two completed final layout summaries separate from the manual movement")
def read_distinct_final_layouts(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    latest, first_layout, manual = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    assert len({latest["group_id"], first_layout["group_id"], manual["group_id"]}) == 3
    assert manual["group_id"] == changes_state["first_bulk"]["group_id"]
    assert_selected_positions(first_layout, changes_state["alice"].user_id, [
        (BULK_NINA_ID, "Nina Simone", 110, 30, 125, 25), (BULK_MILES_ID, "Miles Davis", 22, 30, 37, 25),
    ], kind="layout")
    assert_selected_positions(latest, changes_state["alice"].user_id, [
        (BULK_MILES_ID, "Miles Davis", 37, 25, 50, 20), (BULK_NINA_ID, "Nina Simone", 125, 25, 140, 20),
    ], kind="layout")
    for entry, action in [(latest, changes_state["position_actions"][2]), (first_layout, changes_state["position_actions"][1])]:
        assert entry["status"] == "completed"
        assert entry["summary"] == "Laid out 2 concepts"
        assert entry["details"]["action_id"] == action["action_id"]
        assert entry["details"]["command_id"] == action["command_id"]
        assert entry["details"]["target_ids"] == action["target_ids"]


@then("the reader sees the layout and its undo as two layout summaries by Alice that return the original positions")
def read_layout_and_its_undo(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    undo, layout = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    alice_id = changes_state["alice"].user_id
    assert layout["group_id"] != undo["group_id"]
    assert_selected_positions(layout, alice_id, [
        (BULK_MILES_ID, "Miles Davis", 12, 34, 37, 25), (BULK_NINA_ID, "Nina Simone", 100, 34, 125, 25),
    ], kind="layout")
    assert_selected_positions(undo, alice_id, [
        (BULK_MILES_ID, "Miles Davis", 37, 25, 12, 34), (BULK_NINA_ID, "Nina Simone", 125, 25, 100, 34),
    ], kind="layout")
    for entry, action in [(undo, changes_state["position_actions"][1]), (layout, changes_state["position_actions"][0])]:
        assert entry["details"]["action_id"] == action["action_id"]
        assert entry["details"]["command_id"] == action["command_id"]
    graph = read_projection_snapshot(real_api_client, real_backend_state)
    positions = {item["concept_uuid"]: (item["position_x"], item["position_y"]) for item in graph["concepts"]}
    assert positions[BULK_MILES_ID] == (12, 34)
    assert positions[BULK_NINA_ID] == (100, 34)


@when("the service retries the selected command batch and repeats its sparse positions and accepted input")
def replay_selected_position_command(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    changes_state["bulk_before_replay"] = read_changes(real_api_client, real_backend_state, changes_state)
    payload = deepcopy(changes_state["position_payload"])
    response = real_api_client.post(f"/internal/knowledgebases/{real_backend_state.music.slug}/delta",
                                   headers=service_headers(real_backend_state), json=payload)
    assert response.status_code == 200, response.text
    payload.update(sequence=changes_state["checkpoint"]["applied_sequence"] + 1, batch_id=f"repeat-selected-{uuid4()}")
    response = real_api_client.post(f"/internal/knowledgebases/{real_backend_state.music.slug}/delta",
                                   headers=service_headers(real_backend_state), json=payload)
    assert response.status_code == 200, response.text
    changes_state["checkpoint"] = response.json()["checkpoint"]


@then("replay preserves the bulk feed's content markers and expiry")
def replay_keeps_bulk_markers(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    assert read_changes(real_api_client, real_backend_state, changes_state) == changes_state["bulk_before_replay"]


@then(parsers.parse('startup "{result}" the layout-aware collaboration contract'))
def read_layout_startup_capability(changes_state: dict[str, Any], result: str) -> None:
    response = changes_state["capability_response"]
    if result == "rejects":
        assert response.status_code == 409, response.text
        assert response.json() == {"detail": {"errorCode": "ACTIVITY_BACKEND_INCOMPATIBLE"}}
    else:
        assert result == "admits"
        assert response.status_code == 200, response.text
        assert response.json()["activity_capture_format"] == 6
        assert response.json()["supported_semantic_formats"] == [1, 2, 3]


WIKI_TARGETS = {"Miles": BULK_MILES_ID, "Nina": BULK_NINA_ID}


def wiki_entries(client: TestClient, state: SimpleNamespace, scenario: dict[str, Any]) -> list[dict[str, Any]]:
    return [entry for entry in read_changes(client, state, scenario)["items"] if entry["category"] == "wiki"]


def project_wiki_edit(
    state: SimpleNamespace, client: TestClient, scenario: dict[str, Any], clock: ChangesClock,
    *, actor: str, target: str, content: str, occurred_at: datetime | None = None,
) -> None:
    graph = read_projection_snapshot(client, state)
    scenario.setdefault("wiki_graph_before", graph)
    identity = WIKI_TARGETS[target]
    concept = next(item for item in graph["concepts"] if item["concept_uuid"] == identity)
    account = scenario[actor.lower()]
    ordinal = scenario.get("action_ordinal", 0) + 1
    instant = occurred_at or clock.now()
    action = {
        "kind": "action", "capture_id": "ba52d81e-a3b8-4636-b066-edaa25f3d37b", "capture_ordinal": ordinal,
        "action_id": str(uuid4()), "command_id": str(uuid4()), "command_kind": "wiki-edit", "target_ids": [identity],
        "actor": {"user_id": account.user_id, "name": account.name,
                  "avatar": {"initials": "Al", "color": "#14B8A6" if actor == "Alice" else "#FF6B6B"}},
        "occurred_at": instant.isoformat(),
        "changes": [{
            "object_id": identity, "object_kind": "wiki", "label": concept["label"], "property": "content",
            "before": {"sha256": sha256(concept.get("wiki_content", "").encode()).hexdigest()},
            "after": {"sha256": sha256(content.encode()).hexdigest()},
        }],
    }
    payload = batch(scenario["checkpoint"], f"changes-wiki-writing-{uuid4()}")
    payload.update(format_version=3, inputs=[action], wikis=[{"concept_uuid": identity, "wiki_content": content}])
    response = client.post(f"/internal/knowledgebases/{state.music.slug}/delta", headers=service_headers(state), json=payload)
    assert response.status_code == 200, response.text
    scenario.update(checkpoint=response.json()["checkpoint"], action_ordinal=ordinal, wiki_payload=payload)
    scenario.setdefault("wiki_actions", []).append(action)
    scenario.setdefault("wiki_current", {})[identity] = content


@when(parsers.re(r'"(?P<actor>[^"]+)" saves the wiki of "(?P<target>[^"]+)" as "(?P<content>[^"]*)"'))
def save_wiki_writing(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
    changes_clock: ChangesClock, actor: str, target: str, content: str,
) -> None:
    project_wiki_edit(real_backend_state, real_api_client, changes_state, changes_clock,
                      actor=actor, target=target, content=content)


@given(parsers.re(r'Miles has unrecorded starting wiki content "(?P<content>[^"]*)"'))
def seed_wiki_starting_content(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any], content: str,
) -> None:
    saved_wiki_content(real_backend_state, real_api_client, changes_state, content)
    assert read_changes(real_api_client, real_backend_state, changes_state)["items"] == []


def assert_generic_wiki_entry(entry: dict[str, Any], identity: str, label: str) -> None:
    assert entry["category"] == "wiki"
    assert entry["command_kind"] == "wiki-edit"
    assert entry["targets"] == [{"object_id": identity, "object_kind": "wiki", "label": label}]
    assert "wiki" in entry["summary"].lower() and "edit" in entry["summary"].lower()
    assert label in entry["summary"]
    assert entry["details"] == {}
    serialized = json.dumps(entry)
    assert "sha256" not in serialized
    assert "wiki_content" not in serialized
    assert "words_added" not in serialized and "words_removed" not in serialized
    assert "A jazz trumpeter" not in serialized


@then("the reader records one content-free wiki entry attached to Miles Davis")
def remember_first_wiki_entry(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    entry, = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    assert_generic_wiki_entry(entry, BULK_MILES_ID, "Miles Davis")
    assert entry["first_content_at"] == entry["latest_content_at"] == "2026-11-08T12:00:00Z"
    assert entry["expires_at"] == "2027-02-06T12:00:00Z"
    contributor, = entry["contributors"]
    assert contributor["user_id"] == changes_state["alice"].user_id
    assert contributor["name"] == "Alice Vermeer"
    assert contributor["avatar"] == {"initials": "Al", "color": "#14B8A6"}
    assert contributor["last_content_sequence"] == entry["content_sequence"]
    changes_state["first_wiki"] = entry


@then("the same wiki group names both stable accounts with separate contribution markers")
def read_shared_wiki_contributors(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    entry, = wiki_entries(real_api_client, real_backend_state, changes_state)
    original = changes_state["first_wiki"]
    assert entry["group_id"] == original["group_id"]
    assert_generic_wiki_entry(entry, BULK_MILES_ID, "Miles Davis")
    contributors = {person["user_id"]: person for person in entry["contributors"]}
    assert set(contributors) == {changes_state["alice"].user_id, changes_state["bob"].user_id}
    assert contributors[changes_state["alice"].user_id] == original["contributors"][0]
    bob = contributors[changes_state["bob"].user_id]
    assert bob["name"] == "Alice Vermeer"
    assert bob["avatar"] == {"initials": "Al", "color": "#FF6B6B"}
    assert bob["first_content_at"] == bob["latest_content_at"] == "2026-11-08T12:09:59Z"
    assert bob["last_content_sequence"] == entry["content_sequence"] > original["content_sequence"]
    assert entry["first_content_at"] == original["first_content_at"]
    assert entry["latest_content_at"] == "2026-11-08T12:09:59Z"
    changes_state["shared_wiki"] = entry


@then("the shared wiki group renews from its latest edit without refreshing Bob's contribution")
def read_renewed_shared_wiki(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    entry, = wiki_entries(real_api_client, real_backend_state, changes_state)
    assert entry["group_id"] == changes_state["first_wiki"]["group_id"]
    assert entry["first_content_at"] == "2026-11-08T12:00:00Z"
    assert entry["latest_content_at"] == "2026-11-08T12:19:58Z"
    assert entry["expires_at"] == "2027-02-06T12:19:58Z"
    people = {person["user_id"]: person for person in entry["contributors"]}
    previous = {person["user_id"]: person for person in changes_state["shared_wiki"]["contributors"]}
    assert len(entry["contributors"]) == 2
    assert people[changes_state["bob"].user_id] == previous[changes_state["bob"].user_id]
    alice = people[changes_state["alice"].user_id]
    assert alice["first_content_at"] == "2026-11-08T12:00:00Z"
    assert alice["latest_content_at"] == entry["latest_content_at"]
    assert alice["last_content_sequence"] == entry["content_sequence"] > changes_state["shared_wiki"]["content_sequence"]


@then("all current wiki writing is checkpointed without changing unrelated graph values")
def read_current_wiki_and_preserved_graph(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    graph = read_projection_snapshot(real_api_client, real_backend_state)
    assert graph["checkpoint"] == changes_state["checkpoint"]
    before = {item["concept_uuid"]: item for item in changes_state["wiki_graph_before"]["concepts"]}
    assert graph["arrows"] == changes_state["wiki_graph_before"]["arrows"]
    for concept in graph["concepts"]:
        identity = concept["concept_uuid"]
        assert concept.get("wiki_content", "") == changes_state["wiki_current"].get(identity, before[identity].get("wiki_content", ""))
        assert {key: value for key, value in concept.items() if key not in {"wiki_content", "updated_at"}} == {
            key: value for key, value in before[identity].items() if key not in {"wiki_content", "updated_at"}
        }


@then(parsers.parse('the wiki feed has "{result}" with the exact original and latest edit metadata'))
def read_wiki_window_result(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any], result: str,
) -> None:
    entries = wiki_entries(real_api_client, real_backend_state, changes_state)
    original = changes_state["first_wiki"]
    latest_at = changes_state["wiki_actions"][-1]["occurred_at"].replace("+00:00", "Z")
    latest = entries[0]
    assert latest["latest_content_at"] == latest_at
    assert latest["content_sequence"] > original["content_sequence"]
    if result == "one original group":
        assert len(entries) == 1
        assert latest["group_id"] == original["group_id"]
        assert latest["first_content_at"] == original["first_content_at"]
    else:
        assert result == "two distinct groups"
        assert len(entries) == 2
        assert entries[1]["group_id"] == original["group_id"] != latest["group_id"]
        assert entries[1]["latest_content_at"] == original["latest_content_at"]
        assert latest["first_content_at"] == latest_at


@then("two wiki identities remain separate and Miles keeps the original group")
def read_independent_wiki_groups(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    miles, nina = wiki_entries(real_api_client, real_backend_state, changes_state)
    assert_generic_wiki_entry(miles, BULK_MILES_ID, "Miles Davis")
    assert_generic_wiki_entry(nina, BULK_NINA_ID, "Nina Simone")
    assert miles["group_id"] == changes_state["first_wiki"]["group_id"] != nina["group_id"]
    assert miles["first_content_at"] == "2026-11-08T12:00:00Z"
    assert miles["latest_content_at"] == "2026-11-08T12:00:02Z"
    assert nina["first_content_at"] == nina["latest_content_at"] == "2026-11-08T12:00:01Z"


@when("the reader records Alice's movement between wiki contributions")
def remember_movement_between_wiki_writes(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    movement, = [entry for entry in read_changes(real_api_client, real_backend_state, changes_state)["items"]
                 if entry["category"] == "movement"]
    changes_state["wiki_interleaved_movement"] = movement


@then(parsers.parse('Alice\'s movements have "{result}" while the same wiki group survives the graph work'))
def read_graph_wiki_independence(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any], result: str,
) -> None:
    entries = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    wiki, = [entry for entry in entries if entry["category"] == "wiki"]
    assert wiki["group_id"] == changes_state["first_wiki"]["group_id"]
    moves = [entry for entry in entries if entry["category"] == "movement"]
    original = changes_state["wiki_interleaved_movement"]
    if result == "one original group":
        latest, = moves
        assert latest["group_id"] == original["group_id"]
        assert_horizontal_movement(latest, real_backend_state, changes_state, before_x=12, after_x=37, dx=25)
        assert {person["user_id"] for person in wiki["contributors"]} == {
            changes_state["alice"].user_id, changes_state["bob"].user_id,
        }
    else:
        assert result == "two distinct groups"
        latest, first = moves
        assert first["group_id"] == original["group_id"] != latest["group_id"]
        assert_horizontal_movement(first, real_backend_state, changes_state, before_x=12, after_x=22, dx=10)
        assert_horizontal_movement(latest, real_backend_state, changes_state, before_x=22, after_x=37, dx=15)


@then("the restored wiki group is absent from both feed and known-ID refresh")
def read_hidden_wiki_aggregate(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    assert read_changes(real_api_client, real_backend_state, changes_state)["items"] == []
    identity = changes_state["first_wiki"]["group_id"]
    response = real_api_client.get(f"/knowledgebases/{real_backend_state.music.slug}/changes/entries",
                                   headers=changes_state["reader_headers"], params=[("group_ids", identity)])
    assert response.status_code == 200, response.text
    assert response.json()["items"] == []
    assert response.json()["missing_ids"] == [identity]


@then("the original wiki group revives with both actual contributors and its first edit time")
def read_revived_wiki_aggregate(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    entry, = wiki_entries(real_api_client, real_backend_state, changes_state)
    assert entry["group_id"] == changes_state["first_wiki"]["group_id"]
    assert entry["first_content_at"] == "2026-11-08T12:00:00Z"
    assert entry["latest_content_at"] == "2026-11-08T12:00:02Z"
    assert {person["user_id"] for person in entry["contributors"]} == {
        changes_state["alice"].user_id, changes_state["bob"].user_id,
    }
    assert_generic_wiki_entry(entry, BULK_MILES_ID, "Miles Davis")


def assert_wiki_group_physically_absent(state: SimpleNamespace, identity: str) -> None:
    with state.typedb.open_database(state.typedb.config.database_name(state.music.slug)) as db:
        with db.transaction("read") as tx:
            assert tx.execute(f'match $group isa activity_group, has activity_group_id "{identity}"; fetch {{"id": $group.activity_group_id}};') == []
            assert tx.execute(f'match $actor isa activity_contributor, has activity_group_id "{identity}"; fetch {{"id": $actor.activity_group_id}};') == []


@then("a fresh wiki group replaces the definitively expired hidden aggregate")
def read_new_wiki_after_hidden_deadline(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    entry, = wiki_entries(real_api_client, real_backend_state, changes_state)
    assert entry["group_id"] != changes_state["first_wiki"]["group_id"]
    assert entry["first_content_at"] == entry["latest_content_at"] == "2026-11-08T12:10:01Z"
    assert_wiki_group_physically_absent(real_backend_state, changes_state["first_wiki"]["group_id"])


@when("the service retries the accepted wiki batch and cumulative input prefix")
def replay_wiki_input(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    state, client, scenario = real_backend_state, real_api_client, changes_state
    payload = deepcopy(scenario["wiki_payload"])
    response = client.post(f"/internal/knowledgebases/{state.music.slug}/delta", headers=service_headers(state), json=payload)
    assert response.status_code == 200, response.text
    payload.update(sequence=scenario["checkpoint"]["applied_sequence"] + 1, batch_id=f"wiki-recapture-{uuid4()}")
    response = client.post(f"/internal/knowledgebases/{state.music.slug}/delta", headers=service_headers(state), json=payload)
    assert response.status_code == 200, response.text
    scenario["checkpoint"] = response.json()["checkpoint"]


@then("the exact wiki entry and its contribution markers remain unchanged")
def read_unchanged_wiki_markers(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    assert wiki_entries(real_api_client, real_backend_state, changes_state) == [changes_state["first_wiki"]]


@when(parsers.parse('the service projects wiki writing captured at "{instant}"'))
def project_delayed_wiki_input(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
    changes_clock: ChangesClock, instant: str,
) -> None:
    project_wiki_edit(real_backend_state, real_api_client, changes_state, changes_clock, actor="Alice", target="Miles",
                      content="A jazz trumpeter and bandleader.", occurred_at=datetime.fromisoformat(instant.replace("Z", "+00:00")))


@when("the backend retention sweep checks the original wiki deadline")
def sweep_original_wiki_deadline(
    real_backend_state: SimpleNamespace, changes_clock: ChangesClock,
) -> None:
    result = changes.sweep_expired(
        knowledgebases=real_backend_state.knowledgebases, typedb=real_backend_state.typedb,
        clock=changes_clock.now, batch_size=1,
    )
    assert result["failures"] == [], result
    assert result["removed_groups"] == 0
    assert result["removed_contributors"] == 0


@then("the renewed wiki group and participants survive the original retention deadline")
def read_renewed_wiki_after_original_deadline(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    entry, = wiki_entries(real_api_client, real_backend_state, changes_state)
    identity = changes_state["first_wiki"]["group_id"]
    assert entry["group_id"] == identity
    assert entry["first_content_at"] == "2026-11-08T12:00:00Z"
    assert entry["latest_content_at"] == "2026-11-08T12:05:00Z"
    assert entry["expires_at"] == "2027-02-06T12:05:00Z"
    contributor, = entry["contributors"]
    assert contributor["user_id"] == changes_state["alice"].user_id
    assert contributor["latest_content_at"] == entry["latest_content_at"]
    assert contributor["last_content_sequence"] == entry["content_sequence"]
    with real_backend_state.typedb.open_database(real_backend_state.typedb.config.database_name(real_backend_state.music.slug)) as db:
        with db.transaction("read") as tx:
            assert tx.execute(
                f'match $group isa activity_group, has activity_group_id "{identity}"; '
                'fetch {"id": $group.activity_group_id};'
            ) == [{"id": identity}]
            assert tx.execute(
                f'match $actor isa activity_contributor, has activity_group_id "{identity}"; '
                'fetch {"user_id": $actor.activity_user_id};'
            ) == [{"user_id": changes_state["alice"].user_id}]
    read_current_wiki_and_preserved_graph(real_backend_state, real_api_client, changes_state)


@then("the wiki group and participants are physically removed while current writing survives")
def read_expired_wiki_storage(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    assert wiki_entries(real_api_client, real_backend_state, changes_state) == []
    assert_wiki_group_physically_absent(real_backend_state, changes_state["first_wiki"]["group_id"])
    read_current_wiki_and_preserved_graph(real_backend_state, real_api_client, changes_state)


@then("new writing after retention starts a fresh wiki group and first edit time")
def read_new_wiki_after_retention(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    entry, = wiki_entries(real_api_client, real_backend_state, changes_state)
    assert entry["group_id"] != changes_state["first_wiki"]["group_id"]
    assert entry["first_content_at"] == entry["latest_content_at"] == "2027-02-06T12:05:00Z"
    assert entry["expires_at"] == "2027-05-07T12:05:00Z"


@then(parsers.parse('startup "{result}" the wiki-aware collaboration contract'))
def read_wiki_startup_capability(changes_state: dict[str, Any], result: str) -> None:
    response = changes_state["capability_response"]
    if result == "rejects":
        assert response.status_code == 409, response.text
        assert response.json() == {"detail": {"errorCode": "ACTIVITY_BACKEND_INCOMPATIBLE"}}
    else:
        assert result == "admits"
        assert response.status_code == 200, response.text
        assert response.json()["activity_capture_format"] == 6
        assert response.json()["supported_semantic_formats"] == [1, 2, 3]


@then("the one wiki group retains its historical title alongside one real concept rename")
def read_wiki_historical_title_after_rename(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    entries = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    wiki, = [entry for entry in entries if entry["category"] == "wiki"]
    rename, = [entry for entry in entries if entry["category"] == "rename"]
    assert len(entries) == 2
    assert wiki["group_id"] == changes_state["first_wiki"]["group_id"]
    assert_generic_wiki_entry(wiki, BULK_MILES_ID, "Miles Davis")
    assert wiki["first_content_at"] == "2026-11-08T12:00:00Z"
    assert wiki["latest_content_at"] == "2026-11-08T12:00:02Z"
    assert rename["details"]["changes"][0]["before"] == "Miles Davis"
    assert rename["details"]["changes"][0]["after"] == "Miles Dewey Davis"
    graph = read_projection_snapshot(real_api_client, real_backend_state)
    miles = next(item for item in graph["concepts"] if item["concept_uuid"] == BULK_MILES_ID)
    assert miles["label"] == "Miles Dewey Davis"
    assert miles["wiki_content"] == "A jazz trumpeter and bandleader."


@then("both independent actions remain readable with the earlier wiki target unavailable and no historical text")
def read_wiki_before_independent_deletion(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    state, client, scenario = real_backend_state, real_api_client, changes_state
    entries = read_changes(client, state, scenario)["items"]
    assert len(entries) == 2
    wiki, = [entry for entry in entries if entry["category"] == "wiki"]
    deletion, = [entry for entry in entries if entry["category"] == "deletion"]
    assert_generic_wiki_entry(wiki, LIFECYCLE_CONCEPT_ID, "Nina Simone")
    assert_lifecycle_entry(deletion, scenario, state.music.kb_id)
    assert wiki["group_id"] != deletion["group_id"]
    assert wiki["content_sequence"] == wiki["contributors"][0]["last_content_sequence"] == 1
    assert deletion["content_sequence"] == 2
    assert wiki["first_content_at"] == wiki["latest_content_at"] == "2026-11-08T12:00:00Z"
    assert wiki["target_availability"] == [{
        "object_id": LIFECYCLE_CONCEPT_ID, "object_kind": "wiki", "available": False,
    }]
    assert wiki["contributors"][0]["user_id"] == scenario["alice"].user_id
    refresh = client.get(f"/knowledgebases/{state.music.slug}/changes/entries",
                         headers=scenario["reader_headers"], params=[("group_ids", wiki["group_id"])])
    assert refresh.status_code == 200, refresh.text
    assert refresh.json()["items"] == [wiki]
    assert "Never retain this deleted wiki text." not in json.dumps(entries)
    assert "sha256" not in json.dumps(entries)
    with state.typedb.open_database(state.typedb.config.database_name(state.music.slug)) as db:
        with db.transaction("read") as tx:
            stored, = tx.execute(
                f'match $group isa activity_group, has activity_group_id "{wiki["group_id"]}", '
                'has activity_details_json $details; fetch {"details": $details};'
            )
    assert json.loads(stored["details"]) == {
        "before": sha256(b"").hexdigest(),
        "after": sha256(b"Never retain this deleted wiki text.").hexdigest(),
    }


@when("the service projects one mixed command deleting a concept and its wiki content")
def project_wiki_removal_in_deletion_intent(
    real_backend_state: SimpleNamespace, real_api_client: TestClient,
    changes_state: dict[str, Any], changes_clock: ChangesClock,
) -> None:
    state, client, scenario = real_backend_state, real_api_client, changes_state
    before = read_projection_snapshot(client, state)
    actor = scenario["alice"]
    changes_in_command = [
        lifecycle_record_change("concept", scenario["boundary_other"], deleted=True),
        lifecycle_record_change("arrow", scenario["boundary_arrow"], deleted=True),
        {"object_id": BULK_NINA_ID, "object_kind": "wiki", "label": "Nina Simone", "property": "content",
         "before": {"sha256": sha256(b"A jazz pianist and singer.").hexdigest()},
         "after": {"sha256": sha256(b"").hexdigest()}},
    ]
    action = {
        "kind": "action", "capture_id": "ba52d81e-a3b8-4636-b066-edaa25f31290", "capture_ordinal": 1,
        "action_id": str(uuid4()), "command_id": str(uuid4()), "command_kind": "wiki-edit",
        "target_ids": sorted({change["object_id"] for change in changes_in_command}),
        "actor": {"user_id": actor.user_id, "name": actor.name, "avatar": {"initials": "Al", "color": "#14B8A6"}},
        "occurred_at": changes_clock.now().isoformat(), "changes": changes_in_command,
    }
    payload = batch(scenario["checkpoint"], f"wiki-deletion-intent-{uuid4()}")
    payload.update(format_version=3, inputs=[action], deleted_concepts=[BULK_NINA_ID])
    response = client.post(f"/internal/knowledgebases/{state.music.slug}/delta", headers=service_headers(state), json=payload)
    assert response.status_code == 200, response.text
    scenario.update(checkpoint=response.json()["checkpoint"], lifecycle_before=before,
                    lifecycle_action=action, mixed_lifecycle_category="deletion")


@then("only that intentional cascade is retained without duplicate wiki removal")
def read_no_duplicate_wiki_removal(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    entry, = read_changes(real_api_client, real_backend_state, changes_state)["items"]
    assert_lifecycle_entry(entry, changes_state, real_backend_state.music.kb_id)


def filter_group_id(reference: str) -> str:
    return str(uuid5(NAMESPACE_URL, f"kennisbaas:changes-filter:{reference}"))


def insert_filter_record(schema: Any, tx: Any, model: Any, values: dict[str, Any]) -> None:
    fields = schema.fields(model)
    wrapped = {
        name: tuple(fields[name].wrapper(item) for item in value) if fields[name].multi_valued
        else fields[name].wrapper(value)
        for name, value in values.items()
    }
    model.manager(tx).insert(model(**wrapped))


def retained_filter_group(
    schema: Any, tx: Any, *, kb_id: str, reference: str, category: str,
    actors: list[Any], at: datetime, sequence: int, visible: bool = True,
    expired: bool = False, latest_name: str | None = None,
) -> None:
    """Valid retained consumer records, independent of capture/grouping producers."""
    target = {"object_id": BULK_MILES_ID, "object_kind": "concept", "label": "Miles Davis"}
    change: dict[str, Any] = {**target, "property": "position", "before": {"x": 12, "y": 34},
                              "after": {"x": 37, "y": 25}, "displacement": {"x": 25, "y": -9}}
    command = "move"
    summary = "Moved Miles Davis"
    if category == "wiki":
        target = {**target, "object_kind": "wiki"}
        command, summary = "wiki-edit", "Edited the wiki text of Miles Davis"
    elif category == "rename":
        command, summary = "set-field", "Renamed Miles Davis"
        change = {**target, "property": "label", "before": "Miles Davis", "after": "Miles Dewey Davis"}
    elif category == "property":
        command, summary = "set-field", "Updated Miles Davis"
        change = {**target, "property": "birth_year", "before": 1925, "after": 1926}
    elif category == "type-change":
        command, summary = "set-field", "Changed type of Miles Davis"
        change = {**target, "property": "typed", "before": {"type_name": "musician", "birth_year": 1926},
                  "after": {"type_name": "genre"}}
    elif category == "direction":
        command, summary = "set-field", "Changed direction of performs with"
        target = {"object_id": "80e452c0-c85d-4df8-b71c-468d56021270", "object_kind": "arrow", "label": "performs with"}
        change = {**target, "property": "flipped_direction", "before": False, "after": True}
    elif category == "layout":
        command, summary = "layout", "Laid out Miles Davis"
    elif category in {"creation", "deletion"}:
        created = category == "creation"
        command, summary = ("create", "Created Miles Davis") if created else ("delete", "Deleted Miles Davis")
        snapshot = {"concept_uuid": BULK_MILES_ID, "type_name": "musician", "label": "Miles Davis",
                    "position_x": 12, "position_y": 34, "birth_year": 1926}
        change = {**target, "property": "record", "before": None if created else snapshot,
                  "after": snapshot if created else None}
    details = {} if category == "wiki" else {"changes": [change]}
    if category not in {"movement", "rename", "wiki"}:
        details.update(action_id=filter_group_id(f"{reference}:action"),
                       command_id=filter_group_id(f"{reference}:command"), target_ids=[target["object_id"]])
    identity = filter_group_id(reference)
    instant = at.replace(tzinfo=None)
    insert_filter_record(schema, tx, schema.package.ActivityGroup, {
        "activity_group_id": identity, "activity_kb_id": kb_id, "activity_category": category,
        "activity_command_kind": command, "activity_target_id": [target["object_id"]],
        "activity_targets_json": json.dumps([target]), "activity_details_json": json.dumps(details),
        "activity_summary": summary, "activity_first_content_at": instant, "activity_latest_content_at": instant,
        "activity_content_sequence": sequence, "activity_revision": sequence, "activity_status": "completed",
        "activity_visible": visible, "activity_expires_at": instant - timedelta(days=1) if expired else instant + timedelta(days=90),
    })
    for index, actor in enumerate(actors):
        insert_filter_record(schema, tx, schema.package.ActivityContributor, {
            "activity_contributor_id": f"{identity}:{actor.user_id}", "activity_group_id": identity,
            "activity_user_id": actor.user_id, "activity_name": latest_name or actor.name,
            "activity_avatar_initials": "Al" if index == 0 else "Re",
            "activity_avatar_color": "#14B8A6" if index == 0 else "#FF6B6B",
            "activity_first_content_at": instant, "activity_latest_content_at": instant,
            "activity_content_sequence": sequence,
        })


@given("retained filter history includes own shared and same-name historical contributors")
def retained_filter_history(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any], changes_clock: ChangesClock,
) -> None:
    state, scenario = real_backend_state, changes_state
    namesake = state.users.create_user("filter-namesake@example.com", "filter-password", "Alice Nieuwe naam")
    scenario["filter_actors"] = {"Alice": scenario["alice"], "namesake": namesake, "reader": state.member}
    excluded = {
        key: state.users.create_user(f"filter-{key}@example.com", "filter-password", f"Private {key}")
        for key in ("hidden", "expired", "foreign")
    }
    specs = [
        ("alice-move", "movement", [scenario["alice"]], 20),
        ("namesake-move", "movement", [namesake], 19),
        ("own-move", "movement", [state.member], 18),
        ("shared-wiki", "wiki", [scenario["alice"], state.member], 17),
        ("alice-rename", "rename", [scenario["alice"]], 16),
        ("alice-property", "property", [scenario["alice"]], 15),
        ("alice-type", "type-change", [scenario["alice"]], 14),
        ("alice-direction", "direction", [scenario["alice"]], 13),
        ("alice-layout", "layout", [scenario["alice"]], 12),
        ("alice-creation", "creation", [scenario["alice"]], 11),
        ("alice-deletion", "deletion", [scenario["alice"]], 10),
    ]
    schema = require_graph_schema("music")
    with state.typedb.open_database(state.typedb.config.database_name(state.music.slug)) as db:
        with db.transaction("write") as tx:
            insert_filter_record(schema, tx, schema.package.ActivityStream, {
                "activity_kb_id": state.music.kb_id, "activity_content_sequence": 240,
                "activity_revision": 240, "activity_capture_ordinal": 0,
            })
            for reference, category, actors, sequence in specs:
                retained_filter_group(schema, tx, kb_id=state.music.kb_id, reference=reference, category=category,
                                      actors=actors, at=changes_clock.now() - timedelta(hours=1) + timedelta(seconds=sequence),
                                      sequence=sequence + 220, latest_name="Alice Nieuwe naam" if reference == "alice-move" else None)
            for index, (kind, actor) in enumerate(excluded.items()):
                retained_filter_group(schema, tx, kb_id=filter_group_id("foreign-kb") if kind == "foreign" else state.music.kb_id,
                                      reference=kind, category="property", actors=[actor], at=changes_clock.now() - timedelta(days=2),
                                      sequence=3 - index, visible=kind != "hidden", expired=kind == "expired")
            tx.commit()
    scenario["filter_before"] = read_changes(real_api_client, state, scenario)
    assert [entry["group_id"] for entry in scenario["filter_before"]["items"]] == [filter_group_id(spec[0]) for spec in specs]
    scenario["filter_graph_before"] = read_projection_snapshot(real_api_client, state)
    scenario["filter_storage_before"] = retained_filter_storage_snapshot(state)


def filter_params(scenario: dict[str, Any], contributor: str, category: str) -> dict[str, str]:
    params = {}
    if contributor != "all":
        params["contributor_id"] = scenario["filter_actors"][contributor].user_id
    if category != "all":
        params["category"] = category
    return params


@when(parsers.parse('the reader queries retained Changes for contributor "{contributor}" and category "{category}"'))
def query_retained_filters(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any], contributor: str, category: str,
) -> None:
    changes_state["filter_response"] = real_api_client.get(
        f"/knowledgebases/{real_backend_state.music.slug}/changes", headers=changes_state["reader_headers"],
        params=filter_params(changes_state, contributor, category),
    )


@then(parsers.re(r'the filtered group references are exactly "(?P<references>[^"]*)" without rewritten entries'))
def exact_retained_filter_results(changes_state: dict[str, Any], references: str) -> None:
    response = changes_state["filter_response"]
    assert response.status_code == 200, response.text
    expected_ids = [filter_group_id(reference) for reference in references.split(",") if reference]
    assert [entry["group_id"] for entry in response.json()["items"]] == expected_ids
    originals = {entry["group_id"]: entry for entry in changes_state["filter_before"]["items"]}
    assert response.json()["items"] == [originals[identity] for identity in expected_ids]


@when("the reader requests Changes filter choices after loading only one row")
def request_retained_filter_choices(real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any]) -> None:
    path = f"/knowledgebases/{real_backend_state.music.slug}/changes"
    first = real_api_client.get(path, headers=changes_state["reader_headers"], params={"limit": 1})
    assert first.status_code == 200 and len(first.json()["items"]) == 1
    changes_state["filter_choices"] = real_api_client.get(f"{path}/filters", headers=changes_state["reader_headers"])


@then("choices retain distinct stable accounts and latest retained presentations across all categories")
def exact_retained_filter_choices(real_backend_state: SimpleNamespace, changes_state: dict[str, Any]) -> None:
    response = changes_state["filter_choices"]
    assert response.status_code == 200, response.text
    choices = response.json()
    assert set(choices) == {"kb_id", "revision", "contributors", "categories"}
    assert choices["kb_id"] == real_backend_state.music.kb_id
    assert choices["revision"] == changes_state["filter_before"]["revision"]
    assert choices["categories"] == ["creation", "deletion", "direction", "layout", "movement", "property", "rename", "type-change", "wiki"]
    actors = {actor["user_id"]: actor for actor in choices["contributors"]}
    alice, namesake, reader = (changes_state["filter_actors"][key] for key in ("Alice", "namesake", "reader"))
    assert set(actors) == {alice.user_id, namesake.user_id, reader.user_id}
    assert actors[alice.user_id] == {"user_id": alice.user_id, "name": "Alice Nieuwe naam", "avatar": {"initials": "Al", "color": "#14B8A6"}}
    assert actors[namesake.user_id]["name"] == "Alice Nieuwe naam"
    assert actors[reader.user_id]["name"] == reader.name
    assert "Private" not in response.text


@then("removed Alice's old and newer recorded presentations remain readable through her stable filter")
def read_removed_filter_account(real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any]) -> None:
    query_retained_filters(real_backend_state, real_api_client, changes_state, "Alice", "all")
    exact_retained_filter_results(changes_state, "alice-move,shared-wiki,alice-rename,alice-property,alice-type,alice-direction,alice-layout,alice-creation,alice-deletion")
    entries = changes_state["filter_response"].json()["items"]
    assert entries[0]["contributors"][0]["name"] == "Alice Nieuwe naam"
    assert next(actor for actor in entries[1]["contributors"] if actor["user_id"] == changes_state["alice"].user_id)["name"] == "Alice Vermeer"


@given("105 older matching movements alternate with 105 other contributors' movements")
def many_retained_filter_pages(real_backend_state: SimpleNamespace, changes_state: dict[str, Any], changes_clock: ChangesClock) -> None:
    state, schema = real_backend_state, require_graph_schema("music")
    with state.typedb.open_database(state.typedb.config.database_name(state.music.slug)) as db:
        with db.transaction("write") as tx:
            for index in range(105):
                for kind, actor in (("match", changes_state["alice"]), ("other", changes_state["filter_actors"]["namesake"])):
                    retained_filter_group(schema, tx, kb_id=state.music.kb_id, reference=f"{kind}-{index:03}", category="movement",
                                          actors=[actor], at=changes_clock.now() - timedelta(days=1, minutes=index), sequence=210 - 2 * index - (kind == "other"))
            tx.commit()


@when("the reader browses all Alice movement pages with page size 25")
def browse_all_filtered_pages(real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any]) -> None:
    params: dict[str, Any] = {**filter_params(changes_state, "Alice", "movement"), "limit": 25}
    entries, cursors = [], set()
    while True:
        response = real_api_client.get(f"/knowledgebases/{real_backend_state.music.slug}/changes", headers=changes_state["reader_headers"], params=params)
        assert response.status_code == 200, response.text
        page = response.json()
        entries.extend(page["items"])
        if page["next_cursor"] is None:
            break
        assert len(page["items"]) == 25
        assert page["next_cursor"] not in cursors
        cursors.add(page["next_cursor"])
        params["cursor"] = page["next_cursor"]
    changes_state["all_filtered_entries"] = entries


@then("all 106 exact matching group identities are returned once in retained order")
def exact_all_filtered_pages(changes_state: dict[str, Any]) -> None:
    identities = [entry["group_id"] for entry in changes_state["all_filtered_entries"]]
    assert identities == [filter_group_id("alice-move"), *(filter_group_id(f"match-{index:03}") for index in range(105))]
    assert len(set(identities)) == 106


@when(parsers.parse('the reader continues a contributor-filtered cursor with "{scope}"'))
def continue_filtered_cursor(real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any], scope: str) -> None:
    state, client, scenario = real_backend_state, real_api_client, changes_state
    path = f"/knowledgebases/{state.music.slug}/changes"
    params: dict[str, Any] = {**filter_params(scenario, "Alice", "all"), "limit": 1}
    first = client.get(path, headers=scenario["reader_headers"], params=params)
    assert first.status_code == 200 and first.json()["next_cursor"], first.text
    params["cursor"] = first.json()["next_cursor"]
    if scope == "uppercase same UUID":
        params["contributor_id"] = params["contributor_id"].upper()
    elif scope == "another contributor":
        params["contributor_id"] = state.member.user_id
    elif scope == "cleared contributor":
        del params["contributor_id"]
    elif scope == "added category":
        params["category"] = "wiki"
    elif scope == "another knowledgebase":
        other = create_authorized_changes_kb(client, state, "Filtered cursor scope")
        path = f"/knowledgebases/{other.slug}/changes"
    scenario["filter_cursor_response"] = client.get(path, headers=scenario["reader_headers"], params=params)


@then(parsers.parse('the cursor continuation is "{result}" without another query\'s rows'))
def exact_filtered_cursor_response(changes_state: dict[str, Any], result: str) -> None:
    response = changes_state["filter_cursor_response"]
    if result == "accepted":
        assert response.status_code == 200, response.text
        assert [entry["group_id"] for entry in response.json()["items"]] == [filter_group_id("shared-wiki")]
    else:
        assert response.status_code == 422, response.text
        assert "items" not in response.json()


@when("the reader refreshes all known identities for their own wiki filter")
def refresh_filtered_identities(real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any]) -> None:
    identities = [entry["group_id"] for entry in changes_state["filter_before"]["items"]] + [filter_group_id(kind) for kind in ("hidden", "expired", "foreign", "nonexistent")]
    changes_state["filter_known_ids"] = identities
    params = [("group_ids", identity) for identity in identities] + list(filter_params(changes_state, "reader", "wiki").items())
    changes_state["filter_known_response"] = real_api_client.get(f"/knowledgebases/{real_backend_state.music.slug}/changes/entries", headers=changes_state["reader_headers"], params=params)


@then("only the unchanged shared wiki is returned and every excluded identity is explicitly missing")
def exact_filtered_known_identities(changes_state: dict[str, Any]) -> None:
    response = changes_state["filter_known_response"]
    assert response.status_code == 200, response.text
    original = next(entry for entry in changes_state["filter_before"]["items"] if entry["group_id"] == filter_group_id("shared-wiki"))
    assert response.json()["items"] == [original]
    assert response.json()["missing_ids"] == [identity for identity in changes_state["filter_known_ids"] if identity != original["group_id"]]


@when("the retained shared wiki no longer contains the reader's contribution")
def correct_shared_filter_participant(real_backend_state: SimpleNamespace) -> None:
    state, schema = real_backend_state, require_graph_schema("music")
    with state.typedb.open_database(state.typedb.config.database_name(state.music.slug)) as db:
        with db.transaction("write") as tx:
            schema.package.ActivityContributor.manager(tx).filter(activity_contributor_id=f"{filter_group_id('shared-wiki')}:{state.member.user_id}").delete()
            tx.commit()


@then("the shared wiki is explicitly missing rather than reintroduced by its known identity")
def missing_corrected_filter_participant(changes_state: dict[str, Any]) -> None:
    response = changes_state["filter_known_response"]
    assert response.status_code == 200, response.text
    assert response.json()["items"] == []
    assert response.json()["missing_ids"] == changes_state["filter_known_ids"]


@when(parsers.parse('a "{visitor}" requests filtered Changes pages known identities and choices'))
def unauthorized_filter_requests(real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any], visitor: str) -> None:
    state, client = real_backend_state, real_api_client
    headers = {} if visitor == "anonymous" else changes_account_headers(client, state.outsider.email, state.outsider_password)
    if visitor == "revoked":
        admin = changes_account_headers(client, state.admin_email, state.admin_password)
        grant = client.post(f"/registry/knowledgebases/{state.music.kb_id}/teams", headers=admin, json={"team_id": state.team_b.team_id})
        assert grant.status_code == 201, grant.text
        allowed = client.get(f"/knowledgebases/{state.music.slug}/changes/filters", headers=headers)
        assert allowed.status_code == 200, allowed.text
        revoked = client.delete(f"/registry/knowledgebases/{state.music.kb_id}/teams/{state.team_b.team_id}", headers=admin)
        assert revoked.status_code == 204, revoked.text
    base = f"/knowledgebases/{state.music.slug}/changes"
    params = filter_params(changes_state, "Alice", "wiki")
    changes_state["unauthorized_filter_responses"] = [
        client.get(base, headers=headers, params=params),
        client.get(f"{base}/entries", headers=headers, params={**params, "group_ids": filter_group_id("shared-wiki")}),
        client.get(f"{base}/filters", headers=headers),
    ]


@then(parsers.parse("each filter boundary denies access with HTTP {status:d} and no retained identities or presentations"))
def no_unauthorized_filter_data(changes_state: dict[str, Any], status: int) -> None:
    for response in changes_state["unauthorized_filter_responses"]:
        assert response.status_code == status, response.text
        assert not {"items", "contributors", "categories"} & set(response.json())
        assert filter_group_id("shared-wiki") not in response.text
        assert "Alice" not in response.text
        assert changes_state["alice"].user_id not in response.text


@when("the reader browses contributor and category filters and a continuation page then clears both")
def browse_and_clear_readonly_filters(real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any]) -> None:
    query_retained_filters(real_backend_state, real_api_client, changes_state, "Alice", "wiki")
    exact_retained_filter_results(changes_state, "shared-wiki")
    request_retained_filter_choices(real_backend_state, real_api_client, changes_state)
    assert changes_state["filter_choices"].status_code == 200
    refresh_filtered_identities(real_backend_state, real_api_client, changes_state)
    exact_filtered_known_identities(changes_state)
    path = f"/knowledgebases/{real_backend_state.music.slug}/changes"
    params = {**filter_params(changes_state, "Alice", "all"), "limit": 1}
    first = real_api_client.get(path, headers=changes_state["reader_headers"], params=params)
    assert first.status_code == 200, first.text
    assert [entry["group_id"] for entry in first.json()["items"]] == [filter_group_id("alice-move")]
    cursor = first.json()["next_cursor"]
    assert cursor is not None
    continuation = real_api_client.get(path, headers=changes_state["reader_headers"], params={**params, "cursor": cursor})
    assert continuation.status_code == 200, continuation.text
    assert [entry["group_id"] for entry in continuation.json()["items"]] == [filter_group_id("shared-wiki")]
    query_retained_filters(real_backend_state, real_api_client, changes_state, "all", "all")


@then("graph wiki checkpoint retained groups and contributor content markers are unchanged")
def unchanged_filter_content(real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any]) -> None:
    assert read_projection_snapshot(real_api_client, real_backend_state) == changes_state["filter_graph_before"]
    assert changes_state["filter_response"].json() == changes_state["filter_before"]
    assert read_changes(real_api_client, real_backend_state, changes_state) == changes_state["filter_before"]
    assert retained_filter_storage_snapshot(real_backend_state) == changes_state["filter_storage_before"]


@when(parsers.re(r'the reader supplies invalid Changes filter "(?P<field>[^"]+)" as "(?P<value>[^"]*)"'))
def invalid_retained_filter_value(real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any], field: str, value: str) -> None:
    params = {field: " " if value == "whitespace" else "x" * 129 if value == "oversized" else value}
    path = f"/knowledgebases/{real_backend_state.music.slug}/changes"
    changes_state["invalid_filter_responses"] = [
        real_api_client.get(path, headers=changes_state["reader_headers"], params=params),
        real_api_client.get(f"{path}/entries", headers=changes_state["reader_headers"], params={**params, "group_ids": filter_group_id("shared-wiki")}),
    ]


@then("both page and known-entry filter requests reject the value with HTTP 422")
def reject_invalid_retained_filters(changes_state: dict[str, Any]) -> None:
    for response in changes_state["invalid_filter_responses"]:
        assert response.status_code == 422, response.text
        assert "items" not in response.json()


def retained_filter_storage_snapshot(state: SimpleNamespace) -> dict[str, str]:
    """Reads persisted feature state to detect writes hidden by public presentation."""
    snapshot = {}
    with state.typedb.open_database(state.typedb.config.database_name(state.music.slug)) as db:
        with db.transaction("read") as tx:
            for kind, key in (("activity_group", "activity_group_id"), ("activity_contributor", "activity_contributor_id"), ("activity_stream", "activity_kb_id")):
                rows = tx.execute(f'match $record isa {kind}, has {key} $identity; sort $identity asc; fetch {{"record": {{$record.*}}}};')
                snapshot[kind] = json.dumps(rows, sort_keys=True)
    return snapshot


@given("the retained shared wiki has a newer reader edit without another Alice contribution")
def retained_shared_other_contributor_freshness(
    real_backend_state: SimpleNamespace, changes_clock: ChangesClock,
) -> None:
    state, schema = real_backend_state, require_graph_schema("music")
    changes_clock.instant += timedelta(seconds=1)
    instant = changes_clock.now().replace(tzinfo=None)
    with state.typedb.open_database(state.typedb.config.database_name(state.music.slug)) as db:
        with db.transaction("write") as tx:
            groups = schema.package.ActivityGroup.manager(tx)
            group = groups.filter(activity_group_id=filter_group_id("shared-wiki")).first()
            for name, value in {"activity_latest_content_at": instant, "activity_content_sequence": 241,
                                "activity_revision": 241, "activity_expires_at": instant + timedelta(days=90)}.items():
                setattr(group, name, schema.fields(schema.package.ActivityGroup)[name].wrapper(value))
            groups.update(group)
            contributors = schema.package.ActivityContributor.manager(tx)
            reader = contributors.filter(activity_contributor_id=f"{filter_group_id('shared-wiki')}:{state.member.user_id}").first()
            reader.activity_latest_content_at = schema.fields(schema.package.ActivityContributor)["activity_latest_content_at"].wrapper(instant)
            reader.activity_content_sequence = schema.fields(schema.package.ActivityContributor)["activity_content_sequence"].wrapper(241)
            contributors.update(reader)
            streams = schema.package.ActivityStream.manager(tx)
            stream = streams.filter(activity_kb_id=state.music.kb_id).first()
            stream.activity_content_sequence = schema.fields(schema.package.ActivityStream)["activity_content_sequence"].wrapper(241)
            stream.activity_revision = schema.fields(schema.package.ActivityStream)["activity_revision"].wrapper(241)
            streams.update(stream)
            tx.commit()


@then("Alice's option keeps her newer own presentation while the shared row keeps her older snapshot")
def exact_own_retained_filter_presentation(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
) -> None:
    response = changes_state["filter_choices"]
    assert response.status_code == 200, response.text
    alice_id = changes_state["alice"].user_id
    option = next(actor for actor in response.json()["contributors"] if actor["user_id"] == alice_id)
    assert option == {"user_id": alice_id, "name": "Alice Nieuwe naam", "avatar": {"initials": "Al", "color": "#14B8A6"}}
    known = real_api_client.get(f"/knowledgebases/{real_backend_state.music.slug}/changes/entries",
                               headers=changes_state["reader_headers"], params={"group_ids": filter_group_id("shared-wiki")})
    assert known.status_code == 200, known.text
    shared, = known.json()["items"]
    assert next(actor for actor in shared["contributors"] if actor["user_id"] == alice_id)["name"] == "Alice Vermeer"


@given("retained unseen history has 55 newer own groups and an older shared contribution")
def retained_unseen_history(
    real_backend_state: SimpleNamespace, real_api_client: TestClient,
    changes_state: dict[str, Any], changes_clock: ChangesClock,
) -> None:
    state, scenario, schema = real_backend_state, changes_state, require_graph_schema("music")
    at = changes_clock.now()
    with state.typedb.open_database(state.typedb.config.database_name(state.music.slug)) as db:
        with db.transaction("write") as tx:
            insert_filter_record(schema, tx, schema.package.ActivityStream, {
                "activity_kb_id": state.music.kb_id, "activity_content_sequence": 99,
                "activity_revision": 99, "activity_capture_ordinal": 0,
            })
            retained_filter_group(schema, tx, kb_id=state.music.kb_id, reference="unseen-shared", category="wiki",
                                  actors=[scenario["alice"], state.member], at=at - timedelta(days=89), sequence=13)
            contributors = schema.package.ActivityContributor.manager(tx)
            alice = contributors.filter(activity_contributor_id=f"{filter_group_id('unseen-shared')}:{scenario['alice'].user_id}").first()
            alice.activity_content_sequence = schema.fields(schema.package.ActivityContributor)["activity_content_sequence"].wrapper(12)
            contributors.update(alice)
            for index in range(55):
                retained_filter_group(schema, tx, kb_id=state.music.kb_id, reference=f"unseen-own-{index:02}", category="movement",
                                      actors=[state.member], at=at - timedelta(minutes=55 - index), sequence=20 + index)
            for reference, sequence in (("unseen-hidden", 99), ("unseen-expired", 98), ("unseen-foreign", 97)):
                retained_filter_group(schema, tx, kb_id=filter_group_id("another-kb") if reference == "unseen-foreign" else state.music.kb_id,
                                      reference=reference, category="wiki", actors=[scenario["alice"]], at=at,
                                      sequence=sequence, visible=reference != "unseen-hidden", expired=reference == "unseen-expired")
            tx.commit()
    scenario["unseen_storage_before"] = retained_filter_storage_snapshot(state)
    scenario["unseen_graph_before"] = read_projection_snapshot(real_api_client, state)


@when("the reader requests unseen metadata and a one-row unfiltered head")
def request_unseen_metadata_and_head(real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any]) -> None:
    path = f"/knowledgebases/{real_backend_state.music.slug}/changes"
    changes_state["unseen_summary"] = real_api_client.get(f"{path}/summary", headers=changes_state["reader_headers"])
    changes_state["unseen_head"] = real_api_client.get(path, headers=changes_state["reader_headers"], params={"limit": 1})


@then("both reads identify the authenticated reader and the other contribution at sequence 12")
def exact_unseen_metadata_and_head(real_backend_state: SimpleNamespace, changes_state: dict[str, Any]) -> None:
    summary, head = changes_state["unseen_summary"], changes_state["unseen_head"]
    assert summary.status_code == 200, summary.text
    assert head.status_code == 200, head.text
    assert summary.json() == {
        "kb_id": real_backend_state.music.kb_id, "account_id": real_backend_state.member.user_id,
        "revision": 99, "latest_other_content_sequence": 12, "next_expiry_at": "2026-11-09T12:00:00Z",
    }
    assert head.json()["head_snapshot"] == {"account_id": real_backend_state.member.user_id, "latest_other_content_sequence": 12}
    assert [entry["group_id"] for entry in head.json()["items"]] == [filter_group_id("unseen-own-54")]
    assert head.json()["next_cursor"] is not None


@then("metadata and head reads do not alter retained content or checkpoints")
def unchanged_unseen_reads(real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any]) -> None:
    assert retained_filter_storage_snapshot(real_backend_state) == changes_state["unseen_storage_before"]
    assert read_projection_snapshot(real_api_client, real_backend_state) == changes_state["unseen_graph_before"]


@when("the reader requests filtered and cursor pages and known identities")
def request_nonhead_unseen_reads(real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any]) -> None:
    path, headers = f"/knowledgebases/{real_backend_state.music.slug}/changes", changes_state["reader_headers"]
    head = real_api_client.get(path, headers=headers, params={"limit": 1})
    assert head.status_code == 200, head.text
    changes_state["unseen_nonheads"] = [
        real_api_client.get(path, headers=headers, params={"cursor": head.json()["next_cursor"]}),
        real_api_client.get(path, headers=headers, params={"contributor_id": changes_state["alice"].user_id.upper()}),
        real_api_client.get(path, headers=headers, params={"category": "wiki"}),
        real_api_client.get(f"{path}/entries", headers=headers, params={"group_ids": filter_group_id("unseen-shared")}),
    ]


@then("none claims a fresh unfiltered presentation boundary")
def no_nonhead_unseen_boundary(changes_state: dict[str, Any]) -> None:
    for response in changes_state["unseen_nonheads"]:
        assert response.status_code == 200, response.text
        assert response.json().get("head_snapshot") is None


@when("Alice requests unseen metadata while claiming the reader in a query parameter")
def alice_unseen_summary(real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any]) -> None:
    alice = changes_state["alice"]
    headers = changes_account_headers(real_api_client, alice.email, "alice-password")
    changes_state["unseen_summary"] = real_api_client.get(
        f"/knowledgebases/{real_backend_state.music.slug}/changes/summary", headers=headers,
        params={"account_id": real_backend_state.member.user_id},
    )


@then("metadata identifies Alice and the reader contribution at sequence 74")
def exact_alice_unseen_summary(changes_state: dict[str, Any]) -> None:
    response = changes_state["unseen_summary"]
    assert response.status_code == 200, response.text
    assert response.json()["account_id"] == changes_state["alice"].user_id
    assert response.json()["latest_other_content_sequence"] == 74


@when("the last visible other contribution expires exactly at the Changes clock")
def expire_unseen_contribution(changes_clock: ChangesClock) -> None:
    changes_clock.instant = datetime(2026, 11, 9, 12, tzinfo=timezone.utc)


@then("unseen metadata explicitly reports zero without hidden expired or foreign markers")
def zero_unseen_summary(real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any]) -> None:
    response = real_api_client.get(f"/knowledgebases/{real_backend_state.music.slug}/changes/summary", headers=changes_state["reader_headers"])
    assert response.status_code == 200, response.text
    assert response.json()["latest_other_content_sequence"] == 0
    assert response.json()["account_id"] == real_backend_state.member.user_id


@when(parsers.parse('a "{visitor}" requests unseen metadata'))
def unauthorized_unseen_summary(real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any], visitor: str) -> None:
    state, client = real_backend_state, real_api_client
    headers = {} if visitor == "anonymous" else changes_account_headers(client, state.outsider.email, state.outsider_password)
    if visitor == "revoked":
        admin = changes_account_headers(client, state.admin_email, state.admin_password)
        grant = client.post(f"/registry/knowledgebases/{state.music.kb_id}/teams", headers=admin, json={"team_id": state.team_b.team_id})
        assert grant.status_code == 201, grant.text
        allowed = client.get(f"/knowledgebases/{state.music.slug}/changes/summary", headers=headers)
        assert allowed.status_code == 200, allowed.text
        revoked = client.delete(f"/registry/knowledgebases/{state.music.kb_id}/teams/{state.team_b.team_id}", headers=admin)
        assert revoked.status_code == 204, revoked.text
    changes_state["unseen_summary"] = client.get(f"/knowledgebases/{state.music.slug}/changes/summary", headers=headers)


@then(parsers.parse("unseen metadata denies access with HTTP {status:d} and no private markers"))
def denied_unseen_summary(changes_state: dict[str, Any], status: int) -> None:
    response = changes_state["unseen_summary"]
    assert response.status_code == status, response.text
    assert not {"kb_id", "account_id", "revision", "latest_other_content_sequence"} & set(response.json())


@when("another retained contribution commits while the head resolves current target availability")
def interleave_unseen_head_snapshot(
    real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any],
    changes_clock: ChangesClock, monkeypatch: pytest.MonkeyPatch,
) -> None:
    state, schema = real_backend_state, require_graph_schema("music")
    original = changes.ChangesService.existing_target_ids
    committed = False

    def availability_with_contribution(service: Any, tx: Any, object_kind: str, identities: set[str]) -> set[str]:
        nonlocal committed
        result = original(service, tx, object_kind, identities)
        if not committed:
            committed = True
            with state.typedb.open_database(state.typedb.config.database_name(state.music.slug)) as db:
                with db.transaction("write") as writer:
                    retained_filter_group(schema, writer, kb_id=state.music.kb_id, reference="unseen-concurrent", category="wiki",
                                          actors=[changes_state["alice"]], at=changes_clock.now(), sequence=100)
                    streams = schema.package.ActivityStream.manager(writer)
                    stream = streams.filter(activity_kb_id=state.music.kb_id).first()
                    for field in ("activity_content_sequence", "activity_revision"):
                        setattr(stream, field, schema.fields(schema.package.ActivityStream)[field].wrapper(100))
                    streams.update(stream)
                    writer.commit()
        return result

    monkeypatch.setattr(changes.ChangesService, "existing_target_ids", availability_with_contribution)
    request_unseen_metadata_and_head(state, real_api_client, changes_state)
    assert committed, "The real head must resolve its returned target availability"


@then("the head snapshot stays at 12 while subsequent metadata reports 100")
def exact_atomic_unseen_head(real_backend_state: SimpleNamespace, real_api_client: TestClient, changes_state: dict[str, Any]) -> None:
    response = changes_state["unseen_head"]
    assert response.status_code == 200, response.text
    assert response.json()["head_snapshot"] == {"account_id": real_backend_state.member.user_id, "latest_other_content_sequence": 12}
    assert response.json()["revision"] == 99
    assert [entry["group_id"] for entry in response.json()["items"]] == [filter_group_id("unseen-own-54")]
    latest = real_api_client.get(f"/knowledgebases/{real_backend_state.music.slug}/changes/summary", headers=changes_state["reader_headers"])
    assert latest.status_code == 200, latest.text
    assert latest.json()["latest_other_content_sequence"] == 100

