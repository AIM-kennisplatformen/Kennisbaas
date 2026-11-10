from __future__ import annotations

from typing import Any

import pytest
from httpx import AsyncClient

from app.utils.auth import create_kb_access_token, create_user_access_token


SERVICE_HEADERS = {"Authorization": "Bearer test-service-token"}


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


def _kb_token(state: Any) -> str:
    user = state.users.users["member"]
    return create_kb_access_token(
        user_id=user.user_id,
        email=user.email,
        name=user.name,
        is_admin=False,
        kb_slug="music",
        schema_name="music",
        team_id="team-a",
    )


USER_GRAPH_PATHS = [
    "/knowledgebases/music/graph",
    "/knowledgebases/music/concepts/concept-1/wiki",
]


@pytest.mark.asyncio
@pytest.mark.parametrize("path", USER_GRAPH_PATHS)
async def test_user_graph_and_wiki_routes_require_an_account_token(
    client: AsyncClient, path: str
) -> None:
    response = await client.get(path)

    assert response.status_code == 401
    assert response.headers["x-auth-error-code"] == "MISSING_TOKEN"


@pytest.mark.asyncio
@pytest.mark.parametrize("path", USER_GRAPH_PATHS)
async def test_user_graph_and_wiki_routes_allow_an_eligible_account(
    client: AsyncClient, backend_state: Any, path: str
) -> None:
    response = await client.get(
        path, headers=_authorization(_user_token(backend_state, "member"))
    )

    assert response.status_code == 200
    if path.endswith("/graph"):
        assert response.json()["concepts"][0]["concept_uuid"] == "concept-1"
    else:
        assert response.json() == {"wiki_content": "# Miles Davis"}


@pytest.mark.asyncio
@pytest.mark.parametrize("path", USER_GRAPH_PATHS)
async def test_user_graph_and_wiki_routes_reject_an_ineligible_account(
    client: AsyncClient, backend_state: Any, path: str
) -> None:
    response = await client.get(
        path, headers=_authorization(_user_token(backend_state, "outsider"))
    )

    assert response.status_code == 403
    assert response.headers["x-auth-error-code"] == "KB_ACCESS_DENIED"


@pytest.mark.asyncio
@pytest.mark.parametrize("path", USER_GRAPH_PATHS)
async def test_user_graph_and_wiki_routes_allow_an_admin_account(
    client: AsyncClient, backend_state: Any, path: str
) -> None:
    response = await client.get(
        path, headers=_authorization(_user_token(backend_state, "admin"))
    )

    assert response.status_code == 200


@pytest.mark.asyncio
@pytest.mark.parametrize("path", USER_GRAPH_PATHS)
async def test_user_graph_and_wiki_routes_reject_a_kb_entry_token(
    client: AsyncClient, backend_state: Any, path: str
) -> None:
    response = await client.get(path, headers=_authorization(_kb_token(backend_state)))

    assert response.status_code == 401
    assert response.headers["x-auth-error-code"] == "INVALID_TOKEN"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "path",
    [
        "/knowledgebases/unknown/graph",
        "/knowledgebases/unknown/concepts/concept-1/wiki",
    ],
)
async def test_user_graph_and_wiki_routes_return_not_found_for_unknown_kb(
    client: AsyncClient, backend_state: Any, path: str
) -> None:
    response = await client.get(
        path, headers=_authorization(_user_token(backend_state, "member"))
    )

    assert response.status_code == 404


INTERNAL_REQUESTS = [
    ("GET", "/internal/knowledgebases/music/graph", None),
    ("GET", "/internal/knowledgebases/music/startup-status", None),
    ("GET", "/internal/knowledgebases/music/concepts/concept-1/wiki", None),
    (
        "POST",
        "/internal/knowledgebases/music/delta",
        {"format_version": 1, "kb_id": "kb-music", "data_epoch": "test-epoch", "sequence": 1, "batch_id": "auth-contract", "concepts": [], "arrows": []},
    ),
    ("GET", "/schema/internal/knowledgebases/music/concept-types", None),
]


@pytest.mark.asyncio
@pytest.mark.parametrize(("method", "path", "body"), INTERNAL_REQUESTS)
@pytest.mark.parametrize("credential_kind", ["missing", "wrong", "user", "kb"])
async def test_internal_routes_accept_only_the_exact_service_bearer(
    client: AsyncClient,
    backend_state: Any,
    method: str,
    path: str,
    body: dict[str, Any] | None,
    credential_kind: str,
) -> None:
    if credential_kind == "missing":
        headers = {}
    elif credential_kind == "wrong":
        headers = _authorization("wrong-service-token")
    elif credential_kind == "user":
        headers = _authorization(_user_token(backend_state, "member"))
    else:
        headers = _authorization(_kb_token(backend_state))

    response = await client.request(method, path, headers=headers, json=body)

    assert response.status_code == 401
    assert response.json() == {"detail": "Service authentication is required."}


@pytest.mark.asyncio
async def test_internal_graph_read_and_delta_use_the_service_boundary(
    client: AsyncClient
) -> None:
    read_response = await client.get(
        "/internal/knowledgebases/music/graph", headers=SERVICE_HEADERS
    )
    payload = {
        "format_version": 1, "kb_id": "kb-music", "data_epoch": "test-epoch",
        "sequence": 1, "batch_id": "graph-contract",
        "concepts": [
            {
                "concept_uuid": "concept-2",
                "type_name": "musician",
                "label": "John Coltrane",
            }
        ],
        "arrows": [],
    }
    write_response = await client.post(
        "/internal/knowledgebases/music/delta",
        headers=SERVICE_HEADERS,
        json=payload,
    )

    assert read_response.status_code == 200
    assert read_response.json()["concepts"][0]["label"] == "Miles Davis"
    assert write_response.status_code == 200
    assert write_response.json()["checkpoint"]["applied_sequence"] == 1
    assert "concepts" not in write_response.json()


@pytest.mark.asyncio
async def test_internal_wiki_read_and_delta_use_the_service_boundary(
    client: AsyncClient
) -> None:
    write_response = await client.post(
        "/internal/knowledgebases/music/delta",
        headers=SERVICE_HEADERS,
        json={
            "format_version": 1, "kb_id": "kb-music", "data_epoch": "test-epoch",
            "sequence": 1, "batch_id": "wiki-contract",
            "wikis": [
                {"concept_uuid": "concept-1", "wiki_content": "# Updated"}
            ]
        },
    )
    read_response = await client.get(
        "/internal/knowledgebases/music/concepts/concept-1/wiki",
        headers=SERVICE_HEADERS,
    )

    assert write_response.status_code == 200
    assert write_response.json()["checkpoint"]["applied_batch_id"] == "wiki-contract"
    assert read_response.status_code == 200
    assert read_response.json() == {"wiki_content": "# Updated"}


@pytest.mark.asyncio
async def test_internal_schema_uses_the_registered_kb_schema(client: AsyncClient) -> None:
    response = await client.get(
        "/schema/internal/knowledgebases/music/concept-types",
        headers=SERVICE_HEADERS,
    )

    assert response.status_code == 200
    assert response.json()["schema_name"] == "music"
    assert response.json()["concept_types"]


@pytest.mark.asyncio
async def test_startup_status_checks_database_existence_before_graph_data(
    client: AsyncClient, backend_state: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_name = backend_state.typedb.config.database_name("music")
    backend_state.typedb.databases.add(db_name)
    calls: list[str] = []

    def database_exists(name: str) -> bool:
        calls.append(f"exists:{name}")
        return True

    def has_any_concept() -> bool:
        calls.append("has-any-concept")
        return True

    monkeypatch.setattr(backend_state.typedb, "database_exists", database_exists)
    monkeypatch.setattr(backend_state.graph, "has_any_concept", has_any_concept)

    response = await client.get(
        "/internal/knowledgebases/music/startup-status?activity_capture_format=5", headers=SERVICE_HEADERS
    )

    assert response.status_code == 200
    assert response.json()["status"] == "ok"
    assert response.json()["has_graph_database"] is True
    assert response.json()["has_graph_data"] is True
    assert calls == [f"exists:{db_name}", "has-any-concept"]
    assert backend_state.graph.get_full_graph_calls == 0


@pytest.mark.asyncio
async def test_startup_status_does_not_open_or_deserialize_an_absent_database(
    client: AsyncClient, backend_state: Any
) -> None:
    response = await client.get(
        "/internal/knowledgebases/music/startup-status?activity_capture_format=5", headers=SERVICE_HEADERS
    )

    assert response.status_code == 200
    assert response.json()["status"] == "ok"
    assert response.json()["has_graph_database"] is False
    assert response.json()["has_graph_data"] is False
    assert backend_state.graph.events == []
    assert backend_state.graph.get_full_graph_calls == 0


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "path",
    [
        "/internal/knowledgebases/unknown/graph",
        "/internal/knowledgebases/unknown/startup-status?activity_capture_format=5",
        "/schema/internal/knowledgebases/unknown/concept-types",
    ],
)
async def test_internal_routes_return_not_found_for_unknown_kb(
    client: AsyncClient, path: str
) -> None:
    response = await client.get(path, headers=SERVICE_HEADERS)

    assert response.status_code == 404


@pytest.mark.asyncio
@pytest.mark.parametrize("path,expected", [("/internal/knowledgebases/music/graph", 405), ("/internal/knowledgebases/music/wiki/bulk", 404)])
async def test_obsolete_collaboration_snapshot_writers_are_unavailable(client: AsyncClient, path: str, expected: int) -> None:
    response = await client.post(path, headers=SERVICE_HEADERS, json={"concepts": [], "arrows": [], "wikis": []})
    assert response.status_code == expected
