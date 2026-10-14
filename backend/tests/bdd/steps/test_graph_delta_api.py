from __future__ import annotations

from collections.abc import Iterator
import uuid

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from pytest_bdd import given, when, then, scenarios, parsers
from type_bridge import Database

from app.config import get_settings
from app.models.registry import register_schema
from app.routers.graph_v2 import router, get_internal_kb_graph_service
from app.services.graph_service import GraphService
from app.services.typedb import typedb_service
from app.utils.deps import require_hocuspocus_service

scenarios("../features/graph-delta.feature")


@pytest.fixture
def projection_api() -> Iterator[TestClient]:
    name = f"test_delta_api_{uuid.uuid4().hex}"
    typedb_service.ensure_named_database(name)
    try:
        address = f"{typedb_service.config.host}:{typedb_service.config.port}"
        with Database(address=address, database=name) as db:
            register_schema(db, "music")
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
