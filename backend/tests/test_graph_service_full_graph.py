from __future__ import annotations

import json
from pathlib import Path
from time import perf_counter
import uuid

import pytest
from type_bridge import Database

from app.models.registry import register_schema
from app.services.graph_service import GraphService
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
    typedb_service.ensure_named_database(name)
    try:
        address = f"{typedb_service.config.host}:{typedb_service.config.port}"
        with Database(address=address, database=name) as db:
            register_schema(db, "music")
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
