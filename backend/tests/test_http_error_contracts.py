from __future__ import annotations

import subprocess
from contextlib import closing
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from type_bridge_core import VersionError

from app import main
from app.services import schema_provisioning
from app.services.schema_provisioning import SchemaProvisioningError
from app.utils.auth import create_user_access_token


@pytest.fixture
def migration_workspace(
    backend_state: Any,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> Path:
    manifest = schema_provisioning.WORKSPACE_ROOT / "typebridge-registry.yaml"
    (tmp_path / manifest.name).write_text(manifest.read_text())
    monkeypatch.setattr(schema_provisioning, "WORKSPACE_ROOT", tmp_path)
    monkeypatch.setattr(schema_provisioning, "get_settings", lambda: backend_state.settings)
    monkeypatch.setattr(schema_provisioning, "_applied", set())
    return tmp_path


@pytest.mark.parametrize(
    ("failure", "expected_status", "expected_content_type"),
    [
        (VersionError("internal-database-host is unreachable"), 503, "application/json"),
        (SchemaProvisioningError("internal-database-host migration failed"), 503, "application/json"),
        (RuntimeError("internal-database-host programming error"), 500, "text/plain"),
    ],
    ids=["connection-probe", "schema-provisioning", "unexpected-error"],
)
def test_authenticated_errors_preserve_cors_and_hide_storage_details(
    backend_state: Any,
    monkeypatch: pytest.MonkeyPatch,
    failure: Exception,
    expected_status: int,
    expected_content_type: str,
) -> None:
    origin = next(
        (value for value in main.allow_origins if value != "*"),
        "https://allowed.example.test",
    )
    token = create_user_access_token(
        user_id="member", email="member@example.com", name="Member", is_admin=False,
    )

    def unavailable(_user_id: str) -> None:
        raise failure

    monkeypatch.setattr(backend_state.users, "get_user_by_id", unavailable)
    with closing(TestClient(main.app, raise_server_exceptions=False)) as client:
        response = client.get(
            "/registry/knowledgebases/my-access",
            headers={"Origin": origin, "Authorization": f"Bearer {token}"},
        )

    assert response.status_code == expected_status
    assert response.headers["access-control-allow-origin"] == origin
    assert response.headers["access-control-allow-credentials"] == "true"
    assert response.headers["content-type"].startswith(expected_content_type)
    assert "x-auth-error-code" not in response.headers
    assert "internal-database-host" not in response.text


def test_schema_provisioning_timeout_returns_sanitized_503(
    backend_state: Any,
    migration_workspace: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    origin = next(
        (value for value in main.allow_origins if value != "*"),
        "https://allowed.example.test",
    )
    token = create_user_access_token(
        user_id="member", email="member@example.com", name="Member", is_admin=False,
    )
    manifests: list[Path] = []

    def timed_out(command: list[str], **kwargs: Any) -> subprocess.CompletedProcess[str]:
        manifest = Path(command[2])
        assert manifest.parent == migration_workspace
        assert manifest.is_file()
        manifests.append(manifest)
        raise subprocess.TimeoutExpired(
            command,
            kwargs["timeout"],
            output="internal-database-host private stdout",
            stderr="private-migration-password private stderr",
        )

    def unavailable(_user_id: str) -> None:
        schema_provisioning.apply_schema("registry", "private-registry-database")

    monkeypatch.setattr(schema_provisioning.subprocess, "run", timed_out)
    monkeypatch.setattr(backend_state.users, "get_user_by_id", unavailable)
    with closing(TestClient(main.app, raise_server_exceptions=False)) as client:
        response = client.get(
            "/registry/knowledgebases/my-access",
            headers={"Origin": origin, "Authorization": f"Bearer {token}"},
        )

    assert response.status_code == 503
    assert response.headers["content-type"].startswith("application/json")
    assert response.json() == {"detail": "Database services are temporarily unavailable."}
    assert response.headers["access-control-allow-origin"] == origin
    assert response.headers["access-control-allow-credentials"] == "true"
    assert "x-auth-error-code" not in response.headers
    assert "internal-database-host" not in response.text
    assert "private-migration-password" not in response.text
    assert "private-registry-database" not in response.text
    assert len(manifests) == 1
    assert not manifests[0].exists()


def test_schema_provisioning_timeout_does_not_memoize_and_retry_success_is_cached(
    migration_workspace: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    manifests: list[Path] = []
    timeout = subprocess.TimeoutExpired(
        ["type-bridge", "migration", "apply"],
        120,
        output="private stdout",
        stderr="private stderr",
    )

    def timeout_then_succeed(
        command: list[str], **_kwargs: Any,
    ) -> subprocess.CompletedProcess[str]:
        manifest = Path(command[2])
        assert manifest.parent == migration_workspace
        assert manifest.is_file()
        manifests.append(manifest)
        if len(manifests) == 1:
            raise timeout
        return subprocess.CompletedProcess(command, 0, stdout="", stderr="")

    monkeypatch.setattr(schema_provisioning.subprocess, "run", timeout_then_succeed)

    with pytest.raises(SchemaProvisioningError, match="timed out") as failure:
        schema_provisioning.apply_schema("registry", "retry-registry")

    assert failure.value.__cause__ is timeout
    assert "private stdout" not in str(failure.value)
    assert "private stderr" not in str(failure.value)
    assert len(manifests) == 1
    assert not manifests[0].exists()

    schema_provisioning.apply_schema("registry", "retry-registry")

    assert len(manifests) == 2
    assert not manifests[1].exists()

    schema_provisioning.apply_schema("registry", "retry-registry")

    assert len(manifests) == 2
    assert list(migration_workspace.glob(".runtime-*.yaml")) == []
