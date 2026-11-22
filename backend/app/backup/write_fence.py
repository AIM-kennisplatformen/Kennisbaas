"""Optional cross-process fences for the standalone paired-backup deployment.

Lock files are permanent inodes on FULL_BACKUP_LOCK_DIR. Never unlink them.
Each adjacent .gate lock gives an exclusive waiter priority over new requests,
so an active deployment cannot starve a backup while existing requests drain.
"""

from __future__ import annotations

import asyncio
import fcntl
import math
import os
import re
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

APPLICATION_LOCK = "application.lock"
PROJECTION_LOCK = "projection.lock"


@contextmanager
def exclusive_lock(path: Path, *, timeout: float = 30) -> Iterator[None]:
    """Fence new callers, then drain existing users within one timeout.

    The caller keeps this context open for the entire backup. Failure, process
    exit and cancellation release the kernel locks without clearing files.
    """
    if timeout < 0 or not math.isfinite(timeout):
        raise ValueError("Lock timeout must be finite and nonnegative")
    deadline = time.monotonic() + timeout
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.with_name(path.name + ".gate").open("a+b") as gate, path.open("a+b") as active:
        for handle in (gate, active):
            while True:
                try:
                    fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except BlockingIOError:
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        raise TimeoutError(f"Timed out acquiring backup lock: {path.name}") from None
                    time.sleep(min(0.01, remaining))
        try:
            yield
        finally:
            fcntl.flock(active, fcntl.LOCK_UN)
            fcntl.flock(gate, fcntl.LOCK_UN)


@contextmanager
def _shared_lock(path: Path) -> Iterator[None]:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.with_name(path.name + ".gate").open("a+b") as gate, path.open("a+b") as active:
        fcntl.flock(gate, fcntl.LOCK_SH | fcntl.LOCK_NB)
        try:
            fcntl.flock(active, fcntl.LOCK_SH | fcntl.LOCK_NB)
        finally:
            # Existing requests retain only active; an exclusive waiter can
            # immediately close the gate to new requests while draining them.
            fcntl.flock(gate, fcntl.LOCK_UN)
        try:
            yield
        finally:
            fcntl.flock(active, fcntl.LOCK_UN)


@contextmanager
def application_lifespan_gate() -> Iterator[None]:
    """Protect startup initialization, but do not fence the server's lifetime.

    A fenced startup fails before bootstrap instead of deferring initialization
    into the backup window. The process can be started again after the backup.
    """
    lock_dir = os.environ.get("FULL_BACKUP_LOCK_DIR")
    if not lock_dir:
        yield
        return
    with _shared_lock(Path(lock_dir) / APPLICATION_LOCK):
        yield


@contextmanager
def application_background_gate() -> Iterator[bool]:
    """Skip background writes while backup owns or is draining the application."""
    lock_dir = os.environ.get("FULL_BACKUP_LOCK_DIR")
    if not lock_dir:
        yield True
        return
    with _request_gate(Path(lock_dir) / APPLICATION_LOCK) as acquired:
        yield acquired


async def _is_authenticated_projection(scope: Scope) -> bool:
    if scope["type"] != "http" or scope["method"] != "POST":
        return False
    if re.fullmatch(r"/internal/knowledgebases/[^/]+/delta", scope["path"]) is None:
        return False

    # Use exactly the endpoint's HTTPBearer parser and service-token validator.
    # Import lazily so the backup CLI can use locks without backend services.
    from fastapi import HTTPException
    from app.utils.deps import _service_bearer_scheme, require_hocuspocus_service

    credentials = await _service_bearer_scheme(Request(scope))
    try:
        require_hocuspocus_service(credentials)
    except (HTTPException, TypeError):
        return False
    return True


async def _finish_application(app: ASGIApp, scope: Scope, receive: Receive, send: Send) -> None:
    # Do not release a fence when the caller is cancelled while its application
    # or a non-cancellable sync/background worker is still modifying storage.
    task = asyncio.create_task(app(scope, receive, send))
    try:
        await asyncio.shield(task)
    except asyncio.CancelledError:
        while not task.done():
            try:
                await asyncio.shield(task)
            except asyncio.CancelledError:
                continue
            except Exception:
                break
        if not task.cancelled():
            task.exception()
        raise


class WriteFenceMiddleware:
    """Hold a shared flock through the complete ASGI request and background work."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        lock_dir = os.environ.get("FULL_BACKUP_LOCK_DIR")
        if not lock_dir or scope["type"] not in {"http", "websocket"}:
            await self.app(scope, receive, send)
            return
        if scope["type"] == "http" and scope["method"] == "GET" and scope["path"] == "/health":
            await self.app(scope, receive, send)
            return

        filename = PROJECTION_LOCK if await _is_authenticated_projection(scope) else APPLICATION_LOCK
        # Catch only acquisition failures, never errors raised by the app after
        # it has started a response or has performed part of a write.
        with _request_gate(Path(lock_dir) / filename) as acquired:
            if acquired:
                await _finish_application(self.app, scope, receive, send)
            elif scope["type"] == "websocket":
                if "websocket.http.response" in scope.get("extensions", {}):
                    await send({"type": "websocket.http.response.start", "status": 503, "headers": []})
                    await send({"type": "websocket.http.response.body", "body": b"Backup in progress"})
                else:
                    await send({"type": "websocket.close", "code": 1013, "reason": "Backup in progress"})
            else:
                response = JSONResponse(
                    {"detail": "A full backup is in progress. Retry later."},
                    status_code=503,
                    headers={"Retry-After": "1"},
                )
                await response(scope, receive, send)


@contextmanager
def _request_gate(path: Path) -> Iterator[bool]:
    # ExitStack keeps the acquisition exception separate from application errors.
    from contextlib import ExitStack

    with ExitStack() as stack:
        try:
            stack.enter_context(_shared_lock(path))
        except BlockingIOError:
            yield False
            return
        yield True
