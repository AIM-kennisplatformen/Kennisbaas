from __future__ import annotations

from contextlib import closing
from typing import Any

import pytest
from fastapi.testclient import TestClient
from type_bridge_core import VersionError

from app import main
from app.services.schema_provisioning import SchemaProvisioningError
from app.utils.auth import create_user_access_token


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
