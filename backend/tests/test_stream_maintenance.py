from __future__ import annotations

import json
import urllib.error
import urllib.request

import pytest

from app.services.knowledgebase import KnowledgebaseRecord, KnowledgebaseService
from app.services.stream_maintenance import StreamMaintenanceError, stream_maintenance


class ControlResponse:
    def __init__(self, payload: bytes) -> None:
        self.payload = payload

    def __enter__(self) -> ControlResponse:
        return self

    def __exit__(self, *_: object) -> None:
        pass

    def read(self) -> bytes:
        return self.payload


def test_maintenance_acquires_before_mutation_and_releases_after_failure(monkeypatch: pytest.MonkeyPatch) -> None:
    events: list[str] = []
    def control(request: urllib.request.Request, timeout: int) -> ControlResponse:
        events.append(request.full_url.rsplit("/", 1)[-1])
        return ControlResponse(request.data or b'{}')
    monkeypatch.setattr(urllib.request, "urlopen", control)
    with pytest.raises(RuntimeError, match="maintenance failed"):
        with stream_maintenance("music", "immutable-kb"):
            events.append("mutation")
            raise RuntimeError("maintenance failed")
    assert events == ["acquire", "mutation", "release"]


def test_delete_never_opens_database_when_stream_cannot_drain(monkeypatch: pytest.MonkeyPatch) -> None:
    service = KnowledgebaseService()
    monkeypatch.setattr(service, "ensure_registry", lambda: None)
    monkeypatch.setattr(service, "get_kb", lambda _id: KnowledgebaseRecord("immutable-kb", "Music", "music", "music"))
    def unavailable(*_args: object, **_kwargs: object) -> None:
        raise urllib.error.URLError("projection unavailable")
    monkeypatch.setattr(urllib.request, "urlopen", unavailable)
    def forbidden_database() -> None:
        pytest.fail("maintenance ownership must precede database mutation")
    monkeypatch.setattr(service, "_open", forbidden_database)
    with pytest.raises(StreamMaintenanceError):
        service.delete_kb("immutable-kb")


def test_lost_acquisition_response_cancels_the_known_owner_without_mutation(monkeypatch: pytest.MonkeyPatch) -> None:
    owners: set[str] = set()
    mutated = False

    def control(request: urllib.request.Request, timeout: int) -> ControlResponse:
        payload = json.loads(request.data)
        owner = payload["ownership_id"]
        if request.full_url.endswith("/acquire"):
            owners.add(owner)
            raise urllib.error.URLError("response lost after lease commit")
        owners.remove(owner)
        return ControlResponse(b'{}')

    monkeypatch.setattr(urllib.request, "urlopen", control)
    with pytest.raises(StreamMaintenanceError):
        with stream_maintenance("music", "immutable-kb"):
            mutated = True
    assert not mutated
    assert owners == set()
