"""Schema drift guard: existing knowledgebase databases follow the model.

Background (21 Sep 2026): a deploy added the ``demand_arrow`` relation and the
``code`` attribute to the DEMAND model. ``register_schema`` only ran for
databases created after that deploy, so the live ``demant`` database kept its
old schema and every graph read failed with ``Type label 'demand_arrow' not
found`` until somebody intervened by hand.

These contracts pin the two guards that make such a deploy self-healing and
observable:

* ``sync_all_knowledgebases`` re-registers the schema of every knowledgebase
  whose database misses a model type (an idempotent ``define``).
* ``/health/schema`` reports 503 while any knowledgebase database lags behind
  the model, so a monitor sees the drift before a user does.
"""

from __future__ import annotations

from contextlib import contextmanager
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.services import schema_sync as schema_sync_module
from app.services.knowledgebase import KnowledgebaseRecord
from app.services.schema_sync import SchemaSyncService


def _kb(slug: str, schema_name: str = "demand") -> KnowledgebaseRecord:
    return KnowledgebaseRecord(kb_id=f"id-{slug}", name=slug, slug=slug, schema_name=schema_name)


class FakeTypeDB:
    def __init__(self, existing: set[str]) -> None:
        self.existing = existing
        self.config = SimpleNamespace(
            host="typedb", port=1729, database_name=lambda slug: f"kb_{slug}"
        )

    def database_exists(self, db_name: str) -> bool:
        return db_name in self.existing


class FakeKnowledgebases:
    def __init__(self, kbs: list[KnowledgebaseRecord]) -> None:
        self.kbs = kbs

    def list_kbs(self) -> list[KnowledgebaseRecord]:
        return list(self.kbs)


@pytest.fixture
def world(monkeypatch: pytest.MonkeyPatch):
    """A registry with two knowledgebases; ``demant`` lags, ``fresh`` is current.

    The fake ``type_exists`` answers from a per-database set of type names, and
    ``register_schema`` completes that set, mirroring the idempotent define.
    """

    types_in_db: dict[str, set[str]] = {
        "kb_demant": {"problem", "solution", "generic_arrow", "unidentified_flying_concept"},
        "kb_fresh": {
            "problem",
            "solution",
            "generic_arrow",
            "unidentified_flying_concept",
            "demand_arrow",
        },
    }
    registered: list[tuple[str, str]] = []

    @contextmanager
    def fake_database(*, address: str, database: str):
        yield SimpleNamespace(name=database)

    def fake_type_exists(db, type_name: str) -> bool:
        return type_name in types_in_db[db.name]

    def fake_register_schema(db, schema_name: str) -> None:
        registered.append((db.name, schema_name))
        types_in_db[db.name].update(schema_sync_module.model_type_names(schema_name))

    monkeypatch.setattr(schema_sync_module, "Database", fake_database)
    monkeypatch.setattr(schema_sync_module, "type_exists", fake_type_exists)
    monkeypatch.setattr(schema_sync_module, "register_schema", fake_register_schema)
    monkeypatch.setattr(
        schema_sync_module,
        "model_type_names",
        lambda schema_name: ["problem", "solution", "demand_arrow", "generic_arrow", "unidentified_flying_concept"],
    )

    service = SchemaSyncService(
        knowledgebases=FakeKnowledgebases([_kb("demant"), _kb("fresh"), _kb("unprovisioned")]),
        typedb=FakeTypeDB(existing={"kb_demant", "kb_fresh"}),
    )
    return SimpleNamespace(service=service, registered=registered, types_in_db=types_in_db)


def test_report_names_the_types_each_database_misses(world) -> None:
    report = world.service.report()

    assert [(entry.slug, entry.missing_types) for entry in report] == [
        ("demant", ["demand_arrow"]),
        ("fresh", []),
    ]
    assert not any(entry.slug == "unprovisioned" for entry in report), (
        "a knowledgebase without a database is provisioned on first open, not here"
    )


def test_sync_registers_only_the_lagging_databases(world) -> None:
    synced = world.service.sync_all_knowledgebases()

    assert world.registered == [("kb_demant", "demand")]
    assert [(entry.slug, entry.missing_types) for entry in synced] == [("demant", ["demand_arrow"])]
    assert all(entry.missing_types == [] for entry in world.service.report())


def test_sync_survives_one_unreachable_database(world, monkeypatch: pytest.MonkeyPatch) -> None:
    real_register = schema_sync_module.register_schema

    def failing_register(db, schema_name: str) -> None:
        if db.name == "kb_demant":
            raise RuntimeError("TypeDB transaction timeout")
        real_register(db, schema_name)

    monkeypatch.setattr(schema_sync_module, "register_schema", failing_register)
    world.types_in_db["kb_fresh"].discard("demand_arrow")

    synced = world.service.sync_all_knowledgebases()

    assert [(entry.slug, entry.error is not None) for entry in synced] == [
        ("demant", True),
        ("fresh", False),
    ]


async def _health(service: SchemaSyncService) -> tuple[int, dict]:
    from app.routers.health import build_schema_health_router

    app = FastAPI()
    app.include_router(build_schema_health_router(service))
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.get("/health/schema")
    return response.status_code, response.json()


@pytest.mark.asyncio
async def test_health_schema_is_503_while_a_database_lags(world) -> None:
    status_code, body = await _health(world.service)

    assert status_code == 503
    assert body["status"] == "outdated"
    assert body["knowledgebases"] == [
        {"slug": "demant", "schema_name": "demand", "missing_types": ["demand_arrow"]},
        {"slug": "fresh", "schema_name": "demand", "missing_types": []},
    ]


@pytest.mark.asyncio
async def test_health_schema_is_ok_after_sync(world) -> None:
    world.service.sync_all_knowledgebases()

    status_code, body = await _health(world.service)

    assert status_code == 200
    assert body["status"] == "ok"


@pytest.mark.asyncio
async def test_health_schema_is_503_when_the_registry_is_unreachable(world, monkeypatch) -> None:
    def boom() -> list[KnowledgebaseRecord]:
        raise RuntimeError("TypeDB is not reachable")

    monkeypatch.setattr(world.service._knowledgebases, "list_kbs", boom)

    status_code, body = await _health(world.service)

    assert status_code == 503
    assert body["status"] == "unhealthy"
    assert "not reachable" in body["detail"]
