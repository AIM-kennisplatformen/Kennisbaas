"""Fail-closed HP ownership for destructive or schema-changing maintenance."""

from collections.abc import Iterator
from contextlib import contextmanager
import json
import urllib.request

from app.config import get_settings


class StreamMaintenanceError(RuntimeError):
    pass


def _control(slug: str, action: str, payload: dict[str, str]) -> dict[str, object]:
    settings = get_settings()
    request = urllib.request.Request(
        f"{settings.hocuspocus_control_url.rstrip('/')}/maintenance/kb-{slug}/{action}",
        method="POST", data=json.dumps(payload).encode(),
        headers={"Authorization": f"Bearer {settings.hocuspocus_service_token}", "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=60) as response:  # noqa: S310
            result = json.loads(response.read())
    except (OSError, ValueError) as exc:
        raise StreamMaintenanceError(f"Collaboration stream ownership {action} failed for '{slug}'") from exc
    if not isinstance(result, dict):
        raise StreamMaintenanceError("Invalid collaboration ownership response")
    return result


@contextmanager
def stream_maintenance(slug: str, kb_id: str) -> Iterator[None]:
    """Never hold a TypeDB transaction while waiting for projection to drain."""
    result = _control(slug, "acquire", {"kb_id": kb_id})
    ownership_id = result.get("ownership_id")
    if not isinstance(ownership_id, str) or not ownership_id:
        raise StreamMaintenanceError("Collaboration did not grant exclusive ownership")
    try:
        yield
    finally:
        _control(slug, "release", {"kb_id": kb_id, "ownership_id": ownership_id})
