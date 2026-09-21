from __future__ import annotations

import json
from pathlib import Path
from time import perf_counter
import uuid
from collections.abc import Iterator

import pytest
from type_bridge import Database

from app.models.registry import register_schema
from app.services.graph_service import GraphService
from app.services.typedb import typedb_service


TYPEDB_ADDRESS = f"{typedb_service.config.host}:{typedb_service.config.port}"




@pytest.fixture
def music_db() -> Iterator[Database]:
    db_name = f"test_graph_full_{uuid.uuid4().hex}"
    typedb_service.ensure_named_database(db_name)
    try:
        with Database(address=TYPEDB_ADDRESS, database=db_name) as database:
            register_schema(database, "music")
            yield database
    finally:
        typedb_service.drop_database(db_name)


@pytest.fixture
def demand_db() -> Iterator[Database]:
    db_name = f"test_demand_codes_{uuid.uuid4().hex}"
    typedb_service.ensure_named_database(db_name)
    try:
        with Database(address=TYPEDB_ADDRESS, database=db_name) as database:
            register_schema(database, "demand")
            yield database
    finally:
        typedb_service.drop_database(db_name)


def _concept(
    concept_uuid: str,
    type_name: str,
    label: str,
    *,
    wiki_content: str | None = None,
    attributes: dict[str, object] | None = None,
) -> dict[str, object]:
    result: dict[str, object] = {
        "concept_uuid": concept_uuid,
        "type_name": type_name,
        "label": label,
        "description": f"Description for {label}",
        "position_x": 10.0,
        "position_y": 20.0,
        "attributes": attributes or {},
    }
    if wiki_content is not None:
        result["wiki_content"] = wiki_content
    return result


def _arrow(
    arrow_uuid: str,
    source_uuid: str,
    target_uuid: str,
    label: str,
) -> dict[str, object]:
    return {
        "arrow_uuid": arrow_uuid,
        "source_concept_uuid": source_uuid,
        "target_concept_uuid": target_uuid,
        "label_forward": label,
        "label_backward": f"inverse {label}",
        "description": f"Description for {label}",
        "flipped_direction": False,
    }


def _by_uuid(records: list[dict[str, object]], field: str) -> dict[str, dict[str, object]]:
    return {str(record[field]): record for record in records}


@pytest.mark.integration
def test_full_graph_reconciliation_preserves_polymorphism_roles_and_wiki_semantics(
    music_db: Database,
) -> None:
    service = GraphService(music_db, "music")
    musician_uuid, band_uuid, stale_uuid, song_uuid = [str(uuid.uuid4()) for _ in range(4)]
    retained_arrow_uuid, stale_arrow_uuid, new_arrow_uuid = [str(uuid.uuid4()) for _ in range(3)]
    service.upsert_full_graph(
        [
            _concept(
                musician_uuid,
                "musician",
                "Original musician",
                wiki_content="# Original wiki",
                attributes={"birth_year": 1980, "birth_place": "Utrecht"},
            ),
            _concept(band_uuid, "band", "Original band", wiki_content="# Band wiki", attributes={"origin": "Leiden"}),
            _concept(stale_uuid, "genre", "Stale genre", attributes={"parent_genre": "Rock"}),
        ],
        [
            _arrow(retained_arrow_uuid, musician_uuid, band_uuid, "member of"),
            _arrow(stale_arrow_uuid, stale_uuid, band_uuid, "related to"),
        ],
    )

    result = service.upsert_full_graph(
        [
            _concept(
                musician_uuid,
                "band",
                "Updated musician",
                attributes={"birth_year": 1981, "birth_place": "Utrecht"},
            ),
            _concept(band_uuid, "band", "Updated band", wiki_content="", attributes={"origin": "Leiden"}),
            _concept(song_uuid, "song", "New song", attributes={"release_year": 2026, "album": "New album"}),
        ],
        [
            _arrow(retained_arrow_uuid, musician_uuid, song_uuid, "performed"),
            _arrow(new_arrow_uuid, band_uuid, song_uuid, "released"),
        ],
    )

    concepts = _by_uuid(result["concepts"], "concept_uuid")
    arrows = _by_uuid(result["arrows"], "arrow_uuid")
    assert set(concepts) == {musician_uuid, band_uuid, song_uuid}
    assert set(arrows) == {retained_arrow_uuid, new_arrow_uuid}
    assert concepts[musician_uuid]["type_name"] == "musician"
    assert concepts[musician_uuid]["birth_year"] == 1981
    assert concepts[musician_uuid]["wiki_content"] == "# Original wiki"
    assert concepts[band_uuid]["wiki_content"] == ""
    assert concepts[song_uuid]["release_year"] == 2026
    assert arrows[retained_arrow_uuid]["source_concept_uuid"] == musician_uuid
    assert arrows[retained_arrow_uuid]["target_concept_uuid"] == song_uuid
    assert arrows[new_arrow_uuid]["source_concept_uuid"] == band_uuid
    assert arrows[new_arrow_uuid]["target_concept_uuid"] == song_uuid
    assert service._conn is music_db


@pytest.mark.integration
def test_demand_codes_round_trip_for_concepts_and_arrows(demand_db: Database) -> None:
    service = GraphService(demand_db, "demand")
    problem_uuid, solution_uuid, arrow_uuid = [str(uuid.uuid4()) for _ in range(3)]

    result = service.upsert_full_graph(
        [
            _concept(
                problem_uuid,
                "problem",
                "Problem",
                attributes={"code": "RDF P-U0", "domain": ["DataOps"]},
            ),
            _concept(
                solution_uuid,
                "solution",
                "Solution",
                attributes={"code": "S1", "domain": ["DataOps"]},
            ),
        ],
        [
            {
                **_arrow(arrow_uuid, problem_uuid, solution_uuid, "addresses"),
                "type_name": "demand_arrow",
                "code": "E1",
            }
        ],
    )

    concepts = _by_uuid(result["concepts"], "concept_uuid")
    arrows = _by_uuid(result["arrows"], "arrow_uuid")
    assert concepts[problem_uuid]["code"] == "RDF P-U0"
    assert concepts[solution_uuid]["code"] == "S1"
    assert arrows[arrow_uuid]["type_name"] == "demand_arrow"
    assert arrows[arrow_uuid]["code"] == "E1"


@pytest.mark.integration
@pytest.mark.parametrize("duplicate_field", ["concept_uuid", "arrow_uuid"])
def test_duplicate_full_graph_uuid_is_rejected_before_writes(
    music_db: Database,
    duplicate_field: str,
) -> None:
    service = GraphService(music_db, "music")
    concept_uuid = str(uuid.uuid4())
    arrow_uuid = str(uuid.uuid4())
    concepts = [_concept(concept_uuid, "musician", "One")]
    arrows: list[dict[str, object]] = []
    if duplicate_field == "concept_uuid":
        concepts.append(_concept(concept_uuid, "band", "Duplicate"))
    else:
        arrows = [
            _arrow(arrow_uuid, concept_uuid, concept_uuid, "one"),
            _arrow(arrow_uuid, concept_uuid, concept_uuid, "duplicate"),
        ]

    with pytest.raises(ValueError, match=f"Duplicate {duplicate_field}"):
        service.upsert_full_graph(concepts, arrows)

    assert service.get_full_graph() == {"concepts": [], "arrows": []}
    assert service._conn is music_db


@pytest.mark.integration
def test_missing_arrow_endpoint_rolls_back_without_mutating_the_graph(music_db: Database) -> None:
    service = GraphService(music_db, "music")
    concept_uuid = str(uuid.uuid4())
    service.upsert_full_graph([_concept(concept_uuid, "musician", "Original")], [])
    original = service.get_full_graph()

    with pytest.raises(ValueError, match="missing target concept"):
        service.upsert_full_graph(
            [_concept(concept_uuid, "musician", "Changed")],
            [_arrow(str(uuid.uuid4()), concept_uuid, "missing", "broken")],
        )

    assert service.get_full_graph() == original
    assert service._conn is music_db


@pytest.mark.integration
def test_second_real_update_failure_rolls_back_and_restores_connection(
    music_db: Database,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    service = GraphService(music_db, "music")
    first_uuid, second_uuid = str(uuid.uuid4()), str(uuid.uuid4())
    service.upsert_full_graph(
        [
            _concept(first_uuid, "musician", "First", attributes={"birth_year": 1980}),
            _concept(second_uuid, "band", "Second", attributes={"formed_year": 1990}),
        ],
        [],
    )
    original = service.get_full_graph()
    original_manager = service._manager
    update_calls = 0

    class FailingManager:
        def __init__(self, manager: object) -> None:
            self.manager = manager

        def __getattr__(self, name: str) -> object:
            return getattr(self.manager, name)

        def update(self, instance: object) -> object:
            nonlocal update_calls
            update_calls += 1
            if update_calls == 2:
                raise RuntimeError("injected second update failure")
            return self.manager.update(instance)

    def manager_with_failure(model_cls: type[object]) -> object:
        manager = original_manager(model_cls)
        if service._conn is music_db:
            return manager
        return FailingManager(manager)

    monkeypatch.setattr(service, "_manager", manager_with_failure)

    with pytest.raises(RuntimeError, match="injected second update failure"):
        service.upsert_full_graph(
            [
                _concept(first_uuid, "musician", "Changed first", attributes={"birth_year": 1981}),
                _concept(second_uuid, "band", "Changed second", attributes={"formed_year": 1991}),
            ],
            [],
        )

    assert update_calls == 2
    assert service._conn is music_db
    with Database(address=TYPEDB_ADDRESS, database=music_db.database_name) as fresh_database:
        assert GraphService(fresh_database, "music").get_full_graph() == original

@pytest.mark.integration
def test_representative_34_concept_53_arrow_wall_time(music_db: Database) -> None:
    seed_path = Path(__file__).parents[2] / "knowledge-graph" / "music-seed-data.json"
    seed = json.loads(seed_path.read_text())
    concept_uuid_by_id = {
        nugget["id"]: str(uuid.uuid5(uuid.NAMESPACE_URL, f"music-concept:{nugget['id']}"))
        for nugget in seed["nuggets"]
    }
    reserved = {"id", "type", "title", "description", "position", "wiki_content"}
    concepts = [
        {
            "concept_uuid": concept_uuid_by_id[nugget["id"]],
            "type_name": "unidentified_flying_concept" if nugget["type"] == "nugget" else nugget["type"],
            "label": nugget["title"],
            "description": nugget.get("description", ""),
            "position_x": nugget.get("position", {}).get("x", 0),
            "position_y": nugget.get("position", {}).get("y", 0),
            "wiki_content": nugget.get("wiki_content", ""),
            "attributes": {
                key: value for key, value in nugget.items() if key not in reserved
            },
        }
        for nugget in seed["nuggets"]
    ]
    arrows = [
        {
            "arrow_uuid": str(uuid.uuid5(uuid.NAMESPACE_URL, f"music-arrow:{relation['id']}")),
            "source_concept_uuid": concept_uuid_by_id[relation["source_id"]],
            "target_concept_uuid": concept_uuid_by_id[relation["target_id"]],
            "label_forward": relation.get("label_forward", ""),
            "label_backward": relation.get("label_backward", ""),
            "description": relation.get("description", ""),
        }
        for relation in seed["relationships"]
    ]

    started_at = perf_counter()
    result = GraphService(music_db, "music").upsert_full_graph(concepts, arrows)
    elapsed_ms = (perf_counter() - started_at) * 1000

    assert len(result["concepts"]) == 34
    assert len(result["arrows"]) == 53
    print(f"graph_upsert_34_53_ms={elapsed_ms:.3f}")