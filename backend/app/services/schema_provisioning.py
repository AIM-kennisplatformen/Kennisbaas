"""Apply a TypeBridge workspace's committed migrations to one TypeDB database.

TypeBridge 2.x owns schema evolution through its CLI. A workspace manifest
names the target database in a fixed ``environments`` entry, while knowledge-
base databases are created at runtime with arbitrary names. For each apply we
therefore write a temporary copy of the committed manifest, inside the
workspace directory (paths must stay confined to it), with a single
environment pointing at the requested database, run
``type-bridge migration apply`` against it, and delete the copy.

``migration apply`` is idempotent: it creates the database and its
``<name>__tbv2_journal`` companion when missing, and is a no-op once the
applied ledger reaches the committed head.
"""

from __future__ import annotations

import os
import subprocess
import sys
import threading
import uuid
from pathlib import Path

from app.config import get_settings

WORKSPACE_ROOT = Path(__file__).resolve().parent.parent / "typebridge"
WORKSPACES = ("registry", "music", "culinary", "demand")

# TypeBridge reserves this suffix for the migration journal it keeps beside
# every managed database.
JOURNAL_SUFFIX = "__tbv2_journal"

_ENVIRONMENT = "runtime"
_APPLY_TIMEOUT_SECONDS = 120

# (workspace, database) pairs already migrated to head by this process. The
# four registry services each ensure the registry lazily; without this every
# one of them would pay a ~2 s no-op CLI run on first use.
_applied: set[tuple[str, str]] = set()
_applied_lock = threading.Lock()


class SchemaProvisioningError(RuntimeError):
    """``type-bridge migration apply`` failed for a database."""


def journal_database_name(db_name: str) -> str:
    return f"{db_name}{JOURNAL_SUFFIX}"


def _cli() -> Path:
    # The CLI entry point is installed next to the interpreter running the app.
    return Path(sys.executable).with_name("type-bridge")


def _manifest_for(workspace: str, db_name: str) -> str:
    settings = get_settings()
    committed = (WORKSPACE_ROOT / f"typebridge-{workspace}.yaml").read_text()
    environment = (
        "\nenvironments:\n"
        f"  {_ENVIRONMENT}:\n"
        f"    database: {db_name}\n"
        f"    uri: {settings.typedb_host}:{settings.typedb_port}\n"
        f"    http-port: '{settings.typedb_http_port}'\n"
        "    tls: 'false'\n"
        "    migrate: 'true'\n"
        "    credential:\n"
        "      username: env:TYPEDB_USERNAME\n"
        "      password: env:TYPEDB_PASSWORD\n"
    )
    return committed + environment


def apply_schema(workspace: str, db_name: str) -> None:
    """Create ``db_name`` if needed and migrate it to ``workspace``'s head.

    Idempotent. Repeat calls for the same pair in one process return at once;
    ``forget_applied`` resets that when a database is dropped.
    """

    if workspace not in WORKSPACES:
        raise ValueError(f"Unknown TypeBridge workspace: {workspace}")
    if db_name.endswith(JOURNAL_SUFFIX):
        raise ValueError(f"Database name must not end with {JOURNAL_SUFFIX}: {db_name}")

    with _applied_lock:
        if (workspace, db_name) in _applied:
            return
        _run_apply(workspace, db_name)
        _applied.add((workspace, db_name))


def forget_applied(db_name: str) -> None:
    """Drop the "already applied" memo for ``db_name`` (call after dropping it)."""

    with _applied_lock:
        _applied.difference_update({pair for pair in _applied if pair[1] == db_name})


def _run_apply(workspace: str, db_name: str) -> None:
    settings = get_settings()
    manifest = WORKSPACE_ROOT / f".runtime-{workspace}-{uuid.uuid4().hex}.yaml"
    manifest.write_text(_manifest_for(workspace, db_name))
    try:
        result = subprocess.run(
            [
                str(_cli()),
                "--manifest",
                str(manifest),
                "migration",
                "apply",
                "--environment",
                _ENVIRONMENT,
            ],
            cwd=WORKSPACE_ROOT,
            env={
                **os.environ,
                "TYPEDB_USERNAME": settings.typedb_username,
                "TYPEDB_PASSWORD": settings.typedb_password,
            },
            capture_output=True,
            text=True,
            timeout=_APPLY_TIMEOUT_SECONDS,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise SchemaProvisioningError(
            f"type-bridge migration apply ({workspace} -> {db_name}) "
            f"timed out after {_APPLY_TIMEOUT_SECONDS} seconds"
        ) from exc
    finally:
        manifest.unlink(missing_ok=True)

    if result.returncode != 0:
        detail = (result.stderr or result.stdout).strip()
        raise SchemaProvisioningError(
            f"type-bridge migration apply ({workspace} -> {db_name}) failed: {detail}"
        )
