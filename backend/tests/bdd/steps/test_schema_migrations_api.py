from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any
from uuid import uuid4

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from pytest_bdd import given, parsers, scenarios, then, when
from type_bridge import Database

from app.config import get_settings
from app.models.graph_base import (
    CreatedAt,
    Description,
    FlippedDirection,
    Id,
    IsUnplaced,
    Label,
    LabelBackward,
    LabelForward,
    PositionX,
    PositionY,
    UpdatedAt,
)
from app.models.registry import register_schema
from app.routers.graph_v2 import get_internal_kb_graph_service, router
from app.services.graph_service import GraphService
from app.services.typedb import typedb_service
from app.utils.deps import require_hocuspocus_service


scenarios("../features/schema-migrations-api.feature")
LEGACY_CONCEPT_UUID = "01960000-0000-7000-8000-000000000001"
LEGACY_ARROW_UUID = "01960000-0000-7000-8000-000000000002"
GRAPH_PATH = "/internal/knowledgebases/music/graph"
DELTA_PATH = "/internal/knowledgebases/music/delta"


@dataclass
class LegacyProjection:
    address: str
    database_name: str
    kb_id: str
    client: TestClient


@pytest.fixture
def legacy_projection() -> Iterator[LegacyProjection]:
    name = f"test_schema_migrations_{uuid4().hex}"
    address = f"{typedb_service.config.host}:{typedb_service.config.port}"
    kb_id = str(uuid4())
    typedb_service.ensure_named_database(name)
    try:
        with Database(address=address, database=name) as db:
            register_schema(db, "music")

        app = FastAPI()
        app.include_router(router)

        def authorized_service(
            _auth: None = Depends(require_hocuspocus_service),
        ) -> Iterator[GraphService]:
            # Every HTTP request reopens storage and constructs a new service.
            with Database(address=address, database=name) as db:
                yield GraphService(db, "music", kb_id=kb_id)

        app.dependency_overrides[get_internal_kb_graph_service] = authorized_service
        with TestClient(app) as client:
            yield LegacyProjection(address, name, kb_id, client)
    finally:
        typedb_service.drop_database(name)


@pytest.fixture
def migration_state() -> dict[str, Any]:
    return {}


def _headers() -> dict[str, str]:
    return {"Authorization": f"Bearer {get_settings().hocuspocus_service_token}"}


def _stored_flags(projection: LegacyProjection) -> dict[str, list[dict[str, Any]]]:
    # Raw fetches expose actual attribute ownership, without API defaults or ORM hydration.
    with Database(address=projection.address, database=projection.database_name) as db:
        with db.transaction("read") as tx:
            concepts = tx.execute(
                f"match $c isa musician; "
                f'fetch {{"concept_uuid": $c.{Id.get_attribute_name()}, '
                f'"is_unplaced": [$c.{IsUnplaced.get_attribute_name()}]}};'
            )
            arrows = tx.execute(
                f"match $a isa generic_arrow; "
                f'fetch {{"arrow_uuid": $a.{Id.get_attribute_name()}, '
                f'"flipped_direction": [$a.{FlippedDirection.get_attribute_name()}]}};'
            )
    return {"concepts": concepts, "arrows": arrows}


def _assert_legacy_identities(graph: dict[str, Any]) -> None:
    assert [concept["concept_uuid"] for concept in graph["concepts"]] == [LEGACY_CONCEPT_UUID]
    assert [arrow["arrow_uuid"] for arrow in graph["arrows"]] == [LEGACY_ARROW_UUID]
    assert graph["concepts"][0]["type_name"] == "musician"
    arrow = graph["arrows"][0]
    assert arrow["type_name"] == "generic_arrow"
    assert arrow["source_concept_uuid"] == LEGACY_CONCEPT_UUID
    assert arrow["target_concept_uuid"] == LEGACY_CONCEPT_UUID


@given("an API graph with a legacy arrow exists")
@given("an API graph with a legacy concept exists")
def legacy_graph(legacy_projection: LegacyProjection) -> None:
    # Insert the old record shape directly: neither optional flag is stored,
    # and no create/upsert path can seed its current false default.
    with Database(
        address=legacy_projection.address, database=legacy_projection.database_name,
    ) as db:
        with db.transaction("write") as tx:
            tx.execute(f'''
                insert
                  $concept isa musician,
                    has {Id.get_attribute_name()} "{LEGACY_CONCEPT_UUID}",
                    has {Label.get_attribute_name()} "One",
                    has {Description.get_attribute_name()} "Legacy musician",
                    has {PositionX.get_attribute_name()} 1.0,
                    has {PositionY.get_attribute_name()} 2.0,
                    has {CreatedAt.get_attribute_name()} 2020-01-01T00:00:00,
                    has {UpdatedAt.get_attribute_name()} 2020-01-01T00:00:00;
                  $arrow isa generic_arrow,
                    links (source: $concept, target: $concept),
                    has {Id.get_attribute_name()} "{LEGACY_ARROW_UUID}",
                    has {LabelForward.get_attribute_name()} "self",
                    has {LabelBackward.get_attribute_name()} "self",
                    has {Description.get_attribute_name()} "Legacy self relation",
                    has {CreatedAt.get_attribute_name()} 2020-01-01T00:00:00,
                    has {UpdatedAt.get_attribute_name()} 2020-01-01T00:00:00;
            ''')


@given("the legacy flags are absent from TypeDB storage")
def absent_legacy_flags(legacy_projection: LegacyProjection) -> None:
    assert _stored_flags(legacy_projection) == {
        "concepts": [{"concept_uuid": LEGACY_CONCEPT_UUID, "is_unplaced": []}],
        "arrows": [{"arrow_uuid": LEGACY_ARROW_UUID, "flipped_direction": []}],
    }


@when("the API graph is read")
def read_graph(
    legacy_projection: LegacyProjection, migration_state: dict[str, Any],
) -> None:
    response = legacy_projection.client.get(GRAPH_PATH, headers=_headers())
    assert response.status_code == 200, response.text
    graph = response.json()
    _assert_legacy_identities(graph)
    assert graph["checkpoint"]["kb_id"] == legacy_projection.kb_id
    assert graph["checkpoint"]["applied_sequence"] == 0
    migration_state["graph"] = graph


@then(parsers.parse('every API arrow has "{field}" equal to false'))
def arrow_default(migration_state: dict[str, Any], field: str) -> None:
    assert field == "flipped_direction"
    assert migration_state["graph"]["arrows"][0][field] is False


@then(parsers.parse('every API concept has "{field}" equal to false'))
def concept_default(migration_state: dict[str, Any], field: str) -> None:
    assert field == "is_unplaced"
    assert migration_state["graph"]["concepts"][0][field] is False


@when(parsers.parse('"{field}" is set to true and the graph delta is applied'))
def upsert_field(
    legacy_projection: LegacyProjection,
    migration_state: dict[str, Any],
    field: str,
) -> None:
    collection_name, identity, record_uuid = {
        "flipped_direction": ("arrows", "arrow_uuid", LEGACY_ARROW_UUID),
        "is_unplaced": ("concepts", "concept_uuid", LEGACY_CONCEPT_UUID),
    }[field]
    checkpoint = migration_state["graph"]["checkpoint"]
    batch_id = str(uuid4())
    response = legacy_projection.client.post(
        DELTA_PATH,
        headers=_headers(),
        json={
            "format_version": 1,
            "kb_id": checkpoint["kb_id"],
            "data_epoch": checkpoint["data_epoch"],
            "sequence": checkpoint["applied_sequence"] + 1,
            "batch_id": batch_id,
            collection_name: [{identity: record_uuid, field: True}],
        },
    )
    assert response.status_code == 200, response.text
    receipt = response.json()
    assert set(receipt) == {"checkpoint", "timings"}
    assert receipt["checkpoint"] == {
        "kb_id": legacy_projection.kb_id,
        "data_epoch": checkpoint["data_epoch"],
        "applied_sequence": 1,
        "applied_batch_id": batch_id,
    }
    migration_state["receipt"] = receipt


@then("a fresh API graph read is at the delta receipt checkpoint")
def read_persisted_graph(
    legacy_projection: LegacyProjection, migration_state: dict[str, Any],
) -> None:
    response = legacy_projection.client.get(GRAPH_PATH, headers=_headers())
    assert response.status_code == 200, response.text
    persisted = response.json()
    _assert_legacy_identities(persisted)
    assert persisted["checkpoint"] == migration_state["receipt"]["checkpoint"]
    migration_state["persisted"] = persisted


@then(parsers.parse('the persisted API arrow has "{field}" equal to true'))
def persisted_arrow(
    legacy_projection: LegacyProjection, migration_state: dict[str, Any], field: str,
) -> None:
    assert field == "flipped_direction"
    assert migration_state["persisted"]["arrows"][0][field] is True
    assert _stored_flags(legacy_projection) == {
        "concepts": [{"concept_uuid": LEGACY_CONCEPT_UUID, "is_unplaced": []}],
        "arrows": [{"arrow_uuid": LEGACY_ARROW_UUID, "flipped_direction": [True]}],
    }


@then(parsers.parse('the persisted API concept has "{field}" equal to true'))
def persisted_concept(
    legacy_projection: LegacyProjection, migration_state: dict[str, Any], field: str,
) -> None:
    assert field == "is_unplaced"
    assert migration_state["persisted"]["concepts"][0][field] is True
    assert _stored_flags(legacy_projection) == {
        "concepts": [{"concept_uuid": LEGACY_CONCEPT_UUID, "is_unplaced": [True]}],
        "arrows": [{"arrow_uuid": LEGACY_ARROW_UUID, "flipped_direction": []}],
    }
