from __future__ import annotations

from typing import Any

from fastapi.testclient import TestClient
from pytest_bdd import given, parsers, scenarios, then, when


scenarios("../features/admin-users-api.feature")


@given("the API user registry is reset to the bootstrap admin")
def reset_users(backend_state: Any) -> None:
    backend_state.users.reset_to_bootstrap_admin()


@given(parsers.parse('an API user "{email}" with password "{password}" and name "{name}" exists'))
def create_user(backend_state: Any, email: str, password: str, name: str) -> None:
    backend_state.users.create_user(email, password, name)


@given(parsers.parse('the API user has logged in with email "{email}" and password "{password}"'))
def login_user(
    api_client: TestClient,
    api_scenario_state: dict[str, object],
    email: str,
    password: str,
) -> None:
    response = api_client.post("/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200
    api_scenario_state["token"] = response.json()["token"]


@when("the admin users API is called with the current API user token")
def call_admin_users(api_client: TestClient, api_scenario_state: dict[str, object]) -> None:
    api_scenario_state["response"] = api_client.get(
        "/admin/users",
        headers={"Authorization": f"Bearer {api_scenario_state['token']}"},
    )


@then(parsers.parse("the admin API response status should be {status:d}"))
def response_status(api_scenario_state: dict[str, object], status: int) -> None:
    assert api_scenario_state["response"].status_code == status
