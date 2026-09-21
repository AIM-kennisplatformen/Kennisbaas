"""Health probes that look past "is TypeDB up" to "does it match the code".

``/health`` and ``/health/typedb`` live in ``app.main``; this router adds the
schema drift probe so a monitor (Uptime Kuma on the demo host) can alert within
a minute of a deploy that outran an existing database.
"""

from __future__ import annotations

from fastapi import APIRouter, status
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from app.services.schema_sync import SchemaSyncService, schema_sync_service


def build_schema_health_router(service: SchemaSyncService) -> APIRouter:
    router = APIRouter()

    @router.get("/health/schema")
    async def schema_health_check():
        """200 when every knowledgebase database defines every model type.

        503 with ``status: outdated`` while any database lags behind the model
        (or could not be inspected), and 503 with ``status: unhealthy`` when the
        registry itself cannot be read.
        """

        try:
            statuses = await run_in_threadpool(service.report)
        except Exception as exc:  # noqa: BLE001 - a probe reports, it does not raise
            return JSONResponse(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                content={"status": "unhealthy", "detail": str(exc)},
            )

        payload = {"knowledgebases": [entry.to_dict() for entry in statuses]}
        outdated = any(entry.missing_types or entry.error for entry in statuses)
        if outdated:
            return JSONResponse(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                content={"status": "outdated", **payload},
            )
        return {"status": "ok", **payload}

    return router


router = build_schema_health_router(schema_sync_service)
