from __future__ import annotations

import uuid
from typing import Any

from fastapi.testclient import TestClient
from pytest_bdd import given, parsers, scenarios, then, when


scenarios("../features/relation-role-inheritance.feature")


def _concept(type_name: str, label: str, attributes: dict[str, object]) -> dict[str, object]:
    return {
        "concept_uuid": str(uuid.uuid4()),
        "type_name": type_name,
        "label": label,
        "description": label,
        "position_x": 1.0,
        "position_y": 2.0,
        "attributes": attributes,
    }


def _seed_graph() -> dict[str, list[dict[str, object]]]:
    concepts = [
        _concept("musician", "Musician", {"birth_year": 1980}),
        _concept("band", "Band", {"formed_year": 2000}),
        _concept("song", "Song", {"release_year": 2020}),
        _concept("genre", "Genre", {"parent_genre": "Music"}),
        _concept("instrument", "Instrument", {"instrument_category": "string"}),
    ]
    return {
        "concepts": concepts,
        "arrows": [{
            "arrow_uuid": str(uuid.uuid4()),
            "source_concept_uuid": concepts[0]["concept_uuid"],
            "target_concept_uuid": concepts[1]["concept_uuid"],
            "label_forward": "member of",
            "label_backward": "has member",
            "description": "seed arrow",
        }],
    }


def _headers(real_backend_state: Any) -> dict[str, str]:
    token = real_backend_state.settings.hocuspocus_service_token
    assert token, "A configured Hocuspocus service token is required"
    return {"Authorization": f"Bearer {token}"}


def _graph_path(state: dict[str, Any], logical_name: str) -> str:
    assert logical_name == state["knowledgebase_name"]
    return f'/internal/knowledgebases/{state["kb_slug"]}/graph'


def _batch(checkpoint: dict[str, Any], concepts: list[dict[str, Any]], arrows: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "format_version": 1,
        "kb_id": checkpoint["kb_id"],
        "data_epoch": checkpoint["data_epoch"],
        "sequence": checkpoint["applied_sequence"] + 1,
        "batch_id": str(uuid.uuid4()),
        "concepts": concepts,
        "arrows": arrows,
        "wikis": [],
        "deleted_concepts": [],
        "deleted_arrows": [],
    }


@given("the isolated TypeDB-backed API is available")
def services_running(real_backend_state: Any, real_api_client: TestClient) -> None:
    healthy, detail = real_backend_state.typedb.health_check()
    assert healthy, detail
    response = real_api_client.get("/health")
    assert response.status_code == 200, response.text
    assert response.json() == {"status": "ok"}


@given(parsers.parse('a knowledgebase "{name}" with schema "{schema_name}" and seeded graph data exists'))
def seeded_graph(
    real_api_client: TestClient,
    real_backend_state: Any,
    api_scenario_state: dict[str, Any],
    name: str,
    schema_name: str,
) -> None:
    knowledgebase = real_backend_state.music
    assert knowledgebase.schema_name == schema_name == "music"
    api_scenario_state["knowledgebase_name"] = name
    api_scenario_state["kb_slug"] = knowledgebase.slug
    path = _graph_path(api_scenario_state, name)
    initial = real_api_client.get(path, headers=_headers(real_backend_state))
    assert initial.status_code == 200, initial.text
    draft = _seed_graph()
    payload = _batch(initial.json()["checkpoint"], draft["concepts"], draft["arrows"])
    response = real_api_client.post(path.removesuffix("graph") + "delta", headers=_headers(real_backend_state), json=payload)
    assert response.status_code == 200, response.text
    assert response.json()["checkpoint"]["applied_sequence"] == payload["sequence"]
    api_scenario_state["seeded_graph"] = draft


@given(parsers.re(r"the Hocuspocus service captured the full graph from GET /internal/knowledgebases/(?P<name>[^/]+)/graph"))
def capture_initial(
    real_api_client: TestClient,
    real_backend_state: Any,
    api_scenario_state: dict[str, Any],
    name: str,
) -> None:
    response = real_api_client.get(_graph_path(api_scenario_state, name), headers=_headers(real_backend_state))
    api_scenario_state["initial_response"] = response
    assert response.status_code == 200, response.text
    api_scenario_state["initial"] = response.json()
    api_scenario_state["graph_draft"] = {
        "concepts": [dict(item) for item in response.json()["concepts"]],
        "arrows": [dict(item) for item in response.json()["arrows"]],
    }


@given(parsers.parse("the initial graph response status is {status:d}"))
def initial_status(api_scenario_state: dict[str, Any], status: int) -> None:
    response = api_scenario_state["initial_response"]
    assert response.status_code == status, response.text


@when(parsers.re(r"the Hocuspocus service calls GET /internal/knowledgebases/(?P<name>[^/]+)/graph"))
def final_graph(
    real_api_client: TestClient,
    real_backend_state: Any,
    api_scenario_state: dict[str, Any],
    name: str,
) -> None:
    response = real_api_client.get(_graph_path(api_scenario_state, name), headers=_headers(real_backend_state))
    api_scenario_state["final_response"] = response
    assert response.status_code == 200, response.text
    api_scenario_state["final"] = response.json()


@then(parsers.parse("the final graph readback status is {status:d}"))
def final_status(api_scenario_state: dict[str, Any], status: int) -> None:
    response = api_scenario_state["final_response"]
    assert response.status_code == status, response.text


@then("every arrow in the final graph readback references existing concepts via both role players")
def role_players_exist(api_scenario_state: dict[str, Any]) -> None:
    graph = api_scenario_state["final"]
    concept_ids = {item["concept_uuid"] for item in graph["concepts"]}
    assert graph["arrows"]
    for arrow in graph["arrows"]:
        uuid.UUID(arrow["arrow_uuid"])
        uuid.UUID(arrow["source_concept_uuid"])
        uuid.UUID(arrow["target_concept_uuid"])
        assert {arrow["source_concept_uuid"], arrow["target_concept_uuid"]} <= concept_ids
    seeded = api_scenario_state["seeded_graph"]
    expected = {arrow["arrow_uuid"]: (arrow["source_concept_uuid"], arrow["target_concept_uuid"]) for arrow in seeded["arrows"]}
    actual = {arrow["arrow_uuid"]: (arrow["source_concept_uuid"], arrow["target_concept_uuid"]) for arrow in graph["arrows"]}
    assert actual.items() >= expected.items()


@when(parsers.parse('the Hocuspocus service adds a "{type_name}" concept "{label}" to the captured full graph'))
def add_concept(api_scenario_state: dict[str, Any], type_name: str, label: str) -> None:
    attributes_by_type = {"musician": {"birth_year": 2000}, "band": {"formed_year": 2020}}
    concept = _concept(type_name, label, attributes_by_type[type_name])
    api_scenario_state["graph_draft"]["concepts"].append(concept)
    api_scenario_state.setdefault("created_concepts", []).append(concept["concept_uuid"])


@when("the Hocuspocus service adds an arrow between those concepts to the captured full graph")
def add_arrow(api_scenario_state: dict[str, Any]) -> None:
    source_uuid, target_uuid = api_scenario_state["created_concepts"][-2:]
    arrow_uuid = str(uuid.uuid4())
    api_scenario_state["graph_draft"]["arrows"].append({
        "arrow_uuid": arrow_uuid,
        "source_concept_uuid": source_uuid,
        "target_concept_uuid": target_uuid,
        "label_forward": "relates",
        "label_backward": "related from",
        "description": "BDD relation",
    })
    api_scenario_state["created_arrow"] = arrow_uuid


@when(parsers.re(r"the Hocuspocus service calls POST /internal/knowledgebases/(?P<name>[^/]+)/delta with the captured changes"))
def upsert_graph(
    real_api_client: TestClient,
    real_backend_state: Any,
    api_scenario_state: dict[str, Any],
    name: str,
) -> None:
    draft = api_scenario_state["graph_draft"]
    initial = api_scenario_state["initial"]
    concept_ids = {record["concept_uuid"] for record in initial["concepts"]}
    arrow_ids = {record["arrow_uuid"] for record in initial["arrows"]}
    payload = _batch(
        initial["checkpoint"],
        [record for record in draft["concepts"] if record["concept_uuid"] not in concept_ids],
        [record for record in draft["arrows"] if record["arrow_uuid"] not in arrow_ids],
    )
    path = _graph_path(api_scenario_state, name).removesuffix("graph") + "delta"
    api_scenario_state["upsert_response"] = real_api_client.post(path, headers=_headers(real_backend_state), json=payload)
    api_scenario_state["submitted_batch"] = payload


@then(parsers.parse("the upsert response status is {status:d}"))
def upsert_status(api_scenario_state: dict[str, Any], status: int) -> None:
    response = api_scenario_state["upsert_response"]
    assert response.status_code == status, response.text
    batch = api_scenario_state["submitted_batch"]
    checkpoint = response.json()["checkpoint"]
    assert checkpoint["kb_id"] == batch["kb_id"]
    assert checkpoint["data_epoch"] == batch["data_epoch"]
    assert checkpoint["applied_sequence"] == batch["sequence"]
    assert checkpoint["applied_batch_id"] == batch["batch_id"]


def _created_arrow(api_scenario_state: dict[str, Any]) -> dict[str, Any]:
    return next(item for item in api_scenario_state["final"]["arrows"] if item["arrow_uuid"] == api_scenario_state["created_arrow"])


@then("the created arrow in the final graph readback has matching source and target concept UUIDs")
def exact_created_roles(api_scenario_state: dict[str, Any]) -> None:
    arrow = _created_arrow(api_scenario_state)
    source_uuid, target_uuid = api_scenario_state["created_concepts"][-2:]
    assert arrow["source_concept_uuid"] == source_uuid
    assert arrow["target_concept_uuid"] == target_uuid
    uuid.UUID(arrow["arrow_uuid"])
    uuid.UUID(arrow["source_concept_uuid"])
    uuid.UUID(arrow["target_concept_uuid"])


@then("the created arrow's source and target in the final graph readback reference existing concepts")
def created_roles_exist(api_scenario_state: dict[str, Any]) -> None:
    exact_created_roles(api_scenario_state)
    arrow = _created_arrow(api_scenario_state)
    concepts = {item["concept_uuid"]: item for item in api_scenario_state["final"]["concepts"]}
    assert concepts[arrow["source_concept_uuid"]]["type_name"] == "musician"
    assert concepts[arrow["target_concept_uuid"]]["type_name"] == "band"


@then("the final graph readback preserves every original concept and arrow UUID")
def preserves_original(api_scenario_state: dict[str, Any]) -> None:
    initial = api_scenario_state["initial"]
    final = api_scenario_state["final"]
    assert {item["concept_uuid"] for item in initial["concepts"]} <= {item["concept_uuid"] for item in final["concepts"]}
    assert {item["arrow_uuid"] for item in initial["arrows"]} <= {item["arrow_uuid"] for item in final["arrows"]}
    created_roles_exist(api_scenario_state)
    assert final["checkpoint"] == api_scenario_state["upsert_response"].json()["checkpoint"]
