"""TypeDB-backed teams / membership / invitation service (issue #43).

Persists ``Team`` and ``User`` (entities) plus ``Membership`` and
``Invitation`` (relations) in the shared registry database (issue #82). Mirrors
the structure of ``UserRegistryService``: a module-level singleton,
per-operation short-lived ``Database`` connections, an in-process lock around
writes, and ensure-on-use of the schema.

Teams are global. The creator of a team becomes an owner; a team may have
multiple owners. Membership is a ``Membership`` relation between a ``User`` and
a ``Team``. Membership is granted via ``Invitation`` relations that are pending
until accepted, declined, revoked or expired. None of this touches the legacy
slug-based team/document login path (that lives in ``team_registry`` / #44).

The schema now uses real TypeDB relations (not string foreign keys): joins are
role-player traversals rather than attribute filters. Because type-bridge does
not add a role player to an existing relation via ``update``, accepting an
invitation is done as a delete + re-insert with the ``invitee`` role set.
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from threading import Lock

from type_bridge import Database

from app.config import get_settings
from app.models.registry_schema import (
    INVITATION_ACCEPTED,
    INVITATION_DECLINED,
    INVITATION_EXPIRED,
    INVITATION_PENDING,
    INVITATION_REVOKED,
    INVITATION_TERMINAL_STATUSES,
    ExpiresAtEpoch,
    Invitation,
    InvitationId,
    InvitationStatus,
    InvitedByUserId,
    IsOwner,
    Membership,
    MembershipId,
    TargetEmail,
    Team,
    TeamId,
    TeamKnowledgebaseAssignment,
    TeamName,
    TeamSubsetAssignment,
    User,
    UserEmail,
    UserId,
    register_registry_schema,
)
from app.services.typedb import typedb_service
from app.services.user_registry import normalize_email
from app.utils.identifiers import (
    new_invitation_id,
    new_membership_id,
    new_team_id,
)


# ── Records ──────────────────────────────────────────────────────


@dataclass(frozen=True)
class TeamRecord:
    team_id: str
    name: str

    def to_public_dict(self) -> dict[str, object]:
        return {"team_id": self.team_id, "name": self.name}


@dataclass(frozen=True)
class MemberRecord:
    user_id: str
    is_owner: bool

    def to_public_dict(self) -> dict[str, object]:
        return {"user_id": self.user_id, "is_owner": self.is_owner}


@dataclass(frozen=True)
class InvitationRecord:
    invitation_id: str
    team_id: str
    email: str
    status: str
    invited_by_user_id: str
    expires_at_epoch: int

    def to_public_dict(self) -> dict[str, object]:
        return {
            "invitation_id": self.invitation_id,
            "team_id": self.team_id,
            "email": self.email,
            "status": self.status,
            "invited_by_user_id": self.invited_by_user_id,
            "expires_at_epoch": self.expires_at_epoch,
        }


# ── Errors ───────────────────────────────────────────────────────


class TeamNotFoundError(LookupError):
    """Raised when a team cannot be located by id."""


class InvitationNotFoundError(LookupError):
    """Raised when an invitation cannot be located."""


class InvitationNotActionableError(ValueError):
    """Raised when an invitation is no longer pending (already terminal/expired)."""


class PermissionDeniedError(PermissionError):
    """Raised when the actor is not allowed to perform an operation (AC-7)."""


class MembershipError(ValueError):
    """Raised for invalid membership operations (e.g. target not a member)."""


class TeamMembershipService:
    def __init__(self) -> None:
        self._lock = Lock()
        self._registry_ready = False

    # ── Connection helpers ───────────────────────────────────────

    def _address(self) -> str:
        return f"{typedb_service.config.host}:{typedb_service.config.port}"

    def _db_name(self) -> str:
        return get_settings().registry_database_name

    def ensure_registry(self) -> None:
        if self._registry_ready:
            return
        with self._lock:
            if self._registry_ready:
                return
            db_name = typedb_service.ensure_named_database(self._db_name())
            with Database(address=self._address(), database=db_name) as db:
                register_registry_schema(db)
            self._registry_ready = True

    def mark_registry_stale(self) -> None:
        self._registry_ready = False

    def _open(self) -> Database:
        return Database(address=self._address(), database=self._db_name())

    # ── Serialization ────────────────────────────────────────────

    @staticmethod
    def _team_record(team: Team) -> TeamRecord:
        return TeamRecord(team_id=team.team_id.value, name=team.name.value)

    @staticmethod
    def _membership_record(m: Membership) -> MemberRecord:
        # ``member`` is a hydrated ``User`` role player.
        return MemberRecord(
            user_id=m.member.user_id.value,
            is_owner=bool(m.is_owner.value),
        )

    @staticmethod
    def _invitation_record(i: Invitation) -> InvitationRecord:
        return InvitationRecord(
            invitation_id=i.invitation_id.value,
            team_id=i.team.team_id.value,
            email=i.target_email.value,
            status=i.status.value,
            invited_by_user_id=i.invited_by_user_id.value,
            expires_at_epoch=int(i.expires_at_epoch.value),
        )

    # ── Low-level fetch helpers ──────────────────────────────────

    @staticmethod
    def _get_team(db, team_id: str) -> Team | None:
        return Team.manager(db).filter(team_id=TeamId(team_id)).first()

    @staticmethod
    def _get_user(db, user_id: str) -> User | None:
        return User.manager(db).filter(user_id=UserId(user_id)).first()

    @staticmethod
    def _memberships_for_team_entity(db, team: Team) -> list[Membership]:
        return Membership.manager(db).filter(team=team).all()

    @classmethod
    def _memberships_for_team(cls, db, team_id: str) -> list[Membership]:
        team = cls._get_team(db, team_id)
        if team is None:
            return []
        return cls._memberships_for_team_entity(db, team)

    @staticmethod
    def _membership_for_entities(db, team: Team, user: User) -> Membership | None:
        return Membership.manager(db).filter(team=team, member=user).first()

    @classmethod
    def _membership(cls, db, team_id: str, user_id: str) -> Membership | None:
        team = cls._get_team(db, team_id)
        if team is None:
            return None
        user = cls._get_user(db, user_id)
        if user is None:
            return None
        return cls._membership_for_entities(db, team, user)

    @staticmethod
    def _invitation(db, invitation_id: str) -> Invitation | None:
        return (
            Invitation.manager(db)
            .filter(invitation_id=InvitationId(invitation_id))
            .first()
        )

    @staticmethod
    def _invitations_for_team_entity(db, team: Team) -> list[Invitation]:
        return Invitation.manager(db).filter(team=team).all()

    @classmethod
    def _invitations_for_team(cls, db, team_id: str) -> list[Invitation]:
        team = cls._get_team(db, team_id)
        if team is None:
            return []
        return cls._invitations_for_team_entity(db, team)

    @staticmethod
    def _pending_invitations_for_team_email(
        db, team: Team, normalized_email: str
    ) -> list[Invitation]:
        return (
            Invitation.manager(db)
            .filter(
                team=team,
                target_email=TargetEmail(normalized_email),
                status=InvitationStatus(INVITATION_PENDING),
            )
            .all()
        )

    @classmethod
    def _require_member_or_admin(
        cls,
        db,
        team_id: str,
        actor_user_id: str,
        actor_is_admin: bool,
    ) -> Team:
        team = cls._get_team(db, team_id)
        if team is None:
            raise TeamNotFoundError(f"Team '{team_id}' was not found.")
        if actor_is_admin:
            return team
        actor = cls._get_user(db, actor_user_id)
        if actor is None or cls._membership_for_entities(db, team, actor) is None:
            raise PermissionDeniedError("You must be a member or owner of this team.")
        return team

    @classmethod
    def _require_owner_or_admin(
        cls,
        db,
        team_id: str,
        actor_user_id: str,
        actor_is_admin: bool,
    ) -> Team:
        team = cls._get_team(db, team_id)
        if team is None:
            raise TeamNotFoundError(f"Team '{team_id}' was not found.")
        if actor_is_admin:
            return team
        actor = cls._get_user(db, actor_user_id)
        membership = cls._membership_for_entities(db, team, actor) if actor is not None else None
        if membership is None or not bool(membership.is_owner.value):
            raise PermissionDeniedError("Owner or admin rights are required.")
        return team

    def _create_invitation_in_db(
        self,
        db,
        team: Team,
        email: str,
        inviter_user_id: str,
    ) -> InvitationRecord:
        normalized = normalize_email(email)
        if not normalized:
            raise ValueError("An invitee email is required.")

        existing_user = User.manager(db).filter(email=UserEmail(normalized)).first()
        if (
            existing_user is not None
            and self._membership_for_entities(db, team, existing_user) is not None
        ):
            raise MembershipError(
                f"User '{normalized}' is already a member of team '{team.team_id.value}'."
            )

        now = int(time.time())
        for i in self._pending_invitations_for_team_email(db, team, normalized):
            expires = int(i.expires_at_epoch.value)
            if expires and expires < now:
                i.status = InvitationStatus(INVITATION_EXPIRED)
                Invitation.manager(db).update(i)
                continue
            return self._invitation_record(i)

        expires_at = now + get_settings().invite_token_minutes * 60
        invitation = Invitation(
            team=team,
            invitation_id=InvitationId(new_invitation_id()),
            target_email=TargetEmail(normalized),
            status=InvitationStatus(INVITATION_PENDING),
            invited_by_user_id=InvitedByUserId(inviter_user_id),
            expires_at_epoch=ExpiresAtEpoch(expires_at),
        )
        Invitation.manager(db).put(invitation)
        return self._invitation_record(invitation)

    # ── Permission predicates ────────────────────────────────────

    def is_member(self, team_id: str, user_id: str) -> bool:
        self.ensure_registry()
        with self._open() as db:
            return self._membership(db, team_id, user_id) is not None

    def is_owner(self, team_id: str, user_id: str) -> bool:
        self.ensure_registry()
        with self._open() as db:
            m = self._membership(db, team_id, user_id)
            return m is not None and bool(m.is_owner.value)

    # ── Reads ────────────────────────────────────────────────────

    def get_team(self, team_id: str) -> TeamRecord | None:
        self.ensure_registry()
        with self._open() as db:
            team = self._get_team(db, team_id)
            return self._team_record(team) if team is not None else None

    def get_team_authorized(
        self,
        team_id: str,
        actor_user_id: str,
        actor_is_admin: bool,
    ) -> TeamRecord:
        self.ensure_registry()
        with self._open() as db:
            team = self._require_member_or_admin(db, team_id, actor_user_id, actor_is_admin)
            return self._team_record(team)

    def list_teams(self) -> list[TeamRecord]:
        """All teams (admin view)."""

        self.ensure_registry()
        with self._open() as db:
            return [self._team_record(t) for t in Team.manager(db).all()]

    def list_teams_for_user(self, user_id: str) -> list[TeamRecord]:
        """Teams the user belongs to (member or owner)."""

        self.ensure_registry()
        with self._open() as db:
            user = self._get_user(db, user_id)
            if user is None:
                return []
            memberships = Membership.manager(db).filter(member=user).all()
            return [self._team_record(m.team) for m in memberships if m.team is not None]

    def list_members(self, team_id: str) -> list[MemberRecord]:
        self.ensure_registry()
        with self._open() as db:
            team = self._get_team(db, team_id)
            if team is None:
                raise TeamNotFoundError(f"Team '{team_id}' was not found.")
            return [
                self._membership_record(m)
                for m in self._memberships_for_team_entity(db, team)
            ]

    def list_members_authorized(
        self,
        team_id: str,
        actor_user_id: str,
        actor_is_admin: bool,
    ) -> list[MemberRecord]:
        self.ensure_registry()
        with self._open() as db:
            team = self._require_member_or_admin(db, team_id, actor_user_id, actor_is_admin)
            return [
                self._membership_record(m)
                for m in self._memberships_for_team_entity(db, team)
            ]

    def list_invitations(self, team_id: str) -> list[InvitationRecord]:
        self.ensure_registry()
        with self._open() as db:
            team = self._get_team(db, team_id)
            if team is None:
                raise TeamNotFoundError(f"Team '{team_id}' was not found.")
            return [
                self._invitation_record(i)
                for i in self._invitations_for_team_entity(db, team)
            ]

    def list_invitations_authorized(
        self,
        team_id: str,
        actor_user_id: str,
        actor_is_admin: bool,
    ) -> list[InvitationRecord]:
        self.ensure_registry()
        with self._open() as db:
            team = self._require_member_or_admin(db, team_id, actor_user_id, actor_is_admin)
            return [
                self._invitation_record(i)
                for i in self._invitations_for_team_entity(db, team)
            ]

    # ── Team CRUD ────────────────────────────────────────────────

    def create_team(self, name: str, creator_user_id: str) -> TeamRecord:
        """Create a team; the creator becomes its first owner (AC-1)."""

        clean_name = (name or "").strip()
        if not clean_name:
            raise ValueError("Team name is required.")
        if not creator_user_id:
            raise ValueError("A creator is required.")

        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                creator = self._get_user(db, creator_user_id)
                if creator is None:
                    raise MembershipError(
                        f"Creator user '{creator_user_id}' was not found."
                    )
                team = Team(team_id=TeamId(new_team_id()), name=TeamName(clean_name))
                Team.manager(db).put(team)
                membership = Membership(
                    member=creator,
                    team=team,
                    membership_id=MembershipId(new_membership_id()),
                    is_owner=IsOwner(True),
                )
                Membership.manager(db).put(membership)
                return self._team_record(team)

    def rename_team(self, team_id: str, name: str) -> TeamRecord:
        clean_name = (name or "").strip()
        if not clean_name:
            raise ValueError("Team name is required.")
        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                team = self._get_team(db, team_id)
                if team is None:
                    raise TeamNotFoundError(f"Team '{team_id}' was not found.")
                team.name = TeamName(clean_name)
                Team.manager(db).update(team)
                refreshed = self._get_team(db, team_id)
                return self._team_record(refreshed)  # type: ignore[arg-type]

    def rename_team_authorized(
        self,
        team_id: str,
        name: str,
        actor_user_id: str,
        actor_is_admin: bool,
    ) -> TeamRecord:
        clean_name = (name or "").strip()
        if not clean_name:
            raise ValueError("Team name is required.")
        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                team = self._require_owner_or_admin(db, team_id, actor_user_id, actor_is_admin)
                team.name = TeamName(clean_name)
                Team.manager(db).update(team)
                refreshed = self._get_team(db, team_id)
                return self._team_record(refreshed)  # type: ignore[arg-type]

    def delete_team(self, team_id: str) -> None:
        """Delete a team and cascade its memberships + invitations (AC-9)."""

        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                team = self._get_team(db, team_id)
                if team is None:
                    raise TeamNotFoundError(f"Team '{team_id}' was not found.")
                for m in self._memberships_for_team_entity(db, team):
                    Membership.manager(db).delete(m)
                for i in self._invitations_for_team_entity(db, team):
                    Invitation.manager(db).delete(i)
                self._delete_team_assignments(db, team)
                Team.manager(db).delete(team)

    def delete_team_authorized(
        self,
        team_id: str,
        actor_user_id: str,
        actor_is_admin: bool,
    ) -> None:
        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                team = self._require_owner_or_admin(db, team_id, actor_user_id, actor_is_admin)
                for m in self._memberships_for_team_entity(db, team):
                    Membership.manager(db).delete(m)
                for i in self._invitations_for_team_entity(db, team):
                    Invitation.manager(db).delete(i)
                self._delete_team_assignments(db, team)
                Team.manager(db).delete(team)

    @staticmethod
    def _delete_team_assignments(db, team: Team) -> None:
        for assignment in TeamSubsetAssignment.manager(db).filter(team=team).all():
            TeamSubsetAssignment.manager(db).delete(assignment)
        for assignment in TeamKnowledgebaseAssignment.manager(db).filter(team=team).all():
            TeamKnowledgebaseAssignment.manager(db).delete(assignment)

    # ── Membership / ownership ───────────────────────────────────

    def add_member(self, team_id: str, user_id: str, is_owner: bool = False) -> MemberRecord:
        """Add (or update) a membership for a user. Idempotent on the user."""

        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                team = self._get_team(db, team_id)
                if team is None:
                    raise TeamNotFoundError(f"Team '{team_id}' was not found.")
                user = self._get_user(db, user_id)
                if user is None:
                    raise MembershipError(f"User '{user_id}' was not found.")
                existing = self._membership_for_entities(db, team, user)
                if existing is not None:
                    if bool(existing.is_owner.value) != bool(is_owner):
                        existing.is_owner = IsOwner(bool(is_owner))
                        Membership.manager(db).update(existing)
                    return self._membership_record(existing)
                membership = Membership(
                    member=user,
                    team=team,
                    membership_id=MembershipId(new_membership_id()),
                    is_owner=IsOwner(bool(is_owner)),
                )
                Membership.manager(db).put(membership)
                return self._membership_record(membership)

    def remove_member(self, team_id: str, user_id: str) -> None:
        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                team = self._get_team(db, team_id)
                if team is None:
                    raise TeamNotFoundError(f"Team '{team_id}' was not found.")
                user = self._get_user(db, user_id)
                membership = self._membership_for_entities(db, team, user) if user is not None else None
                if membership is None:
                    raise MembershipError(
                        f"User '{user_id}' is not a member of team '{team_id}'."
                    )
                Membership.manager(db).delete(membership)

    def remove_user_relations(self, user_id: str) -> None:
        """Remove memberships and pending invitations involving a deleted user."""

        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                user = self._get_user(db, user_id)
                if user is None:
                    return
                for membership in Membership.manager(db).filter(member=user).all():
                    Membership.manager(db).delete(membership)
                for invitation in Invitation.manager(db).all():
                    if invitation.invited_by_user_id.value == user_id:
                        Invitation.manager(db).delete(invitation)

    def remove_member_authorized(
        self,
        team_id: str,
        user_id: str,
        actor_user_id: str,
        actor_is_admin: bool,
    ) -> None:
        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                team = self._require_owner_or_admin(db, team_id, actor_user_id, actor_is_admin)
                user = self._get_user(db, user_id)
                membership = self._membership_for_entities(db, team, user) if user is not None else None
                if membership is None:
                    raise MembershipError(
                        f"User '{user_id}' is not a member of team '{team_id}'."
                    )
                Membership.manager(db).delete(membership)

    def set_owner(self, team_id: str, user_id: str, is_owner: bool) -> MemberRecord:
        """Promote/demote an existing member's owner flag (AC-8 / AC-10).

        Per the story's explicit non-goal, there is NO guard preventing a team
        from reaching zero owners — recovery relies on admin repair.
        """

        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                team = self._get_team(db, team_id)
                if team is None:
                    raise TeamNotFoundError(f"Team '{team_id}' was not found.")
                user = self._get_user(db, user_id)
                membership = self._membership_for_entities(db, team, user) if user is not None else None
                if membership is None:
                    raise MembershipError(
                        f"User '{user_id}' is not a member of team '{team_id}'."
                    )
                membership.is_owner = IsOwner(bool(is_owner))
                Membership.manager(db).update(membership)
                refreshed = self._membership(db, team_id, user_id)
                return self._membership_record(refreshed)  # type: ignore[arg-type]

    def set_owner_authorized(
        self,
        team_id: str,
        user_id: str,
        is_owner: bool,
        actor_user_id: str,
        actor_is_admin: bool,
    ) -> MemberRecord:
        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                team = self._require_owner_or_admin(db, team_id, actor_user_id, actor_is_admin)
                user = self._get_user(db, user_id)
                membership = self._membership_for_entities(db, team, user) if user is not None else None
                if membership is None:
                    raise MembershipError(
                        f"User '{user_id}' is not a member of team '{team_id}'."
                    )
                membership.is_owner = IsOwner(bool(is_owner))
                Membership.manager(db).update(membership)
                refreshed = self._membership_for_entities(db, team, user)
                return self._membership_record(refreshed)  # type: ignore[arg-type]

    # ── Invitations ──────────────────────────────────────────────

    def create_invitation(
        self,
        team_id: str,
        email: str,
        inviter_user_id: str,
    ) -> InvitationRecord:
        """Create a pending invitation for an email (AC-4 / AC-5).

        Reuses an existing pending invitation for the same team+email rather
        than creating duplicates.
        """

        normalized = normalize_email(email)
        if not normalized:
            raise ValueError("An invitee email is required.")

        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                team = self._get_team(db, team_id)
                if team is None:
                    raise TeamNotFoundError(f"Team '{team_id}' was not found.")
                return self._create_invitation_in_db(db, team, normalized, inviter_user_id)

    def create_invitation_authorized(
        self,
        team_id: str,
        email: str,
        inviter_user_id: str,
        inviter_is_admin: bool,
    ) -> tuple[InvitationRecord, TeamRecord]:
        normalized = normalize_email(email)
        if not normalized:
            raise ValueError("An invitee email is required.")

        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                team = self._require_member_or_admin(
                    db, team_id, inviter_user_id, inviter_is_admin
                )
                invitation = self._create_invitation_in_db(
                    db, team, normalized, inviter_user_id
                )
                return invitation, self._team_record(team)

    def get_invitation(self, invitation_id: str) -> InvitationRecord | None:
        self.ensure_registry()
        with self._open() as db:
            inv = self._invitation(db, invitation_id)
            return self._invitation_record(inv) if inv is not None else None

    def find_pending_invitation(
        self, team_id: str, email: str
    ) -> InvitationRecord | None:
        normalized = normalize_email(email)
        self.ensure_registry()
        with self._open() as db:
            team = self._get_team(db, team_id)
            if team is None:
                return None
            for invitation in self._pending_invitations_for_team_email(db, team, normalized):
                expires = int(invitation.expires_at_epoch.value)
                if expires and expires < int(time.time()):
                    continue
                return self._invitation_record(invitation)
        return None

    def revoke_invitation_authorized(
        self,
        invitation_id: str,
        actor_user_id: str,
        actor_is_admin: bool,
    ) -> InvitationRecord:
        self.ensure_registry()
        self._expire_if_needed(invitation_id)
        with self._lock:
            with self._open() as db:
                inv = self._invitation(db, invitation_id)
                if inv is None:
                    raise InvitationNotFoundError(
                        f"Invitation '{invitation_id}' was not found."
                    )
                if inv.status.value in INVITATION_TERMINAL_STATUSES:
                    raise InvitationNotActionableError(
                        "This invitation is no longer actionable."
                    )
                if not actor_is_admin and inv.invited_by_user_id.value != actor_user_id:
                    actor = self._get_user(db, actor_user_id)
                    membership = (
                        self._membership_for_entities(db, inv.team, actor)
                        if actor is not None and inv.team is not None
                        else None
                    )
                    if membership is None or not bool(membership.is_owner.value):
                        raise PermissionDeniedError(
                            "Only the inviter, a team owner, or an admin can revoke this invitation."
                        )
                inv.status = InvitationStatus(INVITATION_REVOKED)
                Invitation.manager(db).update(inv)
                refreshed = self._invitation(db, invitation_id)
                return self._invitation_record(refreshed)  # type: ignore[arg-type]

    def _set_invitation_status(self, invitation_id: str, status: str) -> InvitationRecord:
        with self._lock:
            with self._open() as db:
                inv = self._invitation(db, invitation_id)
                if inv is None:
                    raise InvitationNotFoundError(
                        f"Invitation '{invitation_id}' was not found."
                    )
                if inv.status.value in INVITATION_TERMINAL_STATUSES:
                    raise InvitationNotActionableError(
                        "This invitation is no longer actionable."
                    )
                inv.status = InvitationStatus(status)
                Invitation.manager(db).update(inv)
                refreshed = self._invitation(db, invitation_id)
                return self._invitation_record(refreshed)  # type: ignore[arg-type]

    def _expire_if_needed(self, invitation_id: str) -> InvitationRecord | None:
        """Mark a pending-but-past-expiry invitation expired; return its record."""

        with self._lock:
            with self._open() as db:
                inv = self._invitation(db, invitation_id)
                if inv is None:
                    return None
                expires = int(inv.expires_at_epoch.value)
                if (
                    inv.status.value == INVITATION_PENDING
                    and expires
                    and expires < int(time.time())
                ):
                    inv.status = InvitationStatus(INVITATION_EXPIRED)
                    Invitation.manager(db).update(inv)
                    refreshed = self._invitation(db, invitation_id)
                    return self._invitation_record(refreshed)  # type: ignore[arg-type]
                return self._invitation_record(inv)

    def _mark_invitation_accepted(
        self, invitation_id: str, user_id: str
    ) -> tuple[InvitationRecord, MemberRecord]:
        """Transition an invitation to accepted and attach the ``invitee`` role.

        type-bridge cannot add a role player to an existing relation via
        ``update``, so this deletes the pending invitation and re-inserts it
        (same key) with ``invitee`` set and ``status=accepted``.
        """

        with self._lock:
            with self._open() as db:
                inv = self._invitation(db, invitation_id)
                if inv is None:
                    raise InvitationNotFoundError(
                        f"Invitation '{invitation_id}' was not found."
                    )
                if inv.status.value in INVITATION_TERMINAL_STATUSES:
                    raise InvitationNotActionableError(
                        "This invitation is no longer actionable."
                    )
                user = self._get_user(db, user_id)
                if user is None:
                    raise MembershipError(f"User '{user_id}' was not found.")
                if user.email.value != inv.target_email.value:
                    raise PermissionDeniedError(
                        "This invitation is for a different email address."
                    )

                team = inv.team
                target_email = inv.target_email.value
                invited_by = inv.invited_by_user_id.value
                expires_at = int(inv.expires_at_epoch.value)
                existing_membership = self._membership(db, team.team_id.value, user_id)
                if existing_membership is not None:
                    member_record = self._membership_record(existing_membership)
                else:
                    membership = Membership(
                        member=user,
                        team=team,
                        membership_id=MembershipId(new_membership_id()),
                        is_owner=IsOwner(False),
                    )
                    Membership.manager(db).put(membership)
                    member_record = self._membership_record(membership)

                Invitation.manager(db).delete(inv)
                reinserted = Invitation(
                    team=team,
                    invitee=user,
                    invitation_id=InvitationId(invitation_id),
                    target_email=TargetEmail(target_email),
                    status=InvitationStatus(INVITATION_ACCEPTED),
                    invited_by_user_id=InvitedByUserId(invited_by),
                    expires_at_epoch=ExpiresAtEpoch(expires_at),
                )
                Invitation.manager(db).put(reinserted)
                refreshed = self._invitation(db, invitation_id)
                return self._invitation_record(refreshed), member_record  # type: ignore[arg-type]

    def accept_invitation(self, invitation_id: str, user_id: str) -> MemberRecord:
        """Accept a pending invitation: the user becomes a member (AC-6).

        The caller is responsible for ensuring an account exists for the
        invitation's email (the API creates/sets the password before calling
        this); ``user_id`` is that account's id. Accepting attaches the
        ``invitee`` role player to the invitation and adds a ``Membership``.
        """

        self.ensure_registry()
        self._expire_if_needed(invitation_id)
        _, member = self._mark_invitation_accepted(invitation_id, user_id)
        return member

    def decline_invitation(self, invitation_id: str) -> InvitationRecord:
        self.ensure_registry()
        self._expire_if_needed(invitation_id)
        return self._set_invitation_status(invitation_id, INVITATION_DECLINED)

    def expire_invitation(self, invitation_id: str) -> InvitationRecord:
        """Test/support hook: mark a pending invitation as expired."""

        self.ensure_registry()
        return self._set_invitation_status(invitation_id, INVITATION_EXPIRED)

    def revoke_invitation(self, invitation_id: str) -> InvitationRecord:
        self.ensure_registry()
        self._expire_if_needed(invitation_id)
        return self._set_invitation_status(invitation_id, INVITATION_REVOKED)


team_membership_service = TeamMembershipService()
