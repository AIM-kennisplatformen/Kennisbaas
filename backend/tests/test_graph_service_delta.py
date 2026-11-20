from __future__ import annotations

from collections.abc import Iterator
import uuid

import pytest
from app.models.schemas import require_graph_schema
from app.services.graph_service import GraphService
from app.services.schema_provisioning import apply_schema
from app.services.typedb import typedb_service


@pytest.fixture
def delta_service() -> Iterator[GraphService]:
    name = f"test_graph_delta_{uuid.uuid4().hex}"
    apply_schema("demand", name)
    try:
        with typedb_service.open_database(name) as db:
            yield GraphService(db, "demand", kb_id="immutable-kb")
    finally:
        typedb_service.drop_database(name)


@pytest.fixture
def music_delta_service() -> Iterator[GraphService]:
    name = f"test_graph_delta_music_{uuid.uuid4().hex}"
    apply_schema("music", name)
    try:
        with typedb_service.open_database(name) as db:
            yield GraphService(db, "music", kb_id="immutable-kb")
    finally:
        typedb_service.drop_database(name)


def batch(service: GraphService, sequence: int, **changes: object) -> dict[str, object]:
    checkpoint = service.get_snapshot()["checkpoint"]
    return {
        "format_version": 1, "kb_id": checkpoint["kb_id"],
        "data_epoch": checkpoint["data_epoch"], "sequence": sequence,
        "batch_id": str(uuid.uuid4()), "concepts": [], "arrows": [], "wikis": [],
        "deleted_concepts": [], "deleted_arrows": [], **changes,
    }


def seed(service: GraphService) -> None:
    service.apply_delta(batch(service, 1, concepts=[
        {"concept_uuid": "one", "type_name": "problem", "label": "One", "code": "P1", "domain": ["DataOps"], "wiki_content": "original"},
        {"concept_uuid": "two", "type_name": "solution", "label": "Two", "code": "S1"},
        {"concept_uuid": "three", "type_name": "solution", "label": "Three"},
    ], arrows=[{"arrow_uuid": "edge", "type_name": "demand_arrow", "source_concept_uuid": "one", "target_concept_uuid": "two", "code": "E1"}]))


@pytest.mark.integration
def test_coordinate_delta_never_scans_or_hydrates_unrelated_graph(delta_service: GraphService, monkeypatch: pytest.MonkeyPatch) -> None:
    seed(delta_service)
    before = delta_service.get_snapshot()
    change = batch(delta_service, 2, concepts=[{"concept_uuid": "one", "position_x": 42.0}])
    def forbid_scan() -> None:
        pytest.fail("delta must not scan the full knowledgebase")
    with monkeypatch.context() as patch:
        patch.setattr(delta_service, "_all_concept_entities", forbid_scan)
        patch.setattr(delta_service, "_all_arrow_entities", forbid_scan)
        patch.setattr(delta_service, "get_full_graph", forbid_scan)
        receipt = delta_service.apply_delta(change)
    after = delta_service.get_snapshot()
    assert set(receipt) == {"checkpoint", "timings"}
    assert receipt["checkpoint"] == after["checkpoint"]
    assert after["checkpoint"]["applied_sequence"] == 2
    assert after["arrows"] == before["arrows"]
    before_by_id = {record["concept_uuid"]: record for record in before["concepts"]}
    after_by_id = {record["concept_uuid"]: record for record in after["concepts"]}
    assert after_by_id["two"] == before_by_id["two"]
    assert after_by_id["three"] == before_by_id["three"]
    assert delta_service.get_concept_by_uuid("one")["position_x"] == 42.0


@pytest.mark.integration
def test_ordinary_field_deltas_do_not_hydrate_records_or_unchanged_endpoints(delta_service: GraphService, monkeypatch: pytest.MonkeyPatch) -> None:
    seed(delta_service)
    before = delta_service.get_snapshot()
    change = batch(delta_service, 2, concepts=[{"concept_uuid": "one", "label": "Renamed"}], arrows=[{"arrow_uuid": "edge", "description": "Changed description"}])

    def forbid_hydration(*args: object) -> None:
        pytest.fail("ordinary field deltas must not hydrate complete records or unchanged endpoints")

    with monkeypatch.context() as patch:
        patch.setattr(delta_service, "_get_concept_entity", forbid_hydration)
        patch.setattr(delta_service, "_get_arrow_entity", forbid_hydration)
        delta_service.apply_delta(change)

    after = delta_service.get_snapshot()
    concept = delta_service.get_concept_by_uuid("one")
    assert concept == {**before["concepts"][0], "label": "Renamed", "updated_at": concept["updated_at"]}
    assert after["arrows"][0] == {**before["arrows"][0], "description": "Changed description", "updated_at": after["arrows"][0]["updated_at"]}
    assert after["checkpoint"]["applied_sequence"] == 2

@pytest.mark.integration
def test_sparse_alias_update_preserves_other_values_and_noop_timestamp(music_delta_service: GraphService) -> None:
    service = music_delta_service
    service.apply_delta(batch(service, 1, concepts=[{"concept_uuid": "song", "type_name": "song", "label": "Original song", "duration": 120, "album": "Original album"}]))
    before = service.get_concept_by_uuid("song")

    service.apply_delta(batch(service, 2, concepts=[{"concept_uuid": "song", "duration": 180}]))
    changed = service.get_concept_by_uuid("song")
    assert changed == {**before, "duration": 180, "updated_at": changed["updated_at"]}
    assert "duration_value" not in changed

    service.apply_delta(batch(service, 3, concepts=[{"concept_uuid": "song", "duration": 180}]))
    assert service.get_concept_by_uuid("song") == changed


@pytest.mark.integration
def test_cumulative_type_replacement_tombstones_remain_valid_after_conversion(music_delta_service: GraphService) -> None:
    service = music_delta_service
    service.apply_delta(batch(service, 1, concepts=[{"concept_uuid": "artist", "type_name": "musician", "label": "Artist", "birth_year": 1970}]))
    replacement = {"concept_uuid": "artist", "type_name": "band", "birth_year": None, "formed_year": 2000}
    service.apply_delta(batch(service, 2, concepts=[replacement]))
    converted = service.get_concept_by_uuid("artist")
    assert converted["type_name"] == "band"
    assert converted["formed_year"] == 2000
    assert "birth_year" not in converted

    service.apply_delta(batch(service, 3, concepts=[replacement]))

    assert service.get_concept_by_uuid("artist") == converted
    assert service.get_snapshot()["checkpoint"]["applied_sequence"] == 3


@pytest.mark.integration
def test_coalesced_type_changes_accept_intermediate_only_tombstones(music_delta_service: GraphService) -> None:
    service = music_delta_service
    service.apply_delta(batch(service, 1, concepts=[{"concept_uuid": "artist", "type_name": "musician", "label": "Artist", "birth_year": 1970}], wikis=[{"concept_uuid": "artist", "wiki_content": "Original wiki"}]))

    service.apply_delta(batch(service, 2, concepts=[{"concept_uuid": "artist", "type_name": "musician", "formed_year": None, "duration": None, "birth_year": 1971}]))

    artist = service.get_concept_by_uuid("artist")
    assert artist["type_name"] == "musician"
    assert artist["birth_year"] == 1971
    assert artist["wiki_content"] == "Original wiki"
    assert "formed_year" not in artist
    assert "duration" not in artist


@pytest.mark.integration
def test_missing_record_upsert_accepts_schema_known_type_tombstones(music_delta_service: GraphService) -> None:
    service = music_delta_service

    service.apply_delta(batch(service, 1, concepts=[{"concept_uuid": "artist", "type_name": "band", "label": "Artist", "birth_year": None, "formed_year": 2000}]))

    artist = service.get_concept_by_uuid("artist")
    assert artist["type_name"] == "band"
    assert artist["formed_year"] == 2000
    assert "birth_year" not in artist
    assert service.get_snapshot()["checkpoint"]["applied_sequence"] == 1




@pytest.mark.integration
@pytest.mark.parametrize("invalid_fields", [{"unknown_attribute": None}, {"birth_year": 1980}, {"birth_year": []}, {"duration": 120}])
def test_invalid_type_removal_rolls_back_prior_updates_and_checkpoint(music_delta_service: GraphService, invalid_fields: dict[str, object]) -> None:
    service = music_delta_service
    service.apply_delta(batch(service, 1, concepts=[
        {"concept_uuid": "artist", "type_name": "musician", "label": "Artist", "birth_year": 1970},
        {"concept_uuid": "song", "type_name": "song", "label": "Song"},
    ], arrows=[{"arrow_uuid": "edge", "source_concept_uuid": "artist", "target_concept_uuid": "song"}], wikis=[{"concept_uuid": "artist", "wiki_content": "Original wiki"}]))
    before = service.get_snapshot()

    with pytest.raises(ValueError, match=next(iter(invalid_fields))):
        service.apply_delta(batch(service, 2, concepts=[
            {"concept_uuid": "song", "label": "Must roll back"},
            {"concept_uuid": "artist", "type_name": "band", **invalid_fields},
        ]))

    assert service.get_snapshot() == before



@pytest.mark.integration
def test_noop_and_ambiguous_retries_preserve_values_and_timestamps(delta_service: GraphService) -> None:
    seed(delta_service)
    before = delta_service.get_snapshot()
    noop = batch(delta_service, 2, concepts=before["concepts"], arrows=before["arrows"])
    delta_service.apply_delta(noop)
    assert delta_service.get_full_graph() == {"concepts": before["concepts"], "arrows": before["arrows"]}
    newer = batch(delta_service, 3, concepts=[{"concept_uuid": "one", "label": "Newer"}])
    delta_service.apply_delta(newer)
    committed = delta_service.get_snapshot()
    delta_service.apply_delta(noop)
    assert delta_service.get_concept_by_uuid("one")["label"] == "Newer"
    assert delta_service.get_snapshot()["checkpoint"]["applied_sequence"] == 3
    assert delta_service.get_snapshot() == committed


@pytest.mark.integration
def test_optional_multivalue_and_wiki_values_can_be_cleared(delta_service: GraphService) -> None:
    seed(delta_service)
    before = delta_service.get_concept_by_uuid("one")
    assert before["code"] == "P1"
    assert before["domain"] == ["DataOps"]
    assert before["wiki_content"] == "original"
    delta_service.apply_delta(batch(delta_service, 2, concepts=[{"concept_uuid": "one", "code": None, "domain": []}], wikis=[{"concept_uuid": "one", "wiki_content": ""}]))
    concept = delta_service.get_concept_by_uuid("one")
    assert concept["code"] is None
    assert concept["domain"] == []
    assert concept["wiki_content"] == ""
    assert concept["label"] == "One"
    assert delta_service.get_snapshot()["checkpoint"]["applied_sequence"] == 2


@pytest.mark.integration
@pytest.mark.parametrize("endpoints", [
    pytest.param({}, id="both-missing"),
    pytest.param({"source_concept_uuid": "one"}, id="target-missing"),
    pytest.param({"target_concept_uuid": "two"}, id="source-missing"),
])
def test_new_arrow_requires_both_endpoints_and_rolls_back_batch(
    delta_service: GraphService, endpoints: dict[str, str],
) -> None:
    seed(delta_service)
    before = delta_service.get_snapshot()
    invalid = batch(
        delta_service, 2,
        concepts=[{"concept_uuid": "one", "label": "Must roll back"}],
        arrows=[{"arrow_uuid": "incomplete-edge", **endpoints}],
    )
    with pytest.raises(ValueError):
        delta_service.apply_delta(invalid)
    assert delta_service.get_snapshot() == before


@pytest.mark.integration
def test_invalid_dependency_rolls_back_preceding_graph_mutation_and_checkpoint(delta_service: GraphService) -> None:
    seed(delta_service)
    before = delta_service.get_snapshot()
    with pytest.raises(LookupError):
        delta_service.apply_delta(batch(delta_service, 2, concepts=[{"concept_uuid": "one", "label": "Changed"}], arrows=[{"arrow_uuid": "edge", "target_concept_uuid": "missing"}]))
    assert delta_service.get_snapshot() == before


@pytest.mark.integration
@pytest.mark.parametrize("field,value", [("kb_id", "reused-slug-kb"), ("data_epoch", "obsolete-epoch"), ("sequence", 3), ("batch_id", "reused-batch")])
def test_stream_identity_and_order_conflicts_do_not_mutate(delta_service: GraphService, field: str, value: object) -> None:
    initial = batch(delta_service, 1, batch_id="reused-batch")
    delta_service.apply_delta(initial)
    before = delta_service.get_snapshot()
    invalid = batch(delta_service, 2, concepts=[{"concept_uuid": "one", "type_name": "problem", "label": "Bad"}])
    invalid[field] = value
    with pytest.raises(ValueError):
        delta_service.apply_delta(invalid)
    assert delta_service.get_snapshot() == before


@pytest.mark.integration
def test_type_change_preserves_incident_arrows_and_endpoint_change_is_in_place(delta_service: GraphService) -> None:
    seed(delta_service)
    before = delta_service.get_snapshot()
    delta_service.apply_delta(batch(delta_service, 2, concepts=[{"concept_uuid": "one", "type_name": "solution"}], arrows=[{"arrow_uuid": "edge", "target_concept_uuid": "three", "code": None}]))
    after = delta_service.get_snapshot()
    assert delta_service.get_concept_by_uuid("one")["type_name"] == "solution"
    assert delta_service.get_concept_by_uuid("one")["wiki_content"] == "original"
    assert after["arrows"][0]["source_concept_uuid"] == "one"
    assert after["arrows"][0]["target_concept_uuid"] == "three"
    assert after["arrows"][0]["code"] is None
    assert after["arrows"][0]["created_at"] == before["arrows"][0]["created_at"]


@pytest.mark.integration
def test_deletion_is_idempotent_and_only_reads_connected_arrows(delta_service: GraphService, monkeypatch: pytest.MonkeyPatch) -> None:
    seed(delta_service)
    before = delta_service.get_snapshot()
    deletion = batch(delta_service, 2, deleted_concepts=["one", "absent"], deleted_arrows=["absent"])
    def forbid_scan() -> None:
        pytest.fail("deletion must not scan unrelated arrows")
    with monkeypatch.context() as patch:
        patch.setattr(delta_service, "_all_arrow_entities", forbid_scan)
        delta_service.apply_delta(deletion)
    after = delta_service.get_snapshot()
    with monkeypatch.context() as patch:
        patch.setattr(delta_service, "_all_arrow_entities", forbid_scan)
        delta_service.apply_delta(deletion)
    assert after["concepts"] == [record for record in before["concepts"] if record["concept_uuid"] != "one"]
    assert after["arrows"] == []
    assert after["checkpoint"]["applied_sequence"] == 2
    assert delta_service.get_snapshot() == after


@pytest.mark.integration
def test_checkpoint_persists_across_connections(delta_service: GraphService) -> None:
    seed(delta_service)
    expected = delta_service.get_snapshot()
    with typedb_service.open_database(delta_service.db.database_name) as db:
        assert GraphService(db, "demand", kb_id="immutable-kb").get_snapshot() == expected


@pytest.mark.integration
def test_maintenance_epoch_rejects_old_batches_without_losing_graph(delta_service: GraphService) -> None:
    seed(delta_service)
    old = batch(delta_service, 2, concepts=[{"concept_uuid": "one", "label": "Obsolete"}])
    before = delta_service.get_full_graph()
    delta_service.advance_epoch()
    with pytest.raises(ValueError):
        delta_service.apply_delta(old)
    assert delta_service.get_full_graph() == before
    assert delta_service.get_snapshot()["checkpoint"]["applied_sequence"] == 0
    assert delta_service.get_snapshot()["checkpoint"]["data_epoch"] != old["data_epoch"]


@pytest.mark.integration
def test_arrow_endpoint_update_preserves_relation_identity(delta_service: GraphService) -> None:
    seed(delta_service)
    query = 'match $a isa arrow, has arrow_uuid "edge"; fetch {"iid": iid($a)};'
    before = delta_service.db.execute_query(query)
    delta_service.apply_delta(batch(delta_service, 2, arrows=[{"arrow_uuid": "edge", "target_concept_uuid": "three"}]))
    assert delta_service.db.execute_query(query) == before
    assert delta_service.get_full_graph()["arrows"][0]["target_concept_uuid"] == "three"


@pytest.mark.integration
def test_checkpoint_failure_rolls_back_already_changed_graph_and_wiki(delta_service: GraphService, monkeypatch: pytest.MonkeyPatch) -> None:
    GraphStream = require_graph_schema("demand").package.GraphStream
    seed(delta_service)
    before = delta_service.get_snapshot()
    populated = next(record for record in before["concepts"] if record["concept_uuid"] == "one")
    assert populated["code"] == "P1"
    assert populated["domain"] == ["DataOps"]
    assert populated["wiki_content"] == "original"
    assert before["checkpoint"]["applied_sequence"] == 1
    original = delta_service._replace_attributes
    def fail_checkpoint(instance: object, values: dict[str, object], *, touch: bool = False) -> bool:
        changed = original(instance, values, touch=touch)
        if isinstance(instance, GraphStream):
            raise RuntimeError("checkpoint commit interrupted")
        return changed
    monkeypatch.setattr(delta_service, "_replace_attributes", fail_checkpoint)
    with pytest.raises(RuntimeError, match="checkpoint commit interrupted"):
        delta_service.apply_delta(batch(delta_service, 2, concepts=[{"concept_uuid": "one", "label": "Changed", "code": None, "domain": []}], wikis=[{"concept_uuid": "one", "wiki_content": ""}]))
    assert delta_service.get_snapshot() == before


@pytest.mark.integration
@pytest.mark.parametrize("collection,identity", [("concepts", "concept_uuid"), ("arrows", "arrow_uuid"), ("wikis", "concept_uuid")])
def test_duplicate_affected_identity_rejects_before_mutating(delta_service: GraphService, collection: str, identity: str) -> None:
    before = delta_service.get_snapshot()
    invalid = batch(delta_service, 1, **{collection: [{identity: "duplicate"}, {identity: "duplicate"}]})
    with pytest.raises(ValueError, match="Duplicate"):
        delta_service.apply_delta(invalid)
    assert delta_service.get_snapshot() == before


@pytest.mark.integration
def test_concurrent_duplicate_requests_commit_one_logical_batch(delta_service: GraphService) -> None:
    from concurrent.futures import ThreadPoolExecutor
    seed(delta_service)
    payload = batch(delta_service, 2, concepts=[{"concept_uuid": "one", "label": "Once"}], wikis=[{"concept_uuid": "one", "wiki_content": "once wiki"}])
    first = GraphService(delta_service.db, "demand", kb_id="immutable-kb")
    second = GraphService(delta_service.db, "demand", kb_id="immutable-kb")
    with ThreadPoolExecutor(max_workers=2) as workers:
        one = workers.submit(first.apply_delta, payload)
        two = workers.submit(second.apply_delta, payload)
        receipts = [one.result(), two.result()]
    graph = delta_service.get_snapshot()
    assert receipts[0]["checkpoint"] == receipts[1]["checkpoint"] == graph["checkpoint"]
    assert graph["checkpoint"]["applied_sequence"] == 2
    assert delta_service.get_concept_by_uuid("one")["wiki_content"] == "once wiki"


@pytest.mark.integration
def test_existing_graph_acquires_persistent_stream_without_replacing_graph(delta_service: GraphService) -> None:
    # The stream types are part of every graph schema; a database that already
    # holds a graph can still lack the stream record itself.
    delta_service.create_concept("problem", "legacy", "Legacy", "Preserved", 11.0, 17.0, {"code": "P0", "domain": ["DataOps"]}, wiki_content="legacy wiki")
    before = delta_service.get_full_graph()
    snapshot = delta_service.get_snapshot()
    assert snapshot["concepts"] == before["concepts"]
    assert snapshot["arrows"] == before["arrows"]
    assert snapshot["checkpoint"]["kb_id"] == "immutable-kb"
    assert snapshot["checkpoint"]["applied_sequence"] == 0
    assert uuid.UUID(snapshot["checkpoint"]["data_epoch"])
    assert delta_service.get_snapshot()["checkpoint"] == snapshot["checkpoint"]


@pytest.mark.integration
def test_snapshot_and_checkpoint_share_one_read_transaction_during_projection(delta_service: GraphService, monkeypatch: pytest.MonkeyPatch) -> None:
    from concurrent.futures import ThreadPoolExecutor
    seed(delta_service)
    before = delta_service.get_snapshot()
    payload = batch(delta_service, 2, concepts=[{"concept_uuid": "one", "label": "Concurrent"}], arrows=[{"arrow_uuid": "edge", "target_concept_uuid": "three"}])
    projector = GraphService(delta_service.db, "demand", kb_id="immutable-kb")
    original_arrows = delta_service.get_all_arrows
    with ThreadPoolExecutor(max_workers=1) as worker:
        def project_between_snapshot_reads() -> list[dict[str, object]]:
            worker.submit(projector.apply_delta, payload).result()
            return original_arrows()
        with monkeypatch.context() as patch:
            patch.setattr(delta_service, "get_all_arrows", project_between_snapshot_reads)
            snapshot = delta_service.get_snapshot()
    assert snapshot == before
    assert delta_service.get_snapshot()["checkpoint"]["applied_sequence"] == 2
    assert delta_service.get_concept_by_uuid("one")["label"] == "Concurrent"


@pytest.mark.integration
def test_mixed_delta_preserves_existing_records_and_connects_new_records(delta_service: GraphService) -> None:
    seed(delta_service)
    before = delta_service.get_snapshot()
    delta_service.apply_delta(batch(delta_service, 2,
        concepts=[
            {"concept_uuid": "one", "label": "Updated", "code": None, "domain": []},
            {"concept_uuid": "four", "type_name": "solution", "label": "New solution", "code": "S4"},
        ],
        arrows=[
            {"arrow_uuid": "edge", "target_concept_uuid": "four"},
            {"arrow_uuid": "new-edge", "type_name": "demand_arrow", "source_concept_uuid": "four", "target_concept_uuid": "three"},
        ],
        wikis=[
            {"concept_uuid": "one", "wiki_content": ""},
            {"concept_uuid": "four", "wiki_content": "# New solution"},
        ],
    ))
    after = delta_service.get_snapshot()
    concepts = {record["concept_uuid"]: record for record in after["concepts"]}
    arrows = {record["arrow_uuid"]: record for record in after["arrows"]}
    original = {record["concept_uuid"]: record for record in before["concepts"]}
    assert set(concepts) == {"one", "two", "three", "four"}
    assert concepts["one"]["label"] == "Updated"
    assert concepts["one"]["code"] is None
    assert concepts["one"]["domain"] == []
    assert concepts["one"]["wiki_content"] == ""
    assert concepts["one"]["created_at"] == original["one"]["created_at"]
    assert concepts["four"]["type_name"] == "solution"
    assert concepts["four"]["code"] == "S4"
    assert concepts["four"]["wiki_content"] == "# New solution"
    assert concepts["two"] == original["two"]
    assert concepts["three"] == original["three"]
    assert arrows["edge"]["target_concept_uuid"] == "four"
    assert arrows["new-edge"]["source_concept_uuid"] == "four"
    assert arrows["new-edge"]["target_concept_uuid"] == "three"
    assert after["checkpoint"]["applied_sequence"] == 2


@pytest.mark.integration
@pytest.mark.parametrize("add_node,add_edge", [(True, False), (False, True), (True, True)])
def test_combined_graph_capacity_rejects_the_whole_overflowing_batch(
    delta_service: GraphService, monkeypatch: pytest.MonkeyPatch,
    add_node: bool, add_edge: bool,
) -> None:
    from app.services import graph_service

    monkeypatch.setattr(graph_service, "MAX_GRAPH_RECORDS", 5, raising=False)
    seed(delta_service)  # Three nodes and one edge.
    before = delta_service.get_snapshot()
    change = batch(
        delta_service, 2,
        concepts=[{"concept_uuid": "four", "type_name": "solution", "label": "Four"}] if add_node else [],
        arrows=[{"arrow_uuid": "new-edge", "source_concept_uuid": "two", "target_concept_uuid": "three"}] if add_edge else [],
        wikis=[{"concept_uuid": "one", "wiki_content": "Changed"}],
    )
    if add_node and add_edge:
        with pytest.raises(ValueError, match="GRAPH_LIMIT_EXCEEDED"):
            delta_service.apply_delta(change)
        assert delta_service.get_snapshot() == before
    else:
        delta_service.apply_delta(change)
        after = delta_service.get_snapshot()
        assert len(after["concepts"]) + len(after["arrows"]) == 5
        assert after["checkpoint"]["applied_sequence"] == 2
        assert delta_service.get_wiki_content("one") == "Changed"


@pytest.mark.integration
def test_capacity_accounts_for_cascaded_deletions_before_rejecting_growth(
    delta_service: GraphService, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.services import graph_service

    monkeypatch.setattr(graph_service, "MAX_GRAPH_RECORDS", 4, raising=False)
    seed(delta_service)
    delta_service.apply_delta(batch(
        delta_service, 2, deleted_concepts=["one"],
        concepts=[
            {"concept_uuid": "four", "type_name": "solution", "label": "Four"},
            {"concept_uuid": "five", "type_name": "solution", "label": "Five"},
        ],
    ))
    after = delta_service.get_snapshot()
    assert {record["concept_uuid"] for record in after["concepts"]} == {"two", "three", "four", "five"}
    assert after["arrows"] == []
    assert after["checkpoint"]["applied_sequence"] == 2


@pytest.mark.integration
def test_snapshot_returns_every_record_when_the_graph_spans_several_pages(
    delta_service: GraphService, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.services import graph_service

    seed(delta_service)
    delta_service.apply_delta(batch(delta_service, 2, arrows=[
        {"arrow_uuid": "edge-2", "type_name": "demand_arrow", "source_concept_uuid": "two", "target_concept_uuid": "three"},
    ]))
    monkeypatch.setattr(graph_service, "GRAPH_PAGE_SIZE", 1)
    snapshot = delta_service.get_snapshot()
    assert sorted(record["concept_uuid"] for record in snapshot["concepts"]) == ["one", "three", "two"]
    assert sorted(record["arrow_uuid"] for record in snapshot["arrows"]) == ["edge", "edge-2"]
    assert snapshot["checkpoint"]["applied_sequence"] == 2
