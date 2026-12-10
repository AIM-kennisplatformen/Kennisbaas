"""Restore databases from a ``kennisbaas-typedb-*.tar.gz`` export archive.

For disaster recovery into a TypeDB whose collaboration journal (the
``collaboration-journal`` volume of Hocuspocus) is empty, such as a new
server. A restored knowledgebase is older than a journal that has kept
running: Hocuspocus then rejects the room ("TypeDB snapshot predates the
retired journal checkpoint") and projection stalls. Restoring into a running
deployment needs a data-epoch rotation per knowledgebase; see README "Backups".

Run inside the ``backup`` Compose service while ``backend`` and ``hocuspocus``
are stopped, so nothing writes to the databases being restored::

    # Show what the newest archive on Research Drive contains:
    uv run --no-sync python -m app.backup.typedb_restore --from-drive latest --list
    # Restore everything from it into an empty TypeDB:
    uv run --no-sync python -m app.backup.typedb_restore --from-drive latest
    # Restore one knowledgebase (its __tbv2_journal comes along) from a local file:
    uv run --no-sync python -m app.backup.typedb_restore /restore/archive.tar.gz --database music_kb

Existing databases are never overwritten: delete them first on purpose.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import tarfile
import tempfile
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Protocol

from app.backup.typedb_backup import (
    ARCHIVE_FORMAT,
    MANIFEST_NAME,
    BackupConfig,
    BackupConfigError,
    sha256_file,
    archive_created_at,
    connect_driver,
)
from app.backup.webdav import WebDavClient, WebDavError
from app.services.schema_provisioning import JOURNAL_SUFFIX


# TypeDB database names: a letter, then letters, digits, "_" or "-".
_DATABASE_NAME = re.compile(r"^[A-Za-z][A-Za-z0-9_-]*$")


class RestoreError(RuntimeError):
    pass


class DatabaseManager(Protocol):
    def contains(self, name: str) -> bool: ...

    def import_from_file(self, name: str, schema: str, data_file_path: str) -> None: ...


def read_archive(archive: Path, directory: Path) -> tuple[dict, Path]:
    """Unpack ``archive`` into ``directory`` and verify every checksum."""

    directory.mkdir(parents=True, exist_ok=True)
    try:
        with tarfile.open(archive, "r:gz") as tar:
            tar.extractall(directory, filter="data")
        manifest = json.loads((directory / MANIFEST_NAME).read_text())
    except (OSError, EOFError, tarfile.TarError, json.JSONDecodeError) as exc:
        raise RestoreError(f"{archive.name} is not a readable backup archive: {exc}") from exc
    if manifest.get("format") != ARCHIVE_FORMAT:
        raise RestoreError(f"{archive.name} has unknown format {manifest.get('format')!r}")
    validate_database_exports(manifest, directory)
    return manifest, directory


def validate_database_exports(manifest: dict, directory: Path) -> set[str]:
    entries = manifest.get("databases")
    if not isinstance(entries, list) or not entries:
        raise RestoreError("invalid database inventory")
    names: set[str] = set()
    for entry in entries:
        if not isinstance(entry, dict):
            raise RestoreError("unexpected database manifest entry")
        # File names come from the archive: accept only the exact names the
        # backup writes, so no entry can point outside the unpacked directory.
        name = entry.get("name", "")
        if (
            not isinstance(name, str) or not _DATABASE_NAME.fullmatch(name)
            or name in names
            or entry.get("schema_file") != f"{name}.schema.typeql"
            or entry.get("data_file") != f"{name}.data.typedb"
        ):
            raise RestoreError("unexpected database manifest entry")
        names.add(name)
        for kind in ("schema", "data"):
            file = directory / entry[f"{kind}_file"]
            if not file.is_file() or sha256_file(file) != entry.get(f"{kind}_sha256"):
                raise RestoreError(f"checksum mismatch for {entry[f'{kind}_file']}: the archive is damaged")
    return names


def select_databases(manifest: dict, names: list[str] | None) -> list[dict]:
    """Pick databases by name; each one brings its migration journal along.

    TypeBridge tracks applied migrations in ``<name>__tbv2_journal``; a
    database restored without it fails its next migration-state check.
    """

    entries = manifest["databases"]
    available = {entry["name"] for entry in entries}
    unknown = [name for name in names or () if name not in available]
    if unknown:
        raise RestoreError(
            f"not in this archive: {', '.join(unknown)}. Available: {', '.join(sorted(available))}"
        )
    wanted = (set(names) | {f"{name}{JOURNAL_SUFFIX}" for name in names}) if names else available
    selected = [entry for entry in entries if entry["name"] in wanted]
    missing = sorted(
        f"{entry['name']}{JOURNAL_SUFFIX}"
        for entry in selected
        if not entry["name"].endswith(JOURNAL_SUFFIX) and f"{entry['name']}{JOURNAL_SUFFIX}" not in available
    )
    if missing:
        raise RestoreError(f"the archive is incomplete, it lacks {', '.join(missing)}")
    return selected


def restore(databases: DatabaseManager, entries: list[dict], directory: Path) -> list[str]:
    """Import ``entries``; refuse up front if any target database exists."""

    existing = [entry["name"] for entry in entries if databases.contains(entry["name"])]
    if existing:
        raise RestoreError(
            f"these databases already exist and are left untouched: {', '.join(existing)}. "
            "Delete them first if you really want to replace them."
        )
    restored: list[str] = []
    for entry in entries:
        schema = (directory / entry["schema_file"]).read_text()
        try:
            databases.import_from_file(entry["name"], schema, str(directory / entry["data_file"]))
        except Exception as exc:  # the driver raises its own exception types
            raise RestoreError(
                f"importing {entry['name']} failed ({exc}); already imported: "
                f"{', '.join(restored) or 'nothing'}. Delete those before trying again."
            ) from exc
        print(f"restore: imported {entry['name']}")
        restored.append(entry["name"])
    return restored


def download_archive(
    drive: WebDavClient, folder: str, which: str, directory: Path, *, now: datetime | None = None
) -> Path:
    """Download archive ``which`` (a file name, or ``latest``) from ``folder``.

    ``latest`` ignores names dated in the future: anyone who can write to the
    share could otherwise plant the archive every restore picks.
    """

    if which == "latest":
        horizon = (now or datetime.now(UTC)) + timedelta(days=1)
        archives = [
            name for name in drive.list_names(folder)
            if (created := archive_created_at(name)) and created <= horizon
        ]
        if not archives:
            raise RestoreError(f"no backup archives in Research Drive /{folder}")
        which = max(archives, key=archive_created_at)
    directory.mkdir(parents=True, exist_ok=True)
    local = directory / which
    drive.download(f"{folder}/{which}" if folder else which, local)
    return local


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Restore TypeDB databases from a backup archive.")
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("archive", nargs="?", type=Path, help="local kennisbaas-typedb-*.tar.gz")
    source.add_argument("--from-drive", metavar="NAME", help="archive name on Research Drive, or 'latest'")
    parser.add_argument("--database", action="append", help="restore only this database (repeatable)")
    parser.add_argument("--list", action="store_true", help="show the archive's databases and stop")
    args = parser.parse_args(argv)

    try:
        with tempfile.TemporaryDirectory(prefix="typedb-restore-") as workdir:
            archive = args.archive
            if args.from_drive:
                config = BackupConfig.from_env()
                with WebDavClient(config.url, config.username, config.password) as drive:
                    archive = download_archive(drive, config.folder, args.from_drive, Path(workdir))
            manifest, directory = read_archive(archive, Path(workdir) / "unpacked")
            entries = select_databases(manifest, args.database)
            print(
                f"restore: {archive.name}, made {manifest['created_at']} "
                f"by {manifest.get('typedb_server') or 'an unknown TypeDB server'}"
            )
            if args.list:
                for entry in entries:
                    print(f"  {entry['name']}  ({entry['data_bytes'] / 1_048_576:.1f} MiB data)")
                return 0
            driver = connect_driver()
            try:
                restored = restore(driver.databases, entries, directory)
            finally:
                driver.close()
    except (RestoreError, WebDavError, BackupConfigError) as exc:
        print(f"restore: FAILED: {exc}", file=sys.stderr)
        return 1

    print(f"restore: done, {len(restored)} databases imported")
    return 0


if __name__ == "__main__":
    sys.exit(main())
