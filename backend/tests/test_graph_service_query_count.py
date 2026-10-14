from __future__ import annotations

from collections import Counter
from typing import Any

from type_bridge.session import TransactionContext
from typedb.driver import TransactionType

from app.models.schemas import type_label
from app.services.graph_service import GraphService
from app.typebridge.generated.music_models import GenericArrow, Musician


class FakeTransaction(TransactionContext):
    """A write transaction that never reaches TypeDB."""

    def __init__(self) -> None:  # noqa: D107 - bypasses the driver-backed init
        self.tx_type = TransactionType.WRITE

    def __enter__(self) -> "FakeTransaction":
        return self

    def __exit__(self, exc_type: object, exc: object, traceback: object) -> bool:
        return False


class FakeDatabase:
    def __init__(self) -> None:
        self.transaction_entries = 0
        self.write_transaction = FakeTransaction()

    def transaction(self, mode: str) -> FakeTransaction:
        assert mode == "write"
        self.transaction_entries += 1
        return self.write_transaction


class CountingManager:
    def __init__(
        self,
        model_cls: type[Any],
        records: dict[type[Any], list[Any]],
        terminals: Counter[str],
    ) -> None:
        self.model_cls = model_cls
        self.records = records
        self.terminals = terminals

    def all(self) -> list[Any]:
        self.terminals[f"all:{type_label(self.model_cls)}"] += 1
        return list(self.records.get(self.model_cls, []))

    def put_many(self, instances: list[Any]) -> list[Any]:
        self.terminals[f"put_many:{type_label(self.model_cls)}"] += 1
        self.records.setdefault(self.model_cls, []).extend(instances)
        return instances

    def update(self, instance: Any) -> Any:
        self.terminals[f"update:{type_label(self.model_cls)}"] += 1
        return instance

    def put(self, instance: Any) -> Any:
        self.terminals[f"put:{type_label(self.model_cls)}"] += 1
        self.records.setdefault(self.model_cls, []).append(instance)
        return instance

    def delete(self, instance: Any) -> Any:
        self.terminals[f"delete:{type_label(self.model_cls)}"] += 1
        self.records[self.model_cls].remove(instance)
        return instance


class CountingGraphService(GraphService):
    def __init__(self, database: FakeDatabase) -> None:
        super().__init__(database, "music")
        self.records: dict[type[Any], list[Any]] = {}
        self.terminals: Counter[str] = Counter()
        self.manager_connections: list[Any] = []

    def _manager(self, model_cls: type[Any]) -> CountingManager:
        self.manager_connections.append(self._conn)
        return CountingManager(model_cls, self.records, self.terminals)

    def get_full_graph(self) -> dict[str, list[dict[str, Any]]]:
        # The committed-graph readback is one polymorphic typed query per root
        # outside the write transaction; the integration tests cover it.
        return {"concepts": [], "arrows": []}


def test_full_graph_reconciles_in_one_transaction_with_batched_creates() -> None:
    database = FakeDatabase()
    service = CountingGraphService(database)

    service.upsert_full_graph(
        [{
            "concept_uuid": "concept-one",
            "type_name": "musician",
            "label": "One",
            "description": "One",
            "position_x": 1.0,
            "position_y": 2.0,
            "attributes": {"birth_year": 2000},
        }],
        [{
            "arrow_uuid": "arrow-one",
            "source_concept_uuid": "concept-one",
            "target_concept_uuid": "concept-one",
            "label_forward": "self",
            "label_backward": "self",
            "description": "self",
        }],
    )

    all_terminals = {name: count for name, count in service.terminals.items() if name.startswith("all:")}
    concept_reads = sum(
        count for name, count in all_terminals.items() if name != "all:generic_arrow"
    )
    assert database.transaction_entries == 1
    assert concept_reads == 6  # one prefetch per concrete concept class
    assert all_terminals["all:generic_arrow"] == 1
    assert service.terminals["put_many:musician"] == 1
    assert service.terminals["put_many:generic_arrow"] == 1
    assert not any(name.startswith("filter:") for name in service.terminals)
    assert all(
        connection is database.write_transaction for connection in service.manager_connections
    )
    assert isinstance(service.records[Musician][0], Musician)
    assert isinstance(service.records[GenericArrow][0], GenericArrow)
