from __future__ import annotations

from typing import Any

import pytest

from app.services.typedb import TypeDBConfig, TypeDBService


class FakeDatabaseHandle:
    def __init__(self, name: str, databases: FakeDatabases) -> None:
        self.name = name
        self._databases = databases

    def delete(self) -> None:
        self._databases.delete_calls.append(self.name)
        if self.name in self._databases.undeletable:
            raise RuntimeError(f"[STO7] cannot delete {self.name}")
        self._databases.names.remove(self.name)


class FakeDatabases:
    def __init__(self, names: set[str] | None = None) -> None:
        self.names = set(names or set())
        self.contains_calls: list[str] = []
        self.get_calls: list[str] = []
        self.create_calls: list[str] = []
        self.delete_calls: list[str] = []
        self.undeletable: set[str] = set()

    def contains(self, name: str) -> bool:
        self.contains_calls.append(name)
        return name in self.names

    def get(self, name: str) -> FakeDatabaseHandle:
        self.get_calls.append(name)
        if name not in self.names:
            raise LookupError(name)
        return FakeDatabaseHandle(name, self)

    def create(self, name: str) -> FakeDatabaseHandle:
        self.create_calls.append(name)
        self.names.add(name)
        return FakeDatabaseHandle(name, self)

    def all(self) -> list[FakeDatabaseHandle]:
        return [FakeDatabaseHandle(name, self) for name in sorted(self.names)]


class FakeDriver:
    def __init__(self, names: set[str] | None = None) -> None:
        self.databases = FakeDatabases(names)
        self.closed = False

    def close(self) -> None:
        self.closed = True

    def is_open(self) -> bool:
        return not self.closed


def _service(*, prefix: str = "", names: set[str] | None = None) -> tuple[TypeDBService, FakeDriver]:
    service = TypeDBService(TypeDBConfig("typedb", 1729, prefix))
    driver = FakeDriver(names)
    service._driver = driver  # type: ignore[assignment]
    return service, driver


def test_database_exists_uses_only_the_contains_inspection_api() -> None:
    service, driver = _service(names={"music_kb"})

    exists = service.database_exists("music_kb")

    assert exists is True
    assert driver.databases.contains_calls == ["music_kb"]
    assert driver.databases.get_calls == []
    assert driver.databases.create_calls == []


@pytest.mark.parametrize(
    ("existing", "expected_creates"),
    [
        (set(), ["music_kb"]),
        ({"music_kb"}, []),
    ],
)
def test_ensure_named_database_creates_only_when_absent(
    existing: set[str], expected_creates: list[str]
) -> None:
    service, driver = _service(names=existing)

    result = service.ensure_named_database("music_kb")

    assert result == "music_kb"
    assert driver.databases.contains_calls == ["music_kb"]
    assert driver.databases.create_calls == expected_creates
    assert "music_kb" in driver.databases.names


def test_drop_database_is_idempotent() -> None:
    service, driver = _service(names={"music_kb"})

    service.drop_database("music_kb")
    service.drop_database("music_kb")

    assert driver.databases.delete_calls == ["music_kb"]
    assert "music_kb" not in driver.databases.names


def test_drop_database_also_drops_its_migration_journal() -> None:
    # A journal left behind would make a later database with the same name
    # fail TypeBridge's migration-state check.
    service, driver = _service(names={"music_kb", "music_kb__tbv2_journal", "other_kb"})

    service.drop_database("music_kb")

    assert driver.databases.names == {"other_kb"}


def test_prefix_cleanup_keeps_the_journals_of_excluded_databases() -> None:
    service, driver = _service(
        names={"test_a_kb", "test_a_kb__tbv2_journal", "test_registry", "test_registry__tbv2_journal"}
    )

    service.drop_databases_with_prefix_except("test_", {"test_registry"})

    assert driver.databases.names == {"test_registry", "test_registry__tbv2_journal"}


def test_prefix_sweep_drops_every_other_match_when_one_database_cannot_be_deleted() -> None:
    service, driver = _service(
        names={"test_a_kb", "test_b_kb", "test_c_kb", "test_registry", "music_kb"}
    )
    driver.databases.undeletable = {"test_a_kb"}

    with pytest.raises(ExceptionGroup) as raised:
        service.drop_databases_with_prefix_except("test_", {"test_registry"})

    assert driver.databases.names == {"test_a_kb", "test_registry", "music_kb"}
    assert [str(exc) for exc in raised.value.exceptions] == ["[STO7] cannot delete test_a_kb"]


@pytest.mark.parametrize(
    ("slug", "prefix", "expected"),
    [
        ("music", "", "music_kb"),
        ("shared-music", "", "shared_music_kb"),
        ("123-music", "", "t123_music_kb"),
        ("music", "e2e_", "e2e_music_kb"),
    ],
)
def test_database_name_normalizes_only_the_database_identifier(
    slug: str, prefix: str, expected: str
) -> None:
    service, driver = _service(prefix=prefix, names={expected})

    db_name = service.config.database_name(slug)
    exists = service.database_exists(db_name)

    assert db_name == expected
    assert exists is True
    assert driver.databases.contains_calls == [expected]
