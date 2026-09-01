from __future__ import annotations

import uuid
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from type_bridge import Database, SchemaManager

from app.models.registry_schema import (
    CredentialToken,
    GraphSubsetValue,
    Invitation,
    IsAdmin,
    Knowledgebase,
    KnowledgebaseSubsetValue,
    Membership,
    PasswordHash,
    Team,
    TeamKnowledgebaseAssignment,
    TeamSubsetAssignment,
    User,
    UserEmail,
    UserId,
    UserName,
    register_registry_schema,
)
from app.services.team_membership import TeamMembershipService
from app.services.credential_tokens import issue_credential_token
from app.services.typedb import typedb_service
from app.services.user_registry import CredentialTokenError, LastAdminError, UserRegistryService
from app.utils.auth import RESET_TOKEN_TYPE, credential_token_digest, decode_password_reset_token
from app.utils.passwords import hash_password


TYPEDB_ADDRESS = f"{typedb_service.config.host}:{typedb_service.config.port}"


@pytest.fixture
def registry_database_name() -> Iterator[str]:
    database_name = f"test_credentials_{uuid.uuid4().hex}"
    typedb_service.ensure_named_database(database_name)
    try:
        yield database_name
    finally:
        typedb_service.drop_database(database_name)


def _service(database_name: str) -> UserRegistryService:
    service = UserRegistryService()
    service._db_name = lambda: database_name  # type: ignore[method-assign]
    service._address = lambda: TYPEDB_ADDRESS  # type: ignore[method-assign]
    return service
def _team_service(database_name: str) -> TeamMembershipService:
    service = TeamMembershipService()
    service._db_name = lambda: database_name  # type: ignore[method-assign]
    service._address = lambda: TYPEDB_ADDRESS  # type: ignore[method-assign]
    service._registry_ready = True
    return service




@pytest.mark.integration
def test_populated_pre_token_registry_upgrades_without_data_loss(
    registry_database_name: str,
) -> None:
    with Database(address=TYPEDB_ADDRESS, database=registry_database_name) as database:
        old_schema = SchemaManager(database)
        old_schema.register(
            User,
            Team,
            Knowledgebase,
            GraphSubsetValue,
            Membership,
            Invitation,
            TeamKnowledgebaseAssignment,
            KnowledgebaseSubsetValue,
            TeamSubsetAssignment,
        )
        old_schema.sync_schema(skip_if_exists=True)
        User.manager(database).put(User(
            user_id=UserId("legacy-user"),
            email=UserEmail("legacy@example.com"),
            name=UserName("Legacy"),
            password_hash=PasswordHash(hash_password("legacy-password")),
            is_admin=IsAdmin(True),
        ))
        register_registry_schema(database)

    service = _service(registry_database_name)
    service._registry_ready = True
    assert service.authenticate("legacy@example.com", "legacy-password") is not None
    token = issue_credential_token("legacy@example.com", RESET_TOKEN_TYPE, registry=service)
    claims = decode_password_reset_token(token)
    service.consume_credential_token(
        credential_token_digest(token),
        claims.email,
        claims.token_type,
        claims.expires_at_epoch,
        "upgraded-password",
    )
    assert service.authenticate("legacy@example.com", "upgraded-password") is not None


@pytest.mark.integration
def test_password_and_consumption_roll_back_together(
    registry_database_name: str,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    service = _service(registry_database_name)
    service.ensure_registry()
    service.create_user("member@example.com", "old-password", "Member")
    token = issue_credential_token("member@example.com", RESET_TOKEN_TYPE, registry=service)
    claims = decode_password_reset_token(token)
    original_manager = CredentialToken.manager

    class FailingTokenManager:
        def __init__(self, manager: object) -> None:
            self.manager = manager

        def __getattr__(self, name: str) -> object:
            return getattr(self.manager, name)

        def update(self, instance: object) -> object:
            raise RuntimeError("injected token update failure")

    monkeypatch.setattr(
        CredentialToken,
        "manager",
        classmethod(lambda _cls, connection: FailingTokenManager(original_manager(connection))),
    )

    with pytest.raises(RuntimeError, match="injected token update failure"):
        service.consume_credential_token(
            credential_token_digest(token),
            claims.email,
            claims.token_type,
            claims.expires_at_epoch,
            "new-password",
        )

    assert service.authenticate("member@example.com", "old-password") is not None
    assert service.authenticate("member@example.com", "new-password") is None


@pytest.mark.integration
def test_two_service_instances_allow_exactly_one_token_consumer(
    registry_database_name: str,
) -> None:
    issuer = _service(registry_database_name)
    issuer.ensure_registry()
    issuer.create_user("member@example.com", "old-password", "Member")
    token = issue_credential_token("member@example.com", RESET_TOKEN_TYPE, registry=issuer)
    claims = decode_password_reset_token(token)
    barrier = Barrier(2)

    def consume(password: str) -> str:
        service = _service(registry_database_name)
        service._registry_ready = True
        barrier.wait()
        try:
            service.consume_credential_token(
                credential_token_digest(token),
                claims.email,
                claims.token_type,
                claims.expires_at_epoch,
                password,
            )
            return "ok"
        except CredentialTokenError as error:
            return error.code

    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(consume, ["winner-one", "winner-two"]))

    assert sorted(results) == ["TOKEN_USED", "ok"]
    winners = [
        password
        for password in ("winner-one", "winner-two")
        if issuer.authenticate("member@example.com", password) is not None
    ]
    assert len(winners) == 1

@pytest.mark.integration
def test_refused_last_admin_deletion_preserves_membership_and_invitation(
    registry_database_name: str,
) -> None:
    users = _service(registry_database_name)
    users.ensure_registry()
    admin = users.create_user("admin@example.com", "admin-password", "Admin", True)
    teams = _team_service(registry_database_name)
    team = teams.create_team("Research", admin.user_id)
    invitation = teams.create_invitation(team.team_id, "invitee@example.com", admin.user_id)

    with pytest.raises(LastAdminError):
        users.delete_user(admin.user_id)

    assert teams.is_member(team.team_id, admin.user_id) is True
    assert teams.get_invitation(invitation.invitation_id) is not None


@pytest.mark.integration
def test_successful_user_deletion_removes_memberships_and_issued_invitations(
    registry_database_name: str,
) -> None:
    users = _service(registry_database_name)
    users.ensure_registry()
    users.create_user("admin@example.com", "admin-password", "Admin", True)
    member = users.create_user("member@example.com", "member-password", "Member")
    teams = _team_service(registry_database_name)
    team = teams.create_team("Research", member.user_id)
    invitation = teams.create_invitation(team.team_id, "invitee@example.com", member.user_id)

    users.delete_user(member.user_id)

    assert users.get_user_by_id(member.user_id) is None
    assert teams.is_member(team.team_id, member.user_id) is False
    assert teams.get_invitation(invitation.invitation_id) is None
