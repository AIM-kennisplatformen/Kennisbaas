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
    """A ``type-bridge`` command failed for a database or workspace."""

    # The tool's own message when it exited non-zero (workspace path redacted).
    output: str = ""


def journal_database_name(db_name: str) -> str:
    return f"{db_name}{JOURNAL_SUFFIX}"


def _cli() -> Path:
    # The CLI entry point is installed next to the interpreter running the app.
    return Path(sys.executable).with_name("type-bridge")


def _manifest_for(workspace: str, db_name: str) -> str:
    return _with_environment((WORKSPACE_ROOT / f"typebridge-{workspace}.yaml").read_text(), db_name)


def _with_environment(committed: str, db_name: str) -> str:
    settings = get_settings()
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


def apply_schema(workspace: str, db_name: str, *, lock_fd: int | None = None) -> None:
    """Create ``db_name`` if needed and migrate it to ``workspace``'s head.

    Idempotent. Repeat calls for the same pair in one process return at once;
    ``forget_applied`` resets that when a database is dropped. A workspace is
    a shipped one or the schema name of an activated custom schema, which is
    applied and verified through its compiled workspace.

    ``lock_fd`` is an optional open file descriptor (e.g. a held ``flock`` on a
    creation job's workspace lock) inherited by the ``type-bridge``
    subprocess, so the lock outlives a crashed parent until the CLI exits. It
    is not needed when the process-local memo makes the call a no-op.
    """

    if db_name.endswith(JOURNAL_SUFFIX):
        raise ValueError(f"Database name must not end with {JOURNAL_SUFFIX}: {db_name}")
    if workspace not in WORKSPACES:
        from app.models.schemas import is_custom_schema_name

        if is_custom_schema_name(workspace):
            from app.services.kb_custom_schema import activated_compiled

            activated_compiled(workspace).provision(db_name, lock_fd=lock_fd)
            return
        raise ValueError(f"Unknown TypeBridge workspace: {workspace}")

    with _applied_lock:
        if (workspace, db_name) in _applied:
            return
        _run_apply(workspace, db_name, lock_fd=lock_fd)
        _applied.add((workspace, db_name))


def verify_schema(workspace: str, db_name: str, *, lock_fd: int | None = None) -> None:
    """Run ``migration verify`` for ``db_name`` against a shipped or activated custom workspace."""

    if db_name.endswith(JOURNAL_SUFFIX):
        raise ValueError(f"Database name must not end with {JOURNAL_SUFFIX}: {db_name}")
    if workspace in WORKSPACES:
        _run_connected(
            workspace,
            db_name,
            directory=WORKSPACE_ROOT,
            committed=(WORKSPACE_ROOT / f"typebridge-{workspace}.yaml").read_text(),
            command=("migration", "verify", "--environment", _ENVIRONMENT),
            lock_fd=lock_fd,
        )
        return
    from app.models.schemas import is_custom_schema_name

    if is_custom_schema_name(workspace):
        from app.services.kb_custom_schema import activated_compiled

        compiled = activated_compiled(workspace)
        verify_workspace(workspace, compiled.workspace(), "typebridge.yaml", db_name, lock_fd=lock_fd)
        return
    raise ValueError(f"Unknown TypeBridge workspace: {workspace}")


def apply_workspace(
    key: str, directory: Path, manifest_name: str, db_name: str, *, lock_fd: int | None = None
) -> None:
    """``apply_schema`` for a server-built workspace outside ``WORKSPACE_ROOT``.

    ``directory`` holds the committed manifest ``manifest_name`` (without
    environments), its migration chain and nothing the caller does not own.
    ``key`` namespaces the process-local "already applied" memo.
    """

    if db_name.endswith(JOURNAL_SUFFIX):
        raise ValueError(f"Database name must not end with {JOURNAL_SUFFIX}: {db_name}")
    with _applied_lock:
        if (key, db_name) in _applied:
            return
        _run_connected(
            key,
            db_name,
            directory=directory,
            committed=(directory / manifest_name).read_text(),
            command=("migration", "apply", "--environment", _ENVIRONMENT),
            lock_fd=lock_fd,
        )
        _applied.add((key, db_name))


def verify_workspace(
    key: str, directory: Path, manifest_name: str, db_name: str, *, lock_fd: int | None = None
) -> None:
    """Run ``migration verify`` for ``db_name`` against a server-built workspace."""

    _run_connected(
        key,
        db_name,
        directory=directory,
        committed=(directory / manifest_name).read_text(),
        command=("migration", "verify", "--environment", _ENVIRONMENT),
        lock_fd=lock_fd,
    )


def run_offline(directory: Path, manifest_name: str, *args: str) -> str:
    """Run a network-free ``type-bridge`` command and return its stdout.

    Only ``schema check|generate`` and ``migration make|plan`` are offline.
    Failures raise ``SchemaProvisioningError`` whose ``output`` is the tool's
    own message with ``directory`` redacted.
    """

    try:
        result = subprocess.run(
            [str(_cli()), "--manifest", manifest_name, *args],
            cwd=directory,
            capture_output=True,
            text=True,
            timeout=_APPLY_TIMEOUT_SECONDS,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise SchemaProvisioningError(
            f"type-bridge {' '.join(args[:2])} timed out after {_APPLY_TIMEOUT_SECONDS} seconds"
        ) from exc
    if result.returncode != 0:
        detail = (result.stderr or result.stdout).strip()
        for root in {str(directory), str(directory.resolve())}:
            detail = detail.replace(root, "<workspace>")
        error = SchemaProvisioningError(f"type-bridge {' '.join(args[:2])} failed: {detail}")
        error.output = detail
        raise error
    return result.stdout


def forget_applied(db_name: str) -> None:
    """Drop the "already applied" memo for ``db_name`` (call after dropping it)."""

    with _applied_lock:
        _applied.difference_update({pair for pair in _applied if pair[1] == db_name})


def _run_apply(workspace: str, db_name: str, *, lock_fd: int | None = None) -> None:
    _run_connected(
        workspace,
        db_name,
        directory=WORKSPACE_ROOT,
        committed=(WORKSPACE_ROOT / f"typebridge-{workspace}.yaml").read_text(),
        command=("migration", "apply", "--environment", _ENVIRONMENT),
        lock_fd=lock_fd,
    )


def _run_connected(
    workspace: str,
    db_name: str,
    *,
    directory: Path,
    committed: str,
    command: tuple[str, ...],
    lock_fd: int | None = None,
) -> None:
    settings = get_settings()
    manifest = directory / f".runtime-{workspace}-{uuid.uuid4().hex}.yaml"
    manifest.write_text(_with_environment(committed, db_name))
    verb = " ".join(command[:2])
    try:
        result = subprocess.run(
            [str(_cli()), "--manifest", str(manifest), *command],
            cwd=directory,
            env={
                **os.environ,
                "TYPEDB_USERNAME": settings.typedb_username,
                "TYPEDB_PASSWORD": settings.typedb_password,
            },
            capture_output=True,
            text=True,
            timeout=_APPLY_TIMEOUT_SECONDS,
            check=False,
            **({"pass_fds": (lock_fd,)} if lock_fd is not None else {}),
        )
    except subprocess.TimeoutExpired as exc:
        raise SchemaProvisioningError(
            f"type-bridge {verb} ({workspace} -> {db_name}) "
            f"timed out after {_APPLY_TIMEOUT_SECONDS} seconds"
        ) from exc
    finally:
        manifest.unlink(missing_ok=True)

    if result.returncode != 0:
        detail = (result.stderr or result.stdout).strip()
        raise SchemaProvisioningError(
            f"type-bridge {verb} ({workspace} -> {db_name}) failed: {detail}"
        )
