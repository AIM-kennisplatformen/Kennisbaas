"""Nightly TypeDB export archives, their WebDAV upload, and their restore."""

from __future__ import annotations

import hashlib
import io
import json
import tarfile
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import pytest

from app.backup import typedb_restore
from app.backup.typedb_backup import (
    BackupConfig,
    BackupConfigError,
    BackupError,
    archive_created_at,
    archive_name,
    expired_archives,
    export_databases,
    run_backup,
    write_archive,
)
from app.backup.typedb_restore import RestoreError, read_archive, restore, select_databases
from app.backup.webdav import WebDavClient, WebDavError

NOW = datetime(2026, 11, 13, 3, 0, 5, tzinfo=UTC)
JOURNAL = "__tbv2_journal"


class FakeDatabase:
    def __init__(self, name: str) -> None:
        self.name = name

    def export_to_file(self, schema_file_path: str, data_file_path: str) -> None:
        Path(schema_file_path).write_text(f"define entity {self.name}_thing;\n")
        Path(data_file_path).write_bytes(f"data of {self.name}".encode())


class FakeDatabaseManager:
    def __init__(self, existing: set[str] | None = None) -> None:
        self.existing = set(existing or ())
        self.imports: list[tuple[str, str, bytes]] = []

    def contains(self, name: str) -> bool:
        return name in self.existing

    def import_from_file(self, name: str, schema: str, data_file_path: str) -> None:
        self.imports.append((name, schema, Path(data_file_path).read_bytes()))
        self.existing.add(name)


class RecordingDrive:
    """WebDAV server double: records requests, stores PUT bodies by path."""

    def __init__(
        self,
        existing: list[str] | None = None,
        fail_put: int | None = None,
        put_statuses: list[int] | None = None,
        delete_status: int = 204,
        get_status: int = 200,
        reported_size: int | None = None,
    ) -> None:
        self.requests: list[httpx.Request] = []
        self.files: dict[str, bytes] = {name: b"old" for name in existing or ()}
        self.folders: set[str] = set()
        # Statuses for successive PUTs; the last one repeats.
        self.put_statuses = put_statuses or [fail_put or 201]
        self.delete_status = delete_status
        self.get_status = get_status
        self.reported_size = reported_size

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        path = request.url.path
        if request.method == "MKCOL":
            if path in self.folders:
                return httpx.Response(405)
            self.folders.add(path)
            return httpx.Response(201)
        if request.method == "PUT":
            status = self.put_statuses.pop(0) if len(self.put_statuses) > 1 else self.put_statuses[0]
            if status in (201, 204):
                self.files[path] = request.read()
            return httpx.Response(status)
        if request.method == "GET":
            if path not in self.files:
                return httpx.Response(404)
            if self.get_status != 200:
                return httpx.Response(self.get_status, content=b"partial")
            return httpx.Response(200, content=self.files[path])
        if request.method == "DELETE":
            if self.delete_status in (200, 204):
                self.files.pop(path, None)
            return httpx.Response(self.delete_status)
        if request.method == "PROPFIND" and path in self.files:
            size = self.reported_size if self.reported_size is not None else len(self.files[path])
            return httpx.Response(
                207,
                content=(
                    '<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response>'
                    f"<d:href>{path}</d:href><d:propstat><d:prop><d:getcontentlength>{size}"
                    "</d:getcontentlength></d:prop></d:propstat></d:response></d:multistatus>"
                ),
            )
        if request.method == "PROPFIND":
            folder = path.rstrip("/") + "/"
            hrefs = [folder] + [name for name in self.files if name.startswith(folder)]
            body = "".join(
                f"<d:response><d:href>{href}</d:href></d:response>" for href in hrefs
            )
            return httpx.Response(
                207, content=f'<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">{body}</d:multistatus>'
            )
        return httpx.Response(400)

    def client(self, base_url: str = "https://drive.example/public.php/dav/files/TOKEN/") -> WebDavClient:
        return WebDavClient(
            base_url,
            "anonymous",
            "s3cret-share-password",
            transport=httpx.MockTransport(self.handler),
            retry_delay_seconds=0,
        )


def _config(**overrides) -> BackupConfig:
    values = dict(
        url="https://drive.example/public.php/dav/files/TOKEN/",
        username="anonymous",
        password="s3cret-share-password",
        folder="kennisbaas/nightly",
        retention_days=30,
    )
    values.update(overrides)
    return BackupConfig(**values)


def _archive(tmp_path: Path, names: list[str]) -> Path:
    export_dir = tmp_path / "export"
    export_dir.mkdir()
    entries = export_databases([FakeDatabase(name) for name in names], export_dir)
    return write_archive(export_dir, entries, NOW, tmp_path / archive_name(NOW))


# ── Archive naming and retention ─────────────────────────────────────────────


def test_archive_name_round_trips_and_ignores_foreign_files() -> None:
    name = archive_name(NOW)

    assert name == "kennisbaas-typedb-20261113T030005Z.tar.gz"
    assert archive_created_at(name) == NOW
    assert archive_created_at("notes.txt") is None
    assert archive_created_at("kennisbaas-typedb-garbage.tar.gz") is None


def test_expired_archives_keep_the_retention_window_and_foreign_files() -> None:
    names = [
        archive_name(NOW - timedelta(days=31)),
        archive_name(NOW - timedelta(days=30, minutes=1)),
        archive_name(NOW - timedelta(days=29)),
        archive_name(NOW),
        "README.txt",
    ]

    assert expired_archives(names, NOW, retention_days=30, monthly_keep=0) == names[:2]


def test_zero_retention_never_deletes() -> None:
    names = [archive_name(NOW - timedelta(days=400))]

    assert expired_archives(names, NOW, retention_days=0, monthly_keep=12) == []


def _at(year: int, month: int, day: int) -> str:
    return archive_name(datetime(year, month, day, 3, 0, 0, tzinfo=UTC))


def test_first_archive_of_each_of_the_last_twelve_months_survives() -> None:
    # NOW is 2026-11-13: the monthly window is Dec 2025 up to Nov 2026.
    expired = [
        _at(2025, 10, 1),  # 13 months back
        _at(2025, 11, 1),  # 12 months back: just outside the window
        _at(2025, 12, 2),  # not the first archive of December
        _at(2026, 6, 15),  # not the first archive of June
        _at(2026, 10, 10),  # 34 days old, not the first of October
    ]
    kept = [
        _at(2025, 12, 1),
        _at(2026, 6, 1),
        _at(2026, 10, 1),
        _at(2026, 10, 20),  # inside the 30-day window
        "README.txt",
    ]

    assert expired_archives(expired + kept, NOW, retention_days=30, monthly_keep=12) == sorted(expired)


def test_monthly_keep_zero_leaves_only_the_daily_window() -> None:
    names = [_at(2026, 10, 1), _at(2026, 11, 1)]

    assert expired_archives(names, NOW, retention_days=30, monthly_keep=0) == [_at(2026, 10, 1)]


# ── Export archive ──────────────────────────────────────────────────────────


def test_archive_holds_every_database_with_a_verifiable_manifest(tmp_path: Path) -> None:
    archive = _archive(tmp_path, ["music_kb", f"music_kb{JOURNAL}", "auth_registry_kb"])

    with tarfile.open(archive, "r:gz") as tar:
        members = {member.name: tar.extractfile(member).read() for member in tar.getmembers()}
    manifest = json.loads(members.pop("manifest.json"))

    assert manifest["format"] == "kennisbaas-typedb-export/v1"
    assert manifest["created_at"] == "2026-11-13T03:00:05Z"
    assert [entry["name"] for entry in manifest["databases"]] == [
        "auth_registry_kb",
        "music_kb",
        f"music_kb{JOURNAL}",
    ]
    for entry in manifest["databases"]:
        for kind in ("schema", "data"):
            content = members[entry[f"{kind}_file"]]
            assert hashlib.sha256(content).hexdigest() == entry[f"{kind}_sha256"]
    assert members["music_kb.schema.typeql"] == b"define entity music_kb_thing;\n"
    assert members["music_kb.data.typedb"] == b"data of music_kb"


# ── Configuration ───────────────────────────────────────────────────────────


def test_config_names_every_missing_variable_without_echoing_values() -> None:
    with pytest.raises(BackupConfigError) as error:
        BackupConfig.from_env({"RESEARCH_DRIVE_URL": "https://drive.example/remote.php/webdav/"})

    assert "RESEARCH_DRIVE_USER" in str(error.value)
    assert "RESEARCH_DRIVE_PASSWORD" in str(error.value)
    assert "RESEARCH_DRIVE_URL" not in str(error.value)


def test_config_defaults_to_the_share_root_and_thirty_days() -> None:
    config = BackupConfig.from_env(
        {
            "RESEARCH_DRIVE_URL": "https://drive.example/public.php/dav/files/TOKEN/",
            "RESEARCH_DRIVE_USER": "anonymous",
            "RESEARCH_DRIVE_PASSWORD": "pw",
        }
    )

    assert config.folder == ""
    assert config.retention_days == 30
    assert config.monthly_keep == 12


@pytest.mark.parametrize("variable", ["BACKUP_RETENTION_DAYS", "BACKUP_MONTHLY_KEEP"])
@pytest.mark.parametrize("value", ["-1", "thirty"])
def test_config_rejects_invalid_retention_numbers(variable: str, value: str) -> None:
    with pytest.raises(BackupConfigError, match=variable):
        BackupConfig.from_env(
            {
                "RESEARCH_DRIVE_URL": "https://drive.example/",
                "RESEARCH_DRIVE_USER": "u",
                "RESEARCH_DRIVE_PASSWORD": "p",
                variable: value,
            }
        )


# ── WebDAV client ───────────────────────────────────────────────────────────


def test_webdav_creates_missing_folders_uploads_and_lists(tmp_path: Path) -> None:
    drive = RecordingDrive()
    drive.folders.add("/public.php/dav/files/TOKEN/kennisbaas")
    local = tmp_path / "a b.tar.gz"
    local.write_bytes(b"payload")

    with drive.client() as client:
        client.ensure_folder("kennisbaas/nightly")
        client.upload(local, "kennisbaas/nightly/a b.tar.gz")
        listed = client.list_names("kennisbaas/nightly")

    assert [(r.method, r.url.path) for r in drive.requests[:3]] == [
        ("MKCOL", "/public.php/dav/files/TOKEN/kennisbaas"),
        ("MKCOL", "/public.php/dav/files/TOKEN/kennisbaas/nightly"),
        ("PUT", "/public.php/dav/files/TOKEN/kennisbaas/nightly/a b.tar.gz"),
    ]
    assert drive.files["/public.php/dav/files/TOKEN/kennisbaas/nightly/a b.tar.gz"] == b"payload"
    assert listed == ["a b.tar.gz"]
    for request in drive.requests:
        assert request.headers["authorization"].startswith("Basic ")
        assert request.headers["x-requested-with"] == "XMLHttpRequest"


def test_webdav_failure_names_the_status_but_never_the_password(tmp_path: Path) -> None:
    drive = RecordingDrive(fail_put=401)
    local = tmp_path / "x.tar.gz"
    local.write_bytes(b"x")

    with drive.client() as client, pytest.raises(WebDavError) as error:
        client.upload(local, "x.tar.gz")

    assert "401" in str(error.value)
    assert "s3cret-share-password" not in str(error.value)


# ── Backup run ──────────────────────────────────────────────────────────────


def test_backup_uploads_then_prunes_expired_archives(tmp_path: Path) -> None:
    folder = "/public.php/dav/files/TOKEN/kennisbaas/nightly/"
    monthly = _at(2026, 9, 1)
    old = _at(2026, 9, 29)
    recent = archive_name(NOW - timedelta(days=2))
    drive = RecordingDrive(
        existing=[folder + monthly, folder + old, folder + recent, folder + "README.txt"]
    )

    with drive.client() as client:
        result = run_backup(
            [FakeDatabase("music_kb"), FakeDatabase("auth_registry_kb")],
            _config(),
            client,
            now=NOW,
            workdir=tmp_path,
        )

    assert result.archive_name == archive_name(NOW)
    assert result.database_names == ["auth_registry_kb", "music_kb"]
    assert result.deleted == [old]
    assert sorted(drive.files) == sorted(
        [folder + monthly, folder + recent, folder + "README.txt", folder + archive_name(NOW)]
    )


def test_failed_upload_deletes_nothing(tmp_path: Path) -> None:
    folder = "/public.php/dav/files/TOKEN/kennisbaas/nightly/"
    old = archive_name(NOW - timedelta(days=45))
    drive = RecordingDrive(existing=[folder + old], fail_put=507)

    with drive.client() as client, pytest.raises(WebDavError):
        run_backup([FakeDatabase("music_kb")], _config(monthly_keep=0), client, now=NOW, workdir=tmp_path)

    assert folder + old in drive.files
    assert not any(request.method == "DELETE" for request in drive.requests)


def test_an_empty_typedb_fails_before_uploading_or_pruning(tmp_path: Path) -> None:
    # Otherwise nightly empty archives would push the last good one out of
    # the retention window after a wipe or a misconfigured host.
    folder = "/public.php/dav/files/TOKEN/kennisbaas/nightly/"
    old = archive_name(NOW - timedelta(days=45))
    drive = RecordingDrive(existing=[folder + old])

    with drive.client() as client, pytest.raises(BackupError, match="no databases"):
        run_backup([], _config(), client, now=NOW, workdir=tmp_path)

    assert drive.requests == []


def test_upload_only_share_skips_listing_with_zero_retention(tmp_path: Path) -> None:
    drive = RecordingDrive()

    with drive.client() as client:
        result = run_backup(
            [FakeDatabase("music_kb")], _config(folder="", retention_days=0), client, now=NOW, workdir=tmp_path
        )

    assert result.deleted == []
    assert [request.method for request in drive.requests] == ["PUT"]


def test_local_output_writes_the_archive_without_a_drive(tmp_path: Path) -> None:
    out = tmp_path / "out"

    result = run_backup([FakeDatabase("music_kb")], None, None, now=NOW, workdir=tmp_path, output_dir=out)

    assert (out / result.archive_name).is_file()


# ── Restore ─────────────────────────────────────────────────────────────────


def test_selecting_a_database_brings_its_migration_journal_along(tmp_path: Path) -> None:
    manifest, _ = read_archive(
        _archive(tmp_path, ["music_kb", f"music_kb{JOURNAL}", "auth_registry_kb", f"auth_registry_kb{JOURNAL}"]),
        tmp_path / "x",
    )

    assert [entry["name"] for entry in select_databases(manifest, ["music_kb"])] == [
        "music_kb",
        f"music_kb{JOURNAL}",
    ]
    assert len(select_databases(manifest, None)) == 4
    with pytest.raises(RestoreError, match="not_in_archive"):
        select_databases(manifest, ["not_in_archive"])


def test_restore_imports_schema_text_and_data_for_each_database(tmp_path: Path) -> None:
    directory = tmp_path / "x"
    manifest, _ = read_archive(_archive(tmp_path, ["music_kb", f"music_kb{JOURNAL}", "auth_registry_kb", f"auth_registry_kb{JOURNAL}"]), directory)
    databases = FakeDatabaseManager()

    restored = restore(databases, select_databases(manifest, None), directory)

    assert restored == ["auth_registry_kb", f"auth_registry_kb{JOURNAL}", "music_kb", f"music_kb{JOURNAL}"]
    assert databases.imports[2] == ("music_kb", "define entity music_kb_thing;\n", b"data of music_kb")


def test_restore_refuses_before_importing_anything_when_a_database_exists(tmp_path: Path) -> None:
    directory = tmp_path / "x"
    manifest, _ = read_archive(_archive(tmp_path, ["music_kb", f"music_kb{JOURNAL}", "auth_registry_kb", f"auth_registry_kb{JOURNAL}"]), directory)
    databases = FakeDatabaseManager(existing={"music_kb"})

    with pytest.raises(RestoreError, match="music_kb"):
        restore(databases, select_databases(manifest, None), directory)

    assert databases.imports == []


def test_restore_rejects_a_corrupted_archive(tmp_path: Path) -> None:
    archive = _archive(tmp_path, ["music_kb"])
    with tarfile.open(archive, "r:gz") as tar:
        members = {m.name: tar.extractfile(m).read() for m in tar.getmembers()}
    members["music_kb.data.typedb"] = b"tampered"
    corrupted = tmp_path / "corrupted.tar.gz"
    with tarfile.open(corrupted, "w:gz") as tar:
        for name, content in members.items():
            info = tarfile.TarInfo(name)
            info.size = len(content)
            tar.addfile(info, io.BytesIO(content))

    with pytest.raises(RestoreError, match="checksum"):
        read_archive(corrupted, tmp_path / "y")


def test_restore_downloads_the_newest_archive_from_the_drive(tmp_path: Path) -> None:
    folder = "/public.php/dav/files/TOKEN/kennisbaas/nightly/"
    newest = _archive(tmp_path, ["music_kb"])
    older = archive_name(NOW - timedelta(days=1))
    drive = RecordingDrive(existing=[folder + older, folder + "README.txt"])
    drive.files[folder + newest.name] = newest.read_bytes()

    with drive.client() as client:
        downloaded = typedb_restore.download_archive(client, "kennisbaas/nightly", "latest", tmp_path / "dl")

    assert downloaded.name == newest.name
    assert downloaded.read_bytes() == newest.read_bytes()


# ── Review hardening ────────────────────────────────────────────────────────


def test_a_put_answered_with_200_is_not_taken_as_stored(tmp_path: Path) -> None:
    # A proxy or wrong URL can answer 200 without storing anything; Nextcloud
    # answers a stored file with 201 (new) or 204 (replaced).
    drive = RecordingDrive(put_statuses=[200])
    local = tmp_path / "x.tar.gz"
    local.write_bytes(b"x")

    with drive.client() as client, pytest.raises(WebDavError, match="200"):
        client.upload(local, "x.tar.gz")


def test_one_transient_upload_failure_is_retried(tmp_path: Path) -> None:
    drive = RecordingDrive(put_statuses=[503, 201])

    with drive.client() as client:
        result = run_backup([FakeDatabase("music_kb")], _config(), client, now=NOW, workdir=tmp_path)

    assert [r.method for r in drive.requests].count("PUT") == 2
    assert result.archive_name == archive_name(NOW)


def test_a_size_mismatch_after_upload_fails_and_deletes_nothing(tmp_path: Path) -> None:
    folder = "/public.php/dav/files/TOKEN/kennisbaas/nightly/"
    old = archive_name(NOW - timedelta(days=45))
    drive = RecordingDrive(existing=[folder + old], reported_size=1)

    with drive.client() as client, pytest.raises(WebDavError, match="size"):
        run_backup([FakeDatabase("music_kb")], _config(monthly_keep=0), client, now=NOW, workdir=tmp_path)

    assert folder + old in drive.files
    assert not any(request.method == "DELETE" for request in drive.requests)


def test_a_failed_prune_keeps_the_uploaded_archive_and_is_reported_separately(tmp_path: Path) -> None:
    folder = "/public.php/dav/files/TOKEN/kennisbaas/nightly/"
    old = archive_name(NOW - timedelta(days=45))
    drive = RecordingDrive(existing=[folder + old], delete_status=500)

    with drive.client() as client:
        result = run_backup([FakeDatabase("music_kb")], _config(monthly_keep=0), client, now=NOW, workdir=tmp_path)

    assert folder + archive_name(NOW) in drive.files
    assert result.deleted == []
    assert "500" in result.prune_error


def test_the_manifest_names_the_typedb_server_and_the_export_is_cleaned_up(tmp_path: Path) -> None:
    out = tmp_path / "out"

    result = run_backup(
        [FakeDatabase("music_kb")], None, None, now=NOW, workdir=tmp_path, output_dir=out,
        typedb_server="TypeDB CE 3.12.3",
    )

    with tarfile.open(out / result.archive_name, "r:gz") as tar:
        manifest = json.loads(tar.extractfile("manifest.json").read())
    assert manifest["typedb_server"] == "TypeDB CE 3.12.3"
    assert not (tmp_path / "export").exists()


def test_a_truncated_archive_is_reported_as_unreadable(tmp_path: Path) -> None:
    archive = _archive(tmp_path, ["music_kb"])
    truncated = tmp_path / "truncated.tar.gz"
    truncated.write_bytes(archive.read_bytes()[: archive.stat().st_size // 2])

    with pytest.raises(RestoreError, match="not a readable backup archive"):
        read_archive(truncated, tmp_path / "y")


def _archive_with_manifest_entry(tmp_path: Path, **entry_overrides) -> Path:
    archive = _archive(tmp_path, ["music_kb"])
    with tarfile.open(archive, "r:gz") as tar:
        members = {m.name: tar.extractfile(m).read() for m in tar.getmembers()}
    manifest = json.loads(members["manifest.json"])
    manifest["databases"][0].update(entry_overrides)
    members["manifest.json"] = json.dumps(manifest).encode()
    edited = tmp_path / "edited.tar.gz"
    with tarfile.open(edited, "w:gz") as tar:
        for name, content in members.items():
            info = tarfile.TarInfo(name)
            info.size = len(content)
            tar.addfile(info, io.BytesIO(content))
    return edited


@pytest.mark.parametrize(
    "overrides",
    [
        {"data_file": "../../etc/passwd"},
        {"schema_file": "/etc/passwd"},
        {"name": "music kb; drop"},
    ],
)
def test_manifest_names_that_could_escape_the_archive_are_rejected(tmp_path: Path, overrides: dict) -> None:
    with pytest.raises(RestoreError, match="unexpected"):
        read_archive(_archive_with_manifest_entry(tmp_path, **overrides), tmp_path / "y")


def test_a_knowledgebase_without_its_journal_in_the_archive_is_not_restored(tmp_path: Path) -> None:
    manifest, _ = read_archive(_archive(tmp_path, ["music_kb"]), tmp_path / "x")

    with pytest.raises(RestoreError, match=f"music_kb{JOURNAL}"):
        select_databases(manifest, ["music_kb"])
    with pytest.raises(RestoreError, match=f"music_kb{JOURNAL}"):
        select_databases(manifest, None)


def test_a_failed_import_names_what_was_already_imported(tmp_path: Path) -> None:
    directory = tmp_path / "x"
    manifest, _ = read_archive(_archive(tmp_path, ["music_kb", f"music_kb{JOURNAL}"]), directory)

    class FailingManager(FakeDatabaseManager):
        def import_from_file(self, name: str, schema: str, data_file_path: str) -> None:
            if name.endswith(JOURNAL):
                raise RuntimeError("[DBD2] import failed")
            super().import_from_file(name, schema, data_file_path)

    with pytest.raises(RestoreError, match="already imported: music_kb"):
        restore(FailingManager(), select_databases(manifest, None), directory)


def test_latest_ignores_archives_dated_in_the_future(tmp_path: Path) -> None:
    folder = "/public.php/dav/files/TOKEN/kennisbaas/nightly/"
    real = _archive(tmp_path, ["music_kb"])
    planted = archive_name(datetime(2999, 12, 31, tzinfo=UTC))
    drive = RecordingDrive(existing=[folder + planted])
    drive.files[folder + real.name] = real.read_bytes()

    with drive.client() as client:
        downloaded = typedb_restore.download_archive(
            client, "kennisbaas/nightly", "latest", tmp_path / "dl", now=NOW
        )

    assert downloaded.name == real.name


def test_a_failed_download_leaves_no_partial_file(tmp_path: Path) -> None:
    drive = RecordingDrive(existing=["/public.php/dav/files/TOKEN/x.tar.gz"], get_status=500)
    local = tmp_path / "x.tar.gz"

    with drive.client() as client, pytest.raises(WebDavError, match="500"):
        client.download("x.tar.gz", local)

    assert not local.exists()
