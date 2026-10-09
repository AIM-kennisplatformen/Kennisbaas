from __future__ import annotations

import json
import urllib.error
import urllib.request

import pytest

from app.services.knowledgebase import KnowledgebaseRecord, KnowledgebaseService
from app.services.stream_maintenance import StreamMaintenanceError, stream_maintenance


class ControlResponse:
    def __enter__(self) -> ControlResponse:
        return self

    def __exit__(self, *_: object) -> None:
        pass

    def read(self) -> bytes:
        return b'{"ownership_id":"exclusive-owner"}'


def test_maintenance_acquires_before_mutation_and_releases_after_failure(monkeypatch: pytest.MonkeyPatch) -> None:
    events: list[str] = []
    requests: list[urllib.request.Request] = []
    def control(request: urllib.request.Request, timeout: int) -> ControlResponse:
        assert timeout == 60
        requests.append(request)
        events.append(request.full_url.rsplit("/", 1)[-1])
        return ControlResponse()
    monkeypatch.setattr(urllib.request, "urlopen", control)
    with pytest.raises(RuntimeError, match="maintenance failed"):
        with stream_maintenance("music", "immutable-kb"):
            events.append("mutation")
            raise RuntimeError("maintenance failed")
    assert events == ["acquire", "mutation", "release"]
    assert json.loads(requests[0].data) == {"kb_id": "immutable-kb"}
    assert json.loads(requests[1].data) == {"kb_id": "immutable-kb", "ownership_id": "exclusive-owner"}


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
