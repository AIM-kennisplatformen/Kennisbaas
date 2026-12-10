"""Export every TypeDB database and upload the archive to Research Drive.

Run inside the ``backup`` Compose service (a Dokploy schedule does this
nightly)::

    uv run --no-sync python -m app.backup.typedb_backup
    uv run --no-sync python -m app.backup.typedb_backup --output-dir /tmp/out

The archive holds TypeDB's own export per database: the schema as TypeQL and
the data as a ``.typedb`` file, plus ``manifest.json`` with SHA-256 checksums.
It covers the account registry, every knowledgebase, and each TypeBridge
``__tbv2_journal`` companion. It does not contain the Hocuspocus collaboration
journal. Restore with ``app.backup.typedb_restore``.
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.metadata
import json
import os
import re
import shutil
import sys
import tarfile
import tempfile
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Protocol

from app.backup.webdav import WebDavClient, WebDavError

ARCHIVE_FORMAT = "kennisbaas-typedb-export/v1"
MANIFEST_NAME = "manifest.json"
_STAMP = "%Y%m%dT%H%M%SZ"
_ARCHIVE = re.compile(r"^kennisbaas-typedb-(\d{8}T\d{6}Z)\.tar\.gz$")


class ExportableDatabase(Protocol):
    @property
    def name(self) -> str: ...

    def export_to_file(self, schema_file_path: str, data_file_path: str) -> None: ...


class BackupConfigError(ValueError):
    pass


class BackupError(RuntimeError):
    pass


@dataclass(frozen=True)
class BackupConfig:
    url: str
    username: str
    password: str
    folder: str = ""
    retention_days: int = 30
    monthly_keep: int = 12

    @classmethod
    def from_env(cls, environ: Mapping[str, str] = os.environ) -> BackupConfig:
        required = ("RESEARCH_DRIVE_URL", "RESEARCH_DRIVE_USER", "RESEARCH_DRIVE_PASSWORD")
        missing = [name for name in required if not environ.get(name)]
        if missing:
            raise BackupConfigError(f"Set {', '.join(missing)} (see README \"Backups\")")
        return cls(
            url=environ["RESEARCH_DRIVE_URL"],
            username=environ["RESEARCH_DRIVE_USER"],
            password=environ["RESEARCH_DRIVE_PASSWORD"],
            folder=(environ.get("RESEARCH_DRIVE_FOLDER") or "").strip("/"),
            retention_days=_count(environ, "BACKUP_RETENTION_DAYS", 30),
            monthly_keep=_count(environ, "BACKUP_MONTHLY_KEEP", 12),
        )


def _count(environ: Mapping[str, str], name: str, default: int) -> int:
    raw = environ.get(name) or str(default)
    try:
        value = int(raw)
    except ValueError:
        value = -1
    if value < 0:
        raise BackupConfigError(f"{name} must be a whole number, 0 or more")
    return value


@dataclass(frozen=True)
class BackupResult:
    archive_name: str
    archive_bytes: int
    database_names: list[str]
    deleted: list[str]
    # Set when the upload succeeded but removing old archives did not.
    prune_error: str | None = None


def archive_name(created_at: datetime) -> str:
    return f"kennisbaas-typedb-{created_at.astimezone(UTC).strftime(_STAMP)}.tar.gz"


def archive_created_at(name: str) -> datetime | None:
    match = _ARCHIVE.match(name)
    if not match:
        return None
    try:
        return datetime.strptime(match.group(1), _STAMP).replace(tzinfo=UTC)
    except ValueError:
        return None


def expired_archives(
    names: Iterable[str], now: datetime, *, retention_days: int, monthly_keep: int,
    created_at: Callable[[str], datetime | None] = archive_created_at,
) -> list[str]:
    """Return this tool's archives that fall outside both retention rules.

    Kept: every archive younger than ``retention_days``, plus the first
    archive of each of the last ``monthly_keep`` calendar months (UTC, the
    current month included), so slow damage noticed after the daily window
    still has a good version to go back to. Files that do not match the
    archive name pattern are never selected. ``retention_days == 0`` keeps
    everything; ``monthly_keep == 0`` keeps only the daily window.
    """

    if retention_days == 0:
        return []
    archives = sorted((created, name) for name in set(names) if (created := created_at(name)))
    cutoff = now - timedelta(days=retention_days)
    current_month = now.year * 12 + now.month
    first_of_month: dict[int, str] = {}
    for created, name in archives:
        first_of_month.setdefault(created.year * 12 + created.month, name)
    monthly = {
        name for month, name in first_of_month.items() if current_month - month < monthly_keep
    }
    return [name for created, name in archives if created < cutoff and name not in monthly]


def export_databases(databases: Iterable[ExportableDatabase], directory: Path) -> list[dict]:
    """Export each database into ``directory``; return the manifest entries."""

    entries = []
    for database in sorted(databases, key=lambda db: db.name):
        name = database.name
        schema_file = f"{name}.schema.typeql"
        data_file = f"{name}.data.typedb"
        database.export_to_file(str(directory / schema_file), str(directory / data_file))
        entries.append(
            {
                "name": name,
                "schema_file": schema_file,
                "schema_sha256": sha256_file(directory / schema_file),
                "data_file": data_file,
                "data_sha256": sha256_file(directory / data_file),
                "data_bytes": (directory / data_file).stat().st_size,
            }
        )
    return entries


def write_archive(
    directory: Path,
    entries: list[dict],
    created_at: datetime,
    destination: Path,
    *,
    typedb_server: str | None = None,
) -> Path:
    manifest = {
        "format": ARCHIVE_FORMAT,
        "created_at": created_at.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        # The server that produced the export: import into the same version.
        "typedb_server": typedb_server,
        "typedb_driver": _package_version("typedb-driver"),
        "databases": entries,
    }
    (directory / MANIFEST_NAME).write_text(json.dumps(manifest, indent=2) + "\n")
    with tarfile.open(destination, "w:gz") as tar:
        tar.add(directory / MANIFEST_NAME, arcname=MANIFEST_NAME)
        for entry in entries:
            for key in ("schema_file", "data_file"):
                tar.add(directory / entry[key], arcname=entry[key])
    return destination


def run_backup(
    databases: Iterable[ExportableDatabase],
    config: BackupConfig | None,
    drive: WebDavClient | None,
    *,
    now: datetime,
    workdir: Path,
    output_dir: Path | None = None,
    typedb_server: str | None = None,
) -> BackupResult:
    """Export, archive, and either upload (then prune) or keep locally.

    Old archives are deleted only after the new one is stored with the right
    size. A failed prune is reported in the result, not raised: the new
    archive is safe by then.
    An empty TypeDB fails the run: nightly empty archives would otherwise push
    the last good one out of the retention window.
    """

    databases = list(databases)
    if not databases:
        raise BackupError(
            "TypeDB returned no databases; nothing was uploaded or deleted. "
            "Check TYPEDB_HOST and that the typedb-data volume is mounted."
        )
    export_dir = workdir / "export"
    export_dir.mkdir(parents=True)
    entries = export_databases(databases, export_dir)
    name = archive_name(now)
    archive = write_archive(export_dir, entries, now, workdir / name, typedb_server=typedb_server)
    # The uncompressed export shares the Docker disk with TypeDB itself.
    shutil.rmtree(export_dir)
    result = BackupResult(name, archive.stat().st_size, [entry["name"] for entry in entries], [])

    if output_dir is not None:
        output_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(archive, output_dir / name)
        return result
    if config is None or drive is None:
        raise BackupConfigError("Either an output directory or a Research Drive configuration is required")

    remote = f"{config.folder}/{name}" if config.folder else name
    if config.folder:
        drive.ensure_folder(config.folder)
    drive.upload(archive, remote)
    if not config.retention_days:
        # Upload-only shares cannot be read back, so there is nothing to verify or prune.
        return result

    stored = drive.size(remote)
    if stored != result.archive_bytes:
        raise WebDavError(
            f"{remote} was stored with size {stored}, expected {result.archive_bytes}; nothing was deleted"
        )
    deleted: list[str] = []
    try:
        for old in expired_archives(
            drive.list_names(config.folder),
            now,
            retention_days=config.retention_days,
            monthly_keep=config.monthly_keep,
        ):
            drive.delete(f"{config.folder}/{old}" if config.folder else old)
            deleted.append(old)
    except WebDavError as exc:
        return BackupResult(**{**result.__dict__, "deleted": deleted, "prune_error": str(exc)})
    return BackupResult(**{**result.__dict__, "deleted": deleted})


def connect_driver():
    """Open a TypeDB driver with the backend's connection settings."""

    from typedb.driver import Credentials, TypeDB

    from app.config import get_settings
    from app.services.typedb import _driver_options_no_tls

    settings = get_settings()
    return TypeDB.driver(
        f"{settings.typedb_host}:{settings.typedb_port}",
        Credentials(settings.typedb_username, settings.typedb_password),
        _driver_options_no_tls(),
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Export every TypeDB database and upload the archive to Research Drive."
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        help="write the archive here instead of uploading it to Research Drive",
    )
    args = parser.parse_args(argv)

    try:
        config = None if args.output_dir else BackupConfig.from_env()
    except BackupConfigError as exc:
        print(f"backup: {exc}", file=sys.stderr)
        return 2

    now = datetime.now(UTC)
    try:
        with tempfile.TemporaryDirectory(prefix="typedb-backup-") as workdir:
            driver = connect_driver()
            try:
                databases = driver.databases.all()
                version = driver.server_version()
                server = f"{version.distribution} {version.version}"
                if config is None:
                    result = run_backup(
                        databases, None, None, now=now, workdir=Path(workdir),
                        output_dir=args.output_dir, typedb_server=server,
                    )
                else:
                    with WebDavClient(config.url, config.username, config.password) as drive:
                        result = run_backup(
                            databases, config, drive, now=now, workdir=Path(workdir), typedb_server=server
                        )
            finally:
                driver.close()
    except (WebDavError, BackupConfigError, BackupError) as exc:
        print(f"backup: FAILED: {exc}", file=sys.stderr)
        return 1

    where = args.output_dir if config is None else f"Research Drive /{config.folder}"
    print(
        f"backup: {result.archive_name} ({result.archive_bytes / 1_048_576:.1f} MiB, "
        f"{len(result.database_names)} databases) → {where}"
    )
    for old in result.deleted:
        print(f"backup: removed expired {old}")
    if result.prune_error:
        print(f"backup: WARNING: the archive is stored, but removing old ones failed: {result.prune_error}", file=sys.stderr)
        return 3
    return 0


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def _package_version(name: str) -> str | None:
    try:
        return importlib.metadata.version(name)
    except importlib.metadata.PackageNotFoundError:
        return None


if __name__ == "__main__":
    sys.exit(main())
