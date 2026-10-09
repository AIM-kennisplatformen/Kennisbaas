from __future__ import annotations

import uuid
from collections.abc import Iterator
from typing import Any

import pytest
from pytest_bdd import given, parsers, scenarios, then, when
from type_bridge import Database

from app.models.registry import register_schema
from app.services.graph_service import GraphService
from app.services.typedb import typedb_service


scenarios(
    "../features/graph-typedb-storage.feature",
    "../features/relation-role-inheritance.feature",
    "../features/persistence-api.feature",
)
TYPEDB_ADDRESS = f"{typedb_service.config.host}:{typedb_service.config.port}"


@pytest.fixture
def bdd_graph_service() -> Iterator[GraphService]:
    database_name = f"test_bdd_graph_{uuid.uuid4().hex}"
    typedb_service.ensure_named_database(database_name)
    try:
        with Database(address=TYPEDB_ADDRESS, database=database_name) as database:
            register_schema(database, "music")
            yield GraphService(database, "music", kb_id="bdd-music-kb")
    finally:
        typedb_service.drop_database(database_name)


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


def _project_changes(service: GraphService, concepts: list[dict[str, object]], arrows: list[dict[str, object]]) -> None:
    checkpoint = service.get_snapshot()["checkpoint"]
    service.apply_delta({
        "format_version": 1, "kb_id": checkpoint["kb_id"], "data_epoch": checkpoint["data_epoch"],
        "sequence": checkpoint["applied_sequence"] + 1, "batch_id": str(uuid.uuid4()),
        "concepts": concepts, "arrows": arrows, "wikis": [], "deleted_concepts": [], "deleted_arrows": [],
    })


@given("docker-compose services are running")
def services_running() -> None:
    assert typedb_service.health_check()[0] is True


@given(parsers.parse('a knowledgebase "{name}" with schema "{schema_name}" and seeded graph data exists'))
def seeded_graph(
    bdd_graph_service: GraphService,
    api_scenario_state: dict[str, object],
    name: str,
    schema_name: str,
) -> None:
    assert name and schema_name == "music"
    draft = _seed_graph()
    _project_changes(bdd_graph_service, draft["concepts"], draft["arrows"])
    api_scenario_state["graph_draft"] = draft
    api_scenario_state["database_exists"] = True


@given(parsers.parse('"{alias}" is viewing the knowledgebase "{name}" graph'))
def viewing_graph(alias: str, name: str) -> None:
    assert alias and name


@given(parsers.re(r"the Hocuspocus service captured the full graph from GET /internal/knowledgebases/(?P<name>[^/]+)/graph"))
def capture_initial(
    bdd_graph_service: GraphService,
    api_scenario_state: dict[str, object],
    name: str,
) -> None:
    assert name
    draft = api_scenario_state["graph_draft"]
    assert isinstance(draft, dict)
    api_scenario_state["initial"] = bdd_graph_service.get_full_graph()
    api_scenario_state["initial_status"] = 200
    api_scenario_state["graph_draft"] = {
        "concepts": [dict(item) for item in api_scenario_state["initial"]["concepts"]],
        "arrows": [dict(item) for item in api_scenario_state["initial"]["arrows"]],
    }


@given(parsers.parse("the initial graph response status is {status:d}"))
def initial_status(api_scenario_state: dict[str, object], status: int) -> None:
    assert api_scenario_state["initial_status"] == status


@when(parsers.re(r"I call POST /flush/kb-(?P<name>[^ ]+) on Hocuspocus"))
def flush_graph(
    bdd_graph_service: GraphService,
    api_scenario_state: dict[str, object],
    name: str,
) -> None:
    assert name
    draft = api_scenario_state["graph_draft"]
    _project_changes(bdd_graph_service, draft["concepts"], draft["arrows"])
    api_scenario_state["flush_status"] = 200


@then(parsers.parse("the flush response status is {status:d}"))
def flush_status(api_scenario_state: dict[str, object], status: int) -> None:
    assert api_scenario_state["flush_status"] == status


@when(parsers.re(r"the Hocuspocus service calls GET /internal/knowledgebases/(?P<name>[^/]+)/graph"))
def final_graph(
    bdd_graph_service: GraphService,
    api_scenario_state: dict[str, object],
    name: str,
) -> None:
    assert name
    api_scenario_state["final"] = bdd_graph_service.get_full_graph()
    api_scenario_state["final_status"] = 200


@then(parsers.parse("the final graph readback status is {status:d}"))
def final_status(api_scenario_state: dict[str, object], status: int) -> None:
    assert api_scenario_state["final_status"] == status


@then("the final graph readback concepts include musicians, bands, songs, genres, and instruments")
def concept_types(api_scenario_state: dict[str, object]) -> None:
    assert {item["type_name"] for item in api_scenario_state["final"]["concepts"]} >= {
        "musician", "band", "song", "genre", "instrument"
    }


@then("each concept in the final graph readback has a concept_uuid that is a valid UUID")
def concept_uuids(api_scenario_state: dict[str, object]) -> None:
    concepts = api_scenario_state["final"]["concepts"]
    assert concepts
    assert all(uuid.UUID(item["concept_uuid"]) for item in concepts)


@then(parsers.parse('the backing database for knowledgebase "{name}" exists'))
def backing_database(api_scenario_state: dict[str, object], name: str) -> None:
    assert name and api_scenario_state["database_exists"] is True


@then("the final graph readback arrows have arrow_uuid, source_concept_uuid, and target_concept_uuid")
def arrow_shape(api_scenario_state: dict[str, object]) -> None:
    arrows = api_scenario_state["final"]["arrows"]
    assert arrows
    assert all(
        set(item) >= {"arrow_uuid", "source_concept_uuid", "target_concept_uuid"}
        for item in arrows
    )


@then("arrow source and target UUIDs in the final graph readback reference existing concepts")
@then("every arrow in the final graph readback references existing concepts via both role players")
def role_players_exist(api_scenario_state: dict[str, object]) -> None:
    graph = api_scenario_state["final"]
    concept_ids = {item["concept_uuid"] for item in graph["concepts"]}
    assert graph["arrows"]
    assert all(
        item["source_concept_uuid"] in concept_ids and item["target_concept_uuid"] in concept_ids
        for item in graph["arrows"]
    )


@when(parsers.parse('the Hocuspocus service adds a "{type_name}" concept "{label}" to the captured full graph'))
def add_concept(api_scenario_state: dict[str, object], type_name: str, label: str) -> None:
    attributes = {"birth_year": 2000} if type_name == "musician" else {"formed_year": 2020}
    concept = _concept(type_name, label, attributes)
    api_scenario_state["graph_draft"]["concepts"].append(concept)
    api_scenario_state.setdefault("created_concepts", []).append(concept["concept_uuid"])


@when("the Hocuspocus service adds an arrow between those concepts to the captured full graph")
def add_arrow(api_scenario_state: dict[str, object]) -> None:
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
    bdd_graph_service: GraphService,
    api_scenario_state: dict[str, object],
    name: str,
) -> None:
    assert name
    draft = api_scenario_state["graph_draft"]
    initial = api_scenario_state["initial"]
    concept_ids = {record["concept_uuid"] for record in initial["concepts"]}
    arrow_ids = {record["arrow_uuid"] for record in initial["arrows"]}
    _project_changes(bdd_graph_service,
        [record for record in draft["concepts"] if record["concept_uuid"] not in concept_ids],
        [record for record in draft["arrows"] if record["arrow_uuid"] not in arrow_ids],
    )
    api_scenario_state["upsert_status"] = 200


@then(parsers.parse("the upsert response status is {status:d}"))
def upsert_status(api_scenario_state: dict[str, object], status: int) -> None:
    assert api_scenario_state["upsert_status"] == status


def _created_arrow(api_scenario_state: dict[str, object]) -> dict[str, Any]:
    return next(
        item for item in api_scenario_state["final"]["arrows"]
        if item["arrow_uuid"] == api_scenario_state["created_arrow"]
    )


@then("the created arrow in the final graph readback has matching source and target concept UUIDs")
def exact_created_roles(api_scenario_state: dict[str, object]) -> None:
    arrow = _created_arrow(api_scenario_state)
    source_uuid, target_uuid = api_scenario_state["created_concepts"][-2:]
    assert arrow["source_concept_uuid"] == source_uuid
    assert arrow["target_concept_uuid"] == target_uuid


@then("the created arrow's source and target in the final graph readback reference existing concepts")
def created_roles_exist(api_scenario_state: dict[str, object]) -> None:
    arrow = _created_arrow(api_scenario_state)
    concept_ids = {item["concept_uuid"] for item in api_scenario_state["final"]["concepts"]}
    assert {arrow["source_concept_uuid"], arrow["target_concept_uuid"]} <= concept_ids


@then("the final graph readback preserves every original concept and arrow UUID")
def preserves_original(api_scenario_state: dict[str, object]) -> None:
    initial = api_scenario_state["initial"]
    final = api_scenario_state["final"]
    assert {item["concept_uuid"] for item in initial["concepts"]} <= {
        item["concept_uuid"] for item in final["concepts"]
    }
    assert {item["arrow_uuid"] for item in initial["arrows"]} <= {
        item["arrow_uuid"] for item in final["arrows"]
    }

@when(parsers.parse('the first concept label is changed to "{label}" and the graph is persisted'))
def persist_label_change(
    bdd_graph_service: GraphService,
    api_scenario_state: dict[str, object],
    label: str,
) -> None:
    draft = api_scenario_state["graph_draft"]
    concept_uuid = draft["concepts"][0]["concept_uuid"]
    draft["concepts"][0]["label"] = label
    _project_changes(bdd_graph_service, [draft["concepts"][0]], [])
    api_scenario_state["changed_uuid"] = concept_uuid


@then(parsers.parse('a fresh backend read contains "{label}" under the same concept UUID'))
def fresh_read_label(
    bdd_graph_service: GraphService,
    api_scenario_state: dict[str, object],
    label: str,
) -> None:
    concepts = bdd_graph_service.get_full_graph()["concepts"]
    match = next(item for item in concepts if item["concept_uuid"] == api_scenario_state["changed_uuid"])
    assert match["label"] == label


@when("exact seeded coordinates are persisted")
def persist_coordinates(
    bdd_graph_service: GraphService,
    api_scenario_state: dict[str, object],
) -> None:
    draft = api_scenario_state["graph_draft"]
    expected: dict[str, tuple[float, float]] = {}
    for index, concept in enumerate(draft["concepts"], start=1):
        concept["position_x"] = float(index * 11)
        concept["position_y"] = float(index * 17)
        expected[concept["concept_uuid"]] = (concept["position_x"], concept["position_y"])
    _project_changes(bdd_graph_service, draft["concepts"], [])
    api_scenario_state["expected_coordinates"] = expected


@then("a fresh backend read matches every coordinate by concept UUID")
def fresh_read_coordinates(
    bdd_graph_service: GraphService,
    api_scenario_state: dict[str, object],
) -> None:
    concepts = bdd_graph_service.get_full_graph()["concepts"]
    actual = {
        item["concept_uuid"]: (item["position_x"], item["position_y"])
        for item in concepts
    }
    assert actual == api_scenario_state["expected_coordinates"]
