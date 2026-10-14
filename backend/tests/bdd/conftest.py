from __future__ import annotations

from typing import Any
from collections.abc import Iterator
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from app.main import health_check


@pytest.fixture
def api_client(backend_state: Any) -> TestClient:
    backend_state.app.add_api_route("/health", health_check, methods=["GET"])
    with TestClient(backend_state.app) as client:
        yield client


@pytest.fixture
def api_scenario_state() -> dict[str, object]:
    return {}


@pytest.fixture
def real_backend_state(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> Iterator[SimpleNamespace]:
    """Production services and routes over scenario-owned TypeDB databases."""
    from fastapi import FastAPI

    from app.config import get_settings
    from app.routers import admin, auth, graph_v2, knowledgebases, public, schema, teams
    from app.services import (
        credential_tokens,
        example_data,
        graph_subset,
        knowledgebase,
        stream_maintenance,
        team_membership,
        user_registry,
    )
    from app.services.team_registry import TeamRegistryService
    from app.services.typedb import TypeDBConfig, TypeDBService
    from app.utils import auth as auth_utils, deps

    prefix = f"test_bdd_{uuid4().hex}_"
    settings = get_settings().model_copy(update={
        "typedb_database_prefix": prefix,
        "registry_database_name": f"{prefix}registry",
        "jwt_secret": f"{prefix}jwt-secret",
        "bootstrap_admin_email": "admin@example.com",
        "bootstrap_admin_password": "admin-password",
        "bootstrap_admin_name": "Admin",
        "allow_test_reset": True,
        "seed_example_data": False,
    })
    typedb = TypeDBService(TypeDBConfig(
        host=settings.typedb_host,
        port=settings.typedb_port,
        database_prefix=prefix,
    ))
    users = user_registry.UserRegistryService()
    memberships = team_membership.TeamMembershipService()
    kbs = knowledgebase.KnowledgebaseService()
    subsets = graph_subset.GraphSubsetService()
    legacy_registry = TeamRegistryService(tmp_path / "team_schemas.json")
    registry_address = f"{settings.typedb_host}:{settings.typedb_port}"

    for service in (users, memberships, kbs, subsets):
        monkeypatch.setattr(service, "_db_name", lambda: settings.registry_database_name)
        monkeypatch.setattr(service, "_address", lambda: registry_address)
    for module in (
        auth, teams, knowledgebases, deps, auth_utils, user_registry,
        team_membership, knowledgebase, graph_subset, example_data, stream_maintenance,
    ):
        monkeypatch.setattr(module, "get_settings", lambda: settings)
    for module in (
        auth, knowledgebases, graph_v2, public, user_registry,
        team_membership, knowledgebase, graph_subset,
    ):
        monkeypatch.setattr(module, "typedb_service", typedb)
    for module in (auth, admin, teams, deps, credential_tokens, example_data):
        monkeypatch.setattr(module, "user_registry_service", users)
    for module in (auth, teams, example_data):
        monkeypatch.setattr(module, "team_membership_service", memberships)
    for module in (auth, teams, knowledgebases, schema, graph_v2, public, example_data):
        monkeypatch.setattr(module, "knowledgebase_service", kbs)
    for module in (knowledgebases, schema, public, graph_subset, example_data):
        monkeypatch.setattr(module, "graph_subset_service", subsets)
    monkeypatch.setattr(knowledgebases, "team_registry_service", legacy_registry)

    # Only external transports are replaced. Auth, registry, catalog and graph
    # operations retain their production implementations and real storage.
    email = SimpleNamespace(messages=[])

    def record_email(recipient: str, token: str, **values: str) -> None:
        email.messages.append({"recipient": recipient, "token": token, **values})

    email.send_password_reset = record_email
    email.send_invite = record_email
    email.send_team_invite = lambda recipient, token, decline_token, **values: record_email(
        recipient, token, decline_token=decline_token, **values
    )
    for module in (auth, admin, teams):
        monkeypatch.setattr(module, "email_service", email)

    def maintenance_control(
        slug: str, action: str, payload: dict[str, str],
    ) -> dict[str, object]:
        return {"ownership_id": payload["ownership_id"]} if action == "acquire" else {}

    monkeypatch.setattr(stream_maintenance, "_control", maintenance_control)
    monkeypatch.setattr(kbs, "_unload_room", lambda _slug: None)

    app = FastAPI()
    app.add_api_route("/health", health_check, methods=["GET"])
    app.include_router(auth.router, prefix="/auth")
    app.include_router(admin.router, prefix="/admin")
    app.include_router(teams.router, prefix="/registry/teams")
    app.include_router(knowledgebases.router, prefix="/registry/knowledgebases")
    app.include_router(schema.router)
    app.include_router(graph_v2.router)
    app.include_router(public.router)

    try:
        users.ensure_registry()
        for service in (memberships, kbs, subsets):
            service.ensure_registry()
        bootstrap_admin = users.bootstrap_first_admin()
        assert bootstrap_admin is not None
        member = users.create_user("member@example.com", "member-password", "Member")
        outsider = users.create_user("outsider@example.com", "outsider-password", "Outsider")
        team_a = memberships.create_team("Team A", member.user_id)
        team_b = memberships.create_team("Team B", outsider.user_id)
        music = kbs.create_kb("Music", "music")
        kbs.assign_team(music.kb_id, team_a.team_id)
        yield SimpleNamespace(
            app=app, settings=settings, typedb=typedb, users=users,
            team_memberships=memberships, knowledgebases=kbs, graph_subsets=subsets,
            team_registry=legacy_registry, email=email,
            registry_database_name=settings.registry_database_name,
            registry_address=registry_address,
            admin_email=settings.bootstrap_admin_email,
            admin_password=settings.bootstrap_admin_password,
            admin=bootstrap_admin, music=music, team_a=team_a, team_b=team_b,
            member=member, outsider=outsider,
            member_password="member-password", outsider_password="outsider-password",
        )
    finally:
        try:
            typedb.drop_databases_with_prefix_except(prefix, set())
        finally:
            typedb.close()


@pytest.fixture
def real_api_client(real_backend_state: SimpleNamespace) -> Iterator[TestClient]:
    with TestClient(real_backend_state.app) as client:
        yield client
