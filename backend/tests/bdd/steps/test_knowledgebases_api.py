from __future__ import annotations

import os
from typing import Any
from uuid import uuid4

import httpx
from fastapi.encoders import jsonable_encoder
from fastapi.testclient import TestClient
from pytest_bdd import parsers, scenarios, then

from app.services.graph_service import GraphService
from app.services.publication import derive_public_slug_base
from app.services.registry_queries import relations_with_players
from app.services.schema_provisioning import apply_schema
from app.typebridge.generated import registry_models as R
from app.utils.auth import decode_kb_access_token


scenarios("../features/knowledgebases-api.feature")
# Set by scripts/run-test-stack.mjs from the Compose config (PORT_PREFIX aware).
# Not HOCUSPOCUS_CONTROL_URL: that name is a backend Settings field.
HOCUSPOCUS_HEALTH_URL = os.environ.get("HOCUSPOCUS_HEALTH_URL", "http://127.0.0.1:1235")

DEMAND_DOMAINS = {
    "AI Engineering",
    "Cross-cutting",
    "Data Governance",
    "Data Quality",
    "Data Semantics Description",
    "Data Spaces",
    "DataOps",
    "Responsible Data",
}


def _login(client: TestClient, email: str, password: str) -> dict[str, str]:
    response = client.post("/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['token']}"}


def _create(
    client: TestClient,
    state: Any,
    headers: dict[str, str],
    name: str,
    schema_name: str = "music",
) -> dict[str, Any]:
    response = client.post(
        "/registry/knowledgebases",
        headers=headers,
        json={"name": name, "schema_name": schema_name},
    )
    assert response.status_code == 201, response.text
    record = response.json()
    assert record["name"] == name
    assert record["schema_name"] == schema_name
    stored = state.knowledgebases.get_kb(record["kb_id"])
    assert stored is not None
    assert {**stored.to_public_dict(), "public_slug": state.publications.public_slug_for_kb(record["kb_id"])} == record
    assert record["public_slug"].startswith(derive_public_slug_base(name))
    assert state.typedb.database_exists(state.typedb.config.database_name(record["slug"]))
    listed = client.get("/registry/knowledgebases", headers=headers)
    assert listed.status_code == 200, listed.text
    assert record in listed.json()
    return record


def _assign(
    client: TestClient, headers: dict[str, str], kb_id: str, team: Any,
) -> None:
    response = client.post(
        f"/registry/knowledgebases/{kb_id}/teams",
        headers=headers,
        json={"team_id": team.team_id},
    )
    assert response.status_code == 201, response.text
    assert response.json() == {"team_id": team.team_id, "name": team.name}


def _teams(
    client: TestClient, headers: dict[str, str], kb_id: str, *, eligible: bool = False,
) -> set[str]:
    endpoint = "eligible-teams" if eligible else "teams"
    response = client.get(f"/registry/knowledgebases/{kb_id}/{endpoint}", headers=headers)
    assert response.status_code == 200, response.text
    return {team["team_id"] for team in response.json()}


def _accessible(client: TestClient, headers: dict[str, str]) -> set[str]:
    response = client.get("/registry/knowledgebases", headers=headers)
    assert response.status_code == 200, response.text
    return {kb["kb_id"] for kb in response.json()}


def _unassign(
    client: TestClient, headers: dict[str, str], kb_id: str, team_id: str,
) -> None:
    response = client.delete(
        f"/registry/knowledgebases/{kb_id}/teams/{team_id}", headers=headers,
    )
    assert response.status_code == 204, response.text


def _enter(
    client: TestClient,
    headers: dict[str, str],
    state: Any,
    *,
    slug: str | None = None,
    admin_context: bool = False,
) -> dict[str, Any]:
    kb_slug = slug or state.music.slug
    team_id = None if admin_context else state.team_a.team_id
    response = client.post(
        "/auth/kb-login",
        headers=headers,
        json={"kb_slug": kb_slug, "team_id": team_id, "admin_context": admin_context},
    )
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["kb_slug"] == kb_slug
    assert result["team_id"] == team_id
    assert result["is_admin_context"] is admin_context
    claims = decode_kb_access_token(result["token"])
    assert claims["user_id"] == (state.admin.user_id if admin_context else state.member.user_id)
    assert claims["kb_slug"] == kb_slug
    assert claims["team_id"] == team_id
    verified = client.post(
        "/auth/verify", json={"token": result["token"], "document_name": f"kb-{kb_slug}"},
    )
    assert verified.status_code == 200, verified.text
    assert verified.json()["kb_slug"] == kb_slug
    assert verified.json()["team_id"] == team_id
    assert verified.json()["schema_name"] == result["schema_name"]
    assert verified.json()["is_admin_context"] is admin_context
    return result


def _demand_catalog(response: httpx.Response) -> None:
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["schema_name"] == "demand"
    assert payload["graph_subset_field"] == "domain"
    context = payload["graph_subset"]
    assert context["field_name"] == "domain"
    assert {value["value"] for value in context["values"]} == DEMAND_DOMAINS
    assert set(context["assigned_values"]) == DEMAND_DOMAINS
    concept_types = {concept["type_name"]: concept for concept in payload["concept_types"]}
    for type_name in ("problem", "solution"):
        domain = next(attribute for attribute in concept_types[type_name]["attributes"] if attribute["name"] == "domain")
        assert set(domain["options"]) == DEMAND_DOMAINS


def _stored_team_domains(state: Any, kb_id: str, team_id: str) -> set[str]:
    with state.typedb.open_database(state.registry_database_name) as database:
        kb = R.Knowledgebase.manager(database).filter(kb_id=kb_id).first()
        team = R.Team.manager(database).filter(team_id=team_id).first()
        assert kb is not None and team is not None
        assignments = relations_with_players(database, R.TeamSubsetAssignment, knowledgebase=kb, team=team)
        return {assignment.subset_value.subset_label.value for assignment in assignments}


@then(parsers.parse('the knowledgebase API contract "{contract}" is enforced'))
def knowledgebase_contract(
    real_api_client: TestClient,
    real_backend_state: Any,
    contract: str,
) -> None:
    client = real_api_client
    state = real_backend_state
    admin = _login(client, state.admin_email, state.admin_password)
    member = _login(client, state.member.email, state.member_password)
    music = state.music

    if contract == "create":
        record = _create(client, state, admin, "Created")
        response = client.get(f"/knowledgebases/{record['slug']}/graph", headers=admin)
        assert response.status_code == 200, response.text
        assert response.json() == {"concepts": [], "arrows": []}
    elif contract in {"demand-domains", "assigned-domains"}:
        record = _create(client, state, admin, "Demand", "demand")
        headers = admin
        params = {}
        if contract == "assigned-domains":
            _assign(client, admin, record["kb_id"], state.team_a)
            assert _teams(client, member, record["kb_id"], eligible=True) == {state.team_a.team_id}
            headers = member
            params = {"team_id": state.team_a.team_id}
        _demand_catalog(client.get(
            f"/schema/knowledgebases/{record['slug']}/concept-types", headers=headers, params=params,
        ))
        stored = state.graph_subsets.read_values(record["kb_id"])
        assert stored.field_name == "domain"
        assert {value.value for value in stored.values} == DEMAND_DOMAINS
        if contract == "assigned-domains":
            assert _stored_team_domains(state, record["kb_id"], state.team_a.team_id) == DEMAND_DOMAINS
    elif contract == "orphan-slug":
        orphan = client.post("/registry/knowledgebases/test-databases/collision-check", headers=admin)
        assert orphan.status_code == 201, orphan.text
        assert orphan.json()["exists"] is True
        assert state.knowledgebases.get_kb_by_slug("collision-check") is None
        record = _create(client, state, admin, "Collision Check")
        assert record["slug"] == "collision-check-2"
        assert orphan.json()["database_name"] != state.typedb.config.database_name(record["slug"])
        assert state.typedb.database_exists(orphan.json()["database_name"])
    elif contract == "rename":
        record = _create(client, state, admin, "Music Rename")
        response = client.patch(
            f"/registry/knowledgebases/{record['kb_id']}", headers=admin, json={"name": "Music Library"},
        )
        assert response.status_code == 200, response.text
        renamed = {**record, "name": "Music Library"}
        assert response.json() == renamed
        assert {**state.knowledgebases.get_kb(record["kb_id"]).to_public_dict(), "public_slug": record["public_slug"]} == renamed
        assert state.publications.public_slug_for_kb(record["kb_id"]) == record["public_slug"]
        listing = client.get("/registry/knowledgebases", headers=admin)
        assert listing.status_code == 200, listing.text
        assert renamed in listing.json()
        assert state.typedb.database_exists(state.typedb.config.database_name(record["slug"]))
    elif contract in {"delete", "drop-database"}:
        record = _create(client, state, admin, "Scratch")
        _assign(client, admin, record["kb_id"], state.team_a)
        assert _teams(client, member, record["kb_id"], eligible=True) == {state.team_a.team_id}
        database_name = state.typedb.config.database_name(record["slug"])
        assert state.typedb.database_exists(database_name)
        response = client.delete(f"/registry/knowledgebases/{record['kb_id']}", headers=admin)
        assert response.status_code == 204, response.text
        assert state.knowledgebases.get_kb(record["kb_id"]) is None
        assert record["kb_id"] not in _accessible(client, admin)
        assert record["kb_id"] not in _accessible(client, member)
        assert client.get(f"/registry/knowledgebases/{record['kb_id']}/teams", headers=admin).status_code == 404
        assert not state.typedb.database_exists(database_name)
    elif contract == "non-admin-create":
        response = client.post(
            "/registry/knowledgebases", headers=member, json={"name": "Rogue", "schema_name": "music"},
        )
        assert response.status_code == 403, response.text
        assert response.headers["X-Auth-Error-Code"] == "ADMIN_REQUIRED"
        assert state.knowledgebases.get_kb_by_slug("rogue") is None
        assert not state.typedb.database_exists(state.typedb.config.database_name("rogue"))
    elif contract in {"assign", "unassign", "revoked-token"}:
        record = _create(client, state, admin, f"KB {contract}")
        kb_id = record["kb_id"]
        assert _teams(client, admin, kb_id) == set()
        assert _teams(client, member, kb_id, eligible=True) == set()
        _assign(client, admin, kb_id, state.team_a)
        assert _teams(client, admin, kb_id) == {state.team_a.team_id}
        assert _teams(client, member, kb_id, eligible=True) == {state.team_a.team_id}
        assert {team.team_id for team in state.knowledgebases.teams_for_kb(kb_id)} == {state.team_a.team_id}
        assert kb_id in _accessible(client, member)
        if contract == "revoked-token":
            issued = _enter(client, member, state, slug=record["slug"])
        if contract != "assign":
            _unassign(client, admin, kb_id, state.team_a.team_id)
            assert _teams(client, admin, kb_id) == set()
            assert _teams(client, member, kb_id, eligible=True) == set()
            assert state.knowledgebases.teams_for_kb(kb_id) == []
            assert kb_id not in _accessible(client, member)
        if contract == "revoked-token":
            rejected = client.post(
                "/auth/verify",
                json={"token": issued["token"], "document_name": f"kb-{record['slug']}"},
            )
            assert rejected.status_code == 401, rejected.text
            assert rejected.headers["X-Auth-Error-Code"] == "KB_ACCESS_DENIED"
            assert "no longer have access" in rejected.json()["detail"]
            entry = client.post(
                "/auth/kb-login", headers=member,
                json={"kb_slug": record["slug"], "team_id": state.team_a.team_id},
            )
            assert entry.status_code == 403, entry.text
            assert entry.headers["X-Auth-Error-Code"] == "KB_ACCESS_DENIED"
    elif contract == "unload-auth":
        response = httpx.post(f"{HOCUSPOCUS_HEALTH_URL}/unload/kb-missing", timeout=5)
        assert response.status_code == 401, response.text
    elif contract == "accessible-set":
        allowed = _create(client, state, admin, "Also Allowed")
        blocked = _create(client, state, admin, "Blocked")
        unassigned = _create(client, state, admin, "Unassigned")
        _assign(client, admin, allowed["kb_id"], state.team_a)
        _assign(client, admin, blocked["kb_id"], state.team_b)
        assert _accessible(client, member) == {music.kb_id, allowed["kb_id"]}
        outsider = _login(client, state.outsider.email, state.outsider_password)
        assert _accessible(client, outsider) == {blocked["kb_id"]}
        assert _accessible(client, admin) == {music.kb_id, allowed["kb_id"], blocked["kb_id"], unassigned["kb_id"]}
    elif contract == "eligible-set":
        member_unassigned = state.team_memberships.create_team("Member Unassigned", state.member.user_id)
        _assign(client, admin, music.kb_id, state.team_b)
        assert state.team_memberships.is_member(member_unassigned.team_id, state.member.user_id)
        assert _teams(client, admin, music.kb_id) == {state.team_a.team_id, state.team_b.team_id}
        assert _teams(client, member, music.kb_id, eligible=True) == {state.team_a.team_id}
        outsider = _login(client, state.outsider.email, state.outsider_password)
        assert _teams(client, outsider, music.kb_id, eligible=True) == {state.team_b.team_id}
    elif contract == "member-entry":
        _enter(client, member, state)
    elif contract == "legacy-absent":
        assert client.post("/auth/team-login", json={}).status_code == 404
    elif contract == "ineligible-entry":
        blocked = _create(client, state, admin, "No Access")
        _assign(client, admin, blocked["kb_id"], state.team_b)
        assert _teams(client, member, blocked["kb_id"], eligible=True) == set()
        response = client.post(
            "/auth/kb-login", headers=member,
            json={"kb_slug": blocked["slug"], "team_id": state.team_a.team_id},
        )
        assert response.status_code == 403, response.text
        assert response.headers["X-Auth-Error-Code"] == "KB_ACCESS_DENIED"
    elif contract == "graph-auth":
        response = client.get(f"/knowledgebases/{music.slug}/graph")
        assert response.status_code == 401, response.text
        assert response.headers["X-Auth-Error-Code"] == "MISSING_TOKEN"
    elif contract == "admin-entry":
        assert not state.team_memberships.is_member(state.team_a.team_id, state.admin.user_id)
        assert state.knowledgebases.eligible_teams_for_user_in_kb(state.admin.user_id, music.kb_id) == []
        _enter(client, admin, state, admin_context=True)
    elif contract == "legacy-migration":
        _legacy_migration(client, state, admin)
    else:
        raise AssertionError(f"Unknown knowledgebase contract {contract}")


def _legacy_migration(client: TestClient, state: Any, admin: dict[str, str]) -> None:
    slug = "legacyband"
    concept_uuid = str(uuid4())
    state.team_registry.ensure_team(slug, "music")
    database_name = state.typedb.config.database_name(slug)
    apply_schema("music", database_name)
    with state.typedb.open_database(database_name) as database:
        graph = GraphService(database, "music")
        graph.create_concept(
            type_name="musician", concept_uuid=concept_uuid, label="Legacy Musician",
            description="Existing legacy graph", position_x=12.0, position_y=34.0, attributes={},
        )
        assert graph.update_wiki_content(concept_uuid, "# Preserved legacy wiki")
        before = jsonable_encoder(graph.get_full_graph())
        assert len(before["concepts"]) == 1
    assert state.knowledgebases.get_kb_by_slug(slug) is None
    assert state.team_registry.storage_path.is_file()
    response = client.post("/registry/knowledgebases/migrate-legacy", headers=admin)
    assert response.status_code == 200, response.text
    assert response.json() == {"knowledgebases": 1, "teams": 1, "assignments": 1}
    migrated = state.knowledgebases.get_kb_by_slug(slug)
    assert migrated is not None
    assert migrated.schema_name == "music"
    assert state.typedb.config.database_name(migrated.slug) == database_name
    assert migrated.kb_id in _accessible(client, admin)
    teams = client.get("/registry/teams", headers=admin)
    assert teams.status_code == 200, teams.text
    legacy_teams = [team for team in teams.json() if team["name"] == slug]
    assert len(legacy_teams) == 1
    legacy_team_id = legacy_teams[0]["team_id"]
    assert _teams(client, admin, migrated.kb_id) == {legacy_team_id}
    graph = client.get(f"/knowledgebases/{slug}/graph", headers=admin)
    assert graph.status_code == 200, graph.text
    assert graph.json() == before
    wiki = client.get(f"/knowledgebases/{slug}/concepts/{concept_uuid}/wiki", headers=admin)
    assert wiki.status_code == 200, wiki.text
    assert wiki.json() == {"wiki_content": "# Preserved legacy wiki"}
    repeated = client.post("/registry/knowledgebases/migrate-legacy", headers=admin)
    assert repeated.status_code == 200, repeated.text
    assert repeated.json() == {"knowledgebases": 0, "teams": 0, "assignments": 0}
    assert state.knowledgebases.get_kb_by_slug(slug) == migrated
    assert _teams(client, admin, migrated.kb_id) == {legacy_team_id}
    reread = client.get(f"/knowledgebases/{slug}/graph", headers=admin)
    assert reread.status_code == 200, reread.text
    assert reread.json() == before
