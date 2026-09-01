from __future__ import annotations

from collections import Counter
from contextlib import AbstractContextManager
from typing import Any

from app.models.graph_base import GenericArrow
from app.models.music_domain import Musician
from app.services.graph_service import GraphService


class FakeTransaction(AbstractContextManager["FakeTransaction"]):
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
        self.terminals[f"all:{self.model_cls.flags.name}"] += 1
        return list(self.records.get(self.model_cls, []))

    def put_many(self, instances: list[Any]) -> list[Any]:
        self.terminals[f"put_many:{self.model_cls.flags.name}"] += 1
        self.records.setdefault(self.model_cls, []).extend(instances)
        return instances

    def update(self, instance: Any) -> Any:
        self.terminals[f"update:{self.model_cls.flags.name}"] += 1
        return instance

    def put(self, instance: Any) -> Any:
        self.terminals[f"put:{self.model_cls.flags.name}"] += 1
        self.records.setdefault(self.model_cls, []).append(instance)
        return instance

    def delete(self, instance: Any) -> Any:
        self.terminals[f"delete:{self.model_cls.flags.name}"] += 1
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


def test_full_graph_uses_bounded_prefetch_final_reads_and_batched_creates() -> None:
    database = FakeDatabase()
    service = CountingGraphService(database)

    result = service.upsert_full_graph(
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
    assert concept_reads == 12  # six concrete concept classes, prefetch plus final response
    assert all_terminals["all:generic_arrow"] == 2
    assert service.terminals["put_many:musician"] == 1
    assert service.terminals["put_many:generic_arrow"] == 1
    assert not any(name.startswith("filter:") for name in service.terminals)
    assert all(
        connection is database.write_transaction
        for connection in service.manager_connections[:7]
    )
    assert {record["concept_uuid"] for record in result["concepts"]} == {"concept-one"}
    assert {record["arrow_uuid"] for record in result["arrows"]} == {"arrow-one"}
    assert isinstance(service.records[Musician][0], Musician)
    assert isinstance(service.records[GenericArrow][0], GenericArrow)
