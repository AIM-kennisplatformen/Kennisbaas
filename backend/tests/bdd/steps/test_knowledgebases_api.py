from __future__ import annotations

import os
from typing import Any

import httpx
from fastapi.testclient import TestClient
from pytest_bdd import parsers, scenarios, then

from app.models.schemas import require_graph_schema


scenarios("../features/knowledgebases-api.feature")

# Set by scripts/run-test-stack.mjs from the Compose config (PORT_PREFIX aware).
# Not HOCUSPOCUS_CONTROL_URL: that name is a backend Settings field.
HOCUSPOCUS_HEALTH_URL = os.environ.get("HOCUSPOCUS_HEALTH_URL", "http://127.0.0.1:1235")


def _login(client: TestClient, email: str, password: str) -> str:
    response = client.post("/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200
    return str(response.json()["token"])


@then(parsers.parse('the knowledgebase API contract "{contract}" is enforced'))
def knowledgebase_contract(
    api_client: TestClient,
    backend_state: Any,
    contract: str,
) -> None:
    knowledgebases = backend_state.knowledgebases
    typedb = backend_state.typedb
    admin_headers = {"Authorization": f"Bearer {_login(api_client, 'admin@example.com', 'admin-password')}"}

    if contract == "create":
        response = api_client.post(
            "/registry/knowledgebases",
            headers=admin_headers,
            json={"name": "Created", "schema_name": "music"},
        )
        assert response.status_code == 201
        assert typedb.config.database_name(response.json()["slug"]) in typedb.databases
    elif contract == "demand-domains":
        record = knowledgebases.create_kb("Demand", "demand")
        assert record.schema_name == "demand"
        assert set(require_graph_schema("demand").default_graph_subset_values)
    elif contract == "assigned-domains":
        record = knowledgebases.create_kb("Demand", "demand")
        knowledgebases.teams["team-demand"] = backend_state.knowledgebases.teams["team-a"]
        knowledgebases.eligible[("member", record.kb_id)] = {"team-demand"}
        assert knowledgebases.eligible_teams_for_user_in_kb("member", record.kb_id)
    elif contract == "orphan-slug":
        typedb.databases.add(typedb.config.database_name("collision-check"))
        record = knowledgebases.create_kb("Collision Check", "music")
        assert record.slug == "collision-check-2"
    elif contract == "rename":
        record = knowledgebases.create_kb("Music Rename", "music")
        assert knowledgebases.rename_kb(record.kb_id, "Music Library").name == "Music Library"
    elif contract == "delete":
        record = knowledgebases.create_kb("Scratch", "music")
        knowledgebases.delete_kb(record.kb_id)
        assert knowledgebases.get_kb(record.kb_id) is None
    elif contract == "non-admin-create":
        headers = {"Authorization": f"Bearer {_login(api_client, 'member@example.com', 'member-password')}"}
        response = api_client.post(
            "/registry/knowledgebases",
            headers=headers,
            json={"name": "Rogue", "schema_name": "music"},
        )
        assert response.status_code == 403
    elif contract in {"assign", "unassign", "revoked-token"}:
        record = knowledgebases.create_kb(f"KB {contract}", "music")
        knowledgebases.eligible[("member", record.kb_id)] = {"team-a"}
        assert knowledgebases.eligible_teams_for_user_in_kb("member", record.kb_id)
        if contract != "assign":
            knowledgebases.eligible[("member", record.kb_id)] = set()
            assert knowledgebases.eligible_teams_for_user_in_kb("member", record.kb_id) == []
    elif contract == "unload-auth":
        response = httpx.post(f"{HOCUSPOCUS_HEALTH_URL}/unload/kb-missing", timeout=5)
        assert response.status_code == 401
    elif contract == "accessible-set":
        allowed = knowledgebases.get_kb_by_slug("music")
        blocked = knowledgebases.create_kb("Blocked", "music")
        knowledgebases.eligible[("member", allowed.kb_id)] = {"team-a"}
        assert {item.kb_id for item in knowledgebases.kbs_for_user("member")} == {allowed.kb_id}
        assert blocked.kb_id not in {item.kb_id for item in knowledgebases.kbs_for_user("member")}
    elif contract == "eligible-set":
        music = knowledgebases.get_kb_by_slug("music")
        assert {item.team_id for item in knowledgebases.eligible_teams_for_user_in_kb("member", music.kb_id)} == {"team-a"}
    elif contract == "member-entry":
        music = knowledgebases.get_kb_by_slug("music")
        response = api_client.post(
            "/auth/kb-login",
            headers={"Authorization": f"Bearer {_login(api_client, 'member@example.com', 'member-password')}"},
            json={"kb_slug": music.slug, "team_id": "team-a"},
        )
        assert response.status_code == 200
        assert response.json()["team_id"] == "team-a"
    elif contract == "legacy-absent":
        response = api_client.post("/auth/team-login", json={})
        assert response.status_code == 404
    elif contract == "ineligible-entry":
        blocked = knowledgebases.create_kb("No Access", "music")
        response = api_client.post(
            "/auth/kb-login",
            headers={"Authorization": f"Bearer {_login(api_client, 'member@example.com', 'member-password')}"},
            json={"kb_slug": blocked.slug, "team_id": "team-a"},
        )
        assert response.status_code == 403
    elif contract == "graph-auth":
        assert api_client.get("/knowledgebases/music/graph").status_code == 401
    elif contract == "admin-entry":
        response = api_client.post(
            "/auth/kb-login",
            headers=admin_headers,
            json={"kb_slug": "music", "admin_context": True},
        )
        assert response.status_code == 200
        assert response.json()["is_admin_context"] is True
    elif contract == "drop-database":
        record = knowledgebases.create_kb("Drop Me", "music")
        database_name = typedb.config.database_name(record.slug)
        assert database_name in typedb.databases
        knowledgebases.delete_kb(record.kb_id)
        assert database_name not in typedb.databases
    elif contract == "legacy-migration":
        result = knowledgebases.migrate_legacy_team_containers([("legacyband", "music")])
        assert result == {"knowledgebases": 1, "teams": 1, "assignments": 1}
        assert knowledgebases.get_kb_by_slug("legacyband") is not None
    else:
        raise AssertionError(f"Unknown knowledgebase contract {contract}")
