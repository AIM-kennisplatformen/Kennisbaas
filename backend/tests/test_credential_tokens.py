from __future__ import annotations

import pytest

from app.services.credential_tokens import issue_credential_token
from app.utils.auth import INVITE_TOKEN_TYPE, RESET_TOKEN_TYPE, credential_token_digest


@pytest.mark.asyncio
async def test_password_reset_token_is_single_use(client, backend_state) -> None:
    token = issue_credential_token(
        "member@example.com",
        RESET_TOKEN_TYPE,
        registry=backend_state.users,
    )

    first = await client.post(
        "/auth/reset-password",
        json={"reset_token": token, "new_password": "new-password"},
    )
    replay = await client.post(
        "/auth/reset-password",
        json={"reset_token": token, "new_password": "attacker-password"},
    )

    assert first.status_code == 200
    assert replay.status_code == 409
    assert replay.headers["X-Auth-Error-Code"] == "TOKEN_USED"
    assert backend_state.users.authenticate("member@example.com", "new-password") is not None
    assert backend_state.users.authenticate("member@example.com", "attacker-password") is None


@pytest.mark.asyncio
async def test_account_invite_token_is_single_use(client, backend_state) -> None:
    token = issue_credential_token(
        "member@example.com",
        INVITE_TOKEN_TYPE,
        registry=backend_state.users,
    )

    first = await client.post(
        "/auth/accept-invite",
        json={"invite_token": token, "new_password": "invite-password"},
    )
    replay = await client.post(
        "/auth/accept-invite",
        json={"invite_token": token, "new_password": "replacement-password"},
    )

    assert first.status_code == 200
    assert replay.status_code == 409
    assert replay.headers["X-Auth-Error-Code"] == "TOKEN_USED"
    assert backend_state.users.authenticate("member@example.com", "invite-password") is not None
    assert backend_state.users.authenticate("member@example.com", "replacement-password") is None


def test_credential_issuance_uses_random_jti_and_stores_only_digests(backend_state) -> None:
    first = issue_credential_token(
        "member@example.com",
        RESET_TOKEN_TYPE,
        registry=backend_state.users,
    )
    second = issue_credential_token(
        "member@example.com",
        RESET_TOKEN_TYPE,
        registry=backend_state.users,
    )

    assert first != second
    assert credential_token_digest(first) in backend_state.users.credential_tokens
    assert credential_token_digest(second) in backend_state.users.credential_tokens
    assert first not in backend_state.users.credential_tokens
    assert second not in backend_state.users.credential_tokens

@pytest.mark.asyncio
async def test_all_three_production_issuance_routes_persist_before_delivery(
    client,
    backend_state,
) -> None:
    login = await client.post(
        "/auth/login",
        json={"email": "admin@example.com", "password": "admin-password"},
    )
    headers = {"Authorization": f"Bearer {login.json()['token']}"}

    reset = await client.post(
        "/auth/request-password-reset",
        json={"email": "member@example.com"},
    )
    created = await client.post(
        "/admin/users",
        headers=headers,
        json={"email": "invitee@example.com", "name": "Invitee", "invite": True},
    )
    resent = await client.post(
        f"/admin/users/{created.json()['user_id']}/invite",
        headers=headers,
    )

    assert reset.status_code == 200
    assert created.status_code == 201
    assert resent.status_code == 202
    assert [message["kind"] for message in backend_state.email.messages] == [
        "reset",
        "invite",
        "invite",
    ]
    for message in backend_state.email.messages:
        assert credential_token_digest(message["token"]) in backend_state.users.credential_tokens
