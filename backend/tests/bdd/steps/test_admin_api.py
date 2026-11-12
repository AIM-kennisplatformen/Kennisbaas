from __future__ import annotations

from typing import Any

from fastapi.testclient import TestClient
from pytest_bdd import given, parsers, scenarios, then, when


scenarios("../features/admin-users-api.feature", "../features/admin-online-api.feature")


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


# ── Who is online ────────────────────────────────────────────────────────────


@given(
    parsers.parse(
        '"{name}" has had the knowledgebase "{kb_slug}" open since "{since}" and last edited it at "{edited}"'
    )
)
def editor_online(backend_state: Any, name: str, kb_slug: str, since: str, edited: str) -> None:
    backend_state.presence.rooms = [
        {
            "kbSlug": kb_slug,
            "documentName": f"kb-{kb_slug}",
            "lastChangeAt": edited,
            "editors": [{"name": name, "connectedAt": since, "lastChangeAt": edited}],
        }
    ]


@given("nobody has a knowledgebase open")
def nobody_online(backend_state: Any) -> None:
    backend_state.presence.rooms = []


@given("the collaboration server does not answer")
def presence_unavailable(backend_state: Any) -> None:
    backend_state.presence.available = False


@when("the admin asks who is online")
def ask_online(api_client: TestClient, api_scenario_state: dict[str, object]) -> None:
    api_scenario_state["response"] = api_client.get(
        "/admin/online",
        headers={"Authorization": f"Bearer {api_scenario_state['token']}"},
    )


@then(
    parsers.parse(
        'the online overview lists "{name}" in the knowledgebase "{kb_name}" since "{since}" with a last edit at "{edited}"'
    )
)
def online_lists(api_scenario_state: dict[str, object], name: str, kb_name: str, since: str, edited: str) -> None:
    body = api_scenario_state["response"].json()
    assert [
        (kb["name"], [(e["name"], e["connected_at"], e["last_change_at"]) for e in kb["editors"]])
        for kb in body["knowledgebases"]
    ] == [(kb_name, [(name, since, edited)])]


@then("the online overview lists no knowledgebases")
def online_empty(api_scenario_state: dict[str, object]) -> None:
    assert api_scenario_state["response"].json()["knowledgebases"] == []
