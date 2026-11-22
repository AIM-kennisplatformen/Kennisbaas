"""The host CLI must back up inherited volumes without admitting another writer."""

import json
import os
from pathlib import Path
import subprocess
import sys
from typing import Any

import pytest


RUNNER = Path(__file__).resolve().parents[2] / "scripts" / "full-backup"
PROJECT = "standalone"
ENVIRONMENT = {
    "FULL_BACKUP_RELEASE": "release-id",
    "FULL_BACKUP_LOCK_DIR": "/backup-lock",
    "HOCUSPOCUS_CONTROL_URL": "http://hocuspocus:1235",
    "HOCUSPOCUS_SERVICE_TOKEN": "service-token",
    "TYPEDB_HOST": "typedb",
    "TYPEDB_PORT": "1729",
    "TYPEDB_USERNAME": "admin",
    "TYPEDB_PASSWORD": "test-password",
    "REGISTRY_DATABASE_NAME": "auth_registry_kb",
    "TYPEDB_DATABASE_PREFIX": "",
    "JOURNAL_PATH": "/app/data/journal.sqlite",
}

FAKE_DOCKER = r'''#!/usr/bin/env python3
import json, os, pathlib, sys
root=pathlib.Path(os.environ['DOCKER_FIXTURE'])
state=json.loads((root/'state.json').read_text())
a=sys.argv[1:]
if a[:2]==['context','inspect']:
    print('unix:///var/run/docker.sock')
elif a[:2]==['compose','--project-name']:
    if 'config' in a:
        print(json.dumps(state['config']))
    elif 'run' in a:
        (root/'started.json').write_text(json.dumps(a))
    else:
        raise SystemExit('unexpected compose action')
elif a[0]=='ps':
    scoped='--filter' in a
    print('\n'.join(c['Id'] for c in state['containers'] if not scoped or c['Config']['Labels'].get('com.docker.compose.project')=='standalone'))
elif a[0]=='inspect':
    print(json.dumps([c for ident in a[1:] for c in state['containers'] if c['Id']==ident]))
elif a[:2]==['volume','inspect']:
    print(json.dumps([state['volumes'][a[2]]]))
elif a[:2]==['image','inspect']:
    print(json.dumps([{'Id':'sha256:'+a[2]}]))
else:
    raise SystemExit('unexpected docker command')
'''


def container(service: str, mounts: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "Id": service,
        "Image": f"sha256:{PROJECT}-{service}",
        "State": {"Running": True, "Status": "running", "Health": {"Status": "healthy"}},
        "Config": {
            "Labels": {
                "com.docker.compose.project": PROJECT,
                "com.docker.compose.service": service,
                "com.docker.compose.oneoff": "false",
                "com.docker.compose.container-number": "1",
            },
            "Env": [f"{key}={value}" for key, value in ENVIRONMENT.items()],
        },
        "Mounts": mounts,
        "NetworkSettings": {"Networks": {"standalone_default": {}}},
    }


def mount(name: str, destination: str) -> dict[str, Any]:
    return {
        "Type": "volume", "Name": name, "Destination": destination, "RW": True,
        "Source": f"/var/lib/docker/volumes/{name}/_data",
    }


@pytest.fixture
def deployment(tmp_path: Path):
    volumes = {
        "typedb-data": {"external": True, "name": "retained_typedb-data"},
        "collaboration-journal": {"external": True, "name": "retained_collaboration-journal"},
        "backup-lock": {"name": "standalone_backup-lock"},
    }
    config = {
        "services": {
            service: {"environment": ENVIRONMENT, "image": f"standalone-{service}"}
            for service in ("typedb", "backend", "hocuspocus", "full-backup")
        },
        "volumes": volumes,
        "networks": {"default": {"name": "standalone_default"}},
    }
    config["services"]["full-backup"]["image"] = "standalone-backend"
    state = {
        "config": config,
        "containers": [
            container("typedb", [mount("retained_typedb-data", "/var/lib/typedb/data")]),
            container("backend", [mount("standalone_backup-lock", "/backup-lock")]),
            container("hocuspocus", [mount("retained_collaboration-journal", "/app/data")]),
        ],
        "volumes": {
            volume["name"]: {
                "Name": volume["name"],
                "Mountpoint": f"/var/lib/docker/volumes/{volume['name']}/_data",
                "Labels": {
                    "com.docker.compose.project": "retained" if volume.get("external") else PROJECT,
                    "com.docker.compose.volume": key,
                },
            }
            for key, volume in volumes.items()
        },
    }
    executable = tmp_path / "docker"
    executable.write_text(FAKE_DOCKER)
    executable.chmod(0o700)
    env_file = tmp_path / "production.env"
    env_file.write_text("FULL_BACKUP_RELEASE=release-id\n")
    env_file.chmod(0o600)
    locks = tmp_path / "locks"
    locks.mkdir(mode=0o700)
    environment = {
        **os.environ,
        "PATH": f"{tmp_path}{os.pathsep}{os.environ['PATH']}",
        "DOCKER_FIXTURE": str(tmp_path),
        "FULL_BACKUP_HOST_LOCK_DIR": str(locks),
    }
    for key in ("DOCKER_HOST", "DOCKER_CONTEXT", "FULL_BACKUP_COMPOSE_OVERLAY"):
        environment.pop(key, None)

    def run(operation="backup", *arguments, overlay=None):
        (tmp_path / "state.json").write_text(json.dumps(state))
        if overlay is not None:
            environment["FULL_BACKUP_COMPOSE_OVERLAY"] = str(overlay)
        return subprocess.run(
            [sys.executable, str(RUNNER), PROJECT, str(env_file), operation, *arguments],
            env=environment, capture_output=True, text=True, timeout=15,
        )

    return state, run, tmp_path


def test_backup_accepts_explicit_inherited_volumes(deployment):
    _, run, root = deployment
    result = run()
    assert result.returncode == 0, result.stderr
    assert (root / "started.json").exists()


def test_backup_rejects_another_running_writer_on_an_inherited_volume(deployment):
    state, run, root = deployment
    other = container("old-typedb", [mount("retained_typedb-data", "/data")])
    other["Config"]["Labels"]["com.docker.compose.project"] = "old-deployment"
    state["containers"].append(other)
    result = run()
    assert result.returncode != 0
    assert not (root / "started.json").exists()


@pytest.mark.parametrize("source", [
    "/var/lib/docker/volumes/retained_typedb-data/_data/one-database",
    "/var/lib/docker/volumes",
])
def test_backup_rejects_bind_mount_access_to_the_same_data(deployment, source):
    state, run, root = deployment
    other = container("foreign-writer", [{
        "Type": "bind", "Source": source, "Destination": "/foreign", "RW": True,
    }])
    state["containers"].append(other)
    result = run()
    assert result.returncode != 0
    assert not (root / "started.json").exists()


@pytest.mark.parametrize("fault", ["wrong-volume", "nested-mount", "read-only"])
def test_backup_rejects_wrong_or_shadowed_data_mounts(deployment, fault):
    state, run, root = deployment
    mounts = state["containers"][0]["Mounts"]
    if fault == "wrong-volume":
        mounts[0]["Name"] = "different_typedb-data"
    elif fault == "nested-mount":
        mounts.append(mount("unexpected", "/var/lib/typedb/data/one-database"))
    else:
        mounts[0]["RW"] = False
    result = run()
    assert result.returncode != 0
    assert not (root / "started.json").exists()


def test_restore_does_not_adopt_production_external_volumes(deployment):
    state, run, root = deployment
    state["containers"] = [state["containers"][0]]
    result = run("restore", "--from-drive", "latest")
    assert result.returncode != 0
    assert not (root / "started.json").exists()


def test_backup_uses_the_private_production_overlay(deployment):
    _, run, root = deployment
    overlay = root / "production.yml"
    overlay.write_text("services: {}\n")
    overlay.chmod(0o600)
    result = run(overlay=overlay)
    assert result.returncode == 0, result.stderr
    invocation = json.loads((root / "started.json").read_text())
    assert str(overlay) in invocation


def test_backup_rejects_an_overlay_writable_by_other_users(deployment):
    _, run, root = deployment
    overlay = root / "production.yml"
    overlay.write_text("services: {}\n")
    overlay.chmod(0o666)
    result = run(overlay=overlay)
    assert result.returncode != 0
    assert not (root / "started.json").exists()
