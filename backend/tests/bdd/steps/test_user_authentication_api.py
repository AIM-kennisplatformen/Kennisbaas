from __future__ import annotations

from typing import Any

import bcrypt
from fastapi.testclient import TestClient
from pytest_bdd import given, parsers, scenarios, then, when

from app.services.credential_tokens import issue_credential_token
from app.utils.auth import RESET_TOKEN_TYPE


scenarios("../features/user-authentication-api.feature")


@given("the API user registry is reset to the bootstrap admin")
def reset_users(
    real_backend_state: Any,
    real_api_client: TestClient,
    api_scenario_state: dict[str, object],
) -> None:
    assert real_backend_state.settings.allow_test_reset
    real_backend_state.users.reset_to_bootstrap_admin()
    assert real_backend_state.users.count_users() == 1
    response = real_api_client.post(
        "/auth/login",
        json={
            "email": real_backend_state.admin_email,
            "password": real_backend_state.admin_password,
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["is_admin"] is True
    api_scenario_state["admin_token"] = response.json()["token"]


@given(parsers.parse('an API user "{email}" with password "{password}" and name "{name}" exists'))
def create_user(
    real_api_client: TestClient,
    api_scenario_state: dict[str, object],
    email: str,
    password: str,
    name: str,
) -> None:
    response = real_api_client.post(
        "/admin/users",
        headers={"Authorization": f"Bearer {api_scenario_state['admin_token']}"},
        json={"email": email, "password": password, "name": name},
    )
    assert response.status_code == 201, response.text
    assert response.json()["email"] == email
    assert response.json()["name"] == name
    assert response.json()["is_admin"] is False


@then(parsers.parse('the registry credential for "{email}" is a salted hash and not the plaintext password "{password}"'))
def credential_is_hashed(real_backend_state: Any, email: str, password: str) -> None:
    stored = real_backend_state.users.peek_password_hash(email)
    assert stored is not None
    assert stored != password
    assert stored.startswith("$2")
    assert bcrypt.checkpw(password.encode("utf-8"), stored.encode("utf-8"))
    assert not bcrypt.checkpw(f"{password}-wrong".encode("utf-8"), stored.encode("utf-8"))


@then(parsers.parse('the registry credentials for "{email}" and "{other_email}" have different salted hashes'))
def credentials_have_distinct_salts(real_backend_state: Any, email: str, other_email: str) -> None:
    stored = real_backend_state.users.peek_password_hash(email)
    other_stored = real_backend_state.users.peek_password_hash(other_email)
    assert stored is not None
    assert other_stored is not None
    assert stored != other_stored


@when(parsers.parse('the backend password-reset API redeems a test-only token for "{email}" with new password "{password}"'))
def redeem_test_reset(
    real_api_client: TestClient,
    real_backend_state: Any,
    email: str,
    password: str,
) -> None:
    token = issue_credential_token(email, RESET_TOKEN_TYPE, registry=real_backend_state.users)
    response = real_api_client.post(
        "/auth/reset-password",
        json={"reset_token": token, "new_password": password},
    )
    assert response.status_code == 200, response.text
    assert response.json() == {"reset": True}


@then(parsers.parse('API login with email "{email}" and password "{password}" should be rejected'))
def login_rejected(real_api_client: TestClient, email: str, password: str) -> None:
    response = real_api_client.post("/auth/login", json={"email": email, "password": password})
    assert response.status_code == 401
    assert response.headers["X-Auth-Error-Code"] == "INVALID_CREDENTIALS"


@then(parsers.parse('API login with email "{email}" and password "{password}" should succeed'))
def login_succeeds(real_api_client: TestClient, email: str, password: str) -> None:
    response = real_api_client.post("/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200, response.text
    assert response.json()["email"] == email
    assert response.json()["token"]
