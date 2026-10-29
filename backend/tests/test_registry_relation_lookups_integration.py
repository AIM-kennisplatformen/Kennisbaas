"""Registry relation lookups stay complete when a player has more relations
than one query page holds. The page size is lowered so a few records suffice."""

from __future__ import annotations

import uuid
from collections.abc import Iterator

import pytest

from app.services import registry_queries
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
