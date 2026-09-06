"""Publication is the gate on the public site (#109, minimal slice of #85).

A knowledgebase is either published or it is not, and nothing else about the
public site may be reachable without that flag. These tests own the flag itself:
its fail-closed default, who may flip it, and that a record which predates the
flag reads as unpublished rather than as published-by-omission.
"""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest
from httpx import AsyncClient

from app.services.knowledgebase import KnowledgebaseRecord, KnowledgebaseService
from app.models.registry_schema import (
    Knowledgebase,
    KnowledgebaseId,
    KnowledgebaseName,
    KnowledgebaseSchemaName,
    KnowledgebaseSlug,
)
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


def test_a_knowledgebase_predating_the_flag_reads_as_unpublished() -> None:
    # A registry row written before is_published existed has no such attribute.
    # Reading that as "published" would expose every existing knowledgebase the
    # moment this ships, so the absent value must fail closed.
    legacy = SimpleNamespace(
        kb_id=SimpleNamespace(value="kb-legacy"),
        name=SimpleNamespace(value="Legacy"),
        slug=SimpleNamespace(value="legacy"),
        schema_name=SimpleNamespace(value="music"),
    )

    record = KnowledgebaseService._record(legacy)

    assert record.is_published is False
    assert record.to_public_dict()["is_published"] is False

def test_publication_attribute_is_optional_for_persisted_legacy_rows() -> None:
    legacy = Knowledgebase(
        kb_id=KnowledgebaseId("kb-legacy"),
        name=KnowledgebaseName("Legacy"),
        slug=KnowledgebaseSlug("legacy"),
        schema_name=KnowledgebaseSchemaName("music"),
    )

    assert legacy.is_published is None


def test_a_newly_created_knowledgebase_is_not_published() -> None:
    record = KnowledgebaseRecord(
        kb_id="kb-1", name="Research", slug="research", schema_name="demand"
    )

    assert record.is_published is False


@pytest.mark.asyncio
async def test_an_admin_publishes_and_unpublishes_a_knowledgebase(
    client: AsyncClient, backend_state: Any
) -> None:
    headers = _authorization(_user_token(backend_state, "admin"))
    created = await client.post(
        "/registry/knowledgebases",
        headers=headers,
        json={"name": "Research", "schema_name": "demand"},
    )
    kb_id = created.json()["kb_id"]

    assert created.json()["is_published"] is False

    published = await client.put(
        f"/registry/knowledgebases/{kb_id}/publication",
        headers=headers,
        json={"is_published": True},
    )
    listed = await client.get("/registry/knowledgebases", headers=headers)
    withdrawn = await client.put(
        f"/registry/knowledgebases/{kb_id}/publication",
        headers=headers,
        json={"is_published": False},
    )

    assert published.status_code == 200
    assert published.json()["is_published"] is True
    assert [kb["is_published"] for kb in listed.json() if kb["kb_id"] == kb_id] == [True]
    assert withdrawn.status_code == 200
    assert withdrawn.json()["is_published"] is False


@pytest.mark.asyncio
async def test_publishing_is_an_admin_only_act(
    client: AsyncClient, backend_state: Any
) -> None:
    # Publishing puts a knowledgebase on the open internet. Until #85 settles who
    # owns that decision, the narrowest workable answer is a global admin.
    member_headers = _authorization(_user_token(backend_state, "member"))
    kb_id = next(iter(backend_state.knowledgebases.knowledgebases))

    refused = await client.put(
        f"/registry/knowledgebases/{kb_id}/publication",
        headers=member_headers,
        json={"is_published": True},
    )
    anonymous = await client.put(
        f"/registry/knowledgebases/{kb_id}/publication", json={"is_published": True}
    )

    assert refused.status_code == 403
    assert anonymous.status_code == 401
    assert backend_state.knowledgebases.get_kb(kb_id).is_published is False
