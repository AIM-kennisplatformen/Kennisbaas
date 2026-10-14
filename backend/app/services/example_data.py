"""Example-workspace seeding for demo, dev and test deployments.

Provisions a registry that exercises **every relation** in
the registry schema (``app/typebridge/schema/registry``) so a freshly-booted stack has something
meaningful to sign into, browse and switch between:

* ``User``                          — admins, plain members, and an account
                                      that belongs to nothing at all.
* ``Membership``                    — single-owner and co-owned teams, members
                                      in several teams, and a one-person team.
* ``Invitation``                    — every status (pending, accepted, declined,
                                      revoked, expired), addressed both to
                                      existing accounts and to emails that have
                                      none, so the optional ``invitee`` role is
                                      covered filled *and* empty.
* ``Knowledgebase``                 — one per domain schema, plus KBs with zero,
                                      one, two and three assigned teams.
* ``TeamKnowledgebaseAssignment``   — many-to-many in both directions, including
                                      a team with no knowledgebase and a
                                      knowledgebase reachable by admins only.
* ``KnowledgebaseSubsetValue``      — the schema's default catalog and a
                                      KB-specific custom catalog.
* ``TeamSubsetAssignment``          — full, partial, overlapping and fully
                                      disjoint slices of a catalog.

Everything is **idempotent**: users are matched by email, teams by name,
knowledgebases by name, invitations by (team, email, status), and subset state
is declarative. Safe to call repeatedly; only missing pieces are written.

Guarded by ``Settings.seed_example_data`` — it must stay false in a deployment
that holds real content. Example accounts all share
``Settings.example_data_password``, so enabling this on a publicly reachable
deployment hands out logins.
"""

from __future__ import annotations

import logging
from contextlib import contextmanager
from dataclasses import dataclass
from threading import RLock
from typing import Iterator

from app.config import get_settings
from app.models.invitations import (
    INVITATION_ACCEPTED,
    INVITATION_DECLINED,
    INVITATION_EXPIRED,
    INVITATION_PENDING,
    INVITATION_REVOKED,
)
from app.models.schemas import require_graph_schema
from app.services.graph_subset import graph_subset_service
from app.services.knowledgebase import knowledgebase_service
from app.services.team_membership import team_membership_service
from app.services.user_registry import (
    UserRecord,
    UserSpec,
    normalize_email,
    user_registry_service,
)

logger = logging.getLogger(__name__)

_seed_lock = RLock()
_seed_ready = False


@contextmanager
def example_data_reset_guard() -> Iterator[None]:
    """Exclude reconciliation while the test registry is being reset."""
    global _seed_ready
    with _seed_lock:
        _seed_ready = False
        yield


# ── Definitions ──────────────────────────────────────────────────


@dataclass(frozen=True)
class ExampleUser:
    email: str
    name: str
    is_admin: bool = False


@dataclass(frozen=True)
class ExampleTeam:
    name: str
    #: Members carrying the owner flag. The first one creates the team.
    owners: tuple[str, ...]
    #: Members without the owner flag.
    members: tuple[str, ...] = ()


@dataclass(frozen=True)
class ExampleKnowledgebase:
    name: str
    schema_name: str
    #: Teams assigned to the knowledgebase (by name). Empty = admin-only.
    teams: tuple[str, ...] = ()
    #: Replaces the schema's default subset catalog when non-empty.
    subset_catalog: tuple[str, ...] = ()
    #: Per-team subset slices. Teams omitted here keep the whole catalog.
    team_subsets: tuple[tuple[str, tuple[str, ...]], ...] = ()


@dataclass(frozen=True)
class ExampleInvitation:
    team: str
    email: str
    inviter: str
    status: str


#: The DEMAND schema's manager-controlled catalog; partial slices below are
#: validated against it before anything is written.
DEMAND_SUBSET_VALUES: tuple[str, ...] = require_graph_schema(
    "demand"
).default_graph_subset_values


EXAMPLE_USERS: tuple[ExampleUser, ...] = (
    # A second admin, so admin-only surfaces are not a single-account story.
    ExampleUser("nadia@example.com", "Nadia Sistema", is_admin=True),
    ExampleUser("alice@example.com", "Alice Bakker"),
    ExampleUser("bob@example.com", "Bob de Vries"),
    ExampleUser("carol@example.com", "Carol Jansen"),
    ExampleUser("dana@example.com", "Dana Mulder"),
    ExampleUser("erik@example.com", "Erik Visser"),
    ExampleUser("farah@example.com", "Farah El Amrani"),
    ExampleUser("gijs@example.com", "Gijs Hofman"),
    ExampleUser("hassan@example.com", "Hassan Yildiz"),
    ExampleUser("ingrid@example.com", "Ingrid Smit"),
    # Belongs to no team and therefore reaches no knowledgebase: the empty
    # chooser state has a real account behind it.
    ExampleUser("noel@example.com", "Noël Peters"),
)

EXAMPLE_TEAMS: tuple[ExampleTeam, ...] = (
    # Single owner, several members.
    ExampleTeam("Music Curators", owners=("alice@example.com",),
                members=("bob@example.com", "dana@example.com")),
    # Co-owned (the schema allows multiple owners per team).
    ExampleTeam("Culinary Editors", owners=("bob@example.com", "carol@example.com"),
                members=("erik@example.com",)),
    # Carol owns this one while only being a member elsewhere. Erik joins it
    # through an accepted invitation rather than a direct membership.
    ExampleTeam("Data Governance", owners=("carol@example.com",),
                members=("alice@example.com", "farah@example.com", "gijs@example.com")),
    ExampleTeam("AI Engineering Guild", owners=("dana@example.com",),
                members=("erik@example.com", "hassan@example.com")),
    # One-person team.
    ExampleTeam("Quality Circle", owners=("farah@example.com",)),
    # Deliberately assigned to NO knowledgebase.
    ExampleTeam("Onboarding Buddies", owners=("gijs@example.com",),
                members=("hassan@example.com",)),
    ExampleTeam("External Reviewers", owners=("hassan@example.com",),
                members=("ingrid@example.com",)),
)

EXAMPLE_KNOWLEDGEBASES: tuple[ExampleKnowledgebase, ...] = (
    ExampleKnowledgebase("Jazz Archive", "music", teams=("Music Curators",)),
    ExampleKnowledgebase("World Cuisine", "culinary", teams=("Culinary Editors",)),
    # Default DEMAND catalog, two teams holding overlapping slices of it.
    ExampleKnowledgebase(
        "Demand Research",
        "demand",
        teams=("Data Governance", "AI Engineering Guild"),
        team_subsets=(
            (
                "Data Governance",
                (
                    "Cross-cutting",
                    "Data Governance",
                    "Data Quality",
                    "Data Semantics Description",
                ),
            ),
            (
                "AI Engineering Guild",
                ("AI Engineering", "Cross-cutting", "DataOps", "Responsible Data"),
            ),
        ),
    ),
    # Reachable through two different teams.
    ExampleKnowledgebase(
        "Shared Library", "music", teams=("Music Curators", "Data Governance")
    ),
    # Custom catalog with three teams: two overlapping slices and one disjoint.
    ExampleKnowledgebase(
        "Data Governance Pilot",
        "demand",
        teams=("Data Governance", "Quality Circle", "External Reviewers"),
        subset_catalog=("Pilot Phase 1", "Pilot Phase 2", "Pilot Phase 3", "Shared"),
        team_subsets=(
            ("Data Governance", ("Pilot Phase 1", "Shared")),
            ("Quality Circle", ("Pilot Phase 2", "Shared")),
            ("External Reviewers", ("Pilot Phase 3",)),
        ),
    ),
    ExampleKnowledgebase("Culinary Lab", "culinary", teams=("Quality Circle",)),
    # Default catalog: one team keeps everything, the other sees one value.
    ExampleKnowledgebase(
        "Demand Sandbox",
        "demand",
        teams=("AI Engineering Guild", "External Reviewers"),
        team_subsets=(("External Reviewers", ("Responsible Data",)),),
    ),
    # No team assignment at all: only reachable through admin context.
    ExampleKnowledgebase("Archive Vault", "music"),
)

EXAMPLE_INVITATIONS: tuple[ExampleInvitation, ...] = (
    # Pending for an email that already has an account.
    ExampleInvitation(
        "Music Curators", "ingrid@example.com", "alice@example.com", INVITATION_PENDING
    ),
    # Pending for an email with no account: the optional invitee role stays empty.
    ExampleInvitation(
        "Culinary Editors",
        "nieuwe.collega@example.com",
        "bob@example.com",
        INVITATION_PENDING,
    ),
    # Accepted: fills the invitee role and creates the membership.
    ExampleInvitation(
        "Data Governance", "erik@example.com", "carol@example.com", INVITATION_ACCEPTED
    ),
    ExampleInvitation(
        "AI Engineering Guild", "noel@example.com", "dana@example.com", INVITATION_DECLINED
    ),
    ExampleInvitation(
        "Quality Circle", "bob@example.com", "farah@example.com", INVITATION_REVOKED
    ),
    ExampleInvitation(
        "External Reviewers",
        "oud.adres@example.com",
        "hassan@example.com",
        INVITATION_EXPIRED,
    ),
)


# ── Entry point ──────────────────────────────────────────────────


def ensure_example_data() -> None:
    """Idempotently seed the example workspace once per registry generation.

    No-op unless ``Settings.seed_example_data`` is enabled, so the dev-login
    reconcile path can never populate a real deployment.
    """

    global _seed_ready
    settings = get_settings()
    if not settings.seed_example_data:
        return
    with _seed_lock:
        if _seed_ready:
            return
        _validate_definitions()
        _reconcile(settings.example_data_password)
        _seed_ready = _is_complete()


def _is_complete() -> bool:
    """True when every example user, team and knowledgebase exists."""

    emails = {user.email for user in user_registry_service.list_users()}
    team_names = {team.name for team in team_membership_service.list_teams()}
    kb_names = {kb.name for kb in knowledgebase_service.list_kbs()}
    return (
        all(normalize_email(user.email) in emails for user in EXAMPLE_USERS)
        and all(team.name in team_names for team in EXAMPLE_TEAMS)
        and all(kb.name in kb_names for kb in EXAMPLE_KNOWLEDGEBASES)
    )


def _validate_definitions() -> None:
    """Fail loudly on definitions the registry could only reject at write time."""

    known_emails = {normalize_email(user.email) for user in EXAMPLE_USERS}
    team_names = {team.name for team in EXAMPLE_TEAMS}

    for team in EXAMPLE_TEAMS:
        if not team.owners:
            raise ValueError(f"Example team {team.name!r} needs at least one owner.")
        for email in team.owners + team.members:
            if normalize_email(email) not in known_emails:
                raise ValueError(
                    f"Example team {team.name!r} references unknown account {email!r}."
                )

    for kb in EXAMPLE_KNOWLEDGEBASES:
        definition = require_graph_schema(kb.schema_name)
        catalog = kb.subset_catalog or definition.default_graph_subset_values
        if kb.subset_catalog and definition.graph_subset_field is None:
            raise ValueError(
                f"Example knowledgebase {kb.name!r} defines a subset catalog but "
                f"schema {kb.schema_name!r} has no subset field."
            )
        for team_name in kb.teams:
            if team_name not in team_names:
                raise ValueError(
                    f"Example knowledgebase {kb.name!r} references unknown team "
                    f"{team_name!r}."
                )
        for team_name, values in kb.team_subsets:
            if team_name not in kb.teams:
                raise ValueError(
                    f"Example knowledgebase {kb.name!r} slices subsets for "
                    f"unassigned team {team_name!r}."
                )
            if not values:
                # A team with zero assignments is re-granted the full catalog on
                # the next read, so an "empty" slice is not a stable state.
                raise ValueError(
                    f"Example subset slice for {team_name!r} in {kb.name!r} is empty."
                )
            unknown = [value for value in values if value not in catalog]
            if unknown:
                raise ValueError(
                    f"Example subset slice for {team_name!r} in {kb.name!r} "
                    f"references values outside the catalog: {unknown}."
                )

    for invitation in EXAMPLE_INVITATIONS:
        if invitation.team not in team_names:
            raise ValueError(
                f"Example invitation references unknown team {invitation.team!r}."
            )
        if normalize_email(invitation.inviter) not in known_emails:
            raise ValueError(
                f"Example invitation from {invitation.inviter!r} has no account."
            )
        if (
            invitation.status == INVITATION_ACCEPTED
            and normalize_email(invitation.email) not in known_emails
        ):
            raise ValueError(
                f"Accepted example invitation for {invitation.email!r} needs an account."
            )


def _reconcile(password: str) -> None:
    """Perform one reconciliation while the caller holds ``_seed_lock``."""

    users_by_email = _ensure_users(password)
    teams_by_name = _ensure_teams(users_by_email)
    _ensure_knowledgebases(teams_by_name)
    _ensure_invitations(teams_by_name, users_by_email)


def _ensure_users(password: str) -> dict[str, UserRecord]:
    created = user_registry_service.ensure_users(
        [
            UserSpec(
                email=user.email,
                name=user.name,
                password=password,
                is_admin=user.is_admin,
            )
            for user in EXAMPLE_USERS
        ]
    )
    if created:
        logger.info("Seeded %d example accounts.", len(created))
    return {user.email: user for user in user_registry_service.list_users()}


def _ensure_teams(users_by_email: dict[str, UserRecord]) -> dict[str, str]:
    teams_by_name = {
        team.name: team.team_id for team in team_membership_service.list_teams()
    }

    for team in EXAMPLE_TEAMS:
        roster = [
            (users_by_email[normalize_email(email)], is_owner)
            for email, is_owner in (
                [(email, True) for email in team.owners]
                + [(email, False) for email in team.members]
            )
            if normalize_email(email) in users_by_email
        ]
        if not roster:
            logger.warning("Skipping example team %r: no known members.", team.name)
            continue

        team_id = teams_by_name.get(team.name)
        if team_id is None:
            try:
                created = team_membership_service.create_team(
                    team.name, roster[0][0].user_id
                )
            except Exception:  # noqa: BLE001 - seeding must not crash startup
                logger.warning(
                    "Could not create example team %r.", team.name, exc_info=True
                )
                continue
            team_id = created.team_id
            teams_by_name[team.name] = team_id

        for member, is_owner in roster:
            try:
                team_membership_service.add_member(
                    team_id, member.user_id, is_owner=is_owner
                )
            except Exception:  # noqa: BLE001
                logger.warning(
                    "Could not add %s to example team %r.",
                    member.email,
                    team.name,
                    exc_info=True,
                )

    return teams_by_name


def _ensure_knowledgebases(teams_by_name: dict[str, str]) -> None:
    kbs_by_name = {kb.name: kb.kb_id for kb in knowledgebase_service.list_kbs()}

    for kb in EXAMPLE_KNOWLEDGEBASES:
        kb_id = kbs_by_name.get(kb.name)
        if kb_id is None:
            try:
                created = knowledgebase_service.create_kb(kb.name, kb.schema_name)
            except Exception:  # noqa: BLE001
                logger.warning(
                    "Could not create example knowledgebase %r.", kb.name, exc_info=True
                )
                continue
            kb_id = created.kb_id
            kbs_by_name[kb.name] = kb_id

        # Replace the catalog before assigning teams, so the first assignment
        # grants the intended values rather than the schema defaults.
        if kb.subset_catalog:
            try:
                graph_subset_service.replace_values(kb_id, list(kb.subset_catalog))
            except Exception:  # noqa: BLE001
                logger.warning(
                    "Could not set the subset catalog of example knowledgebase %r.",
                    kb.name,
                    exc_info=True,
                )

        slices = dict(kb.team_subsets)
        for team_name in kb.teams:
            team_id = teams_by_name.get(team_name)
            if team_id is None:
                logger.warning(
                    "Skipping assignment of %r to %r: the team is missing.",
                    team_name,
                    kb.name,
                )
                continue
            try:
                knowledgebase_service.assign_team(kb_id, team_id)
            except Exception:  # noqa: BLE001
                logger.warning(
                    "Could not assign team %r to example knowledgebase %r.",
                    team_name,
                    kb.name,
                    exc_info=True,
                )
                continue

            values = slices.get(team_name)
            if values is None:
                continue
            try:
                graph_subset_service.replace_team_assignments(
                    kb_id, team_id, list(values)
                )
            except Exception:  # noqa: BLE001
                logger.warning(
                    "Could not assign subsets of %r to team %r.",
                    kb.name,
                    team_name,
                    exc_info=True,
                )


def _ensure_invitations(
    teams_by_name: dict[str, str], users_by_email: dict[str, UserRecord]
) -> None:
    for invitation in EXAMPLE_INVITATIONS:
        team_id = teams_by_name.get(invitation.team)
        if team_id is None:
            continue
        target = normalize_email(invitation.email)
        inviter = users_by_email.get(normalize_email(invitation.inviter))
        if inviter is None:
            continue

        try:
            existing = team_membership_service.list_invitations(team_id)
        except Exception:  # noqa: BLE001
            logger.warning(
                "Could not read invitations of example team %r.",
                invitation.team,
                exc_info=True,
            )
            continue
        if any(
            record.email == target and record.status == invitation.status
            for record in existing
        ):
            continue

        try:
            _create_invitation_in_status(team_id, target, inviter, invitation, users_by_email)
        except Exception:  # noqa: BLE001
            logger.warning(
                "Could not seed a %s invitation for %s in example team %r.",
                invitation.status,
                target,
                invitation.team,
                exc_info=True,
            )


def _create_invitation_in_status(
    team_id: str,
    target: str,
    inviter: UserRecord,
    invitation: ExampleInvitation,
    users_by_email: dict[str, UserRecord],
) -> None:
    """Create a pending invitation and drive it into its example status."""

    record = team_membership_service.create_invitation(team_id, target, inviter.user_id)
    if invitation.status == INVITATION_PENDING:
        return
    if invitation.status == INVITATION_ACCEPTED:
        invitee = users_by_email[target]
        team_membership_service.accept_invitation(record.invitation_id, invitee.user_id)
    elif invitation.status == INVITATION_DECLINED:
        team_membership_service.decline_invitation(record.invitation_id)
    elif invitation.status == INVITATION_REVOKED:
        team_membership_service.revoke_invitation(record.invitation_id)
    elif invitation.status == INVITATION_EXPIRED:
        team_membership_service.expire_invitation(record.invitation_id)
    else:  # pragma: no cover - guarded by _validate_definitions callers
        raise ValueError(f"Unsupported example invitation status {invitation.status!r}.")
