"""Fail-closed HP ownership for destructive or schema-changing maintenance."""

from collections.abc import Iterator, Mapping
from contextlib import contextmanager
import json
from datetime import datetime
import urllib.request
from typing import Any
from uuid import uuid4

from app.config import get_settings


class StreamMaintenanceError(RuntimeError):
    pass


def _post_control(path: str, payload: Mapping[str, object]) -> dict[str, object]:
    settings = get_settings()
    request = urllib.request.Request(
        f"{settings.hocuspocus_control_url.rstrip('/')}{path}",
        method="POST", data=json.dumps(payload).encode(),
        headers={"Authorization": f"Bearer {settings.hocuspocus_service_token}", "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=settings.hocuspocus_maintenance_timeout_seconds) as response:  # noqa: S310
            result = json.loads(response.read())
    except (OSError, ValueError) as exc:
        raise StreamMaintenanceError(f"Collaboration control request failed for '{path}'") from exc
    if not isinstance(result, dict):
        raise StreamMaintenanceError("Invalid collaboration control response")
    return result


def retention_barrier(slug: str, checkpoint: Mapping[str, Any]) -> tuple[datetime, int]:
    """Drain a fixed accepted prefix without holding a projection lock."""
    result = _post_control(f"/retention-barrier/kb-{slug}", checkpoint)
    sequence = result.get("accepted_sequence")
    cutoff = result.get("cutoff")
    if (result.get("status") != "ok" or result.get("kb_id") != checkpoint["kb_id"]
        or result.get("data_epoch") != checkpoint["data_epoch"] or type(sequence) is not int
        or sequence < checkpoint["applied_sequence"] or not isinstance(cutoff, str)):
        raise StreamMaintenanceError("Retention barrier does not match the graph checkpoint")
    try:
        instant = datetime.fromisoformat(cutoff.replace("Z", "+00:00"))
    except ValueError as exc:
        raise StreamMaintenanceError("Retention barrier has an invalid cutoff") from exc
    if instant.tzinfo is None or instant.utcoffset() is None:
        raise StreamMaintenanceError("Retention barrier cutoff must include its timezone")
    return instant, sequence


@contextmanager
def stream_maintenance(slug: str, kb_id: str) -> Iterator[None]:
    """Never hold a TypeDB transaction while waiting for projection to drain."""
    ownership_id = str(uuid4())
    payload = {"kb_id": kb_id, "ownership_id": ownership_id}
    try:
        result = _post_control(f"/maintenance/kb-{slug}/acquire", payload)
        if result.get("ownership_id") != ownership_id:
            raise StreamMaintenanceError("Collaboration did not grant the requested ownership")
        yield
    finally:
        # Acquisition may have committed even when its response was lost.
        try:
            _post_control(f"/maintenance/kb-{slug}/release", payload)
        except StreamMaintenanceError as exc:
            raise StreamMaintenanceError(
                f"Maintenance ownership remains uncertain for '{slug}': "
                f"kb_id={kb_id}, ownership_id={ownership_id}. Reconcile through the service control API."
            ) from exc
