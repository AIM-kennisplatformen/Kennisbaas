"""Dev-only demo data seeding for teams, knowledgebases and memberships.

This complements ``UserRegistryService.ensure_demo_users`` (which seeds the
non-admin ``Alice``/``Bob``/``Carol`` accounts) by wiring up a handful of teams,
team memberships and knowledgebases — plus the team↔KB assignments — so that a
freshly-booted local/dev stack has something meaningful to log into and choose
from on the knowledgebase chooser screen.

Everything here is **idempotent**: teams are matched by name, knowledgebases by
slug, and both memberships and assignments are already idempotent in their
underlying services. Safe to call repeatedly.

Guarded by the caller (``Settings.allow_dev_login``); this must never run in a
real deployment.
"""

from __future__ import annotations

import logging
from contextlib import contextmanager
from threading import RLock
from typing import Iterator
from app.models.registry import require_schema_definition
from app.services.knowledgebase import KnowledgebaseError, knowledgebase_service
from app.services.team_membership import team_membership_service
from app.services.user_registry import user_registry_service

logger = logging.getLogger(__name__)

_demo_seed_lock = RLock()
_demo_seed_ready = False


@contextmanager
def demo_seed_reset_guard() -> Iterator[None]:
    """Exclude dev reconciliation while the test registry is being reset."""
    global _demo_seed_ready
    with _demo_seed_lock:
        _demo_seed_ready = False
        yield

DEMAND_SUBSET_VALUES = require_schema_definition("demand").default_graph_subset_values


# ── Demo definitions ─────────────────────────────────────────────
#
# Teams and their members (by demo-user email). The first member listed becomes
# the team owner. All emails must already exist (ensure_demo_users runs first).
DEMO_TEAMS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("Music Curators", ("alice@example.com", "bob@example.com")),
    ("Culinary Editors", ("bob@example.com", "carol@example.com")),
    ("Research Group", ("carol@example.com", "alice@example.com")),
)

# Knowledgebases (name, schema) and the teams (by name) assigned to each. A user
# can access a KB when they belong to one of its assigned teams, so the overlaps
# below give each demo user access to several KBs.
DEMO_KNOWLEDGEBASES: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    ("Jazz Archive", "music", ("Music Curators",)),
    ("World Cuisine", "culinary", ("Culinary Editors",)),
    ("Demand Research", "demand", ("Research Group",)),
    ("Shared Library", "music", ("Music Curators", "Research Group")),
)


def ensure_demo_teams_and_knowledgebases() -> None:
    """Idempotently seed the complete demo workspace once per registry generation."""
    global _demo_seed_ready
    with _demo_seed_lock:
        if _demo_seed_ready:
            return
        _ensure_demo_teams_and_knowledgebases()
        team_names = {team.name for team in team_membership_service.list_teams()}
        knowledgebase_names = {kb.name for kb in knowledgebase_service.list_kbs()}
        _demo_seed_ready = (
            all(name in team_names for name, _ in DEMO_TEAMS)
            and all(name in knowledgebase_names for name, _, _ in DEMO_KNOWLEDGEBASES)
        )


def _ensure_demo_teams_and_knowledgebases() -> None:
    """Perform one reconciliation while the caller holds ``_demo_seed_lock``."""

    # Users first (so memberships have someone to attach to).
    user_registry_service.ensure_demo_users()

    users_by_email = {u.email: u for u in user_registry_service.list_users()}

    # Teams + memberships (matched by name for idempotency).
    teams_by_name: dict[str, str] = {
        t.name: t.team_id for t in team_membership_service.list_teams()
    }
    for team_name, member_emails in DEMO_TEAMS:
        members = [users_by_email[e] for e in member_emails if e in users_by_email]
        if not members:
            logger.warning("Skipping demo team %r: no known members.", team_name)
            continue

        team_id = teams_by_name.get(team_name)
        if team_id is None:
            owner = members[0]
            try:
                team = team_membership_service.create_team(team_name, owner.user_id)
            except Exception:  # noqa: BLE001 - dev seed must not crash startup
                logger.warning("Could not create demo team %r.", team_name, exc_info=True)
                continue
            team_id = team.team_id
            teams_by_name[team_name] = team_id

        # Ensure every listed member belongs to the team (owner first). add_member
        # is idempotent and also promotes/normalizes the owner flag.
        for index, member in enumerate(members):
            try:
                team_membership_service.add_member(
                    team_id, member.user_id, is_owner=(index == 0)
                )
            except Exception:  # noqa: BLE001
                logger.warning(
                    "Could not add %s to demo team %r.",
                    member.email,
                    team_name,
                    exc_info=True,
                )

    # Knowledgebases + team assignments (matched by slug for idempotency).
    kbs_by_name: dict[str, str] = {kb.name: kb.kb_id for kb in knowledgebase_service.list_kbs()}
    for kb_name, schema_name, assigned_team_names in DEMO_KNOWLEDGEBASES:
        kb_id = kbs_by_name.get(kb_name)
        if kb_id is None:
            try:
                kb = knowledgebase_service.create_kb(kb_name, schema_name)
            except KnowledgebaseError:
                logger.warning("Could not create demo knowledgebase %r.", kb_name, exc_info=True)
                continue
            except Exception:  # noqa: BLE001
                logger.warning("Could not create demo knowledgebase %r.", kb_name, exc_info=True)
                continue
            kb_id = kb.kb_id
            kbs_by_name[kb_name] = kb_id

        for team_name in assigned_team_names:
            team_id = teams_by_name.get(team_name)
            if team_id is None:
                continue
            try:
                knowledgebase_service.assign_team(kb_id, team_id)
                if schema_name == "demand":
                    from app.services.graph_subset import graph_subset_service

                    graph_subset_service.replace_values(kb_id, list(DEMAND_SUBSET_VALUES))
                    graph_subset_service.replace_team_assignments(
                        kb_id, team_id, list(DEMAND_SUBSET_VALUES)
                    )
            except Exception:  # noqa: BLE001
                logger.warning(
                    "Could not assign team %r to knowledgebase %r.",
                    team_name,
                    kb_name,
                    exc_info=True,
                )
