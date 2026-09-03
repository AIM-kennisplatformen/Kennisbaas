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


# ── Knowledgebase attributes ─────────────────────


class KnowledgebaseId(String):
    """UUIDv7 canonical identity for a knowledgebase."""


class KnowledgebaseName(String):
    """Human-readable knowledgebase name."""


class KnowledgebaseSlug(String):
    """URL/room/DB-safe identifier for a knowledgebase (unique).

    Drives the KB's TypeDB graph database name (``{slug}_kb``) and its Y.js room
    (``kb-{slug}``). Kept stable across renames where possible so live sessions
    and stored data are not orphaned (AC-8).
    """


class KnowledgebaseSchemaName(String):
    """Domain schema (e.g. ``music``, ``culinary``) applied to the KB's graph DB."""


class KnowledgebaseIsPublished(Boolean):
    """Whether this knowledgebase is served to anonymous visitors (#109).

    The public site reads nothing that is not flagged here, so the flag is the
    single gate between team-scoped content and the open internet. It defaults
    to false and a record written before the flag existed reads as false, so a
    knowledgebase is only ever public because somebody said so.
    """


class AssignmentId(String):
    """UUIDv7 canonical identity for a team↔knowledgebase assignment relation."""


class GraphSubsetValueId(String):
    """UUIDv7 identity for one manager-controlled graph subset value."""


class GraphSubsetFieldName(String):
    """Schema attribute designated as the graph subset field."""


class GraphSubsetValueLabel(String):
    """Human-readable subset value stored on graph concepts."""


class TeamSubsetAssignmentId(String):
    """UUIDv7 identity for one team-to-subset assignment."""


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


class CredentialTokenDigest(String):
    """SHA-256 digest of the raw credential token."""


class CredentialTokenSubject(String):
    """Normalized email authorized by the credential."""


class CredentialTokenPurpose(String):
    """password_reset or invite."""


class CredentialTokenExpiresAtEpoch(Integer):
    """Credential expiry as a Unix timestamp."""


class CredentialTokenConsumedAtEpoch(Integer):
    """Consumption timestamp; absent until the one allowed use."""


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


class Knowledgebase(Entity):
    """A knowledgebase: the top-level container (issue #44 / story 036).

    Each knowledgebase owns its own TypeDB graph database and Y.js room. Global
    teams are assigned to knowledgebases (story 036 / Phase 2) and a user enters
    a KB as one of their assigned teams. This entity lives in the shared registry
    database alongside ``User``/``Team``; it does *not* hold graph content, only
    the container's identity + domain schema.
    """

    flags = TypeFlags(name="knowledgebase")

    kb_id: KnowledgebaseId = Flag(Key)
    name: KnowledgebaseName
    slug: KnowledgebaseSlug = Flag(Unique)
    schema_name: KnowledgebaseSchemaName
    is_published: KnowledgebaseIsPublished = KnowledgebaseIsPublished(False)


class GraphSubsetValue(Entity):
    """One enum-like subset value managed within a knowledgebase."""

    flags = TypeFlags(name="graph_subset_value")

    subset_value_id: GraphSubsetValueId = Flag(Key)
    field_name: GraphSubsetFieldName
    value: GraphSubsetValueLabel


class CredentialToken(Entity):
    """Persisted one-time reset/invite credential state."""

    flags = TypeFlags(name="credential_token")

    digest: CredentialTokenDigest = Flag(Key)
    subject_email: CredentialTokenSubject
    purpose: CredentialTokenPurpose
    expires_at_epoch: CredentialTokenExpiresAtEpoch
    consumed_at_epoch: CredentialTokenConsumedAtEpoch | None = None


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


class TeamKnowledgebaseAssignment(Relation):
    """Assigns a global ``Team`` to a ``Knowledgebase`` (issue #44 / story 036).

    A team may be assigned to many knowledgebases and a knowledgebase may have
    many assigned teams. Both role players are always present; assignment is a
    plain create/delete (no in-place role-player mutation), so the type-bridge
    ``update`` limitation does not apply here.
    """

    flags = TypeFlags(name="team_knowledgebase_assignment")

    team: Role[Team] = Role("team", Team)
    knowledgebase: Role[Knowledgebase] = Role("knowledgebase", Knowledgebase)

    assignment_id: AssignmentId = Flag(Key)


class KnowledgebaseSubsetValue(Relation):
    """Scopes a subset value to exactly one knowledgebase."""

    flags = TypeFlags(name="knowledgebase_subset_value")

    knowledgebase: Role[Knowledgebase] = Role("knowledgebase", Knowledgebase)
    subset_value: Role[GraphSubsetValue] = Role("subset_value", GraphSubsetValue)


class TeamSubsetAssignment(Relation):
    """Assigns one knowledgebase subset value to one team."""

    flags = TypeFlags(name="team_subset_assignment")

    team: Role[Team] = Role("team", Team)
    knowledgebase: Role[Knowledgebase] = Role("knowledgebase", Knowledgebase)
    subset_value: Role[GraphSubsetValue] = Role("subset_value", GraphSubsetValue)

    team_subset_assignment_id: TeamSubsetAssignmentId = Flag(Key)


def register_registry_schema(db) -> SchemaManager:
    """Register and sync the full registry schema (idempotent).

    Entities are registered before the relations that reference them.
    """

    schema = SchemaManager(db)
    schema.register(
        User,
        Team,
        Knowledgebase,
        GraphSubsetValue,
        CredentialToken,
        Membership,
        Invitation,
        TeamKnowledgebaseAssignment,
        KnowledgebaseSubsetValue,
        TeamSubsetAssignment,
    )
    schema.sync_schema(skip_if_exists=True)
    return schema
