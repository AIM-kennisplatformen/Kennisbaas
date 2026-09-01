from __future__ import annotations

from typing import Any

from fastapi.testclient import TestClient
from pytest_bdd import given, parsers, scenarios, then, when

from app.services.credential_tokens import issue_credential_token
from app.utils.auth import RESET_TOKEN_TYPE
from app.utils.passwords import hash_password


scenarios("../features/user-authentication-api.feature")


@given("the API user registry is reset to the bootstrap admin")
def reset_users(backend_state: Any) -> None:
    backend_state.users.reset_to_bootstrap_admin()


@given(parsers.parse('an API user "{email}" with password "{password}" and name "{name}" exists'))
def create_user(backend_state: Any, email: str, password: str, name: str) -> None:
    backend_state.users.create_user(email, password, name)
    backend_state.users.password_hashes[email] = hash_password(password)


@then(parsers.parse('the registry credential for "{email}" is a salted hash and not the plaintext password "{password}"'))
def credential_is_hashed(backend_state: Any, email: str, password: str) -> None:
    stored = backend_state.users.peek_password_hash(email)
    assert stored is not None
    assert stored != password
    assert stored.startswith("$2")


@when(parsers.parse('the backend password-reset API redeems a test-only token for "{email}" with new password "{password}"'))
def redeem_test_reset(
    api_client: TestClient,
    api_scenario_state: dict[str, object],
    backend_state: Any,
    email: str,
    password: str,
) -> None:
    token = issue_credential_token(email, RESET_TOKEN_TYPE, registry=backend_state.users)
    response = api_client.post(
        "/auth/reset-password",
        json={"reset_token": token, "new_password": password},
    )
    assert response.status_code == 200
    api_scenario_state["new_password"] = password


@then(parsers.parse('API login with email "{email}" and password "{password}" should be rejected'))
def login_rejected(api_client: TestClient, email: str, password: str) -> None:
    response = api_client.post("/auth/login", json={"email": email, "password": password})
    assert response.status_code == 401
    assert response.headers["X-Auth-Error-Code"] == "INVALID_CREDENTIALS"


@then(parsers.parse('API login with email "{email}" and password "{password}" should succeed'))
def login_succeeds(api_client: TestClient, email: str, password: str) -> None:
    assert api_client.post("/auth/login", json={"email": email, "password": password}).status_code == 200
