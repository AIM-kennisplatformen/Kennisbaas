"""Consolidated TypeDB schema for the global registry database (#43 / #82).

A single dedicated TypeDB database (see ``Settings.registry_database_name``)
holds the whole identity/authz registry:

* ``User``       — an account (entity).
* ``Team``       — a global team (entity).
* ``Membership`` — a *relation* linking a ``User`` to a ``Team`` with an
  owner flag (multi-owner allowed).
* ``Invitation`` — a *relation* attached to a ``Team`` inviting an email to
  join. The invitee is an ``Optional`` role player: it is empty while the
  invite is pending for an email that has no account yet, and is populated
  with the real ``User`` once the invitation is accepted.

Previously this lived in two modules (``auth_registry`` for ``User`` and
``team_membership_db`` for the team/membership/invitation entities) that both
targeted this same database, and membership/invitation were modelled as plain
entities with string foreign-key fields to dodge an old type-bridge
inherited-role write bug. The pinned type-bridge fork fixes that bug (the graph
schema's abstract ``Arrow`` relation relies on the same path), so membership
and invitation are now first-class **relations** and the two files are merged
here into one ``register_registry_schema`` call.

Identities are UUIDv7 (see ``app.utils.identifiers``); ``email`` is stored
normalized (lower-cased, trimmed) so the ``@unique`` constraint enforces
case-insensitive uniqueness (AC-13).
"""

from __future__ import annotations

from type_bridge import (
    Boolean,
    Card,
    Entity,
    Flag,
    Integer,
    Key,
    Relation,
    Role,
    SchemaManager,
    String,
    TypeFlags,
    Unique,
)


# ── Invitation status constants ──────────────────────────────────

INVITATION_PENDING = "pending"
INVITATION_ACCEPTED = "accepted"
INVITATION_DECLINED = "declined"
INVITATION_REVOKED = "revoked"
INVITATION_EXPIRED = "expired"

# Statuses on which no further action (accept/decline) is possible.
INVITATION_TERMINAL_STATUSES = frozenset(
    {INVITATION_ACCEPTED, INVITATION_DECLINED, INVITATION_REVOKED, INVITATION_EXPIRED}
)


# ── User attributes ──────────────────────────────────────────────


class UserId(String):
    """UUIDv7 canonical identity for a user account."""


class UserEmail(String):
    """Normalized (lower-cased, trimmed) email address. Unique."""


class UserName(String):
    """Human-readable display name."""


class PasswordHash(String):
    """Salted bcrypt hash of the user's password. Never plaintext."""


class IsAdmin(Boolean):
    """Application-wide super-admin flag."""


# ── Team attributes ──────────────────────────────────────────────


class TeamId(String):
    """UUIDv7 canonical identity for a team."""


class TeamName(String):
    """Human-readable team name."""


# ── Membership attributes ────────────────────────────────────────


class MembershipId(String):
    """UUIDv7 canonical identity for a membership relation."""


class IsOwner(Boolean):
    """Whether this membership confers team-owner rights."""


# ── Invitation attributes ────────────────────────────────────────


class InvitationId(String):
    """UUIDv7 canonical identity for an invitation relation."""


class InvitationStatus(String):
    """pending | accepted | declined | revoked | expired."""


class InvitedByUserId(String):
    """user_id of the inviter (audit + permission trail).

    Kept as a plain attribute rather than a role: the inviter is always a real
    account, but modelling it as a second role player would complicate the
    invitation relation without buying anything the audit trail needs.
    """


class TargetEmail(String):
    """Normalized email the invitation targets.

    This is the invitation's addressee. It stays an attribute (not a role)
    because an invite may be sent to an email that has *no* account yet, and a
    relation role player must be an existing entity. Once accepted, the real
    account is linked via the optional ``invitee`` role player.
    """


class ExpiresAtEpoch(Integer):
    """Invitation expiry as a Unix timestamp in seconds (0 = never)."""


# ── Entities ─────────────────────────────────────────────────────


class User(Entity):
    """A user account in the global registry."""

    flags = TypeFlags(name="user")

    user_id: UserId = Flag(Key)
    email: UserEmail = Flag(Unique)
    name: UserName
    password_hash: PasswordHash
    is_admin: IsAdmin = IsAdmin(False)


class Team(Entity):
    """A global team in the registry."""

    flags = TypeFlags(name="team")

    team_id: TeamId = Flag(Key)
    name: TeamName


# ── Relations ────────────────────────────────────────────────────


class Membership(Relation):
    """A user's membership in a team, with an owner flag (multi-owner allowed).

    Relates exactly one ``member`` (a ``User``) to one ``team`` (a ``Team``).
    Ownership is a boolean attribute on the relation so promotion/demotion is a
    plain in-place attribute update (no role-player churn).
    """

    flags = TypeFlags(name="membership")

    member: Role[User] = Role("member", User)
    team: Role[Team] = Role("team", Team)

    membership_id: MembershipId = Flag(Key)
    is_owner: IsOwner = IsOwner(False)


class Invitation(Relation):
    """An invitation for an email to join a team (pending until accepted).

    The ``team`` role is always present. The ``invitee`` role is *optional*
    (``@card(0..1)``): empty while pending for an email with no account, and
    filled with the accepting ``User`` on acceptance. Because type-bridge does
    not add a role player to an existing relation via ``update``, acceptance is
    performed as a delete + re-insert of the invitation with ``invitee`` set
    (the service handles this; the invitation is short-lived at that point).
    """

    flags = TypeFlags(name="invitation")

    team: Role[Team] = Role("team", Team)
    invitee: Role[User] = Role("invitee", User, cardinality=Card(min=0, max=1))

    invitation_id: InvitationId = Flag(Key)
    target_email: TargetEmail
    status: InvitationStatus = InvitationStatus(INVITATION_PENDING)
    invited_by_user_id: InvitedByUserId
    expires_at_epoch: ExpiresAtEpoch = ExpiresAtEpoch(0)


def register_registry_schema(db) -> SchemaManager:
    """Register and sync the full registry schema (idempotent).

    Entities are registered before the relations that reference them.
    """

    schema = SchemaManager(db)
    schema.register(User, Team, Membership, Invitation)
    schema.sync_schema(skip_if_exists=True)
    return schema
