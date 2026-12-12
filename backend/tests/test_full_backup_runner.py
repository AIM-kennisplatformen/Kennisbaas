"""Exercise local backup HTTP and host commands without production services."""

from http.client import HTTPResponse
from http.server import HTTPServer
import json
import os
from pathlib import Path
import socket
import subprocess
from threading import Event, Thread

import httpx
import pytest


SCRIPTS = Path(__file__).resolve().parents[2] / "scripts"
PROJECT = "standalone"
ARCHIVE = "kennisbaas-full-20261124T000000Z-00000000000000000000000000000000.tar.gz"
HEADER_READ_TIMEOUT = 0.05

FAKE_DOCKER = r'''#!/usr/bin/env python3
import json, os, pathlib, sys
root = pathlib.Path(os.environ["DOCKER_FIXTURE"])
state = json.loads((root / "state.json").read_text())
arguments = sys.argv[1:]
if arguments[0] == "ps":
    print(state["containers"])
elif arguments[:2] == ["compose", "--project-name"]:
    (root / "invocation.json").write_text(json.dumps(arguments))
    if "run" in arguments and state.get("read_stdin"):
        (root / "stdin.json").write_text(json.dumps(sys.stdin.read()))
    if "port" in arguments and not state["exit_code"]:
        print(state["address"])
    raise SystemExit(state["exit_code"])
else:
    raise SystemExit("unexpected Docker inspection")
'''


@pytest.fixture
def backup_server(monkeypatch):
    from app.backup import http_server

    state = {"backups": 0, "failure": None}
    accepted = Event()

    class Handler(http_server.BackupHandler):
        header_timeout = HEADER_READ_TIMEOUT

        def setup(self):
            super().setup()
            accepted.set()

    def create_backup():
        state["backups"] += 1
        if state["failure"]:
            raise RuntimeError(state["failure"])
        return ARCHIVE

    monkeypatch.setattr(http_server, "create_backup", create_backup)
    with HTTPServer(("127.0.0.1", 0), Handler) as server:
        thread = Thread(target=lambda: server.serve_forever(poll_interval=0.01), daemon=True)
        thread.start()
        try:
            yield server, state, accepted
        finally:
            server.shutdown()
            thread.join()


@pytest.fixture
def deployment(tmp_path: Path, backup_server):
    server, state, _ = backup_server
    state.update(containers="", exit_code=0, address=f"127.0.0.1:{server.server_port}")
    executable = tmp_path / "docker"
    executable.write_text(FAKE_DOCKER)
    executable.chmod(0o700)
    env_file = tmp_path / "production.env"
    env_file.write_text("FULL_BACKUP_RELEASE=release-id\n")
    env_file.chmod(0o600)
    environment = {
        **os.environ,
        "PATH": f"{tmp_path}{os.pathsep}{os.environ['PATH']}",
        "DOCKER_FIXTURE": str(tmp_path),
    }
    environment.pop("FULL_BACKUP_COMPOSE_OVERLAY", None)

    def run(operation="backup", *arguments, overlay=None, env_file="production.env", input_text=None):
        (tmp_path / "state.json").write_text(json.dumps(state))
        if overlay is not None:
            environment["FULL_BACKUP_COMPOSE_OVERLAY"] = str(overlay)
        if env_file is None:
            environment.pop("ENV_FILE", None)
        else:
            environment["ENV_FILE"] = env_file
        return subprocess.run(
            [str(SCRIPTS / operation), PROJECT, *arguments],
            cwd=tmp_path, env=environment, capture_output=True, text=True, timeout=15, input=input_text,
        )

    yield state, run, tmp_path


@pytest.fixture
def local_backup(deployment):
    state, _, _ = deployment
    with httpx.Client(base_url=f"http://{state['address']}", trust_env=False) as client:
        yield client, state


def test_backup_calls_the_running_backend_using_the_production_overlay(deployment):
    state, run, root = deployment
    overlay = root / "production.yml"
    overlay.write_text("volumes:\n  typedb-data:\n    external: true\n    name: retained_typedb-data\n")
    result = run(overlay=overlay.name)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout) == {"archive": ARCHIVE}
    assert state["backups"] == 1
    invocation = json.loads((root / "invocation.json").read_text())
    assert invocation[2] == PROJECT
    assert invocation[invocation.index("--env-file") + 1] == str(root / "production.env")
    assert invocation[invocation.index(str(overlay)) - 1] == "--file"
    assert invocation[-3:] == ["port", "backend", "8001"]
    assert "run" not in invocation


@pytest.mark.parametrize(("operation", "arguments"), [
    ("backup", ()),
    ("restore", ("--from-drive", "latest")),
    ("release", ("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",)),
    ("compose", ("build", "backend")),
])
def test_commands_propagate_docker_failure(deployment, operation, arguments):
    state, run, _ = deployment
    state["exit_code"] = 17
    result = run(operation, *arguments)
    assert result.returncode == 17


@pytest.mark.parametrize("service", ["backend", "hocuspocus"])
@pytest.mark.parametrize("status", ["running", "paused", "restarting"])
def test_restore_refuses_live_application_writers(deployment, service, status):
    state, run, root = deployment
    state["containers"] = f"{service} {status}\n"
    result = run("restore", "--from-drive", "latest")
    assert result.returncode != 0
    assert not (root / "invocation.json").exists()


def test_local_restore_mounts_only_the_archive_readonly(deployment):
    state, run, root = deployment
    state["containers"] = "backend exited\nhocuspocus exited\ntypedb running\n"
    archive = root / "paired backup.tar.gz"
    archive.write_bytes(b"archive")
    result = run("restore", archive.name)
    assert result.returncode == 0, result.stderr
    invocation = json.loads((root / "invocation.json").read_text())
    assert invocation.count("--volume") == 1
    assert invocation[invocation.index("--volume") + 1] == f"{archive}:/backup-input/archive.tar.gz:ro"
    assert invocation[-2:] == ["restore", "/backup-input/archive.tar.gz"]
    assert "--no-deps" in invocation


def test_missing_restore_archive_does_not_launch_a_container(deployment):
    _, run, root = deployment
    result = run("restore", str(root / "missing.tar.gz"))
    assert result.returncode != 0
    assert not (root / "invocation.json").exists()


def test_release_passes_the_requested_maintenance_owner(deployment):
    _, run, root = deployment
    owner = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    result = run("release", owner)
    assert result.returncode == 0, result.stderr
    invocation = json.loads((root / "invocation.json").read_text())
    assert invocation[-2:] == ["release", owner]


@pytest.mark.parametrize(("operation", "arguments"), [
    ("restore", ("--from-drive", "latest")),
    ("release", ("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",)),
])
def test_offline_commands_do_not_consume_the_calling_script(deployment, operation, arguments):
    state, run, root = deployment
    state["read_stdin"] = True
    result = run(operation, *arguments, input_text="echo 'continue deployment script'\n")
    assert result.returncode == 0, result.stderr
    assert json.loads((root / "stdin.json").read_text()) == ""


@pytest.mark.parametrize(("operation", "arguments"), [
    ("backup", ()),
    ("restore", ("--from-drive", "latest")),
    ("release", ("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",)),
    ("compose", ("ps",)),
])
def test_commands_default_to_the_server_env_file(deployment, operation, arguments):
    _, run, root = deployment
    result = run(operation, *arguments, env_file=None)
    assert result.returncode == 0, result.stderr
    invocation = json.loads((root / "invocation.json").read_text())
    assert invocation[invocation.index("--env-file") + 1] == "/srv/kennisbaas/.env"


@pytest.mark.parametrize("partial_request", [
    b"",
    b"POST /backup HTTP/1.1\r",
    b"POST /backup HTTP/1.1\r\nHost: localhost\r\nX-Incomplete:",
])
def test_idle_or_incomplete_request_cannot_block_a_later_backup(backup_server, partial_request):
    server, state, accepted = backup_server
    with socket.create_connection(server.server_address, timeout=1) as idle:
        idle.sendall(partial_request)
        assert accepted.wait(1), "Server did not accept the incomplete request"
        with httpx.Client(trust_env=False, timeout=1) as client:
            response = client.post(f"http://127.0.0.1:{server.server_port}/backup")
        assert response.status_code == 200
        assert response.json() == {"archive": ARCHIVE}
        assert state["backups"] == 1


@pytest.mark.parametrize("partial_request", [
    b"",
    b"POST /backup HTTP/1.1\r\nHost: localhost\r\nX-Incomplete:",
])
def test_idle_or_incomplete_request_cannot_block_shutdown(backup_server, partial_request):
    server, state, accepted = backup_server
    with socket.create_connection(server.server_address, timeout=1) as idle:
        idle.sendall(partial_request)
        assert accepted.wait(1), "Server did not accept the incomplete request"
        shutdown = Thread(target=server.shutdown, daemon=True)
        shutdown.start()
        try:
            shutdown.join(timeout=1)
            assert not shutdown.is_alive(), "Shutdown remained blocked by request headers"
            assert state["backups"] == 0
        finally:
            # Closing the client also releases an unfixed server after failure.
            idle.close()
            shutdown.join()


@pytest.mark.parametrize("disconnect", [False, True])
def test_slow_backup_finishes_before_next_backup_despite_header_timeout(
    backup_server, monkeypatch, disconnect,
):
    from app.backup import http_server

    server, _, _ = backup_server
    started = Event()
    release = Event()
    finished = Event()
    next_started = Event()

    def create_backup():
        if not started.is_set():
            started.set()
            if not release.wait(2):
                raise RuntimeError("Test did not release the active backup")
            finished.set()
        else:
            next_started.set()
        return ARCHIVE

    monkeypatch.setattr(http_server, "create_backup", create_backup)
    request = b"POST /backup HTTP/1.1\r\nHost: localhost\r\nContent-Length: 0\r\n\r\n"
    try:
        with socket.create_connection(server.server_address, timeout=1) as first:
            first.sendall(request)
            assert started.wait(1), "Server did not start the first backup"
            if disconnect:
                first.shutdown(socket.SHUT_RDWR)
                first.close()
            with socket.create_connection(server.server_address, timeout=1) as second:
                second.sendall(request)
                assert not next_started.wait(HEADER_READ_TIMEOUT * 2)
                release.set()
                with HTTPResponse(second) as response:
                    response.begin()
                    assert response.status == 200
                    assert json.loads(response.read()) == {"archive": ARCHIVE}
                assert finished.is_set()
                assert next_started.is_set()
            if not disconnect:
                with HTTPResponse(first) as response:
                    response.begin()
                    assert response.status == 200
                    assert json.loads(response.read()) == {"archive": ARCHIVE}
    finally:
        release.set()


@pytest.mark.parametrize("headers", [
    {"Origin": "https://untrusted.example"},
    {"Origin": "null"},
    {"Host": "rebinding.example"},
])
def test_browser_requests_cannot_trigger_a_backup(local_backup, headers):
    client, state = local_backup
    response = client.post("/backup", headers=headers)
    assert response.status_code == 403
    assert state["backups"] == 0


def test_unknown_management_path_does_not_trigger_a_backup(local_backup):
    client, state = local_backup
    response = client.post("/not-a-backup")
    assert response.status_code == 404
    assert state["backups"] == 0


def test_backup_failures_are_non_successful_without_disclosing_credentials(deployment, caplog, capsys):
    state, run, _ = deployment
    state["failure"] = "https://private-share.example/secret-token password=private-password"
    result = run()
    direct = httpx.post(f"http://{state['address']}/backup", trust_env=False)
    server = capsys.readouterr()
    output = result.stdout + result.stderr + caplog.text + server.out + server.err + direct.text
    assert result.returncode != 0
    assert direct.status_code == 500
    assert state["backups"] == 2
    assert "secret-token" not in output
    assert "private-password" not in output


@pytest.mark.asyncio
async def test_backup_is_not_registered_on_the_public_api(monkeypatch):
    from app.main import app

    monkeypatch.delenv("FULL_BACKUP_LOCK_DIR", raising=False)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://public") as client:
        response = await client.post("/backup")
    assert response.status_code == 404


def test_http_backup_publishes_verified_bytes_before_returning(local_backup, monkeypatch, tmp_path):
    from app.backup import full_backup, http_server
    from app.backup.webdav import WebDavClient

    client, _ = local_backup
    files = {}
    staged = []
    for key, value in {
        "FULL_BACKUP_RELEASE": "test-release", "FULL_BACKUP_LOCK_DIR": str(tmp_path),
        "JOURNAL_PATH": str(tmp_path / "journal.sqlite"),
        "RESEARCH_DRIVE_URL": "https://drive.test/", "RESEARCH_DRIVE_USER": "test",
        "RESEARCH_DRIVE_PASSWORD": "test", "RESEARCH_DRIVE_FOLDER": "",
        "BACKUP_RETENTION_DAYS": "0",
    }.items():
        monkeypatch.setenv(key, value)

    def stage(work, journal, locks, release, timeout):
        archive = work / ARCHIVE
        archive.write_bytes(b"paired snapshot")
        staged.append(archive)
        return archive

    requests = []

    def dav(request):
        name = request.url.path.rsplit("/", 1)[-1]
        requests.append((request.method, name))
        if request.method == "PUT":
            files[name] = request.read()
            return httpx.Response(201)
        if request.method == "GET":
            return httpx.Response(200, content=files[name])
        if request.method == "MOVE":
            files[ARCHIVE] = files.pop(name)
            return httpx.Response(201)
        raise AssertionError(request.method)

    monkeypatch.setattr(full_backup, "stage_archive", stage)
    monkeypatch.setattr(full_backup, "WebDavClient", lambda *args: WebDavClient(
        *args, transport=httpx.MockTransport(dav), retry_delay_seconds=0,
    ))
    monkeypatch.setattr(http_server, "create_backup", full_backup.create_backup)
    response = client.post("/backup")
    assert response.status_code == 200
    assert response.json() == {"archive": ARCHIVE}
    assert files == {ARCHIVE: b"paired snapshot"}
    assert not staged[0].exists()
    assert requests == [  # staged bytes and the published archive are both read back before the 200
        ("PUT", f"{ARCHIVE}.uploading"), ("GET", f"{ARCHIVE}.uploading"),
        ("MOVE", f"{ARCHIVE}.uploading"), ("GET", ARCHIVE),
    ]
