"""Stage, publish and restore a paired TypeDB + Hocuspocus backup.

Use scripts/backup, scripts/restore and scripts/release with an explicit Compose project.
"""
from __future__ import annotations

import argparse
from contextlib import closing, contextmanager
from datetime import UTC, datetime
import json
import os
from pathlib import Path
import re
import shutil
import signal
import sqlite3
import sys
import tarfile
import tempfile
import time
from typing import Any
from collections.abc import Iterator
from uuid import UUID, uuid4

import httpx
from typedb.driver import Driver, TransactionType

from app.backup.typedb_backup import (
    MANIFEST_NAME, BackupConfig, BackupError, connect_driver, expired_archives,
    export_databases, sha256_file,
)
from app.backup.typedb_restore import RestoreError, restore, validate_database_exports
from app.backup.webdav import WebDavClient, WebDavError
from app.backup.write_fence import APPLICATION_LOCK, PROJECTION_LOCK, exclusive_lock
from app.config import get_settings
from app.services.schema_provisioning import JOURNAL_SUFFIX
from app.services.typedb import typedb_service

FORMAT = "kennisbaas-full-backup/v1"
JOURNAL_NAME = "journal.sqlite"
JOURNAL_VERSION = 2
STAMP = "%Y%m%dT%H%M%SZ"
ARCHIVE_NAME = re.compile(r"kennisbaas-full-(\d{8}T\d{6}Z)-[0-9a-f]{32}\.tar\.gz")
MEMBER_NAME = re.compile(r"[A-Za-z][A-Za-z0-9_-]*\.(?:schema\.typeql|data\.typedb)")


def archive_date(name: str) -> datetime | None:
    match = ARCHIVE_NAME.fullmatch(name)
    if match:
        try:
            return datetime.strptime(match[1], STAMP).replace(tzinfo=UTC)
        except ValueError:
            pass
    return None


def server_version(driver: Driver) -> str:
    version = driver.server_version()
    return f"{version.distribution} {version.version}"


def typedb_checkpoints(driver: Driver, names: set[str], registry: str) -> list[dict[str, Any]]:
    if registry not in names or registry + JOURNAL_SUFFIX not in names:
        raise RestoreError("the account registry or its migration journal is missing")
    with driver.transaction(registry, TransactionType.READ) as tx:
        records = list(tx.query(
            'match $kb isa knowledgebase, has kb_id $id, has slug $slug; '
            'fetch { "kb_id": $id, "slug": $slug };'
        ).resolve().as_concept_documents())
    checkpoints = []
    for record in sorted(records, key=lambda row: row["slug"]):
        name = typedb_service.config.database_name(record["slug"])
        if name not in names or name + JOURNAL_SUFFIX not in names:
            raise RestoreError(f"a knowledgebase or its migration journal is missing: {name}")
        with driver.transaction(name, TransactionType.READ) as tx:
            rows = list(tx.query(
                'match $stream isa graph_stream, has stream_kb_id $id, has data_epoch $epoch, '
                'has applied_sequence $seq; try { $stream has applied_batch_id $batch; }; '
                'fetch { "kb_id": $id, "data_epoch": $epoch, "applied_sequence": $seq, "applied_batch_id": $batch };'
            ).resolve().as_concept_documents())
        if len(rows) != 1 or rows[0]["kb_id"] != record["kb_id"]:
            raise RestoreError(f"invalid TypeDB stream checkpoint for {name}")
        checkpoints.append({"database": name, "slug": record["slug"], **rows[0],
                            "applied_batch_id": rows[0].get("applied_batch_id")})
    return checkpoints


def read_only(path: Path) -> sqlite3.Connection:
    return sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True, timeout=5)


def snapshot_journal(source: Path, destination: Path, timeout: float) -> None:
    deadline = time.monotonic() + timeout

    def progress(_status: int, _remaining: int, _total: int) -> None:
        if time.monotonic() >= deadline:
            raise BackupError("SQLite snapshot deadline exceeded")

    with closing(read_only(source)) as live, closing(sqlite3.connect(destination)) as copy:
        live.backup(copy, pages=256, progress=progress)
        # Persist the snapshot as one file, independent of WAL/SHM sidecars.
        if copy.execute("PRAGMA journal_mode=DELETE").fetchone() != ("delete",):
            raise BackupError("SQLite snapshot could not be sealed as one file")


def verify_pair(journal: Path, checkpoints: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Verify every active TypeDB checkpoint and reject any undrained stream."""
    try:
        with closing(read_only(journal)) as db:
            if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                raise RestoreError("SQLite journal integrity check failed")
            if db.execute("PRAGMA journal_mode").fetchone() != ("delete",):
                raise RestoreError("SQLite snapshot is not a standalone file")
            if db.execute("SELECT version FROM journal_meta").fetchall() != [(JOURNAL_VERSION,)]:
                raise RestoreError("unsupported SQLite journal version")
            if db.execute("SELECT 1 FROM maintenance LIMIT 1").fetchone():
                raise RestoreError("the collaboration journal has active maintenance ownership")
            db.row_factory = sqlite3.Row
            streams = [dict(row) for row in db.execute("""
                SELECT s.kb_id, s.data_epoch, s.slug, s.accepted_sequence, s.applied_sequence,
                       s.retired_sequence, b.batch_id AS applied_batch_id
                FROM streams s LEFT JOIN batches b ON b.kb_id=s.kb_id AND b.data_epoch=s.data_epoch
                                                  AND b.sequence=s.applied_sequence
                ORDER BY s.kb_id, s.data_epoch
            """)]
    except sqlite3.Error as exc:
        raise RestoreError("SQLite journal could not be read or has an incompatible schema") from exc
    by_identity = {(row["kb_id"], row["data_epoch"]): row for row in streams}
    if len(by_identity) != len(streams) or any(
        any(type(row[key]) is not int for key in ("retired_sequence", "applied_sequence", "accepted_sequence"))
        or not 0 <= row["retired_sequence"] <= row["applied_sequence"] == row["accepted_sequence"]
        for row in streams
    ):
        raise RestoreError("SQLite journal checkpoints are invalid or not fully drained")
    for checkpoint in checkpoints:
        sequence = checkpoint["applied_sequence"]
        batch = checkpoint["applied_batch_id"]
        row = by_identity.get((checkpoint["kb_id"], checkpoint["data_epoch"]))
        # A newly provisioned KB or epoch may not have been opened in HP yet.
        if row is None and sequence == 0 and batch is None:
            continue
        if (row is None or row["slug"] != checkpoint["slug"] or row["applied_sequence"] != sequence
                or row["applied_batch_id"] != batch or (sequence > 0 and not batch)):
            raise RestoreError(f"SQLite and TypeDB checkpoint mismatch for {checkpoint['database']}")
    return streams


def control(action: str, owner: str, timeout: float) -> None:
    settings = get_settings()
    if not settings.hocuspocus_service_token:
        raise BackupError("Hocuspocus control authentication is not configured")
    try:
        with httpx.Client(timeout=timeout, trust_env=False) as client:
            response = client.post(
                f"{settings.hocuspocus_control_url.rstrip('/')}/backup-maintenance/{action}",
                headers={"Authorization": f"Bearer {settings.hocuspocus_service_token}"},
                json={"ownership_id": owner},
            )
            response.raise_for_status()
            if response.json().get("ownership_id") != owner:
                raise ValueError("unexpected ownership")
    except (httpx.HTTPError, ValueError, AttributeError) as exc:
        failure = f"HTTP {exc.response.status_code}" if isinstance(exc, httpx.HTTPStatusError) else type(exc).__name__
        raise BackupError(f"Hocuspocus fence {action} failed ({failure}); owner={owner}") from None


@contextmanager
def collaboration_fence(timeout: float) -> Iterator[str]:
    owner = str(uuid4())
    print(f"full backup: acquiring collaboration fence owner={owner}", flush=True)
    try:
        control("acquire", owner, timeout)
        yield owner
    except BaseException:
        # A lost acquire response does not prove the fence wasn't granted.
        try:
            control("release", owner, timeout)
        except BackupError as release_error:
            print(f"full backup: {release_error}", file=sys.stderr)
        raise
    else:
        control("release", owner, timeout)


def stage_archive(work: Path, journal: Path, locks: Path, release: str, timeout: float) -> Path:
    payload = work / "payload"
    payload.mkdir()
    registry = get_settings().registry_database_name
    with exclusive_lock(locks / APPLICATION_LOCK, timeout=timeout), collaboration_fence(timeout) as owner:
        with exclusive_lock(locks / PROJECTION_LOCK, timeout=timeout), closing(connect_driver()) as driver:
            control("check", owner, timeout)
            now = datetime.now(UTC)
            databases = driver.databases.all()
            names = {database.name for database in databases}
            checkpoints = typedb_checkpoints(driver, names, registry)
            snapshot_journal(journal, payload / JOURNAL_NAME, timeout)
            streams = verify_pair(payload / JOURNAL_NAME, checkpoints)
            entries = export_databases(databases, payload)
            version = server_version(driver)
            control("check", owner, timeout)
    # No application fence is held during hashing the journal, compression, or network I/O.
    manifest = {
        "format": FORMAT, "created_at": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "release": release, "typedb_server": version, "registry_database": registry,
        "databases": entries, "checkpoints": checkpoints, "journal_streams": streams,
        "journal": {"file": JOURNAL_NAME, "version": JOURNAL_VERSION, "sha256": sha256_file(payload / JOURNAL_NAME)},
    }
    (payload / MANIFEST_NAME).write_text(json.dumps(manifest, indent=2) + "\n")
    archive = work / f"kennisbaas-full-{now.strftime(STAMP)}-{uuid4().hex}.tar.gz"
    with tarfile.open(archive, "w:gz") as tar:
        for path in sorted(payload.iterdir()):
            tar.add(path, arcname=path.name, recursive=False)
    shutil.rmtree(payload)
    return archive


def publish_archive(archive: Path, config: BackupConfig, drive: WebDavClient, now: datetime) -> None:
    if not archive_date(archive.name):
        raise BackupError("invalid full backup filename")
    prefix = f"{config.folder}/" if config.folder else ""
    if config.folder:
        drive.ensure_folder(config.folder)
    remote = prefix + archive.name
    # SURF handles .part paths specially instead of accepting ordinary uploads.
    pending = remote + ".uploading"
    expected = sha256_file(archive)
    with tempfile.TemporaryDirectory(dir=archive.parent) as tmp:
        readback = Path(tmp) / "readback"
        try:
            drive.upload(archive, pending)
            drive.download(pending, readback)
            if sha256_file(readback) != expected:
                raise WebDavError("staged archive readback checksum mismatch; nothing pruned")
            drive.move(pending, remote)
        except (OSError, WebDavError):
            # Only this run's private staging name may be cleaned up here.
            try:
                drive.delete(pending)
            except WebDavError:
                pass
            raise
        drive.download(remote, readback)
        if sha256_file(readback) != expected:
            raise WebDavError("published archive readback checksum mismatch; nothing pruned")
    print(f"full backup: verified {archive.name}", flush=True)
    if config.retention_days:
        try:
            for old in expired_archives(
                drive.list_names(config.folder),
                now, retention_days=config.retention_days, monthly_keep=config.monthly_keep,
                created_at=archive_date,
            ):
                if old == archive.name:
                    continue
                drive.delete(prefix + old)
                print(f"full backup: removed expired {old}", flush=True)
        except Exception as exc:
            raise BackupError("the new archive was verified, but retention did not complete") from exc


def create_backup() -> str:
    """Fence, export and publish a live pair using the running backend's settings."""
    timeout = int(os.environ.get("BACKUP_FENCE_TIMEOUT_SECONDS", "90"))
    if not 0 < timeout <= 3600:
        raise ValueError("invalid fence timeout")
    release = os.environ["FULL_BACKUP_RELEASE"].strip()
    if not release:
        raise ValueError("empty release")
    config = BackupConfig.from_env()
    with tempfile.TemporaryDirectory(prefix="full-backup-") as temporary:
        archive = stage_archive(
            Path(temporary), Path(os.environ["JOURNAL_PATH"]),
            Path(os.environ["FULL_BACKUP_LOCK_DIR"]), release, timeout,
        )
        print(f"full backup: staged {archive.name}; application fence released", flush=True)
        with WebDavClient(config.url, config.username, config.password) as drive:
            publish_archive(archive, config, drive, datetime.now(UTC))
        return archive.name


def download_full_archive(drive: WebDavClient, config: BackupConfig, which: str, work: Path) -> Path:
    if which == "latest":
        now = datetime.now(UTC)
        available = [(created, name) for name in drive.list_names(config.folder)
                     if (created := archive_date(name)) and created <= now]
        if not available:
            raise RestoreError("no full backup archive found on Research Drive")
        _, which = max(available)
    elif not archive_date(which):
        raise RestoreError("expected a full backup archive name, or 'latest'")
    local = work / which
    drive.download(f"{config.folder}/{which}" if config.folder else which, local)
    return local


def read_full_archive(archive: Path, directory: Path) -> tuple[dict[str, Any], Path]:
    directory.mkdir()
    members: set[str] = set()
    try:
        with tarfile.open(archive, "r:gz") as tar:
            for member in tar:
                name = member.name
                if (not member.isfile() or name in members
                        or (name not in {MANIFEST_NAME, JOURNAL_NAME} and not MEMBER_NAME.fullmatch(name))):
                    raise RestoreError("unexpected or duplicate archive member")
                tar.extract(member, directory, filter="data")
                members.add(name)
        manifest = json.loads((directory / MANIFEST_NAME).read_text())
    except (OSError, EOFError, tarfile.TarError, ValueError) as exc:
        raise RestoreError("not a readable full backup archive") from exc
    if not isinstance(manifest, dict) or manifest.get("format") != FORMAT:
        raise RestoreError("expected the full backup format; legacy TypeDB-only restore is separate")
    names = validate_database_exports(manifest, directory)
    expected = {MANIFEST_NAME, JOURNAL_NAME} | {
        entry[key] for entry in manifest["databases"] for key in ("schema_file", "data_file")
    }
    if members != expected:
        raise RestoreError("archive contents do not match the manifest")
    journal = directory / JOURNAL_NAME
    meta = manifest.get("journal")
    if (not isinstance(meta, dict) or meta.get("file") != JOURNAL_NAME or meta.get("version") != JOURNAL_VERSION
            or sha256_file(journal) != meta.get("sha256")):
        raise RestoreError("SQLite journal version or checksum mismatch")
    if not all(isinstance(manifest.get(key), str) and manifest[key] for key in ("release", "typedb_server", "created_at")):
        raise RestoreError("missing release, TypeDB version or timestamp")
    registry = manifest.get("registry_database")
    checkpoints = manifest.get("checkpoints")
    if not isinstance(registry, str) or not isinstance(checkpoints, list):
        raise RestoreError("missing account registry or checkpoint inventory")
    managed = {registry}
    identities: set[str] = set()
    for row in checkpoints:
        if (not isinstance(row, dict) or not all(isinstance(row.get(key), str) and row[key]
                for key in ("database", "slug", "kb_id", "data_epoch"))
                or row["database"] in managed or row["kb_id"] in identities
                or type(row.get("applied_sequence")) is not int or row["applied_sequence"] < 0
                or "applied_batch_id" not in row
                or (row["applied_sequence"] == 0 and row["applied_batch_id"] is not None)
                or (row["applied_sequence"] > 0 and not isinstance(row["applied_batch_id"], str))):
            raise RestoreError("invalid checkpoint inventory")
        managed.add(row["database"])
        identities.add(row["kb_id"])
    if not all(name in names and name + JOURNAL_SUFFIX in names for name in managed):
        raise RestoreError("required databases or migration journals are missing")
    if verify_pair(journal, checkpoints) != manifest.get("journal_streams"):
        raise RestoreError("SQLite stream checkpoints do not match the manifest")
    return manifest, directory


def require_empty_journal(target: Path) -> None:
    if not target.parent.is_dir() or any(target.parent.iterdir()):
        raise RestoreError("target collaboration journal volume must be empty")


def restore_pair(manifest: dict[str, Any], directory: Path, target: Path, release: str, driver: Driver) -> None:
    """Import a validated pair into stopped writers' fresh targets only."""
    if release != manifest["release"]:
        raise RestoreError("target release does not match the archive")
    registry = get_settings().registry_database_name
    if registry != manifest["registry_database"] or any(
        row["database"] != typedb_service.config.database_name(row["slug"]) for row in manifest["checkpoints"]
    ):
        raise RestoreError("target database naming settings do not match the archive")
    require_empty_journal(target)
    if driver.databases.all():
        raise RestoreError("target TypeDB server is not empty")
    if server_version(driver) != manifest["typedb_server"]:
        raise RestoreError("target TypeDB server version does not match the archive")
    entries = manifest["databases"]
    names = {row["name"] for row in entries}
    try:
        restore(driver.databases, entries, directory)
    except RestoreError as exc:
        raise RestoreError("TypeDB import failed; the fresh target may now be partial") from exc
    if {database.name for database in driver.databases.all()} != names:
        raise RestoreError("restored database inventory does not match the archive")
    checkpoints = typedb_checkpoints(driver, names, registry)
    if checkpoints != manifest["checkpoints"] or verify_pair(directory / JOURNAL_NAME, checkpoints) != manifest["journal_streams"]:
        raise RestoreError("restored TypeDB and SQLite checkpoints do not match")
    require_empty_journal(target)
    # Link only a complete snapshot, never replace a path that has appeared.
    with tempfile.NamedTemporaryFile(dir=target.parent, prefix=".restore-", delete_on_close=False) as out:
        with (directory / JOURNAL_NAME).open("rb") as source:
            shutil.copyfileobj(source, out)
        out.flush()
        os.fsync(out.fileno())
        os.link(out.name, target)
    fd = os.open(target.parent, os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def _terminate(_signum: int, _frame: object) -> None:
    raise SystemExit(130)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    # Live backups run in the backend's localhost HTTP listener.
    recovery = commands.add_parser("release")
    recovery.add_argument("owner", type=UUID)
    restore_parser = commands.add_parser("restore")
    source = restore_parser.add_mutually_exclusive_group(required=True)
    source.add_argument("archive", nargs="?", type=Path)
    source.add_argument("--from-drive", metavar="NAME")
    args = parser.parse_args(argv)
    signal.signal(signal.SIGTERM, _terminate)
    phase = "configuration"
    try:
        timeout = int(os.environ.get("BACKUP_FENCE_TIMEOUT_SECONDS", "90"))
        if not 0 < timeout <= 3600:
            raise ValueError("invalid fence timeout")
        if args.command == "release":
            phase = "release collaboration fence"
            control("release", str(args.owner), timeout)
            print(f"full backup: released owner={args.owner}")
            return 0
        release = os.environ["FULL_BACKUP_RELEASE"].strip()
        if not release:
            raise ValueError("empty release")
        journal = Path(os.environ["JOURNAL_PATH"])
        locks = Path(os.environ["FULL_BACKUP_LOCK_DIR"])
        config = BackupConfig.from_env() if args.from_drive else None
        os.umask(0o077)
        with tempfile.TemporaryDirectory(prefix="full-backup-") as tmp:
            work = Path(tmp)
            phase = "download and validate archive"
            archive = args.archive
            if config is not None:
                with WebDavClient(config.url, config.username, config.password) as drive:
                    archive = download_full_archive(drive, config, args.from_drive, work)
            manifest, directory = read_full_archive(archive, work / "unpacked")
            phase = "restore into fresh targets and verify checkpoints"
            with (exclusive_lock(locks / APPLICATION_LOCK, timeout=timeout),
                  exclusive_lock(locks / PROJECTION_LOCK, timeout=timeout), closing(connect_driver()) as driver):
                restore_pair(manifest, directory, journal, release, driver)
            print("full restore: verified TypeDB and SQLite; application writers remain stopped", flush=True)
    except Exception as exc:
        # Driver, HTTP and OS errors can carry URLs or credentials. Report only
        # the phase and error class, except for errors constructed without them.
        detail = str(exc) if isinstance(exc, (BackupError, RestoreError)) else type(exc).__name__
        print(f"full backup: FAILED during {phase} ({detail})", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
