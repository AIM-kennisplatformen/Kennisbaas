from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any
import urllib.request

import pytest
from httpx import AsyncClient
from jose import jwt


from app.routers import auth as auth_router
from app.services import example_data
from app.utils.auth import (
    ALGORITHM,
    create_kb_access_token,
    create_user_access_token,
)


def _authorization(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _user_token(state: Any, user_id: str) -> str:
    user = state.users.users[user_id]
    return create_user_access_token(
        user_id=user.user_id,
        email=user.email,
        name=user.name,
        is_admin=user.is_admin,
    )


def _kb_token(
    state: Any,
    *,
    user_id: str = "member",
    kb_slug: str = "music",
    team_id: str | None = "team-a",
    is_admin_context: bool = False,
) -> str:
    user = state.users.users[user_id]
    return create_kb_access_token(
        user_id=user.user_id,
        email=user.email,
        name=user.name,
        is_admin=user.is_admin,
        kb_slug=kb_slug,
        schema_name="music",
        team_id=team_id,
        is_admin_context=is_admin_context,
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("headers", "expected_code"),
    [
        ({}, "MISSING_TOKEN"),
        (_authorization("not-a-jwt"), "INVALID_TOKEN"),
    ],
)
async def test_auth_me_rejects_missing_and_malformed_tokens(
    client: AsyncClient,
    headers: dict[str, str],
    expected_code: str,
) -> None:
    response = await client.get("/auth/me", headers=headers)

    assert response.status_code == 401
    assert response.headers["x-auth-error-code"] == expected_code


@pytest.mark.asyncio
async def test_auth_me_rejects_expired_account_token(
    client: AsyncClient, backend_state: Any
) -> None:
    now = datetime.now(timezone.utc)
    token = jwt.encode(
        {
            "sub": "member",
            "email": "member@example.com",
            "name": "Member",
            "is_admin": False,
            "token_type": "user",
            "iat": int((now - timedelta(hours=2)).timestamp()),
            "exp": int((now - timedelta(hours=1)).timestamp()),
        },
        backend_state.settings.jwt_secret,
        algorithm=ALGORITHM,
    )

    response = await client.get("/auth/me", headers=_authorization(token))

    assert response.status_code == 401
    assert response.headers["x-auth-error-code"] == "TOKEN_EXPIRED"


@pytest.mark.asyncio
@pytest.mark.parametrize("token_kind", ["kb", "legacy-without-type"])
async def test_auth_me_accepts_only_explicit_user_tokens(
    client: AsyncClient, backend_state: Any, token_kind: str
) -> None:
    if token_kind == "kb":
        token = _kb_token(backend_state)
    else:
        now = datetime.now(timezone.utc)
        token = jwt.encode(
            {
                "sub": "member",
                "email": "member@example.com",
                "name": "Member",
                "iat": int(now.timestamp()),
                "exp": int((now + timedelta(hours=1)).timestamp()),
            },
            backend_state.settings.jwt_secret,
            algorithm=ALGORITHM,
        )

    response = await client.get("/auth/me", headers=_authorization(token))

    assert response.status_code == 401
    assert response.headers["x-auth-error-code"] == "INVALID_TOKEN"


@pytest.mark.asyncio
async def test_auth_me_returns_current_account_for_valid_user_token(
    client: AsyncClient, backend_state: Any
) -> None:
    response = await client.get(
        "/auth/me", headers=_authorization(_user_token(backend_state, "member"))
    )

    assert response.status_code == 200
    assert response.json() == {
        "user_id": "member",
        "email": "member@example.com",
        "name": "Member",
        "is_admin": False,
    }


@pytest.mark.asyncio
async def test_dev_users_reconciles_example_workspace_when_registry_has_other_users(
    client: AsyncClient,
    backend_state: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    backend_state.settings.allow_dev_login = True
    backend_state.settings.seed_example_data = True
    backend_state.users.create_user("existing@example.com", "existing-password", "Existing user")
    existing_team = backend_state.team_memberships.create_team("Existing workspace", "member")
    existing_kb = backend_state.knowledgebases.create_kb("Existing archive", "music")
    monkeypatch.setattr(example_data, "get_settings", lambda: backend_state.settings)
    monkeypatch.setattr(example_data, "user_registry_service", backend_state.users)
    monkeypatch.setattr(example_data, "team_membership_service", backend_state.team_memberships)
    monkeypatch.setattr(example_data, "knowledgebase_service", backend_state.knowledgebases)
    monkeypatch.setattr(example_data, "_seed_ready", False)
    monkeypatch.setattr(example_data, "EXAMPLE_USERS", (
        example_data.ExampleUser("alice@example.com", "Alice Bakker"),
    ))
    monkeypatch.setattr(example_data, "EXAMPLE_TEAMS", (
        example_data.ExampleTeam("Music Curators", owners=("alice@example.com",)),
    ))
    monkeypatch.setattr(example_data, "EXAMPLE_KNOWLEDGEBASES", (
        example_data.ExampleKnowledgebase("Jazz Archive", "music"),
    ))
    monkeypatch.setattr(example_data, "EXAMPLE_INVITATIONS", ())

    response = await client.get("/auth/dev-users?reconcile=true")

    assert response.status_code == 200
    alice = backend_state.users.get_user_by_email("alice@example.com")
    assert alice is not None
    team = next(team for team in backend_state.team_memberships.list_teams() if team.name == "Music Curators")
    assert backend_state.team_memberships.members[team.team_id] == {alice.user_id: True}
    assert backend_state.knowledgebases.get_kb_by_slug("jazz-archive") is not None
    assert backend_state.team_memberships.teams[existing_team.team_id] == existing_team
    assert backend_state.knowledgebases.get_kb(existing_kb.kb_id) == existing_kb
    assert backend_state.users.authenticate("existing@example.com", "existing-password") is not None
    assert {user["email"] for user in response.json()} == {
        "admin@example.com",
        "member@example.com",
        "outsider@example.com",
        "existing@example.com",
        "alice@example.com",
    }


@pytest.mark.asyncio
async def test_kb_login_uses_the_only_eligible_team(
    client: AsyncClient, backend_state: Any
) -> None:
    response = await client.post(
        "/auth/kb-login",
        headers=_authorization(_user_token(backend_state, "member")),
        json={"kb_slug": "music"},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["kb_slug"] == "music"
    assert body["team_id"] == "team-a"
    assert body["is_admin_context"] is False


@pytest.mark.asyncio
async def test_kb_login_rejects_user_without_an_assigned_team(
    client: AsyncClient, backend_state: Any
) -> None:
    response = await client.post(
        "/auth/kb-login",
        headers=_authorization(_user_token(backend_state, "outsider")),
        json={"kb_slug": "music"},
    )

    assert response.status_code == 403
    assert response.headers["x-auth-error-code"] == "KB_ACCESS_DENIED"


@pytest.mark.asyncio
async def test_kb_login_rejects_an_ineligible_requested_team(
    client: AsyncClient, backend_state: Any
) -> None:
    response = await client.post(
        "/auth/kb-login",
        headers=_authorization(_user_token(backend_state, "member")),
        json={"kb_slug": "music", "team_id": "team-b"},
    )

    assert response.status_code == 403
    assert response.headers["x-auth-error-code"] == "KB_TEAM_NOT_ELIGIBLE"


@pytest.mark.asyncio
async def test_kb_login_requires_a_choice_when_multiple_teams_are_eligible(
    client: AsyncClient, backend_state: Any
) -> None:
    backend_state.knowledgebases.eligible[("member", "kb-music")] = {
        "team-a",
        "team-b",
    }

    response = await client.post(
        "/auth/kb-login",
        headers=_authorization(_user_token(backend_state, "member")),
        json={"kb_slug": "music"},
    )

    assert response.status_code == 400
    assert response.headers["x-auth-error-code"] == "KB_TEAM_REQUIRED"


@pytest.mark.asyncio
async def test_kb_login_allows_admin_context_without_a_team(
    client: AsyncClient, backend_state: Any
) -> None:
    response = await client.post(
        "/auth/kb-login",
        headers=_authorization(_user_token(backend_state, "admin")),
        json={"kb_slug": "music", "admin_context": True},
    )

    assert response.status_code == 200
    assert response.json()["team_id"] is None
    assert response.json()["is_admin_context"] is True


@pytest.mark.asyncio
async def test_verify_accepts_a_matching_kb_room_and_returns_canonical_identity(
    client: AsyncClient, backend_state: Any
) -> None:
    response = await client.post(
        "/auth/verify",
        json={"token": _kb_token(backend_state), "document_name": "kb-music"},
    )

    assert response.status_code == 200
    assert response.json() == {
        "user_id": "member",
        "kb_id": "kb-music",
        "username": "Member",
        "schema_name": "music",
        "kb_slug": "music",
        "team_id": "team-a",
        "is_admin_context": False,
    }
    assert "team_slug" not in response.json()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("document_name", "expected_code"),
    [
        ("kb-other", "KB_DOCUMENT_MISMATCH"),
        ("team-music", "LEGACY_ROOM_UNSUPPORTED"),
        ("music", "LEGACY_ROOM_UNSUPPORTED"),
    ],
)
async def test_verify_rejects_mismatched_and_legacy_room_names(
    client: AsyncClient,
    backend_state: Any,
    document_name: str,
    expected_code: str,
) -> None:
    response = await client.post(
        "/auth/verify",
        json={"token": _kb_token(backend_state), "document_name": document_name},
    )

    assert response.status_code == 401
    assert response.headers["x-auth-error-code"] == expected_code


@pytest.mark.asyncio
async def test_verify_rejects_a_revoked_team_assignment(
    client: AsyncClient, backend_state: Any
) -> None:
    backend_state.knowledgebases.eligible[("member", "kb-music")] = set()

    response = await client.post(
        "/auth/verify",
        json={"token": _kb_token(backend_state), "document_name": "kb-music"},
    )

    assert response.status_code == 401
    assert response.headers["x-auth-error-code"] == "KB_ACCESS_DENIED"


@pytest.mark.asyncio
async def test_verify_rejects_a_deleted_user(
    client: AsyncClient, backend_state: Any
) -> None:
    token = _kb_token(backend_state)
    del backend_state.users.users["member"]

    response = await client.post(
        "/auth/verify",
        json={"token": token, "document_name": "kb-music"},
    )

    assert response.status_code == 401
    assert response.headers["x-auth-error-code"] == "USER_NOT_FOUND"


@pytest.mark.asyncio
async def test_verify_rejects_a_deleted_knowledgebase(
    client: AsyncClient, backend_state: Any
) -> None:
    del backend_state.knowledgebases.knowledgebases["kb-music"]

    response = await client.post(
        "/auth/verify",
        json={"token": _kb_token(backend_state), "document_name": "kb-music"},
    )

    assert response.status_code == 401
    assert response.headers["x-auth-error-code"] == "KB_NOT_FOUND"


@pytest.mark.asyncio
async def test_verify_rejects_an_account_token(
    client: AsyncClient, backend_state: Any
) -> None:
    response = await client.post(
        "/auth/verify",
        json={
            "token": _user_token(backend_state, "member"),
            "document_name": "kb-music",
        },
    )

    assert response.status_code == 401
    assert response.headers["x-auth-error-code"] == "INVALID_TOKEN"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("path", "method"),
    [
        ("/auth/test-reset", "post"),
        ("/auth/test-inspect-credential?email=admin@example.com", "get"),
    ],
)
async def test_guarded_test_endpoints_are_hidden_from_authenticated_admin_when_disabled(
    client: AsyncClient, backend_state: Any, path: str, method: str
) -> None:
    response = await client.request(
        method,
        path,
        headers=_authorization(_user_token(backend_state, "admin")),
    )

    assert response.status_code == 404


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("path", "method"),
    [
        ("/auth/test-reset", "post"),
        ("/auth/test-inspect-credential?email=admin@example.com", "get"),
    ],
)
async def test_guarded_test_endpoints_require_authentication_when_enabled(
    client: AsyncClient, backend_state: Any, path: str, method: str
) -> None:
    backend_state.settings.allow_test_reset = True

    response = await client.request(method, path)

    assert response.status_code == 401


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("path", "method"),
    [
        ("/auth/test-reset", "post"),
        ("/auth/test-inspect-credential?email=member@example.com", "get"),
    ],
)
async def test_guarded_test_endpoints_reject_non_admin_accounts(
    client: AsyncClient, backend_state: Any, path: str, method: str
) -> None:
    backend_state.settings.allow_test_reset = True

    response = await client.request(
        method,
        path,
        headers=_authorization(_user_token(backend_state, "member")),
    )

    assert response.status_code == 403
    assert response.headers["x-auth-error-code"] == "ADMIN_REQUIRED"


class _ControlResponse:
    def __init__(self, payload: bytes) -> None:
        self.payload = payload

    def __enter__(self) -> _ControlResponse:
        return self

    def __exit__(self, *_: object) -> None:
        return None

    def read(self) -> bytes:
        return self.payload


@pytest.mark.asyncio
async def test_guarded_test_reset_succeeds_for_admin_when_enabled(
    client: AsyncClient, backend_state: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    backend_state.settings.allow_test_reset = True
    old_member_token = _user_token(backend_state, "member")
    backend_state.users.store_credential_token("old-token", "member@example.com", "reset", 9999999999)
    registry_name = backend_state.settings.registry_database_name
    removed_name = backend_state.typedb.config.database_name("old-workspace")
    retained_name = "unrelated_database"
    for name in (registry_name, removed_name, retained_name):
        backend_state.typedb.ensure_named_database(name)
        backend_state.typedb.graph_payloads[name] = {"concepts": [{"concept_uuid": name}], "arrows": []}
    monkeypatch.setattr(urllib.request, "urlopen", lambda request, *_args, **_kwargs: _ControlResponse(request.data or b'{}'))

    response = await client.post(
        "/auth/test-reset",
        headers=_authorization(_user_token(backend_state, "admin")),
    )

    assert response.status_code == 200
    assert response.json() == {"reset": True}
    assert backend_state.users.reset_count == 1
    assert backend_state.team_memberships.mark_stale_count == 1
    assert backend_state.knowledgebases.mark_stale_count == 1
    assert set(backend_state.users.users) == {"admin"}
    assert backend_state.users.passwords == {"admin@example.com": "admin-password"}
    assert backend_state.users.password_hashes == {"admin@example.com": "hashed:admin-password"}
    assert backend_state.users.credential_tokens == {}
    assert backend_state.typedb.databases == {registry_name, retained_name}
    assert backend_state.typedb.graph_payloads == {
        name: {"concepts": [{"concept_uuid": name}], "arrows": []}
        for name in (registry_name, retained_name)
    }
    old_login = await client.post("/auth/login", json={"email": "member@example.com", "password": "member-password"})
    old_session = await client.get("/auth/me", headers=_authorization(old_member_token))
    assert old_login.status_code == 401
    assert old_session.status_code == 401


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "control_error",
    [
        urllib.error.HTTPError(
            "http://hocuspocus:1235/maintenance/kb-music/acquire",
            500,
            "Internal Server Error",
            None,
            None,
        ),
        urllib.error.URLError("control server unavailable"),
    ],
    ids=["non-2xx", "unreachable"],
)
async def test_guarded_test_reset_fails_closed_when_stream_ownership_is_unavailable(
    client: AsyncClient,
    backend_state: Any,
    monkeypatch: pytest.MonkeyPatch,
    control_error: Exception,
) -> None:
    backend_state.settings.allow_test_reset = True

    def fail_unload(*_args: object, **_kwargs: object) -> None:
        raise control_error

    monkeypatch.setattr(urllib.request, "urlopen", fail_unload)

    response = await client.post(
        "/auth/test-reset",
        headers=_authorization(_user_token(backend_state, "admin")),
    )

    assert response.status_code == 503
    assert response.json() == {
        "detail": "Collaboration stream ownership failed; registry reset was not completed."
    }
    assert backend_state.users.reset_count == 0
    assert backend_state.team_memberships.mark_stale_count == 0
    assert backend_state.knowledgebases.mark_stale_count == 0
    assert not any(event.startswith("drop-prefix:") for event in backend_state.typedb.events)


@pytest.mark.asyncio
async def test_guarded_credential_inspection_succeeds_for_admin_when_enabled(
    client: AsyncClient, backend_state: Any
) -> None:
    backend_state.settings.allow_test_reset = True

    response = await client.get(
        "/auth/test-inspect-credential?email=member@example.com",
        headers=_authorization(_user_token(backend_state, "admin")),
    )

    assert response.status_code == 200
    assert response.json() == {
        "email": "member@example.com",
        "password_hash": "hashed:member-password",
    }
