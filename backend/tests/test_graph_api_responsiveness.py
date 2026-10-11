import asyncio
import time
from typing import Any

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.routers import graph_v2


class SlowGraphService:
    def apply_delta(self, batch: dict[str, Any]) -> dict[str, Any]:
        time.sleep(0.25)
        return {"checkpoint": {"kb_id": batch["kb_id"], "data_epoch": batch["data_epoch"], "applied_sequence": batch["sequence"], "applied_batch_id": batch["batch_id"]}, "timings": {}}

    def get_wiki_content(self, concept_uuid: str) -> str:
        time.sleep(0.25)
        return f"wiki:{concept_uuid}"


def test_slow_graph_delta_does_not_block_other_requests() -> None:
    async def exercise_api() -> tuple[int, float]:
        app = FastAPI()
        app.include_router(graph_v2.router)
        app.dependency_overrides[graph_v2.get_internal_kb_graph_service] = SlowGraphService

        callback_fired = asyncio.Event()
        loop = asyncio.get_running_loop()
        started_at = loop.time()
        callback_delay = 0.0

        def record_callback() -> None:
            nonlocal callback_delay
            callback_delay = loop.time() - started_at
            callback_fired.set()

        loop.call_later(0.02, record_callback)

        async with AsyncClient(
            transport=ASGITransport(app=app),
            base_url="http://test",
        ) as client:
            response = await client.post(
                "/internal/knowledgebases/test/delta",
                json={"format_version": 1, "kb_id": "kb-test", "data_epoch": "epoch", "sequence": 1, "batch_id": "batch", "concepts": [], "arrows": []},
            )

        await asyncio.wait_for(callback_fired.wait(), timeout=1.0)
        return response.status_code, callback_delay

    status_code, callback_delay = asyncio.run(exercise_api())

    assert status_code == 200
    assert callback_delay < 0.1


def test_slow_authorized_wiki_read_does_not_block_other_requests() -> None:
    async def exercise_api() -> tuple[int, str, float]:
        app = FastAPI()
        app.include_router(graph_v2.router)
        app.dependency_overrides[graph_v2.get_kb_graph_service] = SlowGraphService

        callback_fired = asyncio.Event()
        loop = asyncio.get_running_loop()
        started_at = loop.time()
        callback_delay = 0.0

        def record_callback() -> None:
            nonlocal callback_delay
            callback_delay = loop.time() - started_at
            callback_fired.set()

        loop.call_later(0.02, record_callback)

        async with AsyncClient(
            transport=ASGITransport(app=app),
            base_url="http://test",
        ) as client:
            response = await client.get(
                "/knowledgebases/music/concepts/concept-1/wiki"
            )

        await asyncio.wait_for(callback_fired.wait(), timeout=1.0)
        return response.status_code, response.json()["wiki_content"], callback_delay

    status_code, wiki_content, callback_delay = asyncio.run(exercise_api())

    assert status_code == 200
    assert wiki_content == "wiki:concept-1"
    assert callback_delay < 0.1
