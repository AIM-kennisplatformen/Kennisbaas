from __future__ import annotations

from types import SimpleNamespace
from typing import Any
import urllib.error
import urllib.request

import pytest
from httpx import AsyncClient

from app.services.knowledgebase import KnowledgebaseService
from app.utils.auth import create_user_access_token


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


@pytest.mark.asyncio
async def test_admin_can_create_rename_and_delete_a_knowledgebase(
    client: AsyncClient, backend_state: Any
) -> None:
    headers = _authorization(_user_token(backend_state, "admin"))

    created = await client.post(
        "/registry/knowledgebases",
        headers=headers,
        json={"name": "Research", "schema_name": "demand"},
    )
    created_body = created.json()
    renamed = await client.patch(
        f"/registry/knowledgebases/{created_body['kb_id']}",
        headers=headers,
        json={"name": "Research Archive"},
    )
    deleted = await client.delete(
        f"/registry/knowledgebases/{created_body['kb_id']}", headers=headers
    )

    assert created.status_code == 201
    assert created_body["slug"] == "research"
    assert created_body["schema_name"] == "demand"
    assert renamed.status_code == 200
    assert renamed.json()["name"] == "Research Archive"
    assert renamed.json()["slug"] == "research"
    assert deleted.status_code == 204
    assert backend_state.knowledgebases.get_kb(created_body["kb_id"]) is None


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        (
            "POST",
            "/registry/knowledgebases",
            {"name": "Forbidden", "schema_name": "music"},
        ),
        (
            "PATCH",
            "/registry/knowledgebases/kb-music",
            {"name": "Forbidden"},
        ),
        ("DELETE", "/registry/knowledgebases/kb-music", None),
    ],
)
async def test_non_admin_cannot_manage_knowledgebases(
    client: AsyncClient,
    backend_state: Any,
    method: str,
    path: str,
    body: dict[str, str] | None,
) -> None:
    response = await client.request(
        method,
        path,
        headers=_authorization(_user_token(backend_state, "member")),
        json=body,
    )

    assert response.status_code == 403
    assert response.headers["x-auth-error-code"] == "ADMIN_REQUIRED"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("body", "detail_fragment"),
    [
        ({"name": "", "schema_name": "music"}, "name is required"),
        ({"name": "Unknown", "schema_name": "not-a-schema"}, "Unknown schema"),
    ],
)
async def test_create_rejects_invalid_name_and_schema(
    client: AsyncClient,
    backend_state: Any,
    body: dict[str, str],
    detail_fragment: str,
) -> None:
    response = await client.post(
        "/registry/knowledgebases",
        headers=_authorization(_user_token(backend_state, "admin")),
        json=body,
    )

    assert response.status_code == 422
    assert detail_fragment in response.json()["detail"]


@pytest.mark.asyncio
@pytest.mark.parametrize("method", ["patch", "delete"])
async def test_management_returns_not_found_for_unknown_kb(
    client: AsyncClient, backend_state: Any, method: str
) -> None:
    kwargs: dict[str, Any] = {
        "headers": _authorization(_user_token(backend_state, "admin"))
    }
    if method == "patch":
        kwargs["json"] = {"name": "Missing"}

    response = await client.request(
        method, "/registry/knowledgebases/kb-missing", **kwargs
    )

    assert response.status_code == 404


@pytest.mark.asyncio
async def test_failed_database_provisioning_rolls_back_the_registry_record(
    client: AsyncClient, backend_state: Any
) -> None:
    backend_state.knowledgebases.fail_provisioning = True

    response = await client.post(
        "/registry/knowledgebases",
        headers=_authorization(_user_token(backend_state, "admin")),
        json={"name": "Will Roll Back", "schema_name": "music"},
    )

    assert response.status_code == 422
    assert backend_state.knowledgebases.get_kb_by_slug("will-roll-back") is None
    assert (
        backend_state.typedb.config.database_name("will-roll-back")
        not in backend_state.typedb.databases
    )


class _UnloadResponse:
    def __enter__(self) -> _UnloadResponse:
        return self

    def __exit__(self, *_: object) -> None:
        return None

    def read(self) -> bytes:
        return b'{"unloaded":true}'


def test_room_unload_posts_to_kb_room_with_service_authentication(
    backend_state: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    requests: list[urllib.request.Request] = []

    def urlopen(request: urllib.request.Request, timeout: float) -> _UnloadResponse:
        assert timeout == 70
        requests.append(request)
        return _UnloadResponse()

    monkeypatch.setattr(urllib.request, "urlopen", urlopen)

    KnowledgebaseService._unload_room("music")

    assert len(requests) == 1
    request = requests[0]
    assert request.full_url == "http://hocuspocus:1235/unload/kb-music"
    assert request.method == "POST"
    assert request.get_header("Authorization") == "Bearer test-service-token"


def test_room_unload_is_best_effort_when_control_server_is_unavailable(
    monkeypatch: pytest.MonkeyPatch,
    backend_state: Any,
) -> None:
    requests: list[urllib.request.Request] = []

    def unavailable(request: urllib.request.Request, timeout: float) -> None:
        assert timeout == 70
        requests.append(request)
        raise urllib.error.URLError("offline")

    monkeypatch.setattr(urllib.request, "urlopen", unavailable)

    KnowledgebaseService._unload_room("music")
    assert len(requests) == 1
    assert requests[0].full_url == "http://hocuspocus:1235/unload/kb-music"
    assert requests[0].method == "POST"
    assert requests[0].get_header("Authorization") == "Bearer test-service-token"


@pytest.mark.asyncio
async def test_delete_drops_the_backing_database(
    client: AsyncClient, backend_state: Any
) -> None:
    headers = _authorization(_user_token(backend_state, "admin"))
    created = await client.post(
        "/registry/knowledgebases",
        headers=headers,
        json={"name": "Disposable", "schema_name": "music"},
    )
    body = created.json()
    db_name = backend_state.typedb.config.database_name(body["slug"])
    assert db_name in backend_state.typedb.databases

    response = await client.delete(
        f"/registry/knowledgebases/{body['kb_id']}", headers=headers
    )

    assert response.status_code == 204
    assert db_name not in backend_state.typedb.databases
    assert backend_state.knowledgebases.unloaded_rooms == ["kb-disposable"]


@pytest.mark.asyncio
@pytest.mark.parametrize("method", ["get", "post"])
async def test_test_database_routes_are_hidden_when_guard_is_disabled(
    client: AsyncClient, backend_state: Any, method: str
) -> None:
    response = await client.request(
        method,
        "/registry/knowledgebases/test-databases/orphan",
        headers=_authorization(_user_token(backend_state, "admin")),
    )

    assert response.status_code == 404


@pytest.mark.asyncio
@pytest.mark.parametrize("method", ["get", "post"])
async def test_test_database_routes_require_admin_when_guard_is_enabled(
    client: AsyncClient, backend_state: Any, method: str
) -> None:
    backend_state.settings.allow_test_reset = True

    missing = await client.request(
        method, "/registry/knowledgebases/test-databases/orphan"
    )
    non_admin = await client.request(
        method,
        "/registry/knowledgebases/test-databases/orphan",
        headers=_authorization(_user_token(backend_state, "member")),
    )

    assert missing.status_code == 401
    assert non_admin.status_code == 403


@pytest.mark.asyncio
async def test_test_database_routes_create_and_inspect_without_ensuring_on_read(
    client: AsyncClient, backend_state: Any
) -> None:
    backend_state.settings.allow_test_reset = True
    headers = _authorization(_user_token(backend_state, "admin"))

    before = await client.get(
        "/registry/knowledgebases/test-databases/orphan", headers=headers
    )
    created = await client.post(
        "/registry/knowledgebases/test-databases/orphan", headers=headers
    )
    after = await client.get(
        "/registry/knowledgebases/test-databases/orphan", headers=headers
    )

    assert before.status_code == 200
    expected_database_name = backend_state.typedb.config.database_name("orphan")
    assert before.json() == {
        "slug": "orphan",
        "exists": False,
        "database_name": expected_database_name,
    }
    assert created.status_code == 201
    assert created.json() == {
        "slug": "orphan",
        "exists": True,
        "database_name": expected_database_name,
    }
    assert after.json() == {
        "slug": "orphan",
        "exists": True,
        "database_name": expected_database_name,
    }


@pytest.mark.asyncio
@pytest.mark.parametrize("method", ["get", "post"])
async def test_test_database_routes_map_typedb_failure_to_503(
    client: AsyncClient, backend_state: Any, method: str
) -> None:
    backend_state.settings.allow_test_reset = True
    backend_state.typedb.fail_database_operations = True

    response = await client.request(
        method,
        "/registry/knowledgebases/test-databases/orphan",
        headers=_authorization(_user_token(backend_state, "admin")),
    )

    assert response.status_code == 503
    assert "TypeDB operation failed" in response.json()["detail"]


@pytest.mark.asyncio
async def test_create_avoids_a_colliding_orphan_database_without_mutating_it(
    client: AsyncClient, backend_state: Any
) -> None:
    orphan_name = backend_state.typedb.ensure_database("collision")
    original_graph = {
        "concepts": [{"concept_uuid": "preserved"}],
        "arrows": [],
    }
    backend_state.typedb.graph_payloads[orphan_name] = original_graph

    response = await client.post(
        "/registry/knowledgebases",
        headers=_authorization(_user_token(backend_state, "admin")),
        json={"name": "Collision", "schema_name": "music"},
    )

    assert response.status_code == 201
    assert response.json()["slug"] == "collision-2"
    assert backend_state.typedb.graph_payloads[orphan_name] == original_graph


@pytest.mark.asyncio
async def test_legacy_migration_preserves_data_and_is_idempotent(
    client: AsyncClient, backend_state: Any
) -> None:
    db_name = backend_state.typedb.ensure_database("legacy-jazz")
    preserved_graph = {
        "concepts": [{"concept_uuid": "legacy-concept", "label": "Jazz"}],
        "arrows": [],
    }
    backend_state.typedb.graph_payloads[db_name] = preserved_graph
    backend_state.team_registry.legacy = [
        SimpleNamespace(team_slug="legacy-jazz", schema_name="music")
    ]
    headers = _authorization(_user_token(backend_state, "admin"))

    first = await client.post(
        "/registry/knowledgebases/migrate-legacy", headers=headers
    )
    second = await client.post(
        "/registry/knowledgebases/migrate-legacy", headers=headers
    )

    assert first.status_code == 200
    assert first.json() == {"knowledgebases": 1, "teams": 1, "assignments": 1}
    assert second.status_code == 200
    assert second.json() == {"knowledgebases": 0, "teams": 0, "assignments": 0}
    assert backend_state.knowledgebases.get_kb_by_slug("legacy-jazz") is not None
    assert backend_state.typedb.graph_payloads[db_name] == preserved_graph


@pytest.mark.asyncio
async def test_legacy_migration_skips_unknown_schemas(
    client: AsyncClient, backend_state: Any
) -> None:
    backend_state.team_registry.legacy = [
        SimpleNamespace(team_slug="future-domain", schema_name="unknown")
    ]

    response = await client.post(
        "/registry/knowledgebases/migrate-legacy",
        headers=_authorization(_user_token(backend_state, "admin")),
    )

    assert response.status_code == 200
    assert response.json() == {"knowledgebases": 0, "teams": 0, "assignments": 0}
    assert backend_state.knowledgebases.get_kb_by_slug("future-domain") is None
