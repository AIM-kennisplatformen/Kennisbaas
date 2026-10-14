from __future__ import annotations

import uuid
from typing import Any

from fastapi.testclient import TestClient
from pytest_bdd import given, parsers, scenarios, then, when


scenarios("../features/graph-api.feature")


def _login_admin(client: TestClient) -> str:
    response = client.post(
        "/auth/login",
        json={"email": "admin@example.com", "password": "admin-password"},
    )
    assert response.status_code == 200
    return str(response.json()["token"])


def _physical_slug(state: dict[str, object], requested: str) -> str:
    return str(state.get("kb_slug", requested))


@given("docker-compose services are running")
def services_are_available(api_client: TestClient) -> None:
    assert api_client.get("/health").status_code == 200


@given(parsers.parse('a knowledgebase "{name}" with schema "{schema_name}" and seeded graph data exists'))
def seeded_knowledgebase(
    backend_state: Any,
    api_scenario_state: dict[str, object],
    name: str,
    schema_name: str,
) -> None:
    knowledgebase = backend_state.knowledgebases.create_kb(name, schema_name)
    api_scenario_state["kb_slug"] = knowledgebase.slug
    backend_state.graph.graph = {
        "concepts": [
            {
                "concept_uuid": "seed-one",
                "type_name": "musician",
                "label": "Miles Davis",
                "description": "Seed one",
                "position_x": 1.0,
                "position_y": 2.0,
            },
            {
                "concept_uuid": "seed-two",
                "type_name": "band",
                "label": "Seed band",
                "description": "Seed two",
                "position_x": 3.0,
                "position_y": 4.0,
            },
        ],
        "arrows": [
            {
                "arrow_uuid": "seed-arrow",
                "source_concept_uuid": "seed-one",
                "target_concept_uuid": "seed-two",
            }
        ],
    }


@given(parsers.parse('"{alias}" is authorized for the knowledgebase "{requested_slug}"'))
def authorized_user(
    api_client: TestClient,
    backend_state: Any,
    api_scenario_state: dict[str, object],
    alias: str,
    requested_slug: str,
) -> None:
    assert alias
    slug = _physical_slug(api_scenario_state, requested_slug)
    knowledgebase = backend_state.knowledgebases.get_kb_by_slug(slug)
    assert knowledgebase is not None
    team = backend_state.team_memberships.create_team("Graph readers", "admin")
    backend_state.team_memberships.add_member(team.team_id, "member")
    backend_state.knowledgebases.teams[team.team_id] = team
    backend_state.knowledgebases.eligible[("member", knowledgebase.kb_id)] = {team.team_id}
    response = api_client.post(
        "/auth/login",
        json={"email": "member@example.com", "password": "member-password"},
    )
    assert response.status_code == 200
    assert response.json()["is_admin"] is False
    api_scenario_state["account_token"] = response.json()["token"]
    api_scenario_state["account_alias"] = alias


@given(parsers.re(r"the Hocuspocus service captured the full graph from GET /internal/knowledgebases/(?P<requested_slug>[^/]+)/graph"))
def capture_initial_graph(
    api_client: TestClient,
    api_scenario_state: dict[str, object],
    requested_slug: str,
) -> None:
    slug = _physical_slug(api_scenario_state, requested_slug)
    response = api_client.get(
        f"/internal/knowledgebases/{slug}/graph",
        headers={"Authorization": "Bearer test-service-token"},
    )
    api_scenario_state["initial_graph_response"] = response
    api_scenario_state["graph_draft"] = response.json()


@when(parsers.re(r"I call GET /health"))
def get_health(api_client: TestClient, api_scenario_state: dict[str, object]) -> None:
    api_scenario_state["route_response"] = api_client.get("/health")


@when(parsers.re(r'I call GET /schema/concept-types for schema "(?P<schema_name>[^"]+)"'))
def get_schema(
    api_client: TestClient,
    api_scenario_state: dict[str, object],
    schema_name: str,
) -> None:
    api_scenario_state["route_response"] = api_client.get(
        "/schema/concept-types",
        params={"schema_name": schema_name},
    )


@when(parsers.re(r'"(?P<alias>[^"]+)" calls GET /knowledgebases/(?P<requested_slug>[^/]+)/graph with their account token'))
def get_authorized_graph(
    api_client: TestClient,
    api_scenario_state: dict[str, object],
    alias: str,
    requested_slug: str,
) -> None:
    assert alias == api_scenario_state["account_alias"]
    slug = _physical_slug(api_scenario_state, requested_slug)
    token = str(api_scenario_state["account_token"])
    api_scenario_state["route_response"] = api_client.get(
        f"/knowledgebases/{slug}/graph",
        headers={"Authorization": f"Bearer {token}"},
    )


@when(parsers.re(r"an unauthenticated client calls GET /knowledgebases/(?P<requested_slug>[^/]+)/graph"))
def get_unauthenticated_graph(
    api_client: TestClient,
    api_scenario_state: dict[str, object],
    requested_slug: str,
) -> None:
    slug = _physical_slug(api_scenario_state, requested_slug)
    api_scenario_state["route_response"] = api_client.get(f"/knowledgebases/{slug}/graph")


@when(parsers.re(r"the Hocuspocus service calls GET /internal/knowledgebases/(?P<requested_slug>[^/]+)/graph"))
def get_internal_graph(
    api_client: TestClient,
    api_scenario_state: dict[str, object],
    requested_slug: str,
) -> None:
    slug = _physical_slug(api_scenario_state, requested_slug)
    api_scenario_state["final_graph_response"] = api_client.get(
        f"/internal/knowledgebases/{slug}/graph",
        headers={"Authorization": "Bearer test-service-token"},
    )


@when(parsers.parse('the Hocuspocus service adds a concept with type_name "{type_name}" and label "{label}" to the captured full graph'))
def add_concept(api_scenario_state: dict[str, object], type_name: str, label: str) -> None:
    graph = api_scenario_state["graph_draft"]
    assert isinstance(graph, dict)
    concept_uuid = str(uuid.uuid4())
    graph["concepts"].append({
        "concept_uuid": concept_uuid,
        "type_name": type_name,
        "label": label,
        "description": "Added by API BDD",
        "position_x": 5.0,
        "position_y": 6.0,
    })
    api_scenario_state["created_concept_uuid"] = concept_uuid


@when(parsers.re(r"the Hocuspocus service calls POST /internal/knowledgebases/(?P<requested_slug>[^/]+)/delta with the captured changes"))
def post_internal_graph(
    api_client: TestClient,
    api_scenario_state: dict[str, object],
    requested_slug: str,
) -> None:
    slug = _physical_slug(api_scenario_state, requested_slug)
    graph = api_scenario_state["graph_draft"]
    initial = api_scenario_state["initial_graph_response"].json()
    checkpoint = initial["checkpoint"]
    initial_ids = {record["concept_uuid"] for record in initial["concepts"]}
    api_scenario_state["upsert_response"] = api_client.post(
        f"/internal/knowledgebases/{slug}/delta",
        headers={"Authorization": "Bearer test-service-token"},
        json={"format_version": 1, "kb_id": checkpoint["kb_id"], "data_epoch": checkpoint["data_epoch"], "sequence": checkpoint["applied_sequence"] + 1, "batch_id": str(uuid.uuid4()), "concepts": [record for record in graph["concepts"] if record["concept_uuid"] not in initial_ids], "arrows": []},
    )


@then(parsers.parse("the route response status is {expected_status:d}"))
def route_status(api_scenario_state: dict[str, object], expected_status: int) -> None:
    assert api_scenario_state["route_response"].status_code == expected_status


@then(parsers.parse("the initial graph response status is {expected_status:d}"))
def initial_status(api_scenario_state: dict[str, object], expected_status: int) -> None:
    assert api_scenario_state["initial_graph_response"].status_code == expected_status


@then(parsers.parse("the upsert response status is {expected_status:d}"))
def upsert_status(api_scenario_state: dict[str, object], expected_status: int) -> None:
    assert api_scenario_state["upsert_response"].status_code == expected_status


@then(parsers.parse("the final graph readback status is {expected_status:d}"))
def final_status(api_scenario_state: dict[str, object], expected_status: int) -> None:
    assert api_scenario_state["final_graph_response"].status_code == expected_status


@then(parsers.parse('the response contains "{key}" "{expected_value}"'))
def response_value(api_scenario_state: dict[str, object], key: str, expected_value: str) -> None:
    assert api_scenario_state["route_response"].json()[key] == expected_value


@then("the response contains concept types with display metadata")
def concept_types_have_metadata(api_scenario_state: dict[str, object]) -> None:
    concept_types = api_scenario_state["route_response"].json()["concept_types"]
    assert concept_types
    assert all(concept_type.get("display") for concept_type in concept_types)


@then("each concept type has a type_name, display icon, color, and bg_color")
def exact_concept_metadata(api_scenario_state: dict[str, object]) -> None:
    for concept_type in api_scenario_state["route_response"].json()["concept_types"]:
        assert concept_type["type_name"]
        assert set(concept_type["display"]) >= {"icon", "color", "bg_color"}


@then(parsers.parse('concept type "{type_name}" should have display color "{expected_color}"'))
def concept_color(api_scenario_state: dict[str, object], type_name: str, expected_color: str) -> None:
    concepts = api_scenario_state["route_response"].json()["concept_types"]
    actual = next(item for item in concepts if item["type_name"] == type_name)
    assert actual["display"]["color"] == expected_color


@then(parsers.re(r'the route response contains an? "(?P<key>[^"]+)" array'))
def route_array(api_scenario_state: dict[str, object], key: str) -> None:
    assert isinstance(api_scenario_state["route_response"].json()[key], list)


@then("each concept in the route response has a concept_uuid, label, type_name, position_x, and position_y")
def graph_concept_shape(api_scenario_state: dict[str, object]) -> None:
    concepts = api_scenario_state["route_response"].json()["concepts"]
    assert concepts
    required = {"concept_uuid", "label", "type_name", "position_x", "position_y"}
    assert all(set(concept) >= required for concept in concepts)


@then(parsers.parse('the final graph readback contains a concept with label "{label}"'))
def final_graph_has_label(api_scenario_state: dict[str, object], label: str) -> None:
    concepts = api_scenario_state["final_graph_response"].json()["concepts"]
    assert any(concept["label"] == label for concept in concepts)


@then("the final graph readback preserves every original concept and arrow UUID")
def final_graph_preserves_original_ids(api_scenario_state: dict[str, object]) -> None:
    initial = api_scenario_state["initial_graph_response"].json()
    final = api_scenario_state["final_graph_response"].json()
    assert {item["concept_uuid"] for item in initial["concepts"]} <= {
        item["concept_uuid"] for item in final["concepts"]
    }
    assert {item["arrow_uuid"] for item in initial["arrows"]} <= {
        item["arrow_uuid"] for item in final["arrows"]
    }
