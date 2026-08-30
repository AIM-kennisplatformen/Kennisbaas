"""Unit coverage for ``GraphService.has_any_concept()`` (issue #101).

``has_any_concept()`` backs the Hocuspocus startup-status probe's
``has_graph_data`` field: it must report ``False`` for an empty graph and
``True`` as soon as at least one concept exists, regardless of which
concrete concept subtype that instance is. It runs a single polymorphic
TypeQL count against the abstract ``Concept`` supertype, so a real TypeDB
database is required to prove the query is genuinely polymorphic — a naive
`isa`-exact query would return 0 forever, since no concept is ever inserted
as the bare abstract type.

These tests create a scratch database per test (mirroring the "one team, one
database" isolation the app itself relies on) and drop it afterward via
``typedb_service.drop_database``, following the reset pattern used by
``TypeDBService.drop_databases_with_prefix_except``.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterator

import pytest
from type_bridge import Database

from app.models.registry import register_schema
from app.services.graph_service import GraphService
from app.services.typedb import typedb_service


TYPEDB_ADDRESS = f"{typedb_service.config.host}:{typedb_service.config.port}"


def _typedb_is_reachable() -> bool:
    try:
        return typedb_service.health_check()[0]
    except Exception:
        return False


requires_typedb = pytest.mark.skipif(
    not _typedb_is_reachable(),
    reason="No reachable TypeDB server for integration coverage of has_any_concept()",
)


@pytest.fixture
def music_db() -> Iterator[Database]:
    """A scratch, schema-registered TypeDB database for the 'music' schema.

    Named uniquely per test run and dropped afterward so repeated test runs
    never collide or leak databases into the shared TypeDB instance.
    """

    db_name = f"test_has_any_concept_{uuid.uuid4().hex[:12]}"
    with Database(address=TYPEDB_ADDRESS, database=db_name) as db:
        register_schema(db, "music")
        yield db
    typedb_service.drop_database(db_name)


@requires_typedb
def test_has_any_concept_false_on_empty_graph(music_db: Database) -> None:
    service = GraphService(music_db, "music")

    assert service.has_any_concept() is False


@requires_typedb
def test_has_any_concept_true_after_inserting_one_concept(music_db: Database) -> None:
    service = GraphService(music_db, "music")
    assert service.has_any_concept() is False

    service.create_concept(
        type_name="musician",
        concept_uuid=str(uuid.uuid4()),
        label="Test Musician",
        description="",
        position_x=0.0,
        position_y=0.0,
        attributes={},
    )

    assert service.has_any_concept() is True


@requires_typedb
def test_has_any_concept_counts_regardless_of_concrete_subtype(music_db: Database) -> None:
    """Polymorphism check (issue #101 review item 1).

    ``has_any_concept()`` queries the ABSTRACT ``Concept`` supertype. If that
    query were not polymorphic (e.g. an exact-type ``isa!`` match against
    ``concept`` rather than a polymorphic ``isa`` match against any
    registered subtype), it would report ``False`` forever, since every
    concept is stored as a concrete leaf type (``musician``, ``band``, ...)
    and never as the bare abstract type. Inserting a "band" (a different
    concrete subtype than the "musician" used in the other test) and still
    observing ``True`` confirms the count is genuinely polymorphic across
    concrete subtypes, not tied to one specific type.
    """

    service = GraphService(music_db, "music")
    assert service.has_any_concept() is False

    service.create_concept(
        type_name="band",
        concept_uuid=str(uuid.uuid4()),
        label="Test Band",
        description="",
        position_x=0.0,
        position_y=0.0,
        attributes={},
    )

    assert service.has_any_concept() is True
