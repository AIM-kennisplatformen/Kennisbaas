from __future__ import annotations

import asyncio
import threading
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from httpx import ASGITransport, AsyncClient
from starlette.background import BackgroundTask
from starlette.responses import JSONResponse

from app.backup.write_fence import (
    APPLICATION_LOCK,
    PROJECTION_LOCK,
    WriteFenceMiddleware,
    exclusive_lock,
)
from app.utils import deps


@pytest.fixture
def fenced_app(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> WriteFenceMiddleware:
    monkeypatch.setenv("FULL_BACKUP_LOCK_DIR", str(tmp_path))
    monkeypatch.setattr(
        deps,
        "get_settings",
        lambda: SimpleNamespace(hocuspocus_service_token="test-service-token"),
    )
    app = FastAPI()

    @app.get("/health")
    async def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.post("/internal/knowledgebases/{slug}/delta")
    async def delta(
        slug: str, _service: None = Depends(deps.require_hocuspocus_service)
    ) -> dict[str, str]:
        return {"slug": slug}

    @app.api_route("/{path:path}", methods=["GET", "POST", "HEAD", "OPTIONS", "PUT"])
    async def other(path: str) -> dict[str, str]:
        return {"path": path}

    return WriteFenceMiddleware(app)


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/knowledgebases"),
        ("POST", "/auth/login"),
        ("GET", "/health/typedb"),
        ("GET", "/health/"),
        ("POST", "/health"),
        ("HEAD", "/health"),
        ("OPTIONS", "/knowledgebases"),
    ],
)
def test_application_fence_rejects_everything_except_exact_get_health(
    fenced_app: WriteFenceMiddleware, tmp_path: Path, method: str, path: str
) -> None:
    with TestClient(fenced_app) as client, exclusive_lock(tmp_path / APPLICATION_LOCK):
        response = client.request(method, path)
        health = client.get("/health")

    assert response.status_code == 503
    assert response.headers["retry-after"] == "1"
    assert health.status_code == 200


def test_disabled_gate_preserves_the_existing_deployment(
    fenced_app: WriteFenceMiddleware, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.delenv("FULL_BACKUP_LOCK_DIR")
    with TestClient(fenced_app) as client, exclusive_lock(tmp_path / APPLICATION_LOCK):
        response = client.post("/auth/login")
    assert response.status_code == 200


@pytest.mark.parametrize(
    ("method", "path", "authorization", "expected"),
    [
        ("POST", "/internal/knowledgebases/music/delta", "Bearer test-service-token", 200),
        ("POST", "/internal/knowledgebases/music/delta", "bearer test-service-token", 200),
        ("POST", "/internal/knowledgebases/music/delta", "Bearer wrong-token", 503),
        ("POST", "/internal/knowledgebases/music/delta", "Basic test-service-token", 503),
        ("POST", "/internal/knowledgebases/music/delta", "", 503),
        ("GET", "/internal/knowledgebases/music/delta", "Bearer test-service-token", 503),
        ("PUT", "/internal/knowledgebases/music/delta", "Bearer test-service-token", 503),
        ("POST", "/internal/knowledgebases/music/delta/", "Bearer test-service-token", 503),
        ("POST", "/internal/knowledgebases/music/graph", "Bearer test-service-token", 503),
        ("POST", "/internal/knowledgebases/music/more/delta", "Bearer test-service-token", 503),
        ("POST", "/prefix/internal/knowledgebases/music/delta", "Bearer test-service-token", 503),
    ],
)
def test_application_fence_only_carves_out_authenticated_exact_delta_posts(
    fenced_app: WriteFenceMiddleware,
    tmp_path: Path,
    method: str,
    path: str,
    authorization: str,
    expected: int,
) -> None:
    with TestClient(fenced_app) as client, exclusive_lock(tmp_path / APPLICATION_LOCK):
        response = client.request(method, path, headers={"Authorization": authorization})
    assert response.status_code == expected


def test_projection_fence_closes_the_authenticated_drain_path(
    fenced_app: WriteFenceMiddleware, tmp_path: Path
) -> None:
    with TestClient(fenced_app) as client, exclusive_lock(tmp_path / APPLICATION_LOCK):
        with exclusive_lock(tmp_path / PROJECTION_LOCK):
            response = client.post(
                "/internal/knowledgebases/music/delta",
                headers={"Authorization": "Bearer test-service-token"},
            )
        resumed = client.post(
            "/internal/knowledgebases/music/delta",
            headers={"Authorization": "Bearer test-service-token"},
        )
    assert response.status_code == 503
    assert resumed.status_code == 200


@pytest.mark.asyncio
async def test_exclusive_waits_for_inflight_work_and_refuses_new_requests(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setenv("FULL_BACKUP_LOCK_DIR", str(tmp_path))
    entered = asyncio.Event()
    finish = asyncio.Event()
    acquired = threading.Event()
    release_writer = threading.Event()
    app = FastAPI()

    @app.post("/slow")
    async def slow() -> dict[str, str]:
        entered.set()
        await finish.wait()
        return {"status": "finished"}

    def backup() -> None:
        with exclusive_lock(tmp_path / APPLICATION_LOCK, timeout=2):
            acquired.set()
            assert release_writer.wait(5)

    async with AsyncClient(
        transport=ASGITransport(app=WriteFenceMiddleware(app)), base_url="http://test"
    ) as client:
        request = asyncio.create_task(client.post("/slow"))
        await asyncio.wait_for(entered.wait(), 2)
        writer = asyncio.create_task(asyncio.to_thread(backup))

        async def wait_for_fence() -> None:
            while (await client.get("/new-request")).status_code != 503:
                await asyncio.sleep(0.001)

        try:
            await asyncio.wait_for(wait_for_fence(), 2)
            assert not acquired.is_set()
            finish.set()
            response = await asyncio.wait_for(request, 2)
            assert response.status_code == 200
            assert await asyncio.to_thread(acquired.wait, 2)
        finally:
            finish.set()
            release_writer.set()
            await writer


@pytest.mark.asyncio
async def test_background_work_keeps_the_lock_even_when_request_is_cancelled(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setenv("FULL_BACKUP_LOCK_DIR", str(tmp_path))
    background_entered = asyncio.Event()
    finish = asyncio.Event()
    app = FastAPI()

    async def background() -> None:
        background_entered.set()
        await finish.wait()

    @app.post("/write")
    async def write() -> JSONResponse:
        return JSONResponse({"status": "accepted"}, background=BackgroundTask(background))

    async with AsyncClient(
        transport=ASGITransport(app=WriteFenceMiddleware(app)), base_url="http://test"
    ) as client:
        request = asyncio.create_task(client.post("/write"))
        await asyncio.wait_for(background_entered.wait(), 2)
        try:
            request.cancel()
            await asyncio.sleep(0)
            request.cancel()
            await asyncio.sleep(0)
            assert not request.done()
            with pytest.raises(TimeoutError):
                with exclusive_lock(tmp_path / APPLICATION_LOCK, timeout=0):
                    pytest.fail("Backup entered before background persistence completed")
        finally:
            finish.set()
            with pytest.raises(asyncio.CancelledError):
                await asyncio.wait_for(request, 2)

    with exclusive_lock(tmp_path / APPLICATION_LOCK, timeout=0):
        pass


def test_failed_exclusive_acquisition_releases_its_turnstile(
    fenced_app: WriteFenceMiddleware, tmp_path: Path
) -> None:
    from app.backup.write_fence import _shared_lock

    # An in-flight request holds `active`: the backup takes the gate, then times out on it.
    with TestClient(fenced_app) as client, _shared_lock(tmp_path / APPLICATION_LOCK):
        with pytest.raises(TimeoutError):
            with exclusive_lock(tmp_path / APPLICATION_LOCK, timeout=0.05):
                pytest.fail("Backup entered while a request was in flight")
        # The failed backup must have let go of the gate: new requests are not fenced.
        assert client.get("/ordinary-request").status_code == 200


def test_backend_startup_refuses_bootstrap_while_fenced(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    from app import main

    monkeypatch.setenv("FULL_BACKUP_LOCK_DIR", str(tmp_path))
    initialized: list[str] = []
    monkeypatch.setattr(main.user_registry_service, "ensure_registry", lambda: initialized.append("registry"))

    with exclusive_lock(tmp_path / APPLICATION_LOCK):
        with pytest.raises(BlockingIOError):
            with TestClient(main.app):
                pytest.fail("Fenced startup should fail before bootstrap")
    assert initialized == []


def test_backend_startup_holds_gate_only_during_initialization(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    from app import main

    monkeypatch.setenv("FULL_BACKUP_LOCK_DIR", str(tmp_path))
    for service in (
        main.user_registry_service,
        main.team_membership_service,
        main.knowledgebase_service,
        main.graph_subset_service,
        main.publication_service,
    ):
        monkeypatch.setattr(service, "ensure_registry", lambda: None)
    monkeypatch.setattr(main.user_registry_service, "bootstrap_first_admin", lambda: None)
    monkeypatch.setattr(main.typedb_service, "close", lambda: None)
    monkeypatch.setattr(main.knowledgebase_service, "list_kbs", lambda: [])
    initialized: list[str] = []

    def initialize_examples() -> None:
        with pytest.raises(TimeoutError):
            with exclusive_lock(tmp_path / APPLICATION_LOCK, timeout=0):
                pytest.fail("Backup entered during startup initialization")
        initialized.append("examples")

    monkeypatch.setattr(main, "ensure_example_data", initialize_examples)
    with TestClient(main.app) as client:
        assert initialized == ["examples"]
        with exclusive_lock(tmp_path / APPLICATION_LOCK, timeout=0):
            assert client.get("/health").status_code == 200
            assert client.post("/auth/login").status_code == 503
            assert client.options(
                "/auth/login",
                headers={
                    "Origin": "http://localhost:5173",
                    "Access-Control-Request-Method": "POST",
                },
            ).status_code == 503


def test_projection_fence_does_not_reclassify_unauthenticated_or_other_requests(
    fenced_app: WriteFenceMiddleware, tmp_path: Path
) -> None:
    with TestClient(fenced_app) as client, exclusive_lock(tmp_path / PROJECTION_LOCK):
        unauthenticated = client.post("/internal/knowledgebases/music/delta")
        wrong_token = client.post(
            "/internal/knowledgebases/music/delta", headers={"Authorization": "Bearer wrong-token"}
        )
        other_method = client.get("/internal/knowledgebases/music/delta")
        ordinary = client.post("/auth/login")
    assert unauthenticated.status_code == 401
    assert wrong_token.status_code == 401
    assert other_method.status_code == 200
    assert ordinary.status_code == 200


def test_application_errors_release_the_gate_without_becoming_fence_responses(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setenv("FULL_BACKUP_LOCK_DIR", str(tmp_path))
    app = FastAPI()

    @app.post("/broken")
    async def broken() -> None:
        raise BlockingIOError("Application storage failure, not a backup fence")

    with TestClient(WriteFenceMiddleware(app), raise_server_exceptions=False) as client:
        response = client.post("/broken")
    assert response.status_code == 500
    with exclusive_lock(tmp_path / APPLICATION_LOCK, timeout=0):
        pass


def test_backup_waits_for_an_inflight_retention_sweep(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    from app.services.changes import ChangesRetentionWorker

    monkeypatch.setenv("FULL_BACKUP_LOCK_DIR", str(tmp_path))
    entered = threading.Event()
    release = threading.Event()

    def list_kbs() -> list:
        entered.set()
        if not release.wait(5):
            raise TimeoutError("Retention sweep was not released")
        return []

    worker = ChangesRetentionWorker(
        knowledgebases=SimpleNamespace(list_kbs=list_kbs),
        typedb=SimpleNamespace(),
    )
    worker.start()
    try:
        assert entered.wait(5)
        with pytest.raises(TimeoutError):
            with exclusive_lock(tmp_path / APPLICATION_LOCK, timeout=0):
                pytest.fail("Backup entered during retention work")
    finally:
        release.set()
        worker.stop()


def test_retention_defers_during_backup_and_resumes_after_release(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    from app.services.changes import ChangesRetentionWorker

    monkeypatch.setenv("FULL_BACKUP_LOCK_DIR", str(tmp_path))
    swept = threading.Event()

    def list_kbs() -> list:
        swept.set()
        return []

    worker = ChangesRetentionWorker(
        knowledgebases=SimpleNamespace(list_kbs=list_kbs),
        typedb=SimpleNamespace(),
        interval_seconds=0.01,
    )
    with exclusive_lock(tmp_path / APPLICATION_LOCK):
        worker.start()
        try:
            assert not swept.wait(0.1)
        except BaseException:
            worker.stop()
            raise
    try:
        assert swept.wait(5)
    finally:
        worker.stop()
