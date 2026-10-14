from __future__ import annotations

import asyncio
from unittest.mock import patch

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.routers import graph_v2
from app.services.graph_service import GraphService


@pytest.mark.parametrize("field,record", [
    ("concepts", {}),
    ("concepts", {"concept_uuid": ""}),
    ("concepts", {"concept_uuid": None}),
    ("arrows", {}),
    ("arrows", {"arrow_uuid": "edge", "source_concept_uuid": None}),
    ("arrows", {"arrow_uuid": "edge", "target_concept_uuid": ""}),
])
def test_invalid_delta_record_is_http_validation_error(field: str, record: dict[str, str | None]) -> None:
    async def exercise() -> None:
        app = FastAPI()
        app.include_router(graph_v2.router)
        app.dependency_overrides[graph_v2.get_internal_kb_graph_service] = lambda: GraphService(None, "music", kb_id="kb")
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            response = await client.post("/internal/knowledgebases/music/delta", json={
                "format_version": 1, "kb_id": "kb", "data_epoch": "epoch",
                "sequence": 1, "batch_id": "batch", field: [record],
            })
        assert response.status_code == 422
    asyncio.run(exercise())


@pytest.mark.parametrize("payload", [
    {"arrow_uuid": "edge"},
    {"arrow_uuid": "edge", "source_concept_uuid": "one"},
    {"arrow_uuid": "edge", "target_concept_uuid": "two"},
])
def test_new_arrow_requires_both_endpoints(payload: dict[str, str]) -> None:
    service = GraphService(None, "music", kb_id="kb")
    with patch.object(service, "_get_arrow_entity", return_value=None):
        with pytest.raises(ValueError, match="concept_uuid"):
            service._upsert_delta_arrow(payload)
