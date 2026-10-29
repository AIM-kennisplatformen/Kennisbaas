from __future__ import annotations

import json
from pathlib import Path
from time import perf_counter
import uuid

import pytest
from app.services.graph_service import GraphService
from app.services.schema_provisioning import apply_schema
from app.services.typedb import typedb_service


@pytest.mark.integration
def test_representative_music_seed_applies_through_ordered_delta() -> None:
    seed = json.loads((Path(__file__).parents[2] / "knowledge-graph" / "music-seed-data.json").read_text())
    concept_uuid_by_id = {
        nugget["id"]: str(uuid.uuid5(uuid.NAMESPACE_URL, f"music-concept:{nugget['id']}"))
        for nugget in seed["nuggets"]
    }
    reserved = {"id", "type", "title", "description", "position", "wiki_content"}
    concepts = [{
        "concept_uuid": concept_uuid_by_id[nugget["id"]],
        "type_name": "unidentified_flying_concept" if nugget["type"] == "nugget" else nugget["type"],
        "label": nugget["title"], "description": nugget.get("description", ""),
        "position_x": nugget.get("position", {}).get("x", 0),
        "position_y": nugget.get("position", {}).get("y", 0),
        "wiki_content": nugget.get("wiki_content", ""),
        "attributes": {key: value for key, value in nugget.items() if key not in reserved},
    } for nugget in seed["nuggets"]]
    arrows = [{
        "arrow_uuid": str(uuid.uuid5(uuid.NAMESPACE_URL, f"music-arrow:{relation['id']}")),
        "source_concept_uuid": concept_uuid_by_id[relation["source_id"]],
        "target_concept_uuid": concept_uuid_by_id[relation["target_id"]],
        "label_forward": relation.get("label_forward", ""),
        "label_backward": relation.get("label_backward", ""),
        "description": relation.get("description", ""),
    } for relation in seed["relationships"]]
    expected_concepts = {
        concept["concept_uuid"]: {
            **{key: value for key, value in concept.items() if key != "attributes"},
            **concept["attributes"],
        }
        for concept in concepts
    }
    expected_arrows = {arrow["arrow_uuid"]: dict(arrow) for arrow in arrows}
    name = f"test_music_delta_{uuid.uuid4().hex}"
    apply_schema("music", name)
    try:
        with typedb_service.open_database(name) as db:
            service = GraphService(db, "music", kb_id="music-seed-kb")
            checkpoint = service.get_snapshot()["checkpoint"]
            payload = {"format_version": 1, "kb_id": checkpoint["kb_id"], "data_epoch": checkpoint["data_epoch"], "sequence": 1, "batch_id": "music-seed", "concepts": concepts, "arrows": arrows, "wikis": [], "deleted_concepts": [], "deleted_arrows": []}
            started = perf_counter()
            receipt = service.apply_delta(payload)
            elapsed_ms = (perf_counter() - started) * 1000
            graph = service.get_snapshot()
            assert len(graph["concepts"]) == 34
            assert len(graph["arrows"]) == 53
            assert graph["checkpoint"] == receipt["checkpoint"]
            assert {record["type_name"] for record in graph["concepts"]} >= {"musician", "band", "song", "genre", "instrument"}
            actual_concepts = {record["concept_uuid"]: record for record in graph["concepts"]}
            actual_arrows = {record["arrow_uuid"]: record for record in graph["arrows"]}
            assert set(actual_concepts) == set(expected_concepts)
            assert set(actual_arrows) == set(expected_arrows)
            assert {
                identity: {field: actual_concepts[identity][field] for field in expected}
                for identity, expected in expected_concepts.items()
            } == expected_concepts
            assert {
                identity: {field: actual_arrows[identity][field] for field in expected}
                for identity, expected in expected_arrows.items()
            } == expected_arrows
            print(f"graph_delta_music_seed_ms={elapsed_ms:.3f}")
    finally:
        typedb_service.drop_database(name)


@pytest.mark.integration
def test_snapshot_preserves_complete_graph_beyond_single_query_hydration_budget() -> None:
    concepts = [
        {
            "concept_uuid": "source", "type_name": "problem", "label": "Source",
            "description": "Source description", "wiki_content": "# Source wiki",
            "position_x": -12.5, "position_y": 42.0, "is_unplaced": True,
            "code": "P1", "domain": ["DataOps", "Governance"],
        },
        {
            "concept_uuid": "target", "type_name": "solution", "label": "Target",
            "description": "Target description", "wiki_content": "# Target wiki",
            "position_x": 8.5, "position_y": -17.0, "is_unplaced": False,
            "code": "S1", "domain": ["DataOps"], "solution_kind": "method",
        },
    ]
    # The verified minimal reproducer needs only two concepts and 2,850 arrows:
    # 2,850 * (7 arrow + 8 source + 8 target attributes) = 65,550, beyond the
    # fixed 65,536-value typed-query budget. Metadata adds hydration, not records.
    arrows = [{
        "arrow_uuid": f"edge-{index:04d}", "type_name": "demand_arrow",
        "source_concept_uuid": "source" if index % 2 == 0 else "target",
        "target_concept_uuid": "target" if index % 2 == 0 else "source",
        "label_forward": f"Forward {index}", "label_backward": f"Backward {index}",
        "description": f"Arrow {index}", "flipped_direction": index % 2 == 1,
        "code": f"E{index}",
    } for index in reversed(range(2_850))]
    expected_concepts = {record["concept_uuid"]: record for record in concepts}
    expected_arrows = {record["arrow_uuid"]: record for record in arrows}
    name = f"test_graph_snapshot_budget_{uuid.uuid4().hex}"
    apply_schema("demand", name)
    try:
        with typedb_service.open_database(name) as db:
            service = GraphService(db, "demand", kb_id="snapshot-budget-kb")
            checkpoint = service.get_snapshot()["checkpoint"]
            receipt = service.apply_delta({
                "format_version": 1, "kb_id": checkpoint["kb_id"],
                "data_epoch": checkpoint["data_epoch"], "sequence": 1,
                "batch_id": "snapshot-budget", "concepts": concepts, "arrows": arrows,
                "wikis": [], "deleted_concepts": [], "deleted_arrows": [],
            })

            graph = service.get_snapshot()

            assert len(graph["concepts"]) == 2
            assert len(graph["arrows"]) == 2_850
            actual_concepts = {record["concept_uuid"]: record for record in graph["concepts"]}
            actual_arrows = {record["arrow_uuid"]: record for record in graph["arrows"]}
            assert set(actual_concepts) == set(expected_concepts)
            assert set(actual_arrows) == set(expected_arrows)
            assert {
                identity: {
                    **{field: actual_concepts[identity][field] for field in expected},
                    "domain": sorted(actual_concepts[identity]["domain"]),
                }
                for identity, expected in expected_concepts.items()
            } == expected_concepts
            assert {
                identity: {field: actual_arrows[identity][field] for field in expected}
                for identity, expected in expected_arrows.items()
            } == expected_arrows
            assert graph["checkpoint"] == receipt["checkpoint"] == {
                **checkpoint, "applied_sequence": 1, "applied_batch_id": "snapshot-budget",
            }
    finally:
        typedb_service.drop_database(name)
