from __future__ import annotations

from contextlib import contextmanager
from threading import Event, Lock, Thread, current_thread
from types import SimpleNamespace

import pytest

import app.services.knowledgebase as module
from app.services.knowledgebase import KnowledgebaseNotFoundError, KnowledgebaseRecord, KnowledgebaseService


@pytest.fixture
def lifecycle(monkeypatch: pytest.MonkeyPatch):
    service = KnowledgebaseService()
    record = KnowledgebaseRecord('kb-id', 'Music', 'music', 'music')
    row = SimpleNamespace(kb_id=SimpleNamespace(value=record.kb_id))
    rows = {record.kb_id: row}
    databases = {'music_kb'}

    @contextmanager
    def connection(*_args, **_kwargs):
        yield object()

    class Manager:
        def filter(self, **_kwargs):
            return self

        def all(self):
            return []

        def delete(self, value):
            rows.pop(value.kb_id.value, None)

    manager = Manager()
    models = SimpleNamespace(**{
        name: SimpleNamespace(manager=lambda _db: manager)
        for name in ['Knowledgebase', 'TeamSubsetAssignment', 'KnowledgebaseSubsetValue', 'GraphSubsetValue', 'TeamKnowledgebaseAssignment']
    })
    monkeypatch.setattr(module, 'R', models)
    monkeypatch.setattr(module, 'relations_with_players', lambda *_args, **_kwargs: [])
    monkeypatch.setattr(service, 'ensure_registry', lambda: None)
    monkeypatch.setattr(service, '_open', connection)
    monkeypatch.setattr(service, '_get_kb', lambda _db, identity: rows.get(identity))
    monkeypatch.setattr(service, '_assignments_for_kb', lambda *_args: [])
    monkeypatch.setattr(service, 'get_kb', lambda identity: record if identity in rows else None)
    monkeypatch.setattr(service, '_get_kb_by_slug', lambda _db, _slug: next(iter(rows.values()), None))
    monkeypatch.setattr(service, '_record', lambda value: KnowledgebaseRecord(value.kb_id.value, record.name, record.slug, record.schema_name))
    monkeypatch.setattr(module, 'stream_maintenance', lambda *_args: connection())
    monkeypatch.setattr(module, 'apply_schema', lambda _workspace, name: databases.add(name))
    import app.services.publication as publication
    monkeypatch.setattr(publication.publication_service, 'retire_for_deleted_kb', lambda _kb_id: None)

    monkeypatch.setattr(module, 'typedb_service', SimpleNamespace(
        config=SimpleNamespace(database_name=lambda slug: f'{slug}_kb', host='unused', port=0),
        database_exists=lambda name: name in databases,
        open_database=connection,
        drop_database=lambda name: databases.discard(name),
    ))
    import app.services.graph_service as graph
    monkeypatch.setattr(graph, 'GraphService', lambda *_args, **_kwargs: SimpleNamespace(ensure_stream=lambda: None, advance_epoch=lambda: None))
    return service, record, rows, databases


def test_delete_cannot_invert_registry_and_graph_locks(lifecycle, monkeypatch: pytest.MonkeyPatch) -> None:
    service, record, rows, databases = lifecycle
    registry = Lock()
    graph = Lock()
    delete_waiting = Event()
    failures = []

    class RegistryLock:
        def __enter__(self):
            if current_thread().name == 'delete-kb':
                delete_waiting.set()
            if not registry.acquire(timeout=1):
                raise TimeoutError('registry deadlock')

        def __exit__(self, *_args):
            registry.release()

    @contextmanager
    def graph_lock(_identity):
        if not graph.acquire(timeout=1):
            raise TimeoutError('graph deadlock')
        try:
            yield
        finally:
            graph.release()

    service._lock = RegistryLock()
    monkeypatch.setattr(module, 'graph_stream_lock', graph_lock)

    def delete():
        try:
            service.delete_kb(record.kb_id)
        except Exception as error:
            failures.append(error)

    with service._lock:
        worker = Thread(target=delete, name='delete-kb', daemon=True)
        worker.start()
        assert delete_waiting.wait(1)
        with graph_lock(record.kb_id):
            pass
    worker.join(2)
    assert not worker.is_alive()
    assert failures == []
    assert rows == {}
    assert databases == set()


def test_provisioning_cannot_resurrect_a_deleted_knowledgebase(lifecycle, monkeypatch: pytest.MonkeyPatch) -> None:
    service, record, rows, databases = lifecycle

    @contextmanager
    def delete_before_ownership(*_args):
        rows.clear()
        databases.clear()
        yield

    monkeypatch.setattr(module, 'stream_maintenance', delete_before_ownership)
    with pytest.raises(KnowledgebaseNotFoundError):
        service._provision_graph_db(record)
    assert databases == set()


def test_provisioning_cannot_target_a_replacement_with_the_same_slug(lifecycle, monkeypatch: pytest.MonkeyPatch) -> None:
    service, record, rows, databases = lifecycle

    @contextmanager
    def replace_before_ownership(*_args):
        rows.clear()
        rows['replacement'] = SimpleNamespace(kb_id=SimpleNamespace(value='replacement'))
        databases.clear()
        yield

    monkeypatch.setattr(module, 'stream_maintenance', replace_before_ownership)
    with pytest.raises(KnowledgebaseNotFoundError):
        service._provision_graph_db(record)
    assert databases == set()


@pytest.mark.parametrize(('existed', 'expected'), [(False, set()), (True, {'music_kb'})])
def test_failed_provisioning_drops_only_a_database_it_created(
    lifecycle, monkeypatch: pytest.MonkeyPatch, existed: bool, expected: set[str]
) -> None:
    service, record, _rows, databases = lifecycle
    if not existed:
        databases.clear()

    def fail_schema(*_args):
        databases.add(module.typedb_service.config.database_name(record.slug))
        raise RuntimeError('schema registration failed')

    monkeypatch.setattr(module, 'apply_schema', fail_schema)
    with pytest.raises(RuntimeError, match='schema registration failed'):
        service._provision_graph_db(record)
    assert databases == expected
