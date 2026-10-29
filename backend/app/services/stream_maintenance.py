"""Fail-closed HP ownership for destructive or schema-changing maintenance."""

from collections.abc import Iterator
from contextlib import contextmanager
import json
import urllib.request
from uuid import uuid4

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
        with urllib.request.urlopen(request, timeout=settings.hocuspocus_maintenance_timeout_seconds) as response:  # noqa: S310
            result = json.loads(response.read())
    except (OSError, ValueError) as exc:
        raise StreamMaintenanceError(f"Collaboration stream ownership {action} failed for '{slug}'") from exc
    if not isinstance(result, dict):
        raise StreamMaintenanceError("Invalid collaboration ownership response")
    return result


@contextmanager
def stream_maintenance(slug: str, kb_id: str) -> Iterator[None]:
    """Never hold a TypeDB transaction while waiting for projection to drain."""
    ownership_id = str(uuid4())
    payload = {"kb_id": kb_id, "ownership_id": ownership_id}
    try:
        result = _control(slug, "acquire", payload)
        if result.get("ownership_id") != ownership_id:
            raise StreamMaintenanceError("Collaboration did not grant the requested ownership")
        yield
    finally:
        # Acquisition may have committed even when its response was lost.
        try:
            _control(slug, "release", payload)
        except StreamMaintenanceError as exc:
            raise StreamMaintenanceError(
                f"Maintenance ownership remains uncertain for '{slug}': "
                f"kb_id={kb_id}, ownership_id={ownership_id}. Reconcile through the service control API."
            ) from exc
