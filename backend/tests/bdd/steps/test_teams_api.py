from __future__ import annotations

from typing import Any

from fastapi.testclient import TestClient
from pytest_bdd import given, parsers, scenarios, then, when


scenarios("../features/teams.feature")
ADMIN_EMAIL = "admin@example.com"
ADMIN_PASSWORD = "admin-password"


def _tokens(state: dict[str, object]) -> dict[str, str]:
    return state.setdefault("tokens", {})  # type: ignore[return-value]


def _teams(state: dict[str, object]) -> dict[str, str]:
    return state.setdefault("teams", {})  # type: ignore[return-value]


def _login(client: TestClient, state: dict[str, object], email: str, password: str) -> str:
    response = client.post("/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200
    token = str(response.json()["token"])
    _tokens(state)[email] = token
    return token


def _token(client: TestClient, state: dict[str, object], email: str) -> str:
    token = _tokens(state).get(email)
    if token:
        return token
    if email == ADMIN_EMAIL:
        return _login(client, state, email, ADMIN_PASSWORD)
    raise AssertionError(f"No token recorded for {email}")


def _headers(client: TestClient, state: dict[str, object], email: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {_token(client, state, email)}"}


def _team_id(state: dict[str, object], name: str) -> str:
    team_id = _teams(state).get(name)
    if not team_id:
        raise AssertionError(f"No team id recorded for {name}")
    return team_id


def _user_id(backend_state: Any, email: str) -> str:
    user = backend_state.users.get_user_by_email(email)
    if user is None:
        raise AssertionError(f"No user exists for {email}")
    return user.user_id


@given("the users registry has been reset to the bootstrap admin")
@given("the users registry is reset to the bootstrap admin")
def reset_registry(backend_state: Any) -> None:
    backend_state.users.reset_to_bootstrap_admin()
    backend_state.team_memberships.teams.clear()
    backend_state.team_memberships.members.clear()
    backend_state.team_memberships.invitations.clear()
    backend_state.email.messages.clear()
    backend_state.settings.allow_test_reset = True


@given(parsers.parse('a registered user "{email}" named "{name}" with password "{password}"'))
def register_user(backend_state: Any, email: str, name: str, password: str) -> None:
    backend_state.users.create_user(email, password, name)


@given(parsers.parse('"{email}" is signed in'))
def user_signed_in(
    api_client: TestClient,
    api_scenario_state: dict[str, object],
    backend_state: Any,
    email: str,
) -> None:
    password = backend_state.users.passwords[email]
    _login(api_client, api_scenario_state, email, password)


@given("the bootstrap admin is signed in")
def admin_signed_in(api_client: TestClient, api_scenario_state: dict[str, object]) -> None:
    _login(api_client, api_scenario_state, ADMIN_EMAIL, ADMIN_PASSWORD)


@when(parsers.parse('"{email}" creates a team named "{name}"'))
def user_creates_team(api_client: TestClient, api_scenario_state: dict[str, object], email: str, name: str) -> None:
    response = api_client.post(
        "/registry/teams",
        headers=_headers(api_client, api_scenario_state, email),
        json={"name": name},
    )
    assert response.status_code == 201
    _teams(api_scenario_state)[name] = response.json()["team_id"]


@when(parsers.parse('the admin creates a team named "{name}"'))
def admin_creates_team(api_client: TestClient, api_scenario_state: dict[str, object], name: str) -> None:
    user_creates_team(api_client, api_scenario_state, ADMIN_EMAIL, name)


@given(parsers.parse('"{email}" owns a team named "{name}"'))
def user_owns_team(api_client: TestClient, api_scenario_state: dict[str, object], email: str, name: str) -> None:
    user_creates_team(api_client, api_scenario_state, email, name)


@then(parsers.parse('the team "{name}" exists in the registry'))
def team_exists(api_client: TestClient, api_scenario_state: dict[str, object], name: str) -> None:
    response = api_client.get(
        "/registry/teams",
        headers=_headers(api_client, api_scenario_state, ADMIN_EMAIL),
    )
    assert response.status_code == 200
    match = next(item for item in response.json() if item["name"] == name)
    _teams(api_scenario_state)[name] = match["team_id"]


@then(parsers.parse('the team "{name}" does not exist in the registry'))
def team_absent(api_client: TestClient, api_scenario_state: dict[str, object], name: str) -> None:
    response = api_client.get(
        "/registry/teams",
        headers=_headers(api_client, api_scenario_state, ADMIN_EMAIL),
    )
    assert response.status_code == 200
    assert all(item["name"] != name for item in response.json())


@when(parsers.parse('the admin renames "{old_name}" to "{new_name}"'))
def admin_renames(
    api_client: TestClient,
    api_scenario_state: dict[str, object],
    old_name: str,
    new_name: str,
) -> None:
    team_id = _team_id(api_scenario_state, old_name)
    response = api_client.patch(
        f"/registry/teams/{team_id}",
        headers=_headers(api_client, api_scenario_state, ADMIN_EMAIL),
        json={"name": new_name},
    )
    assert response.status_code == 200
    del _teams(api_scenario_state)[old_name]
    _teams(api_scenario_state)[new_name] = team_id


@when(parsers.parse('the admin deletes "{name}"'))
def admin_deletes(api_client: TestClient, api_scenario_state: dict[str, object], name: str) -> None:
    response = api_client.delete(
        f"/registry/teams/{_team_id(api_scenario_state, name)}",
        headers=_headers(api_client, api_scenario_state, ADMIN_EMAIL),
    )
    assert response.status_code == 204


@when(parsers.parse('"{email}" deletes "{name}"'))
def owner_deletes(api_client: TestClient, api_scenario_state: dict[str, object], email: str, name: str) -> None:
    response = api_client.delete(
        f"/registry/teams/{_team_id(api_scenario_state, name)}",
        headers=_headers(api_client, api_scenario_state, email),
    )
    assert response.status_code == 204


@given(parsers.parse('"{email}" has been added to "{name}"'))
@when(parsers.parse('the admin adds "{email}" to "{name}"'))
def admin_adds_member(
    api_client: TestClient,
    api_scenario_state: dict[str, object],
    backend_state: Any,
    email: str,
    name: str,
) -> None:
    response = api_client.post(
        f"/registry/teams/{_team_id(api_scenario_state, name)}/members",
        headers=_headers(api_client, api_scenario_state, ADMIN_EMAIL),
        json={"user_id": _user_id(backend_state, email), "is_owner": False},
    )
    assert response.status_code == 201


@when(parsers.parse('"{email}" views the members of "{name}"'))
def view_members(api_client: TestClient, api_scenario_state: dict[str, object], email: str, name: str) -> None:
    response = api_client.get(
        f"/registry/teams/{_team_id(api_scenario_state, name)}/members",
        headers=_headers(api_client, api_scenario_state, email),
    )
    assert response.status_code == 200
    api_scenario_state["membership_response"] = response.json()


@then(parsers.parse('the exact membership API response returned to "{requester}" includes "{email}" as an owner'))
def membership_owner(api_scenario_state: dict[str, object], requester: str, email: str) -> None:
    assert requester
    member = next(item for item in api_scenario_state["membership_response"] if item["email"] == email)
    assert member["is_owner"] is True


@then(parsers.parse('that same membership API response includes "{email}" as a non-owner'))
def membership_non_owner(api_scenario_state: dict[str, object], email: str) -> None:
    member = next(item for item in api_scenario_state["membership_response"] if item["email"] == email)
    assert member["is_owner"] is False


@when(parsers.parse('"{inviter}" invites "{invitee}" to "{name}"'))
def invite_user(
    api_client: TestClient,
    api_scenario_state: dict[str, object],
    backend_state: Any,
    inviter: str,
    invitee: str,
    name: str,
) -> None:
    response = api_client.post(
        f"/registry/teams/{_team_id(api_scenario_state, name)}/invitations",
        headers=_headers(api_client, api_scenario_state, inviter),
        json={"email": invitee},
    )
    api_scenario_state["last_status"] = response.status_code
    if response.status_code == 201:
        api_scenario_state["invitation_id"] = response.json()["invitation_id"]
        message = backend_state.email.messages[-1]
        api_scenario_state["invite_token"] = message["token"]
        api_scenario_state["decline_token"] = message["decline_token"]


@given(parsers.parse('"{inviter}" has invited "{invitee}" to "{name}"'))
def has_invited(
    api_client: TestClient,
    api_scenario_state: dict[str, object],
    backend_state: Any,
    inviter: str,
    invitee: str,
    name: str,
) -> None:
    invite_user(api_client, api_scenario_state, backend_state, inviter, invitee, name)
    assert api_scenario_state["last_status"] == 201


@when(parsers.parse('"{inviter}" attempts to invite "{invitee}" to "{name}"'))
def attempt_invite(
    api_client: TestClient,
    api_scenario_state: dict[str, object],
    backend_state: Any,
    inviter: str,
    invitee: str,
    name: str,
) -> None:
    invite_user(api_client, api_scenario_state, backend_state, inviter, invitee, name)


@then("the action is not permitted")
def action_not_permitted(api_scenario_state: dict[str, object]) -> None:
    assert api_scenario_state["last_status"] == 403


@then(parsers.parse('a pending invitation to "{name}" exists for "{email}"'))
def pending_invitation(
    api_client: TestClient,
    api_scenario_state: dict[str, object],
    name: str,
    email: str,
) -> None:
    response = api_client.get(
        f"/registry/teams/{_team_id(api_scenario_state, name)}/invitations",
        headers=_headers(api_client, api_scenario_state, ADMIN_EMAIL),
    )
    assert response.status_code == 200
    assert any(item["email"] == email and item["status"] == "pending" for item in response.json())


@then(parsers.parse('"{email}" is a member of "{name}"'))
def is_member(
    api_client: TestClient,
    api_scenario_state: dict[str, object],
    backend_state: Any,
    email: str,
    name: str,
) -> None:
    view_members(api_client, api_scenario_state, ADMIN_EMAIL, name)
    user_id = _user_id(backend_state, email)
    assert any(item["user_id"] == user_id for item in api_scenario_state["membership_response"])


@then(parsers.parse('"{email}" is not a member of "{name}"'))
def is_not_member(
    api_client: TestClient,
    api_scenario_state: dict[str, object],
    backend_state: Any,
    email: str,
    name: str,
) -> None:
    view_members(api_client, api_scenario_state, ADMIN_EMAIL, name)
    user = backend_state.users.get_user_by_email(email)
    assert user is None or all(
        item["user_id"] != user.user_id for item in api_scenario_state["membership_response"]
    )


@then(parsers.parse('"{email}" is an owner of "{name}"'))
def is_owner(
    api_client: TestClient,
    api_scenario_state: dict[str, object],
    backend_state: Any,
    email: str,
    name: str,
) -> None:
    view_members(api_client, api_scenario_state, ADMIN_EMAIL, name)
    user_id = _user_id(backend_state, email)
    assert any(
        item["user_id"] == user_id and item["is_owner"]
        for item in api_scenario_state["membership_response"]
    )


@then(parsers.parse('no account exists for "{email}"'))
def no_account(backend_state: Any, email: str) -> None:
    assert backend_state.users.get_user_by_email(email) is None


@then(parsers.parse('an account exists for "{email}"'))
def account_exists(backend_state: Any, email: str) -> None:
    assert backend_state.users.get_user_by_email(email) is not None


@when(parsers.parse('"{email}" accepts the invitation with password "{password}"'))
def accept_invitation(
    api_client: TestClient,
    api_scenario_state: dict[str, object],
    email: str,
    password: str,
) -> None:
    assert email
    response = api_client.post(
        "/registry/teams/invitations/accept",
        json={"token": api_scenario_state["invite_token"], "new_password": password},
    )
    api_scenario_state["last_accept_status"] = response.status_code


@when(parsers.parse('"{email}" declines the invitation'))
def decline_invitation(api_client: TestClient, api_scenario_state: dict[str, object], email: str) -> None:
    assert email
    response = api_client.post(
        "/registry/teams/invitations/decline",
        json={"token": api_scenario_state["decline_token"]},
    )
    assert response.status_code == 200


@when(parsers.parse('"{email}" revokes the invitation for "{invitee}" to "{name}"'))
def revoke_invitation(
    api_client: TestClient,
    api_scenario_state: dict[str, object],
    email: str,
    invitee: str,
    name: str,
) -> None:
    assert invitee and name
    response = api_client.post(
        f"/registry/teams/invitations/{api_scenario_state['invitation_id']}/revoke",
        headers=_headers(api_client, api_scenario_state, email),
    )
    assert response.status_code == 200


@when("the invitation expires")
def expire_invitation(api_client: TestClient, api_scenario_state: dict[str, object]) -> None:
    response = api_client.post(
        f"/registry/teams/invitations/{api_scenario_state['invitation_id']}/test-expire"
    )
    assert response.status_code == 200


@then("the invitation can no longer be accepted")
def invitation_not_actionable(api_client: TestClient, api_scenario_state: dict[str, object]) -> None:
    response = api_client.post(
        "/registry/teams/invitations/accept",
        json={"token": api_scenario_state["invite_token"], "new_password": "unused-password"},
    )
    assert response.status_code in {404, 409}


@then(parsers.parse('"{email}" can log in with password "{password}"'))
def can_login(api_client: TestClient, email: str, password: str) -> None:
    assert api_client.post("/auth/login", json={"email": email, "password": password}).status_code == 200


@when(parsers.parse('"{actor}" makes "{target}" an owner of "{name}"'))
def make_owner(
    api_client: TestClient,
    api_scenario_state: dict[str, object],
    backend_state: Any,
    actor: str,
    target: str,
    name: str,
) -> None:
    response = api_client.post(
        f"/registry/teams/{_team_id(api_scenario_state, name)}/owners",
        headers=_headers(api_client, api_scenario_state, actor),
        json={"user_id": _user_id(backend_state, target), "is_owner": True},
    )
    assert response.status_code == 200


@when(parsers.parse('the admin makes "{target}" an owner of "{name}"'))
def admin_make_owner(api_client: TestClient, api_scenario_state: dict[str, object], backend_state: Any, target: str, name: str) -> None:
    make_owner(api_client, api_scenario_state, backend_state, ADMIN_EMAIL, target, name)


@when(parsers.parse('the admin makes "{target}" a non-owner of "{name}"'))
def admin_make_non_owner(api_client: TestClient, api_scenario_state: dict[str, object], backend_state: Any, target: str, name: str) -> None:
    response = api_client.post(
        f"/registry/teams/{_team_id(api_scenario_state, name)}/owners",
        headers=_headers(api_client, api_scenario_state, ADMIN_EMAIL),
        json={"user_id": _user_id(backend_state, target), "is_owner": False},
    )
    assert response.status_code == 200


@when(parsers.parse('the admin removes "{email}" from "{name}"'))
def admin_removes(api_client: TestClient, api_scenario_state: dict[str, object], backend_state: Any, email: str, name: str) -> None:
    response = api_client.delete(
        f"/registry/teams/{_team_id(api_scenario_state, name)}/members/{_user_id(backend_state, email)}",
        headers=_headers(api_client, api_scenario_state, ADMIN_EMAIL),
    )
    assert response.status_code == 204


@then(parsers.parse('"{name}" has no owners'))
def no_owners(api_client: TestClient, api_scenario_state: dict[str, object], name: str) -> None:
    view_members(api_client, api_scenario_state, ADMIN_EMAIL, name)
    assert not any(item["is_owner"] for item in api_scenario_state["membership_response"])
