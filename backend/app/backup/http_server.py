"""Backup-only HTTP listener, published on the Docker host's loopback interface."""

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import logging
import os
from threading import Thread

from app.backup.full_backup import create_backup

logger = logging.getLogger(__name__)


class BackupHandler(BaseHTTPRequestHandler):
    header_timeout = 5.0

    def setup(self) -> None:
        super().setup()
        self.connection.settimeout(self.header_timeout)

    def parse_request(self) -> bool:
        if not super().parse_request():
            return False
        # A complete operator request may run a backup for arbitrarily long.
        self.connection.settimeout(None)
        return True

    def do_POST(self) -> None:
        if self.path != "/backup":
            self.respond(404, {"detail": "Not found"})
            return
        # This local operator endpoint must not be callable by a browser page,
        # including a page using DNS rebinding to reach the loopback listener.
        if (self.headers.get("Origin") is not None
                or self.headers.get("Host", "").partition(":")[0] not in {"127.0.0.1", "localhost"}):
            self.respond(403, {"detail": "Local operator requests only"})
            return
        try:
            archive = create_backup()
        except Exception as error:
            # Storage/HTTP exceptions can contain credentials or private URLs.
            logger.error("Full backup failed (%s)", type(error).__name__)
            self.respond(500, {"detail": "Full backup failed; check backend logs"})
            return
        self.respond(200, {"archive": archive})

    def respond(self, status: int, payload: dict[str, str]) -> None:
        body = json.dumps(payload).encode() + b"\n"
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


@asynccontextmanager
async def backup_listener() -> AsyncIterator[None]:
    if not os.environ.get("FULL_BACKUP_LOCK_DIR"):
        yield
        return
    # Serial requests also avoid overlapping publication/retention operations.
    with HTTPServer(("0.0.0.0", 8001), BackupHandler) as server:
        thread = Thread(target=server.serve_forever, name="live-backup", daemon=True)
        thread.start()
        try:
            yield
        finally:
            # Do not block the event loop while an active backup finishes.
            await asyncio.to_thread(server.shutdown)
            thread.join()
