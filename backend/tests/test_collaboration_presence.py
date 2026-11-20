"""The backend reads Hocuspocus's /presence control route with the service token."""

from __future__ import annotations

import httpx
import pytest

from app.config import Settings
from app.services.collaboration_presence import CollaborationPresenceClient, PresenceUnavailableError

SETTINGS = Settings(hocuspocus_control_url="http://hocuspocus:1235/", hocuspocus_service_token="svc-token")
SNAPSHOT = {
    "generatedAt": "2026-11-12T10:06:00.000Z",
    "rooms": [
        {
            "documentName": "kb-music",
            "kbSlug": "music",
            "lastChangeAt": None,
            "editors": [{"name": "Ada", "connectedAt": "2026-11-12T10:00:00.000Z", "lastChangeAt": None}],
        }
    ],
}


def _client(handler) -> CollaborationPresenceClient:
    return CollaborationPresenceClient(lambda: SETTINGS, transport=httpx.MockTransport(handler))


def test_fetch_sends_the_service_token_to_the_presence_route() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json=SNAPSHOT)

    assert _client(handler).fetch() == SNAPSHOT
    assert str(seen[0].url) == "http://hocuspocus:1235/presence"
    assert seen[0].headers["authorization"] == "Bearer svc-token"


@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(401, json={"error": "Service authentication is required"}),
        httpx.Response(503),
        httpx.Response(200, content=b"not json"),
        httpx.Response(200, json={"rooms": "nope"}),
    ],
)
def test_any_unusable_answer_is_unavailable_never_empty(response: httpx.Response) -> None:
    with pytest.raises(PresenceUnavailableError):
        _client(lambda _request: response).fetch()


def test_an_unreachable_server_is_unavailable() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused", request=request)

    with pytest.raises(PresenceUnavailableError):
        _client(handler).fetch()
