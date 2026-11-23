"""Paired backup failures must never make an older recovery point disappear."""

from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path
import json
import sqlite3
import tarfile

import httpx
import pytest

from app.backup.full_backup import (
    FORMAT, JOURNAL_NAME, publish_archive, read_full_archive, restore_pair, snapshot_journal, verify_pair,
)
from app.backup.typedb_backup import BackupConfig, export_databases, sha256_file
from app.backup.typedb_restore import RestoreError
from app.backup.webdav import WebDavClient, WebDavError

NOW = datetime(2026, 11, 20, tzinfo=UTC)
ARCHIVE = "kennisbaas-full-20261120T000000Z-00000000000000000000000000000000.tar.gz"
OLD = "kennisbaas-full-20260101T000000Z-00000000000000000000000000000000.tar.gz"
LEGACY = "kennisbaas-typedb-20260101T000000Z.tar.gz"


@pytest.mark.parametrize("fault", ["put", "get", "corrupted-content", "final-get", None])
def test_pruning_requires_successful_content_readback(tmp_path: Path, fault: str | None) -> None:
    archive = tmp_path / ARCHIVE
    archive.write_bytes(b"new payload")
    files = {OLD: b"old payload", LEGACY: b"legacy payload"}

    def dav(request: httpx.Request) -> httpx.Response:
        dest = request.url.path.rsplit("/", 1)[-1]
        # SURF treats .part paths specially; they cannot stage a normal upload.
        if request.method == "PUT" and dest.endswith(".part"):
            return httpx.Response(400)
        match request.method:
            case "PUT":
                if fault == "put":
                    return httpx.Response(507)
                files[dest] = request.read()
                return httpx.Response(201)
            case "GET":
                if fault == "get" or (fault == "final-get" and dest == ARCHIVE):
                    return httpx.Response(503)
                return httpx.Response(200, content=b"bad payload" if fault == "corrupted-content" else files[dest])
            case "MOVE":
                assert request.headers["Overwrite"] == "F"
                files[request.headers["Destination"].rsplit("/", 1)[-1]] = files.pop(dest)
                return httpx.Response(201)
            case "PROPFIND":
                response = "".join(f"<d:response><d:href>/{name}</d:href></d:response>" for name in files)
                return httpx.Response(207, text=f'<d:multistatus xmlns:d="DAV:">{response}</d:multistatus>')
            case "DELETE":
                files.pop(dest, None)
                return httpx.Response(204)
        raise AssertionError(request.method)

    config = BackupConfig("https://drive.test/", "test", "test", monthly_keep=0)
    with WebDavClient(config.url, config.username, config.password,
                      transport=httpx.MockTransport(dav), retry_delay_seconds=0) as drive:
        if fault:
            with pytest.raises(WebDavError):
                publish_archive(archive, config, drive, NOW)
            assert files[OLD] == b"old payload"
            assert files[LEGACY] == b"legacy payload"
            assert set(files) <= {OLD, LEGACY, ARCHIVE}
            if fault == "final-get":
                assert ARCHIVE in files  # MOVE completed; the previous recovery points survived.
        else:
            publish_archive(archive, config, drive, NOW)
            assert files == {ARCHIVE: b"new payload", LEGACY: b"legacy payload"}


class NativeExport:
    def __init__(self, name: str) -> None:
        self.name = name

    def export_to_file(self, schema: str, data: str) -> None:
        Path(schema).write_text("schema")
        Path(data).write_bytes(b"data")


@pytest.fixture
def pair(tmp_path):
    registry = "auth_registry_kb"
    names = [registry, "music_kb"]
    entries = export_databases([NativeExport(name + suffix) for name in names for suffix in ("", "__tbv2_journal")], tmp_path)
    journal = tmp_path / JOURNAL_NAME
    with closing(sqlite3.connect(journal)) as db:
        db.executescript("""
          CREATE TABLE journal_meta (version INTEGER);
          INSERT INTO journal_meta VALUES (2);
          CREATE TABLE maintenance (ownership_id TEXT, kb_id TEXT, slug TEXT);
          CREATE TABLE released_maintenance (ownership_id TEXT, kb_id TEXT, slug TEXT);
          CREATE TABLE streams (kb_id TEXT, data_epoch TEXT, slug TEXT,
             accepted_sequence INTEGER, applied_sequence INTEGER, retired_sequence INTEGER);
          INSERT INTO streams VALUES ('kb-1', 'epoch-1', 'music', 2, 2, 2);
          CREATE TABLE batches (kb_id TEXT, data_epoch TEXT, sequence INTEGER, batch_id TEXT);
          INSERT INTO batches VALUES ('kb-1', 'epoch-1', 2, 'batch-2');
        """)
    checkpoints = [{"database": "music_kb", "slug": "music", "kb_id": "kb-1", "data_epoch": "epoch-1",
                    "applied_sequence": 2, "applied_batch_id": "batch-2"}]
    journal_streams = verify_pair(journal, checkpoints)
    return journal, {
        "format": FORMAT, "created_at": "2026-11-20T00:00:00Z", "release": "test-release",
        "typedb_server": "TypeDB 3.12.3", "registry_database": registry, "databases": entries,
        "checkpoints": checkpoints, "journal_streams": journal_streams,
        "journal": {"file": JOURNAL_NAME, "sha256": sha256_file(journal), "version": 2},
    }



def test_snapshot_includes_commits_from_the_live_wal(tmp_path: Path, pair) -> None:
    journal, manifest = pair
    with closing(sqlite3.connect(journal)) as live:
        assert live.execute("PRAGMA journal_mode=WAL").fetchone() == ("wal",)
        live.executescript("""
          UPDATE streams SET accepted_sequence=3, applied_sequence=3;
          INSERT INTO batches VALUES ('kb-1', 'epoch-1', 3, 'batch-3');
        """)
        checkpoint, = manifest["checkpoints"]
        checkpoint.update(applied_sequence=3, applied_batch_id="batch-3")
        snapshot = tmp_path / "backed-up.sqlite"
        snapshot_journal(journal, snapshot, timeout=5)
        assert verify_pair(snapshot, [checkpoint])[0]["applied_sequence"] == 3


def pack(tmp_path, pair, fault=None):
    journal, manifest = pair
    if fault == "corrupted":
        journal.write_bytes(b"not SQLite")
    if fault == "mismatched":
        manifest["checkpoints"][0]["applied_batch_id"] = "different-batch"
    if fault == "legacy":
        manifest["format"] = "kennisbaas-typedb-export/v1"
    (tmp_path / "manifest.json").write_text(json.dumps(manifest))
    archive = tmp_path / ARCHIVE
    with tarfile.open(archive, "w:gz") as tar:
        for path in tmp_path.iterdir():
            if path != archive:
                tar.add(path, arcname=path.name)
    return archive


@pytest.mark.parametrize(("fault", "reason"), [("corrupted", "checksum"), ("mismatched", "checkpoint"), ("legacy", "format")])
def test_restore_validation_rejects_pair_before_import(tmp_path, pair, fault, reason):
    with pytest.raises(RestoreError, match=reason):
        read_full_archive(pack(tmp_path, pair, fault), tmp_path / "unpacked")


@pytest.mark.parametrize(("release", "occupied", "reason"), [
    ("other-release", False, "release"), ("test-release", True, "journal"),
])
def test_restore_preflight_does_not_write_to_incompatible_targets(tmp_path, pair, release, occupied, reason):
    manifest, unpacked = read_full_archive(pack(tmp_path, pair), tmp_path / "unpacked")
    target = tmp_path / "target"
    target.mkdir()
    if occupied:
        (target / "journal.sqlite-wal").write_bytes(b"live data")
    # A target rejected on preflight must not even need a TypeDB connection.
    with pytest.raises(RestoreError, match=reason):
        restore_pair(manifest, unpacked, target / JOURNAL_NAME, release, None)
    assert {path.name: path.read_bytes() for path in target.iterdir()} == (
        {"journal.sqlite-wal": b"live data"} if occupied else {}
    )
