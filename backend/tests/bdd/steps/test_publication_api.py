"""Publication API against real TypeDB (plans/published-site-contracts.md).

The registry, the graph databases and the capture/activation path are the
production ones. Only the collaboration server is played by the test: it hands
the backend a checkpoint it read from the graph, exactly as Hocuspocus does.
"""

from __future__ import annotations

import re
import threading
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace
from typing import Any
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pytest_bdd import given, parsers, scenarios, then, when

from app.services.graph_service import GraphService
from app.services import publication as publication_module
from app.services.publication import PublicationError
from app.typebridge.generated import registry_models as R


scenarios("../features/publication-api.feature")

CHECKPOINT_KEYS = ("kb_id", "data_epoch", "applied_sequence")


# ── helpers ──────────────────────────────────────────────────────


def _login(client: TestClient, email: str, password: str) -> dict[str, str]:
    response = client.post("/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['token']}"}


def _account(state: SimpleNamespace, client: TestClient, who: str) -> tuple[Any, dict[str, str]]:
    if who == "administrator":
        return state.admin, _login(client, state.admin_email, state.admin_password)
    if who == "member":
        return state.member, _login(client, state.member.email, state.member_password)
    assert who == "outsider", who
    return state.outsider, _login(client, state.outsider.email, state.outsider_password)


def _service(state: SimpleNamespace) -> dict[str, str]:
    return {"Authorization": f"Bearer {state.settings.hocuspocus_service_token}"}


def _kb(state: SimpleNamespace, scenario: dict[str, Any], name: str) -> Any:
    return state.music if name == "music" else scenario[name]


def _live_checkpoint(state: SimpleNamespace, kb: Any) -> dict[str, Any]:
    with state.typedb.open_database(state.typedb.config.database_name(kb.slug)) as db:
        checkpoint = GraphService(db, kb.schema_name, kb_id=kb.kb_id).get_snapshot()["checkpoint"]
    return {key: checkpoint[key] for key in CHECKPOINT_KEYS}


def _share(
    state: SimpleNamespace,
    client: TestClient,
    scenario: dict[str, Any],
    label: str,
    wiki: str | None = None,
) -> str:
    """A concept reaches the shared graph, as the collaboration service projects it."""
    checkpoint = _live_checkpoint(state, state.music)
    concept_uuid = str(uuid4())
    response = client.post(
        f"/internal/knowledgebases/{state.music.slug}/delta",
        headers=_service(state),
        json={
            "format_version": 1,
            "kb_id": checkpoint["kb_id"],
            "data_epoch": checkpoint["data_epoch"],
            "sequence": checkpoint["applied_sequence"] + 1,
            "batch_id": f"publication-{uuid4()}",
            "concepts": [{
                "concept_uuid": concept_uuid,
                "type_name": "musician",
                "label": label,
                "position_x": 1,
                "position_y": 2,
            }],
            "arrows": [],
            "wikis": [{"concept_uuid": concept_uuid, "wiki_content": wiki}] if wiki else [],
            "deleted_concepts": [],
            "deleted_arrows": [],
        },
    )
    assert response.status_code == 200, response.text
    scenario.setdefault("concepts", {})[label] = concept_uuid
    return concept_uuid


def _reserve(
    state: SimpleNamespace, client: TestClient, scenario: dict[str, Any], who: str, kb: Any, confirm: bool,
) -> Any:
    _user, headers = _account(state, client, who)
    response = client.post(
        f"/registry/knowledgebases/{kb.kb_id}/publication/attempts",
        headers=headers,
        json={"confirm_public": confirm},
    )
    scenario["response"] = response
    scenario.setdefault("attempts", {})[(who, kb.kb_id)] = response.json().get("attempt_id")
    if response.status_code == 201:
        scenario["attempt_id"] = response.json()["attempt_id"]
    return response


def _capture(
    state: SimpleNamespace, client: TestClient, scenario: dict[str, Any], who: str, kb: Any,
    attempt_id: str, checkpoint: dict[str, Any] | None = None,
) -> Any:
    user, _headers = _account(state, client, who)
    response = client.post(
        f"/internal/knowledgebases/{kb.slug}/publication/attempts/{attempt_id}/capture",
        headers=_service(state),
        json={"user_id": user.user_id, "checkpoint": checkpoint or _live_checkpoint(state, kb)},
    )
    scenario["response"] = response
    state.publications.wait_for_background()
    return response


def _status(state: SimpleNamespace, client: TestClient, kb: Any) -> dict[str, Any]:
    _user, headers = _account(state, client, "administrator")
    response = client.get(f"/registry/knowledgebases/{kb.kb_id}/publication", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def _public_slug(state: SimpleNamespace, kb: Any) -> str:
    slug = state.publications.public_slug_for_kb(kb.kb_id)
    assert slug is not None
    return slug


def _registry_count(state: SimpleNamespace, entity: Any) -> int:
    with state.typedb.open_database(state.registry_database_name) as db:
        with db.transaction("read") as tx:
            return len(entity.manager(tx).all())


def _publish(state: SimpleNamespace, client: TestClient, scenario: dict[str, Any], who: str, kb: Any) -> None:
    reserved = _reserve(state, client, scenario, who, kb, confirm=True)
    assert reserved.status_code == 201, reserved.text
    captured = _capture(state, client, scenario, who, kb, reserved.json()["attempt_id"])
    assert captured.status_code == 200, captured.text
    assert captured.json() == {"status": "captured"}
    scenario.setdefault("published_checkpoints", []).append(_live_checkpoint(state, kb))


def _active_snapshot(state: SimpleNamespace, kb: Any) -> Any:
    resolution = state.publications.resolve_site(_public_slug(state, kb))
    assert resolution.kind == "published", resolution
    return state.publications.load_snapshot(resolution.snapshot_id)


@pytest.fixture
def scenario(api_scenario_state: dict[str, Any]) -> dict[str, Any]:
    return api_scenario_state


@pytest.fixture
def state(real_backend_state: SimpleNamespace, real_api_client: TestClient) -> SimpleNamespace:
    # The client is requested so the app (and its routes) exist for every step.
    return real_backend_state


@pytest.fixture
def client(real_api_client: TestClient) -> TestClient:
    return real_api_client


# ── addresses ────────────────────────────────────────────────────


@given(parsers.parse('an administrator creates a "{schema}" knowledgebase named "{name}"'))
@when(parsers.parse('an administrator creates a "{schema}" knowledgebase named "{name}"'))
def create_knowledgebase(
    state: SimpleNamespace, client: TestClient, scenario: dict[str, Any], schema: str, name: str,
) -> None:
    _user, headers = _account(state, client, "administrator")
    response = client.post(
        "/registry/knowledgebases", headers=headers, json={"name": name, "schema_name": schema},
    )
    assert response.status_code == 201, response.text
    scenario["kb"] = state.knowledgebases.get_kb(response.json()["kb_id"])
    scenario["created_response"] = response.json()


@then(parsers.parse('its public address is "{address}"'))
def public_address_is(
    state: SimpleNamespace, client: TestClient, scenario: dict[str, Any], address: str,
) -> None:
    status = _status(state, client, scenario["kb"])
    assert status["public_slug"] == address
    assert status["public_url"] == state.settings.frontend_base_url.rstrip("/") + "/" + address
    assert status["state"] == "unpublished"
    assert status["has_unpublished_changes"] is None


@when(parsers.parse('the administrator renames the knowledgebase to "{name}"'))
def rename_created_knowledgebase(
    state: SimpleNamespace, client: TestClient, scenario: dict[str, Any], name: str,
) -> None:
    _user, headers = _account(state, client, "administrator")
    response = client.patch(
        f"/registry/knowledgebases/{scenario['kb'].kb_id}", headers=headers, json={"name": name},
    )
    assert response.status_code == 200, response.text


@then(parsers.parse('the address "{address}" shows an under construction page titled "{title}"'))
def address_is_under_construction(state: SimpleNamespace, address: str, title: str) -> None:
    resolution = state.publications.resolve_site(address)
    assert (resolution.kind, resolution.title, resolution.snapshot_id) == ("under_construction", title, None)


@when("the administrator deletes the knowledgebase")
def delete_created_knowledgebase(
    state: SimpleNamespace, client: TestClient, scenario: dict[str, Any],
) -> None:
    _user, headers = _account(state, client, "administrator")
    response = client.delete(f"/registry/knowledgebases/{scenario['kb'].kb_id}", headers=headers)
    assert response.status_code == 204, response.text


@then(parsers.parse('the address "{address}" is unknown to readers'))
def address_is_unknown(state: SimpleNamespace, address: str) -> None:
    assert state.publications.resolve_site(address).kind == "unknown"


@when(parsers.parse('{count:d} knowledgebases named "{name}" are given addresses at the same moment by two backends'))
def concurrent_allocation(state: SimpleNamespace, scenario: dict[str, Any], count: int, name: str) -> None:
    # Two service instances stand for two backend processes: they share no lock,
    # so only the registry's public_slug key can keep the labels apart.
    state.publications._ensure_schema()
    second = publication_module.PublicationService()
    second._ensure_schema()
    services = [state.publications, second]
    start = threading.Barrier(count)

    def allocate(index: int) -> str:
        start.wait()
        return services[index % 2].allocate_for_kb(f"race-kb-{index}", name)

    with ThreadPoolExecutor(max_workers=count) as pool:
        scenario["raced"] = list(pool.map(allocate, range(count)))


@then(parsers.parse('they hold {count:d} distinct addresses derived from "{base}"'))
def distinct_addresses(scenario: dict[str, Any], count: int, base: str) -> None:
    assert sorted(scenario["raced"]) == sorted([base, *(f"{base}-{n}" for n in range(2, count + 1))])


@given("a knowledgebase that predates public addresses and carries the old public flag")
def legacy_knowledgebase(state: SimpleNamespace, scenario: dict[str, Any]) -> None:
    kb = state.knowledgebases.create_kb("Legacy KB", "music")
    with state.typedb.open_database(state.registry_database_name) as db:
        with db.transaction("write") as tx:
            address = R.PublicAddress.manager(tx).filter(kb_id=R.KbId(kb.kb_id)).first()
            R.PublicAddress.manager(tx).delete(address)
            publication_state = R.PublicationState.manager(tx).filter(kb_id=R.KbId(kb.kb_id)).first()
            R.PublicationState.manager(tx).delete(publication_state)
            row = R.Knowledgebase.manager(tx).filter(kb_id=R.KbId(kb.kb_id)).first()
            row.is_published = R.IsPublished(True)
            R.Knowledgebase.manager(tx).update(row)
    assert state.publications.public_slug_for_kb(kb.kb_id) is None
    scenario["kb"] = kb


@when("the public addresses are backfilled twice")
def backfill_twice(state: SimpleNamespace, scenario: dict[str, Any]) -> None:
    scenario["backfills"] = (
        state.publications.backfill_addresses(),
        state.publications.backfill_addresses(),
    )


@then(parsers.parse("the first backfill assigned {first:d} address and the second assigned {second:d}"))
def backfill_counts(scenario: dict[str, Any], first: int, second: int) -> None:
    assert scenario["backfills"] == (first, second)


@then(parsers.parse('the knowledgebase has the address "{address}"'))
def kb_has_address(state: SimpleNamespace, scenario: dict[str, Any], address: str) -> None:
    assert state.publications.public_slug_for_kb(scenario["kb"].kb_id) == address


@then("nothing is published anywhere")
def nothing_published(state: SimpleNamespace) -> None:
    assert _registry_count(state, R.PublishedSnapshot) == 0
    with state.typedb.open_database(state.registry_database_name) as db:
        with db.transaction("read") as tx:
            assert all(item.active_snapshot_id is None for item in R.PublicationState.manager(tx).all())


@when("the administrator uses the old publication switch")
def old_switch(state: SimpleNamespace, client: TestClient, scenario: dict[str, Any]) -> None:
    _user, headers = _account(state, client, "administrator")
    scenario["response"] = client.put(
        f"/registry/knowledgebases/{state.music.kb_id}/publication",
        headers=headers, json={"is_published": True},
    )


@then("the old publication switch is refused")
def old_switch_refused(scenario: dict[str, Any]) -> None:
    assert scenario["response"].status_code == 405


@then(parsers.parse('the creation response and the knowledgebase list carry the public address "{address}"'))
def responses_carry_public_address(state: SimpleNamespace, client: TestClient, scenario: dict[str, Any], address: str) -> None:
    assert scenario["created_response"]["public_slug"] == address
    _user, headers = _account(state, client, "administrator")
    listed = client.get("/registry/knowledgebases", headers=headers)
    assert listed.status_code == 200, listed.text
    by_id = {item["kb_id"]: item for item in listed.json()}
    assert by_id[scenario["kb"].kb_id]["public_slug"] == address
    assert by_id[state.music.kb_id]["public_slug"] == _public_slug(state, state.music)
    renamed = client.patch(
        f"/registry/knowledgebases/{scenario['kb'].kb_id}", headers=headers, json={"name": "Renamed"},
    )
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["public_slug"] == address


@then("knowledgebase responses no longer carry a public flag")
def no_public_flag(state: SimpleNamespace, client: TestClient) -> None:
    _user, headers = _account(state, client, "administrator")
    listed = client.get("/registry/knowledgebases", headers=headers)
    assert listed.status_code == 200, listed.text
    assert listed.json()
    assert all("is_published" not in item for item in listed.json())


# ── reservations and permissions ─────────────────────────────────


@given(parsers.parse('a "demand" knowledgebase where Team A can see only the "{subset}" subset'))
def demand_partial(state: SimpleNamespace, client: TestClient, scenario: dict[str, Any], subset: str) -> None:
    create_knowledgebase(state, client, scenario, "demand", "Demand Partial")
    scenario["demand"] = scenario["kb"]
    _assign_team_a(state, client, scenario["demand"])
    state.graph_subsets.replace_team_assignments(scenario["demand"].kb_id, state.team_a.team_id, [subset])


@given('a "demand" knowledgebase where Team A can see every subset')
def demand_full(state: SimpleNamespace, client: TestClient, scenario: dict[str, Any]) -> None:
    create_knowledgebase(state, client, scenario, "demand", "Demand Full")
    scenario["demand"] = scenario["kb"]
    _assign_team_a(state, client, scenario["demand"])


def _assign_team_a(state: SimpleNamespace, client: TestClient, kb: Any) -> None:
    _user, headers = _account(state, client, "administrator")
    response = client.post(
        f"/registry/knowledgebases/{kb.kb_id}/teams", headers=headers, json={"team_id": state.team_a.team_id},
    )
    assert response.status_code == 201, response.text


@given(parsers.parse('publishing mode is "{mode}"'))
def publishing_mode(state: SimpleNamespace, monkeypatch: pytest.MonkeyPatch, mode: str) -> None:
    monkeypatch.setattr(state.settings, "publishing_mode", mode)
    monkeypatch.setattr(state.settings, "publishing_pilot_kb_ids", "some-other-kb")


@when(parsers.parse("the {who} reserves a publish of the {name} knowledgebase without confirming"))
def reserve_without_confirmation(
    state: SimpleNamespace, client: TestClient, scenario: dict[str, Any], who: str, name: str,
) -> None:
    _reserve(state, client, scenario, who, _kb(state, scenario, name), confirm=False)


@when(parsers.parse("the {who} reserves a publish of the {name} knowledgebase confirming"))
def reserve_confirming(
    state: SimpleNamespace, client: TestClient, scenario: dict[str, Any], who: str, name: str,
) -> None:
    _reserve(state, client, scenario, who, _kb(state, scenario, name), confirm=True)


@given(parsers.parse("the {who} has reserved a publish of the {name} knowledgebase"))
def has_reserved(
    state: SimpleNamespace, client: TestClient, scenario: dict[str, Any], who: str, name: str,
) -> None:
    response = _reserve(state, client, scenario, who, _kb(state, scenario, name), confirm=True)
    assert response.status_code == 201, response.text
    scenario["owner"] = who


@then(parsers.parse('the reservation is refused with {code:d} "{error_code}"'))
def reservation_refused(scenario: dict[str, Any], code: int, error_code: str) -> None:
    response = scenario["response"]
    assert response.status_code == code, response.text
    assert response.json()["detail"]["errorCode"] == error_code
    assert response.json()["detail"]["message"]


@then("the reservation is accepted")
def reservation_accepted(scenario: dict[str, Any]) -> None:
    response = scenario["response"]
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["attempt_id"]
    assert body["publication"]["attempt"]["attempt_id"] == body["attempt_id"]
    assert body["publication"]["attempt"]["status"] == "reserved"


@when("the member takes the music site down")
def member_takes_down(state: SimpleNamespace, client: TestClient, scenario: dict[str, Any]) -> None:
    _user, headers = _account(state, client, "member")
    scenario["response"] = client.delete(f"/registry/knowledgebases/{state.music.kb_id}/publication", headers=headers)


@then(parsers.parse('the takedown is refused with {code:d} "{error_code}"'))
def takedown_refused(scenario: dict[str, Any], code: int, error_code: str) -> None:
    assert scenario["response"].status_code == code
    assert scenario["response"].json()["detail"]["errorCode"] == error_code


@given("that reservation has expired")
def reservation_expired(state: SimpleNamespace, scenario: dict[str, Any]) -> None:
    with state.typedb.open_database(state.registry_database_name) as db:
        with db.transaction("write") as tx:
            entity = R.PublicationState.manager(tx).filter(kb_id=R.KbId(state.music.kb_id)).first()
            entity.attempt_expires_at_epoch = R.AttemptExpiresAtEpoch(1)
            R.PublicationState.manager(tx).update(entity)


@then("the member's earlier attempt can no longer be captured")
def earlier_attempt_superseded(state: SimpleNamespace, client: TestClient, scenario: dict[str, Any]) -> None:
    earlier = scenario["attempts"][("member", state.music.kb_id)]
    refused = _capture(state, client, scenario, "member", state.music, earlier)
    assert refused.status_code == 404, refused.text
    assert refused.json()["detail"]["errorCode"] == "ATTEMPT_NOT_FOUND"


@when(parsers.parse('the {who} reports the reserved attempt as failed with "{code}"'))
def report_failed(
    state: SimpleNamespace, client: TestClient, scenario: dict[str, Any], who: str, code: str,
) -> None:
    _user, headers = _account(state, client, who)
    scenario["response"] = client.post(
        f"/registry/knowledgebases/{state.music.kb_id}/publication/attempts/{scenario['attempt_id']}/fail",
        headers=headers, json={"error_code": code},
    )


@then(parsers.parse('the report is refused with {code:d} "{error_code}"'))
def report_refused(scenario: dict[str, Any], code: int, error_code: str) -> None:
    assert scenario["response"].status_code == code, scenario["response"].text
    assert scenario["response"].json()["detail"]["errorCode"] == error_code


# ── publishing ───────────────────────────────────────────────────


@given(parsers.parse('the music knowledgebase has a shared concept "{label}" with an article'))
def shared_concept_with_article(
    state: SimpleNamespace, client: TestClient, scenario: dict[str, Any], label: str,
) -> None:
    _share(state, client, scenario, label, wiki=f"# {label}\n\nTrumpeter. See [[Missing Person]].")


@when(parsers.parse('a teammate shares another concept "{label}" in the music knowledgebase'))
@given(parsers.parse('a teammate shares another concept "{label}" in the music knowledgebase'))
def teammate_shares(state: SimpleNamespace, client: TestClient, scenario: dict[str, Any], label: str) -> None:
    _share(state, client, scenario, label)


@when("the member publishes the music knowledgebase")
@given("the member has published the music knowledgebase")
def member_publishes(state: SimpleNamespace, client: TestClient, scenario: dict[str, Any]) -> None:
    _publish(state, client, scenario, "member", state.music)


@then(parsers.parse('readers see the music site published with the title "{title}"'))
def readers_see_published(state: SimpleNamespace, title: str) -> None:
    resolution = state.publications.resolve_site(_public_slug(state, state.music))
    assert resolution.kind == "published"
    assert resolution.title == title
    assert state.publications.is_active(resolution.public_slug, resolution.snapshot_id)


@then(parsers.parse('the published snapshot contains the concept "{label}" with its article'))
def snapshot_has_concept(state: SimpleNamespace, label: str) -> None:
    snapshot = _active_snapshot(state, state.music)
    matches = [concept for concept in snapshot.concepts if concept["label"] == label]
    assert len(matches) == 1
    assert matches[0]["has_article"] is True
    assert "<h1" in matches[0]["wiki_html"] and label in matches[0]["wiki_html"]
    assert snapshot.manifest["totals"]["concepts"] == len(snapshot.concepts)
    assert snapshot.manifest["title"] == "Music"


@then(parsers.parse('the published snapshot does not contain the concept "{label}"'))
def snapshot_lacks_concept(state: SimpleNamespace, label: str) -> None:
    assert label not in {concept["label"] for concept in _active_snapshot(state, state.music).concepts}


@then(parsers.parse('the editor sees that "{name}" published it and there are no unpublished changes'))
def editor_sees_publisher(state: SimpleNamespace, client: TestClient, name: str) -> None:
    status = _status(state, client, state.music)
    assert status["state"] == "published"
    assert status["last_published_by"] == name
    assert status["last_published_at"].endswith("Z")
    assert status["has_unpublished_changes"] is False
    assert status["attempt"]["status"] == "succeeded"
    assert status["can_take_down"] is True
    assert status["requires_confirmation"] is False


@then("the editor sees unpublished changes")
def editor_sees_changes(state: SimpleNamespace, client: TestClient) -> None:
    assert _status(state, client, state.music)["has_unpublished_changes"] is True


@when(parsers.parse('the administrator renames the {name} knowledgebase to "{title}"'))
def rename_named_knowledgebase(
    state: SimpleNamespace, client: TestClient, scenario: dict[str, Any], name: str, title: str,
) -> None:
    _user, headers = _account(state, client, "administrator")
    response = client.patch(
        f"/registry/knowledgebases/{_kb(state, scenario, name).kb_id}", headers=headers, json={"name": title},
    )
    assert response.status_code == 200, response.text


@when("the member reserves a publish of the music knowledgebase and the collaboration service reports the earlier checkpoint")
def capture_earlier_checkpoint(state: SimpleNamespace, client: TestClient, scenario: dict[str, Any]) -> None:
    reserved = _reserve(state, client, scenario, "member", state.music, confirm=True)
    assert reserved.status_code == 201, reserved.text
    _capture(
        state, client, scenario, "member", state.music, reserved.json()["attempt_id"],
        checkpoint=scenario["published_checkpoints"][0],
    )


@then(parsers.parse('the capture is refused with {code:d} "{error_code}"'))
def capture_refused(scenario: dict[str, Any], code: int, error_code: str) -> None:
    response = scenario["response"]
    assert response.status_code == code, response.text
    assert response.json()["detail"]["errorCode"] == error_code


@then("the earlier snapshot is still the published one")
def earlier_snapshot_active(state: SimpleNamespace, scenario: dict[str, Any]) -> None:
    snapshot = _active_snapshot(state, state.music)
    assert snapshot.manifest["checkpoint"] == scenario["published_checkpoints"][0]
    assert "John Coltrane" not in {concept["label"] for concept in snapshot.concepts}


@then(parsers.parse('the latest attempt is reported as failed with "{error_code}"'))
def latest_attempt_failed(state: SimpleNamespace, client: TestClient, error_code: str) -> None:
    attempt = _status(state, client, state.music)["attempt"]
    assert (attempt["status"], attempt["error_code"]) == ("failed", error_code)


# ── takedown races ───────────────────────────────────────────────


@when("the administrator takes the music site down")
def admin_takes_down(state: SimpleNamespace, client: TestClient, scenario: dict[str, Any]) -> None:
    _user, headers = _account(state, client, "administrator")
    response = client.delete(f"/registry/knowledgebases/{state.music.kb_id}/publication", headers=headers)
    assert response.status_code == 200, response.text
    assert response.json()["state"] == "unpublished"
    scenario["takedown"] = response.json()


@when("the collaboration service captures the reserved attempt")
def capture_reserved(state: SimpleNamespace, client: TestClient, scenario: dict[str, Any]) -> None:
    _capture(state, client, scenario, scenario["owner"], state.music, scenario["attempt_id"])


@then("readers see the music site under construction")
def readers_see_under_construction(state: SimpleNamespace) -> None:
    resolution = state.publications.resolve_site(_public_slug(state, state.music))
    assert (resolution.kind, resolution.snapshot_id) == ("under_construction", None)
    assert resolution.title == "Music"


@given("the collaboration service has detached the capture")
def detach_capture(state: SimpleNamespace, client: TestClient, scenario: dict[str, Any]) -> None:
    user, _headers = _account(state, client, scenario["owner"])
    scenario["captured"] = state.publications.capture_attempt(
        state.music.slug, scenario["attempt_id"], user.user_id, _live_checkpoint(state, state.music),
    )


@when("the replacement snapshot finishes building")
def finish_build(state: SimpleNamespace, scenario: dict[str, Any]) -> None:
    try:
        state.publications.build_and_activate(scenario["captured"])
    except PublicationError as exc:
        scenario["build_error"] = exc.error_code
    else:
        scenario["build_error"] = None


@then(parsers.parse('the build is refused with "{error_code}"'))
def build_refused(scenario: dict[str, Any], error_code: str) -> None:
    assert scenario["build_error"] == error_code


@then("no snapshot of the music knowledgebase is readable")
def no_snapshot_readable(state: SimpleNamespace, scenario: dict[str, Any]) -> None:
    with pytest.raises(LookupError):
        state.publications.load_snapshot(scenario["captured"].snapshot_id)
    assert not state.publications.is_active(_public_slug(state, state.music), scenario["captured"].snapshot_id)


@then(parsers.parse('the editor sees "{name}" as the last publisher of a site that is no longer published'))
def last_publisher_retained(state: SimpleNamespace, client: TestClient, name: str) -> None:
    status = _status(state, client, state.music)
    assert status["state"] == "unpublished"
    assert status["last_published_by"] == name
    assert status["last_published_at"] is not None
    assert status["requires_confirmation"] is True
    assert status["has_unpublished_changes"] is None


@then("the retired snapshot is deleted")
def retired_snapshot_deleted(state: SimpleNamespace) -> None:
    state.publications.wait_for_background()
    state.publications.cleanup_snapshots()
    assert _registry_count(state, R.PublishedSnapshot) == 0
    assert _registry_count(state, R.PublishedRecord) == 0


# ── editor bridge ────────────────────────────────────────────────


@then(parsers.parse('the member may open the concept "{label}" in the editor through the music address'))
def member_may_open_concept(state: SimpleNamespace, client: TestClient, scenario: dict[str, Any], label: str) -> None:
    _user, headers = _account(state, client, "member")
    concept_uuid = scenario["concepts"][label]
    response = client.get(
        f"/registry/knowledgebases/by-public-slug/{_public_slug(state, state.music)}/editor-access",
        headers=headers, params={"concept_uuid": concept_uuid},
    )
    assert response.status_code == 200, response.text
    assert response.json() == {
        "can_open": True,
        "editor_path": f"/{_public_slug(state, state.music)}/editor/concepts/{concept_uuid}",
    }


@then("the member is offered the knowledgebase when the concept no longer exists")
def member_offered_kb(state: SimpleNamespace, client: TestClient) -> None:
    _user, headers = _account(state, client, "member")
    response = client.get(
        "/registry/knowledgebases/by-public-slug/music/editor-access",
        headers=headers, params={"concept_uuid": str(uuid4())},
    )
    assert response.status_code == 200, response.text
    assert response.json()["editor_path"] == f"/{_public_slug(state, state.music)}/editor"
    assert response.json()["can_open"] is True


@then("the outsider may not open the music address in the editor")
def outsider_cannot_open(state: SimpleNamespace, client: TestClient) -> None:
    _user, headers = _account(state, client, "outsider")
    response = client.get("/registry/knowledgebases/by-public-slug/music/editor-access", headers=headers)
    assert response.status_code == 200, response.text
    assert response.json() == {"can_open": False, "editor_path": None}


@then("an unknown address answers 404 for editor access")
def unknown_address_editor_access(state: SimpleNamespace, client: TestClient) -> None:
    _user, headers = _account(state, client, "member")
    response = client.get("/registry/knowledgebases/by-public-slug/never-assigned/editor-access", headers=headers)
    assert response.status_code == 404


# ── resolving a knowledgebase from the editor routes ─────────────


def _resolve(state: SimpleNamespace, client: TestClient, who: str, **params: str) -> Any:
    _user, headers = _account(state, client, who)
    return client.get("/registry/knowledgebases/resolve", headers=headers, params=params)


@then(parsers.parse('the administrator resolves the public address "{address}" to that knowledgebase'))
def resolves_public_address(state: SimpleNamespace, client: TestClient, scenario: dict[str, Any], address: str) -> None:
    response = _resolve(state, client, "administrator", public_slug=address)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["kb_id"] == scenario["kb"].kb_id
    assert body["public_slug"] == address
    assert body["slug"] == scenario["kb"].slug


@then(parsers.parse('the administrator resolves the editor address "{editor_slug}" to that knowledgebase with public address "{address}"'))
def resolves_editor_address(
    state: SimpleNamespace, client: TestClient, scenario: dict[str, Any], editor_slug: str, address: str,
) -> None:
    response = _resolve(state, client, "administrator", slug=editor_slug)
    assert response.status_code == 200, response.text
    assert response.json()["kb_id"] == scenario["kb"].kb_id
    assert response.json()["public_slug"] == address


@then("resolving needs exactly one of the two addresses")
def resolving_needs_one_address(state: SimpleNamespace, client: TestClient) -> None:
    assert _resolve(state, client, "administrator").status_code == 422
    assert _resolve(state, client, "administrator", public_slug="music", slug="music").status_code == 422


@then(parsers.parse('the member resolves the music address through both the public and the editor address'))
def member_resolves_music(state: SimpleNamespace, client: TestClient) -> None:
    by_public = _resolve(state, client, "member", public_slug=_public_slug(state, state.music))
    by_editor = _resolve(state, client, "member", slug=state.music.slug)
    assert by_public.status_code == by_editor.status_code == 200
    assert by_public.json() == by_editor.json()
    assert by_public.json()["kb_id"] == state.music.kb_id


@then("the outsider is refused when resolving the music address")
def outsider_cannot_resolve(state: SimpleNamespace, client: TestClient) -> None:
    for params in ({"public_slug": _public_slug(state, state.music)}, {"slug": state.music.slug}):
        response = _resolve(state, client, "outsider", **params)
        assert response.status_code == 403, response.text
        assert response.headers["x-auth-error-code"] == "KB_ACCESS_DENIED"


@then("an unknown address cannot be resolved")
def unknown_cannot_be_resolved(state: SimpleNamespace, client: TestClient) -> None:
    assert _resolve(state, client, "administrator", public_slug="never-assigned").status_code == 404
    assert _resolve(state, client, "administrator", slug="never-assigned").status_code == 404


@then(parsers.parse('the address "{address}" can no longer be resolved'))
def deleted_cannot_be_resolved(state: SimpleNamespace, client: TestClient, scenario: dict[str, Any], address: str) -> None:
    assert _resolve(state, client, "administrator", public_slug=address).status_code == 404
    assert _resolve(state, client, "administrator", slug=scenario["kb"].slug).status_code == 404


# ── directory of published sites ─────────────────────────────────


@then("the directory of published sites is empty")
def directory_is_empty(state: SimpleNamespace) -> None:
    assert state.publications.list_published_sites() == []


@then(parsers.parse('the directory lists only the music site titled "{title}"'))
def directory_lists_music(state: SimpleNamespace, title: str) -> None:
    address = _public_slug(state, state.music)
    sites = state.publications.list_published_sites()
    assert len(sites) == 1, sites
    site = sites[0]
    assert site["public_slug"] == address
    assert site["title"] == title
    assert site["url"] == state.settings.frontend_base_url.rstrip("/") + "/" + address
    assert re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", site["last_published_at"])
