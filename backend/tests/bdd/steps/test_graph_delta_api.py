from __future__ import annotations

from collections.abc import Iterator
import uuid

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from pytest_bdd import given, when, then, scenarios, parsers

from app.config import get_settings
from app.routers.graph_v2 import router, get_internal_kb_graph_service
from app.services.graph_service import GraphService
from app.services.schema_provisioning import apply_schema
from app.services.typedb import typedb_service
from app.utils.deps import require_hocuspocus_service

scenarios("../features/graph-delta.feature")


@pytest.fixture
def projection_api() -> Iterator[TestClient]:
    name = f"test_delta_api_{uuid.uuid4().hex}"
    apply_schema("music", name)
    try:
        with typedb_service.open_database(name) as db:
            service = GraphService(db, "music", kb_id="bdd-kb")
            app = FastAPI()
            app.include_router(router)
            def authorized_service(_auth: None = Depends(require_hocuspocus_service)) -> GraphService:
                return service
            app.dependency_overrides[get_internal_kb_graph_service] = authorized_service
            with TestClient(app) as client:
                yield client
    finally:
        typedb_service.drop_database(name)


@pytest.fixture
def projection_state() -> dict[str, object]:
    return {}


def headers() -> dict[str, str]:
    return {"Authorization": f"Bearer {get_settings().hocuspocus_service_token}"}


@given("an isolated knowledgebase projection")
def isolated_projection(projection_api: TestClient, projection_state: dict[str, object]) -> None:
    projection_state["initial"] = projection_api.get("/internal/knowledgebases/bdd/graph", headers=headers()).json()


def ordered_batch(state: dict[str, object]) -> dict[str, object]:
    checkpoint = state["initial"]["checkpoint"]
    return {"format_version": 1, "kb_id": checkpoint["kb_id"], "data_epoch": checkpoint["data_epoch"], "sequence": 1, "batch_id": "bdd-batch", "concepts": [], "arrows": [], "wikis": [], "deleted_concepts": [], "deleted_arrows": []}


@when("the service projects a concept and its wiki in one ordered batch")
def project_values(projection_api: TestClient, projection_state: dict[str, object]) -> None:
    payload = ordered_batch(projection_state)
    payload["concepts"] = [{"concept_uuid": "bdd-concept", "type_name": "musician", "label": "Accepted musician"}]
    payload["wikis"] = [{"concept_uuid": "bdd-concept", "wiki_content": "Accepted wiki"}]
    projection_state["response"] = projection_api.post("/internal/knowledgebases/bdd/delta", headers=headers(), json=payload)


@then("the application receipt identifies the committed checkpoint without graph data")
def application_receipt(projection_state: dict[str, object]) -> None:
    response = projection_state["response"]
    assert response.status_code == 200
    assert set(response.json()) == {"checkpoint", "timings"}
    assert response.json()["checkpoint"]["applied_sequence"] == 1
    assert response.json()["checkpoint"]["applied_batch_id"] == "bdd-batch"


@then("a fresh graph read contains the concept and wiki at that checkpoint")
def read_committed_values(projection_api: TestClient, projection_state: dict[str, object]) -> None:
    graph = projection_api.get("/internal/knowledgebases/bdd/graph", headers=headers()).json()
    assert graph["checkpoint"] == projection_state["response"].json()["checkpoint"]
    assert graph["concepts"][0]["label"] == "Accepted musician"
    assert graph["concepts"][0]["wiki_content"] == "Accepted wiki"


@when("the service projects a batch from an obsolete data epoch")
def project_obsolete(projection_api: TestClient, projection_state: dict[str, object]) -> None:
    payload = ordered_batch(projection_state)
    payload["data_epoch"] = "obsolete"
    projection_state["response"] = projection_api.post("/internal/knowledgebases/bdd/delta", headers=headers(), json=payload)


@then("the projection is rejected without advancing its checkpoint")
def reject_obsolete(projection_api: TestClient, projection_state: dict[str, object]) -> None:
    assert projection_state["response"].status_code == 409
    assert projection_api.get("/internal/knowledgebases/bdd/graph", headers=headers()).json() == projection_state["initial"]


@when("an unauthenticated caller projects a batch")
def unauthenticated_projection(projection_api: TestClient, projection_state: dict[str, object]) -> None:
    projection_state["response"] = projection_api.post("/internal/knowledgebases/bdd/delta", json=ordered_batch(projection_state))


@then(parsers.parse("the projection response status is {status:d}"))
def projection_status(projection_state: dict[str, object], status: int) -> None:
    assert projection_state["response"].status_code == status


@given("a musician with a wiki and an incident relationship")
def musician_with_relationship(projection_api: TestClient, projection_state: dict[str, object]) -> None:
    payload = ordered_batch(projection_state)
    payload["concepts"] = [
        {"concept_uuid": "artist", "type_name": "musician", "label": "Shared name", "description": "Shared description", "position_x": 12.0, "position_y": 34.0, "birth_year": 1970, "image_url": "https://example.test/artist.png"},
        {"concept_uuid": "song", "type_name": "song", "label": "A song"},
    ]
    payload["arrows"] = [{"arrow_uuid": "relationship", "source_concept_uuid": "artist", "target_concept_uuid": "song", "label_forward": "performs"}]
    payload["wikis"] = [{"concept_uuid": "artist", "wiki_content": "Shared wiki"}]
    response = projection_api.post("/internal/knowledgebases/bdd/delta", headers=headers(), json=payload)
    assert response.status_code == 200
    before = projection_api.get("/internal/knowledgebases/bdd/graph", headers=headers()).json()
    artist = next(record for record in before["concepts"] if record["concept_uuid"] == "artist")
    assert artist["type_name"] == "musician"
    assert artist["birth_year"] == 1970
    assert artist["label"] == "Shared name"
    assert artist["description"] == "Shared description"
    assert artist["position_x"] == 12.0
    assert artist["position_y"] == 34.0
    assert artist["wiki_content"] == "Shared wiki"
    assert artist["image_url"] == "https://example.test/artist.png"
    assert artist["created_at"]
    assert len(before["arrows"]) == 1
    relationship = before["arrows"][0]
    assert relationship["arrow_uuid"] == "relationship"
    assert relationship["source_concept_uuid"] == "artist"
    assert relationship["target_concept_uuid"] == "song"
    assert relationship["label_forward"] == "performs"
    projection_state["before_conversion"] = before


def conversion_batch(projection_state: dict[str, object], **values: object) -> dict[str, object]:
    payload = ordered_batch(projection_state)
    payload.update(sequence=2, batch_id="bdd-conversion", concepts=[{"concept_uuid": "artist", "type_name": "band", "birth_year": None, "formed_year": 2000, **values}])
    return payload


@when("the service changes the musician to a band and clears musician-only information")
def convert_musician(projection_api: TestClient, projection_state: dict[str, object]) -> None:
    projection_state["response"] = projection_api.post("/internal/knowledgebases/bdd/delta", headers=headers(), json=conversion_batch(projection_state))


@then("the band retains its identity, shared information, wiki and relationship")
def read_converted_band(projection_api: TestClient, projection_state: dict[str, object]) -> None:
    response = projection_state["response"]
    assert response.status_code == 200
    graph = projection_api.get("/internal/knowledgebases/bdd/graph", headers=headers()).json()
    artist = next(record for record in graph["concepts"] if record["concept_uuid"] == "artist")
    original = next(record for record in projection_state["before_conversion"]["concepts"] if record["concept_uuid"] == "artist")
    assert artist["type_name"] == "band"
    assert artist["formed_year"] == 2000
    assert "birth_year" not in artist
    for field in ("concept_uuid", "label", "description", "position_x", "position_y", "created_at", "wiki_content", "image_url"):
        assert artist[field] == original[field]
    assert graph["arrows"] == projection_state["before_conversion"]["arrows"]
    assert graph["checkpoint"] == response.json()["checkpoint"]
    assert graph["checkpoint"]["applied_sequence"] == 2


@when("the service changes the musician to a band with unknown information")
def convert_unknown_information(projection_api: TestClient, projection_state: dict[str, object]) -> None:
    payload = conversion_batch(projection_state, unknown_attribute="not in either schema")
    payload["concepts"].insert(0, {"concept_uuid": "song", "label": "Must roll back"})
    payload["wikis"] = [{"concept_uuid": "song", "wiki_content": "Must roll back"}]
    projection_state["response"] = projection_api.post("/internal/knowledgebases/bdd/delta", headers=headers(), json=payload)


@then("the type change is rejected without changing the graph or checkpoint")
def reject_conversion(projection_api: TestClient, projection_state: dict[str, object]) -> None:
    assert projection_state["response"].status_code == 422
    assert "unknown_attribute" in projection_state["response"].json()["detail"]
    assert projection_api.get("/internal/knowledgebases/bdd/graph", headers=headers()).json() == projection_state["before_conversion"]
