"""Registry role lookups remain complete and isolate each player's relations."""

from __future__ import annotations

import uuid
from collections.abc import Iterator

import pytest

from app.services import registry_queries
from app.services.graph_subset import GraphSubsetService
from app.services.team_membership import TeamMembershipService
from app.services.typedb import typedb_service
from app.services.user_registry import UserRegistryService
from app.typebridge.generated import registry_models as R


@pytest.fixture
def registry(monkeypatch: pytest.MonkeyPatch) -> Iterator[tuple[str, UserRegistryService, TeamMembershipService]]:
    database_name = f"test_relation_lookups_{uuid.uuid4().hex}"
    users = UserRegistryService()
    teams = TeamMembershipService()
    users._db_name = lambda: database_name  # type: ignore[method-assign]
    teams._db_name = lambda: database_name  # type: ignore[method-assign]
    try:
        users.ensure_registry()
        monkeypatch.setattr(registry_queries, "PAGE_SIZE", 1)
        yield database_name, users, teams
    finally:
        typedb_service.drop_database(database_name)


def _members(users: UserRegistryService, count: int) -> list[str]:
    return [
        users.create_user(f"member{index}@example.com", "member-password", f"Member {index}").user_id
        for index in range(count)
    ]


@pytest.mark.integration
def test_team_lists_contain_every_member_invitation_and_team(registry) -> None:
    _, users, teams = registry
    owner, *members = _members(users, 3)
    team = teams.create_team("Research", owner)
    for member in members:
        teams.add_member(team.team_id, member)
    invitations = {
        teams.create_invitation(team.team_id, f"invitee{index}@example.com", owner).invitation_id
        for index in range(3)
    }
    owned = {team.team_id} | {teams.create_team(f"Team {index}", owner).team_id for index in range(2)}

    assert {member.user_id for member in teams.list_members(team.team_id)} == {owner, *members}
    assert {invitation.invitation_id for invitation in teams.list_invitations(team.team_id)} == invitations
    assert {team.team_id for team in teams.list_teams_for_user(owner)} == owned


@pytest.mark.integration
def test_reinviting_reuses_the_pending_invitation_beyond_one_page(registry) -> None:
    _, users, teams = registry
    owner = users.create_user("owner@example.com", "owner-password", "Owner")
    team = teams.create_team("Research", owner.user_id)
    other_team = teams.create_team("Other", owner.user_id)
    pending = [
        teams.create_invitation(team.team_id, f"person{index}@example.com", owner.user_id)
        for index in range(3)
    ]
    other_pending = teams.create_invitation(other_team.team_id, "person0@example.com", owner.user_id)

    for invitation in pending:
        assert teams.find_pending_invitation(team.team_id, invitation.email) == invitation
        assert teams.create_invitation(team.team_id, invitation.email, owner.user_id) == invitation
    assert teams.find_pending_invitation(other_team.team_id, "person0@example.com") == other_pending


@pytest.mark.integration
def test_deleting_a_team_removes_every_membership_and_invitation(registry) -> None:
    database_name, users, teams = registry
    owner, *members = _members(users, 3)
    doomed = teams.create_team("Doomed", owner)
    kept = teams.create_team("Kept", owner)
    for member in members:
        teams.add_member(doomed.team_id, member)
    for index in range(3):
        teams.create_invitation(doomed.team_id, f"invitee{index}@example.com", owner)
    kept_invitation = teams.create_invitation(kept.team_id, "kept@example.com", owner)

    teams.delete_team(doomed.team_id)

    with typedb_service.open_database(database_name) as db:
        memberships = R.Membership.manager(db).all()
        invitations = R.Invitation.manager(db).all()
    assert [(m.team.team_id.value, m.member.user_id.value) for m in memberships] == [(kept.team_id, owner)]
    assert [invitation.invitation_id.value for invitation in invitations] == [kept_invitation.invitation_id]


def _catalog(db, kb_id: str, labels: list[str]) -> tuple[R.Knowledgebase, list[R.KnowledgebaseSubsetValue]]:
    kb = R.Knowledgebase(
        kb_id=R.KbId(kb_id),
        name=R.Name(kb_id),
        slug=R.Slug(kb_id),
        schema_name=R.SchemaName("demand"),
    )
    R.Knowledgebase.manager(db).insert(kb)
    relations = []
    for index, label in enumerate(labels):
        value = R.GraphSubsetValue(
            subset_value_id=R.SubsetValueId(f"{kb_id}-value-{index}"),
            field_name=R.FieldName("domain"),
            subset_label=R.SubsetLabel(label),
        )
        R.GraphSubsetValue.manager(db).insert(value)
        relation = R.KnowledgebaseSubsetValue(knowledgebase=kb, subset_value=value)
        R.KnowledgebaseSubsetValue.manager(db).insert(relation)
        relations.append(relation)
    return kb, relations


def _hydrated_iids(monkeypatch: pytest.MonkeyPatch, relation_cls) -> list[str]:
    """Observe native hydration without replacing queries or returned models."""
    hydrated = []
    attach_iid = relation_cls.attach_runtime_iid

    def record(relation, iid: str) -> None:
        attach_iid(relation, iid)
        hydrated.append(iid)

    monkeypatch.setattr(relation_cls, "attach_runtime_iid", record)
    return hydrated


@pytest.mark.integration
def test_keyless_catalog_reads_are_complete_and_knowledgebase_scoped(
    registry, monkeypatch: pytest.MonkeyPatch,
) -> None:
    database_name, _, _ = registry
    subsets = GraphSubsetService()
    subsets._db_name = lambda: database_name  # type: ignore[method-assign]
    with typedb_service.open_database(database_name) as db:
        with db.transaction("write") as tx:
            _, catalog = _catalog(tx, "target", ["Zulu", "Alpha", "Beta"])
            _catalog(tx, "other", ["Alpha", "Other"])
            _catalog(tx, "empty", [])
    hydrated = _hydrated_iids(monkeypatch, R.KnowledgebaseSubsetValue)

    context = subsets.read_values("target")

    assert context.field_name == "domain"
    assert [(value.value_id, value.value) for value in context.values] == [
        ("target-value-1", "Alpha"),
        ("target-value-2", "Beta"),
        ("target-value-0", "Zulu"),
    ]
    assert context.assigned_values == ()
    assert set(hydrated) == {relation.iid for relation in catalog}
    assert [value.value for value in subsets.read_values("other").values] == ["Alpha", "Other"]
    assert subsets.read_values("empty").values == ()


@pytest.mark.integration
def test_keyless_lookup_in_write_transaction_reads_and_deletes_own_insert(
    registry, monkeypatch: pytest.MonkeyPatch,
) -> None:
    database_name, _, _ = registry
    with typedb_service.open_database(database_name) as db:
        with db.transaction("write") as tx:
            kb, existing = _catalog(tx, "target", ["Existing"])
            other_kb, _ = _catalog(tx, "other", ["Other"])
        with db.transaction("write") as tx:
            value = R.GraphSubsetValue(
                subset_value_id=R.SubsetValueId("new-value"),
                field_name=R.FieldName("domain"),
                subset_label=R.SubsetLabel("New"),
            )
            R.GraphSubsetValue.manager(tx).insert(value)
            manager = R.KnowledgebaseSubsetValue.manager(tx)
            inserted = manager.insert(R.KnowledgebaseSubsetValue(knowledgebase=kb, subset_value=value))
            kept = manager.insert(R.KnowledgebaseSubsetValue(knowledgebase=other_kb, subset_value=value))
            hydrated = _hydrated_iids(monkeypatch, R.KnowledgebaseSubsetValue)

            matches = registry_queries.relations_with_players(tx, R.KnowledgebaseSubsetValue, knowledgebase=kb)
            assert {relation.iid for relation in matches} == {existing[0].iid, inserted.iid}
            assert {relation.knowledgebase.iid for relation in matches} == {kb.iid}
            assert set(hydrated) == {existing[0].iid, inserted.iid}
            found = registry_queries.first_relation_with_players(
                tx, R.KnowledgebaseSubsetValue, knowledgebase=kb, subset_value=value
            )
            assert isinstance(found, R.KnowledgebaseSubsetValue)
            assert found.iid == inserted.iid
            assert found.subset_value.iid == value.iid
            assert found.subset_value.subset_label.value == "New"

            manager.delete(found)

            assert registry_queries.relations_with_players(
                tx, R.KnowledgebaseSubsetValue, knowledgebase=kb, subset_value=value
            ) == []
            assert [relation.iid for relation in registry_queries.relations_with_players(
                tx, R.KnowledgebaseSubsetValue, knowledgebase=other_kb, subset_value=value
            )] == [kept.iid]
        assert [relation.iid for relation in registry_queries.relations_with_players(
            db, R.KnowledgebaseSubsetValue, knowledgebase=kb
        )] == [existing[0].iid]


@pytest.mark.integration
def test_keyed_lookup_in_write_transaction_reads_and_deletes_own_membership(
    registry, monkeypatch: pytest.MonkeyPatch,
) -> None:
    database_name, users, teams = registry
    owner, member_id = _members(users, 2)
    team_record = teams.create_team("Target", owner)
    other_team_record = teams.create_team("Other", owner)
    with typedb_service.open_database(database_name) as db:
        with db.transaction("write") as tx:
            team = R.Team.manager(tx).filter(team_id=R.TeamId(team_record.team_id)).first()
            other_team = R.Team.manager(tx).filter(team_id=R.TeamId(other_team_record.team_id)).first()
            member = R.User.manager(tx).filter(user_id=R.UserId(member_id)).first()
            manager = R.Membership.manager(tx)
            inserted = manager.insert(R.Membership(
                team=team, member=member, membership_id=R.MembershipId("inserted-membership"),
                is_owner=R.IsOwner(False),
            ))
            kept = manager.insert(R.Membership(
                team=other_team, member=member, membership_id=R.MembershipId("kept-membership"),
                is_owner=R.IsOwner(False),
            ))
            hydrated = _hydrated_iids(monkeypatch, R.Membership)

            found = registry_queries.first_relation_with_players(tx, R.Membership, team=team, member=member)

            assert isinstance(found, R.Membership)
            assert found.iid == inserted.iid
            assert found.member.iid == member.iid
            assert found.member.user_id.value == member_id
            assert found.team.iid == team.iid
            assert found.is_owner.value is False
            assert set(hydrated) == {inserted.iid}
            assert len(registry_queries.relations_with_players(tx, R.Membership, team=team)) == 2
            manager.delete(found)
            assert registry_queries.relations_with_players(tx, R.Membership, team=team, member=member) == []
            assert [relation.iid for relation in registry_queries.relations_with_players(
                tx, R.Membership, team=other_team, member=member
            )] == [kept.iid]
    assert {member.user_id for member in teams.list_members(team_record.team_id)} == {owner}
    assert {member.user_id for member in teams.list_members(other_team_record.team_id)} == {owner, member_id}


@pytest.mark.integration
def test_role_lookup_rejects_unstored_players(registry) -> None:
    database_name, _, _ = registry
    team = R.Team(team_id=R.TeamId("unstored"), name=R.Name("Unstored"))
    with typedb_service.open_database(database_name) as db:
        with pytest.raises(ValueError, match="stored model with an iid"):
            registry_queries.relations_with_players(db, R.Membership, team=team)
