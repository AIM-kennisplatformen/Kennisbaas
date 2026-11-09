from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from types import SimpleNamespace
from typing import Any
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pytest_bdd import given, parsers, scenarios, then, when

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
    assert feed["items"] == []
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
def save_non_movement_edit(
    real_backend_state: SimpleNamespace,
    real_api_client: TestClient,
    changes_state: dict[str, Any],
    changes_clock: ChangesClock,
    edit: str,
) -> None:
    concept_id = changes_state["concept_id"]
    concept = changes_state["concepts"][concept_id]
    alice = changes_state["alice"]
    ordinal = changes_state["action_ordinal"] + 1
    payload = batch(changes_state["checkpoint"], f"changes-boundary-{uuid4()}")
    change = {"object_id": concept_id, "label": concept["label"]}
    if edit == "concept label":
        command_kind = "set-field"
        payload["concepts"] = [{"concept_uuid": concept_id, "label": "Miles Dewey Davis"}]
        change.update(
            object_kind="concept", property="label",
            before=concept["label"], after="Miles Dewey Davis",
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
            "user_id": alice.user_id, "name": alice.name,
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
    changes_state.update(checkpoint=response.json()["checkpoint"], action_ordinal=ordinal)
    if edit == "concept label":
        concept["label"] = "Miles Dewey Davis"


@when(parsers.parse('the authorized reader confirms label "{label}" and wiki "{wiki}" without an extra activity row'))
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
    retained, = read_changes(real_api_client, real_backend_state, changes_state)["items"]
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
    items = read_changes(real_api_client, real_backend_state, changes_state)["items"]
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
        boundary_other=other, boundary_arrow=arrow,
    )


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
    changes_state.update(checkpoint=response.json()["checkpoint"], action_ordinal=ordinal)


@when(parsers.parse('the authorized reader verifies "{operation}" without an extra activity row'))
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
    retained, = read_changes(real_api_client, real_backend_state, changes_state)["items"]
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
        headers=service_headers(real_backend_state),
    )


@then("the backend advertises semantic projection formats 1 and 2 for that existing graph")
def supported_backend_semantic_formats(changes_state: dict[str, Any]) -> None:
    response = changes_state["semantic_startup_response"]
    assert response.status_code == 200, response.text
    status = response.json()
    assert status["status"] == "ok"
    assert status["has_graph_database"] is True
    assert status["has_graph_data"] is True
    assert status["supported_semantic_formats"] == [1, 2]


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
    retained, = read_changes(real_api_client, real_backend_state, changes_state)["items"]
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
