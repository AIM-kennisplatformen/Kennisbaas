import asyncio
import time
from typing import Any

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.routers import graph_v2


class SlowGraphService:
    def upsert_full_graph(
        self,
        concepts: list[dict[str, Any]],
        arrows: list[dict[str, Any]],
    ) -> dict[str, list[dict[str, Any]]]:
        time.sleep(0.25)
        return {"concepts": concepts, "arrows": arrows}

    def get_wiki_content(self, concept_uuid: str) -> str:
        time.sleep(0.25)
        return f"wiki:{concept_uuid}"


def test_slow_graph_upsert_does_not_block_other_requests() -> None:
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
                "/internal/knowledgebases/test/graph",
                json={"concepts": [], "arrows": []},
            )

        await callback_fired.wait()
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

        await callback_fired.wait()
        return response.status_code, response.json()["wiki_content"], callback_delay

    status_code, wiki_content, callback_delay = asyncio.run(exercise_api())

    assert status_code == 200
    assert wiki_content == "wiki:concept-1"
    assert callback_delay < 0.1
