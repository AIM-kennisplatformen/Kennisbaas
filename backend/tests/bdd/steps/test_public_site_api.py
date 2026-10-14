"""Executable contracts for the public site API (#109)."""

from __future__ import annotations

from typing import Any

from fastapi.testclient import TestClient
from pytest_bdd import parsers, scenarios, then


scenarios("../features/public-site-api.feature")


def _admin_headers(client: TestClient) -> dict[str, str]:
    response = client.post(
        "/auth/login", json={"email": "admin@example.com", "password": "admin-password"}
    )
    assert response.status_code == 200
    return {"Authorization": f"Bearer {response.json()['token']}"}


def _publish(client: TestClient, kb_id: str, published: bool = True) -> None:
    response = client.put(
        f"/registry/knowledgebases/{kb_id}/publication",
        headers=_admin_headers(client),
        json={"is_published": published},
    )
    assert response.status_code == 200


def _give_backing_database(state: Any, slug: str = "music") -> str:
    """A knowledgebase that is readable at all has a backing graph database.

    Set up here rather than in the shared fixture, which other tests rely on
    starting without one (see the absent-database startup-status contract).
    """

    typedb = state.typedb
    return typedb.ensure_named_database(typedb.config.database_name(slug))


def _with_domains(state: Any, field_name: str, values: list[str]) -> None:
    state.graph_subsets.field_name = field_name
    state.graph_subsets.values = values


@then(parsers.parse('the public site API contract "{contract}" is enforced'))
def public_site_contract(
    api_client: TestClient,
    backend_state: Any,
    contract: str,
) -> None:
    knowledgebases = backend_state.knowledgebases
    music_id = next(iter(knowledgebases.knowledgebases))

    if contract == "list-published":
        before = api_client.get("/public/knowledgebases")
        _publish(api_client, music_id)
        after = api_client.get("/public/knowledgebases")

        assert before.status_code == 200
        assert before.json() == [], "nothing is public until somebody publishes it"
        assert [kb["slug"] for kb in after.json()] == ["music"]
        # The public listing must not leak registry bookkeeping.
        assert set(after.json()[0]) == {"slug", "name", "schema_name"}

    elif contract == "read-published-graph":
        _give_backing_database(backend_state)
        _publish(api_client, music_id)
        backend_state.graph.graph["concepts"].append({
            "concept_uuid": "concept-2", "label": "Jazz band", "type_name": "band",
        })
        backend_state.graph.graph["arrows"] = [{
            "arrow_uuid": "published-arrow",
            "source_concept_uuid": "concept-1", "target_concept_uuid": "concept-2",
        }]

        response = api_client.get("/public/knowledgebases/music/graph")

        assert response.status_code == 200
        assert response.json() == backend_state.graph.graph

    elif contract == "read-published-wiki":
        _give_backing_database(backend_state)
        _publish(api_client, music_id)

        response = api_client.get(
            "/public/knowledgebases/music/concepts/concept-1/wiki"
        )

        assert response.status_code == 200
        assert response.json()["wiki_content"] == "# Miles Davis"

    elif contract == "unpublished-is-absent":
        # The knowledgebase exists and has data; it simply was never published.
        graph = api_client.get("/public/knowledgebases/music/graph")
        wiki = api_client.get("/public/knowledgebases/music/concepts/concept-1/wiki")
        domains = api_client.get("/public/knowledgebases/music/domains")

        assert [graph.status_code, wiki.status_code, domains.status_code] == [404] * 3
        assert backend_state.graph.events == [], "an unpublished KB is never read"

    elif contract == "absent-and-unpublished-look-alike":
        unpublished = api_client.get("/public/knowledgebases/music/graph")
        del knowledgebases.knowledgebases[music_id]
        never_existed = api_client.get("/public/knowledgebases/music/graph")

        assert unpublished.status_code == never_existed.status_code == 404
        assert unpublished.json() == never_existed.json()

    elif contract == "withdrawal-takes-effect":
        _give_backing_database(backend_state)
        _publish(api_client, music_id)
        assert api_client.get("/public/knowledgebases/music/graph").status_code == 200

        _publish(api_client, music_id, published=False)

        assert api_client.get("/public/knowledgebases/music/graph").status_code == 404
        assert api_client.get("/public/knowledgebases").json() == []

    elif contract == "domain-projection":
        _give_backing_database(backend_state)
        _publish(api_client, music_id)
        _with_domains(backend_state, "domain", ["jazz", "rock"])
        backend_state.graph.graph["concepts"] = [
            {"concept_uuid": "c-jazz", "label": "Bebop", "type_name": "genre", "domain": "jazz"},
            {"concept_uuid": "c-rock", "label": "Punk", "type_name": "genre", "domain": "rock"},
            {"concept_uuid": "c-jazz-two", "label": "Swing", "type_name": "genre", "domain": "jazz"},
        ]
        backend_state.graph.graph["arrows"] = [
            {"arrow_uuid": "a-jazz", "source_concept_uuid": "c-jazz", "target_concept_uuid": "c-jazz-two"},
            {"arrow_uuid": "a-cross", "source_concept_uuid": "c-jazz", "target_concept_uuid": "c-rock"},
            {"arrow_uuid": "a-rock", "source_concept_uuid": "c-rock", "target_concept_uuid": "c-rock"},
        ]

        offered = api_client.get("/public/knowledgebases/music/domains")
        picked = api_client.get(
            "/public/knowledgebases/music/graph", params={"domain": ["jazz"]}
        )

        assert offered.status_code == 200
        assert offered.json() == {
            "name": "Music", "field_name": "domain", "values": ["jazz", "rock"],
        }
        assert picked.status_code == 200
        assert picked.json() == {
            "concepts": [
                {"concept_uuid": "c-jazz", "label": "Bebop", "type_name": "genre", "domain": "jazz"},
                {"concept_uuid": "c-jazz-two", "label": "Swing", "type_name": "genre", "domain": "jazz"},
            ],
            "arrows": [{"arrow_uuid": "a-jazz", "source_concept_uuid": "c-jazz", "target_concept_uuid": "c-jazz-two"}],
        }

    elif contract == "unpicked-domain-is-absent":
        _give_backing_database(backend_state)
        _publish(api_client, music_id)
        _with_domains(backend_state, "domain", ["jazz", "rock"])
        backend_state.graph.graph["concepts"] = [
            {"concept_uuid": "c-jazz", "label": "Bebop", "type_name": "genre", "domain": "jazz"},
            {"concept_uuid": "c-rock", "label": "Punk", "type_name": "genre", "domain": "rock"},
        ]
        backend_state.graph.graph["arrows"] = [
            {"arrow_uuid": "a-cross", "source_concept_uuid": "c-jazz", "target_concept_uuid": "c-rock"},
        ]
        backend_state.graph.wikis["c-rock"] = "# Punk"

        graph = api_client.get(
            "/public/knowledgebases/music/graph", params={"domain": ["jazz"]}
        )
        # The concept is not in the payload; it must not be readable around it
        # through its own wiki route either.
        wiki = api_client.get(
            "/public/knowledgebases/music/concepts/c-rock/wiki",
            params={"domain": ["jazz"]},
        )

        assert graph.status_code == 200
        assert graph.json() == {
            "concepts": [{"concept_uuid": "c-jazz", "label": "Bebop", "type_name": "genre", "domain": "jazz"}],
            "arrows": [],
        }
        assert wiki.status_code == 404

    elif contract == "private-routes-stay-closed":
        _publish(api_client, music_id)

        # Publishing must not loosen the account-authorized boundary.
        graph = api_client.get("/knowledgebases/music/graph")
        wiki = api_client.get("/knowledgebases/music/concepts/concept-1/wiki")

        assert graph.status_code == 401
        assert wiki.status_code == 401
        assert graph.headers["x-auth-error-code"] == "MISSING_TOKEN"

    elif contract == "read-never-creates":
        _publish(api_client, music_id)
        typedb = backend_state.typedb
        db_name = typedb.config.database_name("music")
        typedb.databases.discard(db_name)

        graph = api_client.get("/public/knowledgebases/music/graph")

        # These routes take no credential at all, so a GET must never create a
        # database or write a schema. A missing one is simply not readable.
        assert graph.status_code == 404
        assert db_name not in typedb.databases

    elif contract == "drafts-stay-private":
        _give_backing_database(backend_state)
        _publish(api_client, music_id)
        backend_state.graph.graph["concepts"] = [
            {"concept_uuid": "c-done", "label": "Finished", "type_name": "musician"},
            {"concept_uuid": "c-unplaced", "label": "Dragged out", "type_name": "musician", "is_unplaced": True},
            {"concept_uuid": "c-untyped", "label": "No type", "type_name": "unidentified_flying_concept"},
            {"concept_uuid": "c-placeholder", "label": "????", "type_name": "musician"},
        ]
        backend_state.graph.wikis["c-unplaced"] = "# Draft"

        graph = api_client.get("/public/knowledgebases/music/graph")
        wiki = api_client.get("/public/knowledgebases/music/concepts/c-unplaced/wiki")

        assert [c["concept_uuid"] for c in graph.json()["concepts"]] == ["c-done"]
        # Nor readable around the graph through its own route.
        assert wiki.status_code == 404

    elif contract == "entry-names-the-knowledgebase":
        _give_backing_database(backend_state)
        _publish(api_client, music_id)
        _with_domains(backend_state, "domain", ["jazz"])

        offered = api_client.get("/public/knowledgebases/music/domains")

        # The chooser is the first thing a visitor sees; it should name the
        # knowledgebase rather than show them its slug.
        assert offered.json()["name"] == "Music"

    elif contract == "domain-read-is-side-effect-free":
        _with_domains(backend_state, "domain", ["jazz", "rock"])
        _publish(api_client, music_id)

        response = api_client.get("/public/knowledgebases/music/domains")

        assert response.status_code == 200
        assert backend_state.graph_subsets.read_values_calls == 1
        assert backend_state.graph_subsets.list_values_calls == 0

    elif contract == "unknown-domain-is-rejected":
        _give_backing_database(backend_state)
        _with_domains(backend_state, "domain", ["jazz"])
        backend_state.graph.graph["concepts"][0]["domain"] = "archived"
        _publish(api_client, music_id)

        graph = api_client.get(
            "/public/knowledgebases/music/graph", params={"domain": "archived"}
        )
        wiki = api_client.get(
            "/public/knowledgebases/music/concepts/concept-1/wiki",
            params={"domain": "archived"},
        )

        assert graph.status_code == 400
        assert wiki.status_code == 400

    elif contract == "datastore-unavailable":
        _publish(api_client, music_id)
        backend_state.typedb.fail_database_operations = True
        try:
            response = api_client.get("/public/knowledgebases/music/graph")
        finally:
            backend_state.typedb.fail_database_operations = False

        assert response.status_code == 503
        assert response.json()["detail"] == "Public graph data is temporarily unavailable."

    else:
        raise AssertionError(f"Unknown public site contract '{contract}'")
