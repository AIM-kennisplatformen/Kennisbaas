"""Who has a knowledgebase open, read from Hocuspocus's ``/presence`` route.

Only the collaboration server knows which editors are connected. The admin
"Online" overview uses this before a deploy, which restarts that server.
"""

from __future__ import annotations

from collections.abc import Callable

import httpx

from app.config import Settings, get_settings

_TIMEOUT_SECONDS = 5.0


class PresenceUnavailableError(RuntimeError):
    """Hocuspocus did not give a usable answer. Never read this as "nobody"."""


class CollaborationPresenceClient:
    def __init__(
        self,
        settings: Callable[[], Settings] = get_settings,
        *,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._settings = settings
        self._transport = transport

    def fetch(self) -> dict:
        settings = self._settings()
        url = f"{settings.hocuspocus_control_url.rstrip('/')}/presence"
        try:
            with httpx.Client(transport=self._transport, timeout=_TIMEOUT_SECONDS) as client:
                response = client.get(
                    url, headers={"Authorization": f"Bearer {settings.hocuspocus_service_token}"}
                )
            response.raise_for_status()
            snapshot = response.json()
        except (httpx.HTTPError, ValueError) as exc:
            raise PresenceUnavailableError(f"{url}: {type(exc).__name__}") from None
        if not isinstance(snapshot, dict) or not isinstance(snapshot.get("rooms"), list):
            raise PresenceUnavailableError(f"{url}: unexpected answer")
        return snapshot


collaboration_presence = CollaborationPresenceClient()
