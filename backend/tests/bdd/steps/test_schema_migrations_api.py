from __future__ import annotations

from typing import Any

from fastapi.testclient import TestClient
from pytest_bdd import given, parsers, scenarios, then, when


scenarios("../features/schema-migrations-api.feature")
HEADERS = {"Authorization": "Bearer test-service-token"}


def _base_graph() -> dict[str, list[dict[str, object]]]:
    return {
        "concepts": [{
            "concept_uuid": "concept-one",
            "type_name": "musician",
            "label": "One",
            "description": "One",
            "position_x": 1.0,
            "position_y": 2.0,
            "is_unplaced": False,
        }],
        "arrows": [{
            "arrow_uuid": "arrow-one",
            "source_concept_uuid": "concept-one",
            "target_concept_uuid": "concept-one",
            "label_forward": "self",
            "label_backward": "self",
            "description": "self",
            "flipped_direction": False,
        }],
    }


@given("an API graph with a legacy arrow exists")
@given("an API graph with a legacy concept exists")
def legacy_graph(backend_state: Any, api_scenario_state: dict[str, object]) -> None:
    backend_state.graph.graph = _base_graph()
    api_scenario_state["graph"] = backend_state.graph.get_full_graph()


@when("the API graph is read")
def read_graph(api_client: TestClient, api_scenario_state: dict[str, object]) -> None:
    response = api_client.get("/internal/knowledgebases/music/graph", headers=HEADERS)
    assert response.status_code == 200
    api_scenario_state["graph"] = response.json()


@then(parsers.parse('every API arrow has "{field}" equal to false'))
def arrow_default(api_scenario_state: dict[str, object], field: str) -> None:
    arrows = api_scenario_state["graph"]["arrows"]
    assert arrows and all(arrow[field] is False for arrow in arrows)


@then(parsers.parse('every API concept has "{field}" equal to false'))
def concept_default(api_scenario_state: dict[str, object], field: str) -> None:
    concepts = api_scenario_state["graph"]["concepts"]
    assert concepts and all(concept[field] is False for concept in concepts)


@when(parsers.parse('"{field}" is set to true and the full graph is upserted'))
def upsert_field(
    api_client: TestClient,
    api_scenario_state: dict[str, object],
    field: str,
) -> None:
    graph = api_scenario_state["graph"]
    collection = graph["arrows"] if field == "flipped_direction" else graph["concepts"]
    collection[0][field] = True
    response = api_client.post(
        "/internal/knowledgebases/music/graph",
        headers=HEADERS,
        json=graph,
    )
    assert response.status_code == 200
    api_scenario_state["persisted"] = response.json()


@then(parsers.parse('the persisted API arrow has "{field}" equal to true'))
def persisted_arrow(api_scenario_state: dict[str, object], field: str) -> None:
    assert api_scenario_state["persisted"]["arrows"][0][field] is True


@then(parsers.parse('the persisted API concept has "{field}" equal to true'))
def persisted_concept(api_scenario_state: dict[str, object], field: str) -> None:
    assert api_scenario_state["persisted"]["concepts"][0][field] is True
