from __future__ import annotations

import time
from dataclasses import dataclass
from types import SimpleNamespace
from typing import Any

import pytest
import pytest_asyncio
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.config import Settings
from app.routers import (
    admin,
    auth as auth_router,
    graph_v2,
    knowledgebases,
    public,
    schema,
    teams,
)
from app.services import knowledgebase as knowledgebase_module
from app.services import credential_tokens as credential_tokens_module
from app.services import stream_maintenance as stream_maintenance_module
from app.services.knowledgebase import (
    AssignedTeamRecord,
    KnowledgebaseError,
    KnowledgebaseNotFoundError,
    KnowledgebaseRecord,
)
from app.services.collaboration_presence import PresenceUnavailableError
from app.services.typedb import TypeDBConfig
from app.services.team_membership import (
    InvitationNotActionableError,
    InvitationNotFoundError,
    InvitationRecord,
    MemberRecord,
    MembershipError,
    PermissionDeniedError,
    TeamNotFoundError,
    TeamRecord,
)
from app.services.user_registry import UserRecord, UserSpec
from app.utils import auth as auth_utils
from app.utils import deps
from app.utils.auth import normalize_team_slug

def pytest_bdd_apply_tag(tag: str, function: Any) -> Any:
    if tag in {"api_bdd", "migrated_api", "integration"}:
        return getattr(pytest.mark, tag)(function)
    return True



class FakeUserRegistry:
    def __init__(self) -> None:
        self.users: dict[str, UserRecord] = {
            "admin": UserRecord("admin", "admin@example.com", "Admin", True),
            "member": UserRecord("member", "member@example.com", "Member", False),
            "outsider": UserRecord("outsider", "outsider@example.com", "Outsider", False),
        }
        self.passwords = {
            "admin@example.com": "admin-password",
            "member@example.com": "member-password",
            "outsider@example.com": "outsider-password",
        }
        self.password_hashes = {
            email: f"hashed:{password}" for email, password in self.passwords.items()
        }
        self.reset_count = 0
        self.credential_tokens: dict[str, dict[str, object]] = {}
        self.next_user_id = 1

    def get_user_by_id(self, user_id: str) -> UserRecord | None:
        return self.users.get(user_id)

    def get_user_by_email(self, email: str) -> UserRecord | None:
        normalized = email.strip().lower()
        return next((user for user in self.users.values() if user.email == normalized), None)
    def create_user(
        self,
        email: str,
        password: str,
        name: str,
        is_admin: bool = False,
    ) -> UserRecord:
        from app.services.user_registry import DuplicateEmailError

        normalized = email.strip().lower()
        if self.get_user_by_email(normalized) is not None:
            raise DuplicateEmailError(f"A user with email '{normalized}' already exists.")
        user = UserRecord(f"created-{self.next_user_id}", normalized, name.strip(), is_admin)
        self.next_user_id += 1
        self.users[user.user_id] = user
        self.passwords[user.email] = password
        self.password_hashes[user.email] = f"hashed:{password}"
        return user

    def ensure_users(self, specs: list[UserSpec]) -> list[UserRecord]:
        return [
            self.create_user(spec.email, spec.password, spec.name, spec.is_admin)
            for spec in specs
            if self.get_user_by_email(spec.email) is None
        ]


    def list_users(self) -> list[UserRecord]:
        return list(self.users.values())

    def authenticate(self, email: str, password: str) -> UserRecord | None:
        user = self.get_user_by_email(email)
        if user is None or self.passwords.get(user.email) != password:
            return None
        return user

    def set_password(self, user_id: str, new_password: str) -> None:
        user = self.users[user_id]
        self.passwords[user.email] = new_password
        self.password_hashes[user.email] = f"hashed:{new_password}"

    def set_password_for_email(self, email: str, new_password: str) -> UserRecord:
        user = self.get_user_by_email(email)
        if user is None:
            raise LookupError(email)
        self.set_password(user.user_id, new_password)
        return user

    def store_credential_token(
        self,
        digest: str,
        subject_email: str,
        purpose: str,
        expires_at_epoch: int,
    ) -> None:
        self.credential_tokens[digest] = {
            "subject_email": subject_email,
            "purpose": purpose,
            "expires_at_epoch": expires_at_epoch,
            "consumed": False,
        }

    def consume_credential_token(
        self,
        digest: str,
        subject_email: str,
        purpose: str,
        expires_at_epoch: int,
        new_password: str,
    ) -> UserRecord:
        from app.services.user_registry import CredentialTokenInvalidError, CredentialTokenUsedError

        token = self.credential_tokens.get(digest)
        if (
            token is None
            or token["subject_email"] != subject_email
            or token["purpose"] != purpose
            or token["expires_at_epoch"] != expires_at_epoch
            or expires_at_epoch <= int(time.time())
        ):
            raise CredentialTokenInvalidError()
        if token["consumed"]:
            raise CredentialTokenUsedError()
        user = self.set_password_for_email(subject_email, new_password)
        token["consumed"] = True
        return user

    def reset_to_bootstrap_admin(self) -> None:
        admin = self.users["admin"]
        self.users = {admin.user_id: admin}
        self.passwords = {admin.email: self.passwords[admin.email]}
        self.password_hashes = {admin.email: self.password_hashes[admin.email]}
        self.credential_tokens.clear()
        self.reset_count += 1

    def peek_password_hash(self, email: str) -> str | None:
        return self.password_hashes.get(email.strip().lower())


class FakeTypeDBService:
    def __init__(self) -> None:
        self.config = TypeDBConfig(host="fake-typedb", port=1729, database_prefix="test_")
        self.databases: set[str] = set()
        self.graph_payloads: dict[str, dict[str, list[dict[str, Any]]]] = {}
        self.events: list[str] = []
        self.fail_database_operations = False

    def _check_available(self) -> None:
        if self.fail_database_operations:
            raise RuntimeError("fake TypeDB unavailable")

    def ensure_database(self, kb_slug: str) -> str:
        return self.ensure_named_database(self.config.database_name(kb_slug))

    def ensure_named_database(self, db_name: str) -> str:
        self._check_available()
        self.events.append(f"ensure:{db_name}")
        self.databases.add(db_name)
        self.graph_payloads.setdefault(db_name, {"concepts": [], "arrows": []})
        return db_name

    def database_exists(self, db_name: str) -> bool:
        self._check_available()
        self.events.append(f"exists:{db_name}")
        return db_name in self.databases

    def open_database(self, db_name: str) -> FakeDatabase:
        self._check_available()
        return FakeDatabase(db_name)

    def drop_database(self, db_name: str) -> None:
        self._check_available()
        self.events.append(f"drop:{db_name}")
        self.databases.discard(db_name)
        self.graph_payloads.pop(db_name, None)

    def drop_databases_with_prefix_except(
        self, database_prefix: str, excluded_names: set[str]
    ) -> None:
        self.events.append(f"drop-prefix:{database_prefix}")
        self.databases = {
            name
            for name in self.databases
            if not name.startswith(database_prefix) or name in excluded_names
        }
        self.graph_payloads = {
            name: payload for name, payload in self.graph_payloads.items()
            if name in self.databases
        }


class FakeKnowledgebaseService:
    KNOWN_SCHEMAS = {"music", "demand", "culinary"}

    def __init__(self, typedb: FakeTypeDBService) -> None:
        self.typedb = typedb
        music = KnowledgebaseRecord("kb-music", "Music", "music", "music")
        self.knowledgebases: dict[str, KnowledgebaseRecord] = {music.kb_id: music}
        self.teams = {
            "team-a": AssignedTeamRecord("team-a", "Team A"),
            "team-b": AssignedTeamRecord("team-b", "Team B"),
        }
        self.eligible: dict[tuple[str, str], set[str]] = {
            ("member", music.kb_id): {"team-a"}
        }
        self.next_id = 1
        self.fail_provisioning = False
        self.unloaded_rooms: list[str] = []
        self.mark_stale_count = 0
        self._legacy_assignments: set[tuple[str, str]] = set()

    def mark_registry_stale(self) -> None:
        self.mark_stale_count += 1

    def list_kbs(self) -> list[KnowledgebaseRecord]:
        return list(self.knowledgebases.values())

    def get_kb(self, kb_id: str) -> KnowledgebaseRecord | None:
        return self.knowledgebases.get(kb_id)

    def get_kb_by_slug(self, slug: str) -> KnowledgebaseRecord | None:
        normalized = normalize_team_slug(slug)
        return next(
            (kb for kb in self.knowledgebases.values() if kb.slug == normalized), None
        )

    def unload_kb_rooms_for_team(self, team_id: str) -> None:
        self.unloaded_rooms.append(team_id)

    def eligible_teams_for_user_in_kb(
        self, user_id: str, kb_id: str
    ) -> list[AssignedTeamRecord]:
        return [
            self.teams[team_id]
            for team_id in sorted(self.eligible.get((user_id, kb_id), set()))
        ]

    def user_can_access_kb(self, user_id: str, kb_id: str) -> bool:
        return bool(self.eligible.get((user_id, kb_id)))

    def kbs_for_user(self, user_id: str) -> list[KnowledgebaseRecord]:
        return [
            kb
            for kb in self.knowledgebases.values()
            if self.user_can_access_kb(user_id, kb.kb_id)
        ]

    def create_kb(self, name: str, schema_name: str) -> KnowledgebaseRecord:
        clean_name = name.strip()
        clean_schema = schema_name.strip().lower()
        if not clean_name:
            raise KnowledgebaseError("Knowledgebase name is required.")
        if clean_schema not in self.KNOWN_SCHEMAS:
            raise KnowledgebaseError(f"Unknown schema '{schema_name}'.")

        base = normalize_team_slug(clean_name) or "kb"
        slug = base
        suffix = 2
        while self.get_kb_by_slug(slug) is not None or (
            self.typedb.config.database_name(slug) in self.typedb.databases
        ):
            slug = f"{base}-{suffix}"
            suffix += 1

        record = KnowledgebaseRecord(
            f"kb-{self.next_id}", clean_name, slug, clean_schema
        )
        self.next_id += 1
        self.knowledgebases[record.kb_id] = record
        try:
            if self.fail_provisioning:
                raise RuntimeError("provisioning failed")
            self.typedb.ensure_database(slug)
        except Exception as exc:
            self.knowledgebases.pop(record.kb_id, None)
            raise KnowledgebaseError(
                f"Could not provision the backing database for '{slug}': {exc}"
            ) from exc
        return record

    def rename_kb(self, kb_id: str, name: str) -> KnowledgebaseRecord:
        record = self.knowledgebases.get(kb_id)
        if record is None:
            raise KnowledgebaseNotFoundError(f"Knowledgebase '{kb_id}' was not found.")
        clean_name = name.strip()
        if not clean_name:
            raise KnowledgebaseError("Knowledgebase name is required.")
        renamed = KnowledgebaseRecord(
            record.kb_id,
            clean_name,
            record.slug,
            record.schema_name,
            record.is_published,
        )
        self.knowledgebases[kb_id] = renamed
        return renamed

    def set_publication(self, kb_id: str, is_published: bool) -> KnowledgebaseRecord:
        record = self.knowledgebases.get(kb_id)
        if record is None:
            raise KnowledgebaseNotFoundError(f"Knowledgebase '{kb_id}' was not found.")
        updated = KnowledgebaseRecord(
            record.kb_id,
            record.name,
            record.slug,
            record.schema_name,
            bool(is_published),
        )
        self.knowledgebases[kb_id] = updated
        return updated

    def get_published_kb_by_slug(self, slug: str) -> KnowledgebaseRecord | None:
        record = self.get_kb_by_slug(slug)
        if record is None or not record.is_published:
            return None
        return record

    def list_published_kbs(self) -> list[KnowledgebaseRecord]:
        return [kb for kb in self.knowledgebases.values() if kb.is_published]

    def delete_kb(self, kb_id: str) -> None:
        record = self.knowledgebases.get(kb_id)
        if record is None:
            raise KnowledgebaseNotFoundError(f"Knowledgebase '{kb_id}' was not found.")
        self.unloaded_rooms.append(f"kb-{record.slug}")
        self.typedb.drop_database(self.typedb.config.database_name(record.slug))
        del self.knowledgebases[kb_id]

    def migrate_legacy_team_containers(
        self, legacy_teams: list[tuple[str, str]]
    ) -> dict[str, int]:
        created = {"knowledgebases": 0, "teams": 0, "assignments": 0}
        for raw_slug, raw_schema in legacy_teams:
            slug = normalize_team_slug(raw_slug)
            schema_name = raw_schema.strip().lower()
            if not slug or schema_name not in self.KNOWN_SCHEMAS:
                continue

            existing = self.get_kb_by_slug(slug)
            if existing is None:
                existing = KnowledgebaseRecord(
                    f"kb-{self.next_id}", slug, slug, schema_name
                )
                self.next_id += 1
                self.knowledgebases[existing.kb_id] = existing
                created["knowledgebases"] += 1

            team_id = f"legacy-{slug}"
            if team_id not in self.teams:
                self.teams[team_id] = AssignedTeamRecord(team_id, slug)
                created["teams"] += 1

            key = (team_id, existing.kb_id)
            if key not in self._legacy_assignments:
                self._legacy_assignments.add(key)
                created["assignments"] += 1

            self.typedb.ensure_database(slug)
        return created


class FakeGraphService:
    def __init__(self) -> None:
        self.graph = {
            "concepts": [
                {
                    "concept_uuid": "concept-1",
                    "type_name": "musician",
                    "label": "Miles Davis",
                }
            ],
            "arrows": [],
        }
        self.wikis = {"concept-1": "# Miles Davis"}
        self.events: list[str] = []
        self.has_data = True
        self.get_full_graph_calls = 0
        self.checkpoint = {"kb_id": "kb-music", "data_epoch": "test-epoch", "applied_sequence": 0, "applied_batch_id": None}

    def get_full_graph(self) -> dict[str, list[dict[str, Any]]]:
        self.events.append("get-full-graph")
        self.get_full_graph_calls += 1
        return {
            "concepts": [dict(item) for item in self.graph["concepts"]],
            "arrows": [dict(item) for item in self.graph["arrows"]],
        }

    def get_snapshot(self) -> dict[str, Any]:
        return {**self.get_full_graph(), "checkpoint": dict(self.checkpoint)}

    def apply_delta(self, batch: dict[str, Any]) -> dict[str, Any]:
        self.events.append("apply-delta")
        for collection, identity, deleted in (("concepts", "concept_uuid", "deleted_concepts"), ("arrows", "arrow_uuid", "deleted_arrows")):
            records = {item[identity]: dict(item) for item in self.graph[collection]}
            for record in batch[collection]:
                records[record[identity]] = {**records.get(record[identity], {}), **record}
            for key in batch[deleted]:
                records.pop(key, None)
            self.graph[collection] = list(records.values())
        for entry in batch["wikis"]:
            self.wikis[entry["concept_uuid"]] = entry["wiki_content"]
        self.checkpoint.update(kb_id=batch["kb_id"], data_epoch=batch["data_epoch"], applied_sequence=batch["sequence"], applied_batch_id=batch["batch_id"])
        return {"checkpoint": dict(self.checkpoint), "timings": {}}

    def get_wiki_content(self, concept_uuid: str) -> str | None:
        self.events.append(f"get-wiki:{concept_uuid}")
        return self.wikis.get(concept_uuid)


    def has_any_concept(self) -> bool:
        self.events.append("has-any-concept")
        return self.has_data
class FakeCollaborationPresence:
    """Stands in for Hocuspocus's /presence control route."""

    def __init__(self) -> None:
        self.rooms: list[dict[str, object]] = []
        self.available = True

    def fetch(self) -> dict[str, object]:
        if not self.available:
            raise PresenceUnavailableError("collaboration server did not answer")
        return {"generatedAt": "2026-11-12T10:06:00Z", "rooms": self.rooms}


class FakeEmailService:
    def __init__(self) -> None:
        self.messages: list[dict[str, str]] = []

    def send_password_reset(self, recipient: str, token: str) -> None:
        self.messages.append({"kind": "reset", "recipient": recipient, "token": token})

    def send_invite(self, recipient: str, token: str, *, inviter_name: str) -> None:
        self.messages.append({
            "kind": "invite",
            "recipient": recipient,
            "token": token,
            "inviter_name": inviter_name,
        })

    def send_team_invite(
        self,
        recipient: str,
        token: str,
        decline_token: str,
        *,
        team_name: str,
        inviter_name: str,
    ) -> None:
        self.messages.append({
            "kind": "team_invite",
            "recipient": recipient,
            "token": token,
            "decline_token": decline_token,
            "team_name": team_name,
            "inviter_name": inviter_name,
        })




class FakeTeamRegistry:
    def __init__(self) -> None:
        self.legacy: list[SimpleNamespace] = []

    def list_all(self) -> list[SimpleNamespace]:
        return list(self.legacy)


class FakeTeamMembershipService:
    def __init__(self) -> None:
        self.mark_stale_count = 0
        self.teams: dict[str, TeamRecord] = {}
        self.members: dict[str, dict[str, bool]] = {}
        self.invitations: dict[str, InvitationRecord] = {}
        self.next_team_id = 1
        self.next_invitation_id = 1

    def mark_registry_stale(self) -> None:
        self.mark_stale_count += 1

    def create_team(self, name: str, creator_user_id: str) -> TeamRecord:
        team = TeamRecord(f"team-{self.next_team_id}", name.strip())
        self.next_team_id += 1
        self.teams[team.team_id] = team
        self.members[team.team_id] = {creator_user_id: True}
        return team

    def list_teams(self) -> list[TeamRecord]:
        return list(self.teams.values())

    def list_teams_for_user(self, user_id: str) -> list[TeamRecord]:
        return [team for team in self.teams.values() if user_id in self.members[team.team_id]]

    def _require_team(self, team_id: str) -> TeamRecord:
        team = self.teams.get(team_id)
        if team is None:
            raise TeamNotFoundError(f"Team '{team_id}' was not found.")
        return team

    def _authorized(self, team_id: str, actor_user_id: str, actor_is_admin: bool) -> bool:
        return actor_is_admin or actor_user_id in self.members.get(team_id, {})

    def get_team_authorized(self, team_id: str, actor_user_id: str, actor_is_admin: bool) -> TeamRecord:
        team = self._require_team(team_id)
        if not self._authorized(team_id, actor_user_id, actor_is_admin):
            raise PermissionDeniedError("Not permitted.")
        return team

    def rename_team_authorized(
        self, team_id: str, name: str, actor_user_id: str, actor_is_admin: bool
    ) -> TeamRecord:
        team = self._require_team(team_id)
        if not actor_is_admin and not self.members[team_id].get(actor_user_id, False):
            raise PermissionDeniedError("Not permitted.")
        renamed = TeamRecord(team_id, name.strip())
        self.teams[team_id] = renamed
        return renamed

    def delete_team_authorized(self, team_id: str, actor_user_id: str, actor_is_admin: bool) -> None:
        self._require_team(team_id)
        if not actor_is_admin and not self.members[team_id].get(actor_user_id, False):
            raise PermissionDeniedError("Not permitted.")
        del self.teams[team_id]
        self.members.pop(team_id, None)
        self.invitations = {
            key: invitation
            for key, invitation in self.invitations.items()
            if invitation.team_id != team_id
        }

    def list_members_authorized(
        self, team_id: str, actor_user_id: str, actor_is_admin: bool
    ) -> list[MemberRecord]:
        self.get_team_authorized(team_id, actor_user_id, actor_is_admin)
        return [MemberRecord(user_id, owner) for user_id, owner in self.members[team_id].items()]

    def add_member(self, team_id: str, user_id: str, is_owner: bool = False) -> MemberRecord:
        self._require_team(team_id)
        self.members[team_id][user_id] = is_owner
        return MemberRecord(user_id, is_owner)

    def remove_member_authorized(
        self, team_id: str, user_id: str, actor_user_id: str, actor_is_admin: bool
    ) -> None:
        self.get_team_authorized(team_id, actor_user_id, actor_is_admin)
        if not actor_is_admin and not self.members[team_id].get(actor_user_id, False):
            raise PermissionDeniedError("Not permitted.")
        self.members[team_id].pop(user_id, None)

    def set_owner_authorized(
        self,
        team_id: str,
        user_id: str,
        is_owner: bool,
        actor_user_id: str,
        actor_is_admin: bool,
    ) -> MemberRecord:
        self.get_team_authorized(team_id, actor_user_id, actor_is_admin)
        if not actor_is_admin and not self.members[team_id].get(actor_user_id, False):
            raise PermissionDeniedError("Not permitted.")
        if user_id not in self.members[team_id]:
            raise MembershipError(f"User '{user_id}' is not a member.")
        self.members[team_id][user_id] = is_owner
        return MemberRecord(user_id, is_owner)

    def create_invitation_authorized(
        self, team_id: str, email: str, inviter_user_id: str, inviter_is_admin: bool
    ) -> tuple[InvitationRecord, TeamRecord]:
        team = self.get_team_authorized(team_id, inviter_user_id, inviter_is_admin)
        invitation = InvitationRecord(
            f"invitation-{self.next_invitation_id}",
            team_id,
            email.strip().lower(),
            "pending",
            inviter_user_id,
            int(time.time()) + 3600,
        )
        self.next_invitation_id += 1
        self.invitations[invitation.invitation_id] = invitation
        return invitation, team

    def list_invitations_authorized(
        self, team_id: str, actor_user_id: str, actor_is_admin: bool
    ) -> list[InvitationRecord]:
        self.get_team_authorized(team_id, actor_user_id, actor_is_admin)
        return [item for item in self.invitations.values() if item.team_id == team_id]

    def get_invitation(self, invitation_id: str) -> InvitationRecord | None:
        return self.invitations.get(invitation_id)

    def _set_invitation_status(self, invitation_id: str, status: str) -> InvitationRecord:
        invitation = self.invitations.get(invitation_id)
        if invitation is None:
            raise InvitationNotFoundError(f"Invitation '{invitation_id}' was not found.")
        if invitation.status != "pending":
            raise InvitationNotActionableError("Invitation is no longer actionable.")
        updated = InvitationRecord(
            invitation.invitation_id,
            invitation.team_id,
            invitation.email,
            status,
            invitation.invited_by_user_id,
            invitation.expires_at_epoch,
        )
        self.invitations[invitation_id] = updated
        return updated

    def accept_invitation(self, invitation_id: str, user_id: str) -> MemberRecord:
        invitation = self._set_invitation_status(invitation_id, "accepted")
        self.members[invitation.team_id][user_id] = False
        return MemberRecord(user_id, False)

    def decline_invitation(self, invitation_id: str) -> InvitationRecord:
        return self._set_invitation_status(invitation_id, "declined")

    def revoke_invitation_authorized(
        self, invitation_id: str, actor_user_id: str, actor_is_admin: bool
    ) -> InvitationRecord:
        invitation = self.invitations.get(invitation_id)
        if invitation is None:
            raise InvitationNotFoundError(f"Invitation '{invitation_id}' was not found.")
        self.get_team_authorized(invitation.team_id, actor_user_id, actor_is_admin)
        return self._set_invitation_status(invitation_id, "revoked")

    def expire_invitation(self, invitation_id: str) -> InvitationRecord:
        return self._set_invitation_status(invitation_id, "expired")


class FakeGraphSubsetService:
    def __init__(self) -> None:
        # Off by default so every existing test keeps the shape it asserted on;
        # the public-site tests switch a domain axis on explicitly.
        self.field_name: str | None = None
        self.values: list[str] = []
        self.list_values_calls = 0
        self.read_values_calls = 0

    def team_context(self, kb_id: str, team_id: str | None) -> SimpleNamespace:
        return SimpleNamespace(
            assigned_values=(),
            to_public_dict=lambda: {
                "field_name": None,
                "values": [],
                "assigned_values": [],
            },
        )

    def _context(self) -> SimpleNamespace:
        field_name = self.field_name
        values = list(self.values)
        return SimpleNamespace(
            assigned_values=(),
            to_public_dict=lambda: {
                "field_name": field_name,
                "values": [
                    {"value_id": f"value-{value}", "value": value} for value in values
                ],
                "assigned_values": [],
            },
        )

    def list_values(self, kb_id: str) -> SimpleNamespace:
        self.list_values_calls += 1
        return self._context()

    def read_values(self, kb_id: str) -> SimpleNamespace:
        self.read_values_calls += 1
        return self._context()


class FakeDatabase:
    def __init__(self, database: str) -> None:
        self.database = database

    def __enter__(self) -> FakeDatabase:
        return self

    def __exit__(self, *_: object) -> None:
        return None


@dataclass
class BackendState:
    app: FastAPI
    settings: Settings
    users: FakeUserRegistry
    knowledgebases: FakeKnowledgebaseService
    graph: FakeGraphService
    graph_subsets: FakeGraphSubsetService
    typedb: FakeTypeDBService
    team_registry: FakeTeamRegistry
    team_memberships: FakeTeamMembershipService
    email: FakeEmailService
    presence: FakeCollaborationPresence


def create_test_app(monkeypatch: pytest.MonkeyPatch) -> BackendState:
    """Mount backend routers without importing ``app.main`` or running lifespan."""

    settings = Settings(
        jwt_secret="test-jwt-secret",
        allow_test_reset=False,
        hocuspocus_service_token="test-service-token",
        typedb_database_prefix="test_",
    )
    fake_typedb = FakeTypeDBService()
    fake_users = FakeUserRegistry()
    fake_knowledgebases = FakeKnowledgebaseService(fake_typedb)
    fake_graph = FakeGraphService()
    fake_team_registry = FakeTeamRegistry()
    fake_team_memberships = FakeTeamMembershipService()
    fake_graph_subsets = FakeGraphSubsetService()
    fake_email = FakeEmailService()
    fake_presence = FakeCollaborationPresence()

    for module in (auth_router, auth_utils, deps, knowledgebases, knowledgebase_module, stream_maintenance_module, teams):
        monkeypatch.setattr(module, "get_settings", lambda: settings)

    monkeypatch.setattr(deps, "user_registry_service", fake_users)
    monkeypatch.setattr(auth_router, "user_registry_service", fake_users)
    monkeypatch.setattr(auth_router, "knowledgebase_service", fake_knowledgebases)
    monkeypatch.setattr(auth_router, "typedb_service", fake_typedb)
    monkeypatch.setattr(auth_router, "team_membership_service", fake_team_memberships)
    monkeypatch.setattr(auth_router, "email_service", fake_email)
    monkeypatch.setattr(credential_tokens_module, "user_registry_service", fake_users)
    monkeypatch.setattr(admin, "user_registry_service", fake_users)
    monkeypatch.setattr(admin, "email_service", fake_email)
    monkeypatch.setattr(admin, "collaboration_presence", fake_presence)
    monkeypatch.setattr(admin, "knowledgebase_service", fake_knowledgebases)
    monkeypatch.setattr(teams, "user_registry_service", fake_users)
    monkeypatch.setattr(teams, "team_membership_service", fake_team_memberships)
    monkeypatch.setattr(teams, "knowledgebase_service", fake_knowledgebases)
    monkeypatch.setattr(teams, "email_service", fake_email)

    monkeypatch.setattr(graph_v2, "knowledgebase_service", fake_knowledgebases)
    monkeypatch.setattr(graph_v2, "typedb_service", fake_typedb)
    monkeypatch.setattr(
        graph_v2,
        "apply_schema",
        lambda _schema, db_name: fake_typedb.ensure_named_database(db_name),
    )
    def graph_service(_db: Any, _schema: str, *, kb_id: str | None = None) -> FakeGraphService:
        if kb_id:
            fake_graph.checkpoint["kb_id"] = kb_id
        return fake_graph
    monkeypatch.setattr(graph_v2, "GraphService", graph_service)
    monkeypatch.setattr(knowledgebases, "knowledgebase_service", fake_knowledgebases)
    monkeypatch.setattr(knowledgebases, "typedb_service", fake_typedb)
    monkeypatch.setattr(knowledgebases, "team_registry_service", fake_team_registry)
    monkeypatch.setattr(knowledgebases, "graph_subset_service", fake_graph_subsets)
    monkeypatch.setattr(schema, "knowledgebase_service", fake_knowledgebases)
    monkeypatch.setattr(schema, "graph_subset_service", fake_graph_subsets)
    monkeypatch.setattr(public, "knowledgebase_service", fake_knowledgebases)
    monkeypatch.setattr(public, "typedb_service", fake_typedb)
    monkeypatch.setattr(public, "GraphService", lambda _db, _schema: fake_graph)
    monkeypatch.setattr(public, "graph_subset_service", fake_graph_subsets)

    app = FastAPI()
    app.include_router(auth_router.router, prefix="/auth", tags=["auth"])
    app.include_router(admin.router, prefix="/admin", tags=["admin"])
    app.include_router(teams.router, prefix="/registry/teams", tags=["teams"])
    app.include_router(
        knowledgebases.router,
        prefix="/registry/knowledgebases",
        tags=["knowledgebases"],
    )
    app.include_router(schema.router)
    app.include_router(graph_v2.router, tags=["graph-v2"])
    app.include_router(public.router, tags=["public-site"])
    return BackendState(
        app=app,
        settings=settings,
        users=fake_users,
        knowledgebases=fake_knowledgebases,
        graph=fake_graph,
        graph_subsets=fake_graph_subsets,
        typedb=fake_typedb,
        team_registry=fake_team_registry,
        team_memberships=fake_team_memberships,
        email=fake_email,
        presence=fake_presence,
    )


@pytest.fixture
def backend_state(monkeypatch: pytest.MonkeyPatch) -> BackendState:
    return create_test_app(monkeypatch)


@pytest_asyncio.fixture
async def client(backend_state: BackendState):
    async with AsyncClient(
        transport=ASGITransport(app=backend_state.app),
        base_url="http://test",
    ) as test_client:
        yield test_client
