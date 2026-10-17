"""TypeDB-backed knowledgebase service (issue #44 / story 036).

A *knowledgebase* (KB) is the top-level container: it owns its own TypeDB graph
database and (later) its Y.js room. This service persists ``Knowledgebase``
entities in the shared registry database (alongside ``User``/``Team``) and
provisions/tears down the KB's backing graph database.

It mirrors the structure of :class:`TeamMembershipService`: a module-level
singleton, per-operation short-lived ``Database`` connections, an in-process
lock around writes, and ensure-on-use of the schema.

Phase 1 (this file) covers admin CRUD: create (with a backing graph DB),
rename, delete (dropping the backing graph DB), and list. Team↔KB assignment
and access resolution land in Phase 2.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from contextlib import nullcontext
from threading import Lock

from type_bridge import Database

from app.config import get_settings
from app.models.registry import require_schema_definition
from app.models.registry import register_schema
from app.models.registry_schema import (
    AssignmentId,
    Knowledgebase,
    KnowledgebaseId,
    KnowledgebaseIsPublished,
    KnowledgebaseName,
    KnowledgebaseSchemaName,
    KnowledgebaseSlug,
    Membership,
    Team,
    TeamId,
    TeamKnowledgebaseAssignment,
    TeamName,
    User,
    UserId,
    GraphSubsetValue,
    KnowledgebaseSubsetValue,
    TeamSubsetAssignment,
    register_registry_schema,
)
from app.services.typedb import typedb_service
from app.services.stream_maintenance import stream_maintenance
from app.services.graph_service import graph_stream_lock
from app.utils.auth import normalize_team_slug
from app.utils.identifiers import (
    new_assignment_id,
    new_knowledgebase_id,
    new_team_id,
)


logger = logging.getLogger(__name__)


# ── Records ──────────────────────────────────────────────────────


@dataclass(frozen=True)
class KnowledgebaseRecord:
    kb_id: str
    name: str
    slug: str
    schema_name: str
    # Defaulted so every existing construction site keeps a knowledgebase
    # private: publishing is something somebody has to ask for (#109).
    is_published: bool = False

    def to_public_dict(self) -> dict[str, object]:
        return {
            "kb_id": self.kb_id,
            "name": self.name,
            "slug": self.slug,
            "schema_name": self.schema_name,
            "is_published": self.is_published,
        }


@dataclass(frozen=True)
class AssignedTeamRecord:
    team_id: str
    name: str

    def to_public_dict(self) -> dict[str, object]:
        return {"team_id": self.team_id, "name": self.name}


@dataclass(frozen=True)
class TeamAccessGroup:
    """A team the user belongs to plus the knowledgebases it can access."""

    team_id: str
    team_name: str
    knowledgebases: tuple[KnowledgebaseRecord, ...]

    def to_public_dict(self) -> dict[str, object]:
        return {
            "team_id": self.team_id,
            "team_name": self.team_name,
            "knowledgebases": [kb.to_public_dict() for kb in self.knowledgebases],
        }


# ── Errors ───────────────────────────────────────────────────────


class KnowledgebaseNotFoundError(LookupError):
    """Raised when a knowledgebase cannot be located by id."""


class KnowledgebaseError(ValueError):
    """Raised for invalid knowledgebase operations (bad name/schema)."""


class TeamNotFoundError(LookupError):
    """Raised when a team cannot be located by id for assignment."""


class KnowledgebaseService:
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
    def _record(kb: Knowledgebase) -> KnowledgebaseRecord:
        # getattr rather than kb.is_published: a registry row written before the
        # flag existed carries no such attribute, and reading that as published
        # would put every pre-existing knowledgebase on the public site the
        # moment this ships. Absent means private.
        published = getattr(kb, "is_published", None)
        return KnowledgebaseRecord(
            kb_id=kb.kb_id.value,
            name=kb.name.value,
            slug=kb.slug.value,
            schema_name=kb.schema_name.value,
            is_published=bool(getattr(published, "value", False)),
        )

    # ── Low-level fetch helpers ──────────────────────────────────

    @staticmethod
    def _get_kb(db, kb_id: str) -> Knowledgebase | None:
        return Knowledgebase.manager(db).filter(kb_id=KnowledgebaseId(kb_id)).first()

    @staticmethod
    def _get_kb_by_slug(db, slug: str) -> Knowledgebase | None:
        return Knowledgebase.manager(db).filter(slug=KnowledgebaseSlug(slug)).first()

    @classmethod
    def _slug_exists(cls, db, slug: str) -> bool:
        return cls._get_kb_by_slug(db, slug) is not None

    @classmethod
    def _slug_or_database_exists(cls, db, slug: str) -> bool:
        return cls._slug_exists(db, slug) or typedb_service.database_exists(
            typedb_service.config.database_name(slug)
        )

    @classmethod
    def _unique_slug(cls, db, base: str) -> str:
        """Return a slug unused by both the registry and TypeDB."""

        if not cls._slug_or_database_exists(db, base):
            return base
        n = 2
        while cls._slug_or_database_exists(db, f"{base}-{n}"):
            n += 1
        return f"{base}-{n}"

    # ── Provisioning ─────────────────────────────────────────────

    def _provision_graph_db(self, record: KnowledgebaseRecord) -> None:
        """Ensure the KB's backing graph database exists and has its schema."""

        from app.services.graph_service import GraphService

        slug, schema_name = record.slug, record.schema_name
        existed = typedb_service.database_exists(typedb_service.config.database_name(slug))
        ownership = stream_maintenance(slug, record.kb_id) if existed else nullcontext()
        with ownership, self._lock, graph_stream_lock(record.kb_id):
            with self._open() as registry_db:
                current_kb = self._get_kb_by_slug(registry_db, slug)
                current = self._record(current_kb) if current_kb is not None else None
            if current is None or current.kb_id != record.kb_id:
                raise KnowledgebaseNotFoundError(f"Knowledgebase '{record.kb_id}' was not found.")
            if current.schema_name != schema_name:
                raise KnowledgebaseError("Knowledgebase schema changed before provisioning.")
            if not existed and typedb_service.database_exists(typedb_service.config.database_name(slug)):
                raise KnowledgebaseError("Backing database changed before provisioning; retry with maintenance ownership.")
            db_name = typedb_service.ensure_database(slug)
            try:
                with Database(address=self._address(), database=db_name) as db:
                    register_schema(db, schema_name)
                    graph = GraphService(db, schema_name, kb_id=record.kb_id)
                    graph.ensure_stream()
                    if existed:
                        graph.advance_epoch()
            except BaseException as exc:
                # A database this call created would otherwise outlive its
                # removed registry row and reserve the slug permanently.
                if not existed:
                    try:
                        typedb_service.drop_database(db_name)
                    except Exception as drop_error:
                        exc.add_note(f"Could not drop partially provisioned database '{db_name}': {drop_error}")
                raise

    # ── CRUD ─────────────────────────────────────────────────────

    def create_kb(self, name: str, schema_name: str) -> KnowledgebaseRecord:
        """Create a knowledgebase and provision its backing graph DB (AC-1)."""

        clean_name = (name or "").strip()
        if not clean_name:
            raise KnowledgebaseError("Knowledgebase name is required.")

        # Validate the domain schema up front so a bad schema fails fast before
        # any database is created.
        try:
            definition = require_schema_definition(schema_name)
        except ValueError as exc:
            raise KnowledgebaseError(str(exc)) from exc
        clean_schema = definition.schema_name

        base_slug = normalize_team_slug(clean_name) or "kb"

        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                slug = self._unique_slug(db, base_slug)
                kb = Knowledgebase(
                    kb_id=KnowledgebaseId(new_knowledgebase_id()),
                    name=KnowledgebaseName(clean_name),
                    slug=KnowledgebaseSlug(slug),
                    schema_name=KnowledgebaseSchemaName(clean_schema),
                    is_published=KnowledgebaseIsPublished(False),
                )
                Knowledgebase.manager(db).put(kb)
                record = self._record(kb)

        # The committed registry row reserves the slug. Do not hold its lock
        # while acquiring remote ownership or waiting for graph projection.
        try:
            self._provision_graph_db(record)
        except Exception as exc:
            with self._lock:
                with self._open() as db:
                    orphan = self._get_kb(db, record.kb_id)
                    if orphan is not None:
                        Knowledgebase.manager(db).delete(orphan)
            raise KnowledgebaseError(
                f"Could not provision the backing database for "
                f"'{record.slug}': {exc}"
            ) from exc
        try:
            from app.services.graph_subset import graph_subset_service

            graph_subset_service.initialize_defaults(record.kb_id)
        except Exception as exc:
            self.delete_kb(record.kb_id)
            raise KnowledgebaseError(
                f"Could not initialize graph subsets for '{record.slug}': {exc}"
            ) from exc
        return record

    def rename_kb(self, kb_id: str, name: str) -> KnowledgebaseRecord:
        """Rename a knowledgebase's display name (AC-1/AC-8).

        The slug (and therefore the backing DB + room) is kept STABLE so live
        sessions and stored data are not orphaned; only the human-readable name
        changes.
        """

        clean_name = (name or "").strip()
        if not clean_name:
            raise KnowledgebaseError("Knowledgebase name is required.")
        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                kb = self._get_kb(db, kb_id)
                if kb is None:
                    raise KnowledgebaseNotFoundError(
                        f"Knowledgebase '{kb_id}' was not found."
                    )
                kb.name = KnowledgebaseName(clean_name)
                Knowledgebase.manager(db).update(kb)
                refreshed = self._get_kb(db, kb_id)
                return self._record(refreshed)  # type: ignore[arg-type]

    def set_publication(self, kb_id: str, is_published: bool) -> KnowledgebaseRecord:
        """Publish or withdraw a knowledgebase as a whole (#109, #85).

        The publication unit is the knowledgebase, as decided in #85: a KB is
        served to anonymous visitors or it is not, with nothing in between. The
        remaining publication questions in #85 (versioning, snapshots, who
        besides an admin may publish) are deliberately not answered here.
        """

        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                kb = self._get_kb(db, kb_id)
                if kb is None:
                    raise KnowledgebaseNotFoundError(
                        f"Knowledgebase '{kb_id}' was not found."
                    )
                kb.is_published = KnowledgebaseIsPublished(bool(is_published))
                Knowledgebase.manager(db).update(kb)
                refreshed = self._get_kb(db, kb_id)
                return self._record(refreshed)  # type: ignore[arg-type]

    def get_published_kb_by_slug(self, slug: str) -> KnowledgebaseRecord | None:
        """Look a knowledgebase up for the public site.

        Deliberately returns None for a knowledgebase that exists but is not
        published, so a caller cannot tell the two apart and the public routes
        answer 404 either way.
        """

        record = self.get_kb_by_slug(slug)
        if record is None or not record.is_published:
            return None
        return record

    def list_published_kbs(self) -> list[KnowledgebaseRecord]:
        """Every knowledgebase an anonymous visitor may open."""

        return [kb for kb in self.list_kbs() if kb.is_published]

    def delete_kb(self, kb_id: str) -> None:
        """Delete a knowledgebase, drop its graph DB, evict its room (AC-1/AC-7)."""

        self.ensure_registry()
        record = self.get_kb(kb_id)
        if record is None:
            raise KnowledgebaseNotFoundError(f"Knowledgebase '{kb_id}' was not found.")
        slug = record.slug
        with stream_maintenance(slug, kb_id), self._lock, graph_stream_lock(kb_id):

            with self._open() as db:
                kb = self._get_kb(db, kb_id)
                if kb is None:
                    raise KnowledgebaseNotFoundError(
                        f"Knowledgebase '{kb_id}' was not found."
                    )
                # Cascade: remove any team↔KB assignments first.
                for subset_assignment in TeamSubsetAssignment.manager(db).filter(
                    knowledgebase=kb
                ).all():
                    TeamSubsetAssignment.manager(db).delete(subset_assignment)
                subset_values = [
                    relation.subset_value
                    for relation in KnowledgebaseSubsetValue.manager(db).filter(
                        knowledgebase=kb
                    ).all()
                    if relation.subset_value is not None
                ]
                for relation in KnowledgebaseSubsetValue.manager(db).filter(
                    knowledgebase=kb
                ).all():
                    KnowledgebaseSubsetValue.manager(db).delete(relation)
                for subset_value in subset_values:
                    GraphSubsetValue.manager(db).delete(subset_value)
                for a in self._assignments_for_kb(db, kb):
                    TeamKnowledgebaseAssignment.manager(db).delete(a)
                Knowledgebase.manager(db).delete(kb)

            # Drop the backing graph database (AC-7).
            typedb_service.drop_database(typedb_service.config.database_name(slug))

    @staticmethod
    def _unload_room(slug: str) -> None:
        """Ask Hocuspocus to evict the KB's Y.js room (best-effort, AC-7).

        Never raises: an unavailable control plane must not prevent registry
        cleanup. Failures are logged so persistent outages remain visible.
        """

        import urllib.error
        import urllib.request

        settings = get_settings()
        base = settings.hocuspocus_control_url.rstrip("/")
        for room in (f"kb-{slug}",):
            url = f"{base}/unload/{room}"
            try:
                request = urllib.request.Request(
                    url,
                    method="POST",
                    data=b"",
                    headers={
                        "Authorization": f"Bearer {settings.hocuspocus_service_token}"
                    },
                )
                with urllib.request.urlopen(request, timeout=3) as resp:  # noqa: S310
                    resp.read()
            except (urllib.error.URLError, OSError, ValueError) as exc:
                # Hocuspocus may be down or the room never loaded — that's fine,
                # but log it so a persistently-unreachable control plane shows up.
                logger.warning(
                    "Could not evict Y.js room %r via %s: %s", room, url, exc
                )
                continue

    # ── Reads ────────────────────────────────────────────────────

    def list_kbs(self) -> list[KnowledgebaseRecord]:
        """All knowledgebases (admin view)."""

        self.ensure_registry()
        with self._open() as db:
            return [self._record(kb) for kb in Knowledgebase.manager(db).all()]

    def get_kb(self, kb_id: str) -> KnowledgebaseRecord | None:
        self.ensure_registry()
        with self._open() as db:
            kb = self._get_kb(db, kb_id)
            return self._record(kb) if kb is not None else None

    def get_kb_by_slug(self, slug: str) -> KnowledgebaseRecord | None:
        self.ensure_registry()
        with self._open() as db:
            kb = self._get_kb_by_slug(db, slug)
            return self._record(kb) if kb is not None else None

    # ── Team↔KB assignment (Phase 2, AC-2/AC-5) ──────────────────

    @staticmethod
    def _get_team(db, team_id: str) -> Team | None:
        return Team.manager(db).filter(team_id=TeamId(team_id)).first()

    @staticmethod
    def _get_user(db, user_id: str) -> User | None:
        return User.manager(db).filter(user_id=UserId(user_id)).first()

    @staticmethod
    def _assignments_for_kb(db, kb: Knowledgebase) -> list[TeamKnowledgebaseAssignment]:
        return TeamKnowledgebaseAssignment.manager(db).filter(knowledgebase=kb).all()

    @classmethod
    def _assignment(
        cls, db, kb: Knowledgebase, team: Team
    ) -> TeamKnowledgebaseAssignment | None:
        return (
            TeamKnowledgebaseAssignment.manager(db)
            .filter(knowledgebase=kb, team=team)
            .first()
        )

    @staticmethod
    def _teams_for_user(db, user: User) -> list[Team]:
        memberships = Membership.manager(db).filter(member=user).all()
        return [m.team for m in memberships if m.team is not None]

    def assign_team(self, kb_id: str, team_id: str) -> AssignedTeamRecord:
        """Assign a team to a knowledgebase (idempotent) (AC-2)."""

        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                kb = self._get_kb(db, kb_id)
                if kb is None:
                    raise KnowledgebaseNotFoundError(
                        f"Knowledgebase '{kb_id}' was not found."
                    )
                team = self._get_team(db, team_id)
                if team is None:
                    raise TeamNotFoundError(f"Team '{team_id}' was not found.")

                existing = self._assignment(db, kb, team)
                created = existing is None
                if created:
                    assignment = TeamKnowledgebaseAssignment(
                        team=team,
                        knowledgebase=kb,
                        assignment_id=AssignmentId(new_assignment_id()),
                    )
                    TeamKnowledgebaseAssignment.manager(db).put(assignment)
                record = AssignedTeamRecord(team_id=team.team_id.value, name=team.name.value)

        if created:
            try:
                from app.services.graph_subset import graph_subset_service

                graph_subset_service.assign_defaults_if_unassigned(kb_id, team_id)
            except Exception:
                self.unassign_team(kb_id, team_id)
                raise
        return record

    def unassign_team(self, kb_id: str, team_id: str) -> None:
        """Remove a team's assignment from a knowledgebase (AC-2). Idempotent."""

        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                kb = self._get_kb(db, kb_id)
                if kb is None:
                    raise KnowledgebaseNotFoundError(
                        f"Knowledgebase '{kb_id}' was not found."
                    )
                team = self._get_team(db, team_id)
                if team is None:
                    raise TeamNotFoundError(f"Team '{team_id}' was not found.")
                assignment = self._assignment(db, kb, team)
                if assignment is not None:
                    TeamKnowledgebaseAssignment.manager(db).delete(assignment)

    def teams_for_kb(self, kb_id: str) -> list[AssignedTeamRecord]:
        """Teams assigned to a knowledgebase (AC-2)."""

        self.ensure_registry()
        with self._open() as db:
            kb = self._get_kb(db, kb_id)
            if kb is None:
                raise KnowledgebaseNotFoundError(
                    f"Knowledgebase '{kb_id}' was not found."
                )
            records: list[AssignedTeamRecord] = []
            for a in self._assignments_for_kb(db, kb):
                if a.team is not None:
                    records.append(
                        AssignedTeamRecord(
                            team_id=a.team.team_id.value, name=a.team.name.value
                        )
                    )
            return records

    def kb_slugs_for_team(self, team_id: str) -> list[str]:
        """Return KB room slugs affected by membership or assignment changes."""

        self.ensure_registry()
        with self._open() as db:
            team = self._get_team(db, team_id)
            if team is None:
                return []
            assignments = TeamKnowledgebaseAssignment.manager(db).filter(team=team).all()
            return [
                assignment.knowledgebase.slug.value
                for assignment in assignments
                if assignment.knowledgebase is not None
            ]

    def unload_kb_rooms_for_team(self, team_id: str) -> None:
        for slug in self.kb_slugs_for_team(team_id):
            self._unload_room(slug)

    def kbs_for_user(self, user_id: str) -> list[KnowledgebaseRecord]:
        """Knowledgebases the user can access via an assigned team (AC-5).

        The user's teams → their KB assignments → the distinct KBs. An admin
        override (see the router) is handled at the API layer.
        """

        self.ensure_registry()
        with self._open() as db:
            user = self._get_user(db, user_id)
            if user is None:
                return []
            teams = self._teams_for_user(db, user)
            seen: set[str] = set()
            records: list[KnowledgebaseRecord] = []
            for team in teams:
                assignments = (
                    TeamKnowledgebaseAssignment.manager(db).filter(team=team).all()
                )
                for a in assignments:
                    kb = a.knowledgebase
                    if kb is None:
                        continue
                    kb_id = kb.kb_id.value
                    if kb_id in seen:
                        continue
                    seen.add(kb_id)
                    records.append(self._record(kb))
            return records

    def eligible_teams_for_user_in_kb(
        self, user_id: str, kb_id: str
    ) -> list[AssignedTeamRecord]:
        """The user's teams that are assigned to the given KB (AC-3 setup).

        These are the teams the user may enter the KB *as*.
        """

        self.ensure_registry()
        with self._open() as db:
            kb = self._get_kb(db, kb_id)
            if kb is None:
                raise KnowledgebaseNotFoundError(
                    f"Knowledgebase '{kb_id}' was not found."
                )
            user = self._get_user(db, user_id)
            if user is None:
                return []
            user_team_ids = {t.team_id.value for t in self._teams_for_user(db, user)}
            records: list[AssignedTeamRecord] = []
            for a in self._assignments_for_kb(db, kb):
                team = a.team
                if team is None:
                    continue
                if team.team_id.value in user_team_ids:
                    records.append(
                        AssignedTeamRecord(
                            team_id=team.team_id.value, name=team.name.value
                        )
                    )
            return records

    def user_can_access_kb(self, user_id: str, kb_id: str) -> bool:
        """True if the user has at least one team assigned to the KB (AC-4)."""

        return len(self.eligible_teams_for_user_in_kb(user_id, kb_id)) > 0

    def access_map_for_user(self, user_id: str) -> list[TeamAccessGroup]:
        """The user's teams, each with the knowledgebases that team can access.

        Drives the combined entry screen: one group per team the user belongs
        to, listing the KBs assigned to that team. A KB assigned to several of
        the user's teams appears under each of those teams (that is intentional
        — the entry is a (team, KB) pair). Teams with no assigned KB are omitted
        so the screen never shows an empty group.
        """

        self.ensure_registry()
        with self._open() as db:
            user = self._get_user(db, user_id)
            if user is None:
                return []

            groups: list[TeamAccessGroup] = []
            # Stable ordering by team name keeps the screen deterministic.
            teams = sorted(
                self._teams_for_user(db, user), key=lambda t: t.name.value.lower()
            )
            for team in teams:
                assignments = (
                    TeamKnowledgebaseAssignment.manager(db).filter(team=team).all()
                )
                kbs: list[KnowledgebaseRecord] = []
                seen: set[str] = set()
                for a in assignments:
                    kb = a.knowledgebase
                    if kb is None:
                        continue
                    kb_id = kb.kb_id.value
                    if kb_id in seen:
                        continue
                    seen.add(kb_id)
                    kbs.append(self._record(kb))
                if not kbs:
                    continue
                kbs.sort(key=lambda r: r.name.lower())
                groups.append(
                    TeamAccessGroup(
                        team_id=team.team_id.value,
                        team_name=team.name.value,
                        knowledgebases=tuple(kbs),
                    )
                )
            return groups

    # ── Migration from the legacy "team == DB/room" model (AC-9) ──

    def migrate_legacy_team_containers(
        self, legacy_teams: list[tuple[str, str]]
    ) -> dict[str, int]:
        """Reconcile legacy ``(team_slug, schema_name)`` containers into KBs.

        For each legacy container this creates (idempotently):

        * a ``Knowledgebase`` whose slug **equals** the old team slug — so its
          backing graph DB (``{slug}_kb``) is the *same* database the legacy
          team already used; no graph/wiki data is moved or lost;
        * a global ``Team`` named after the slug (so existing users of that
          container retain a team to enter as); and
        * a ``TeamKnowledgebaseAssignment`` linking them.

        Returns counts of what was created. Safe to run repeatedly.
        """

        self.ensure_registry()
        created = {"knowledgebases": 0, "teams": 0, "assignments": 0}

        for raw_slug, raw_schema in legacy_teams:
            slug = normalize_team_slug(raw_slug)
            if not slug:
                continue
            try:
                definition = require_schema_definition(raw_schema)
            except ValueError:
                continue
            schema_name = definition.schema_name

            with self._lock, self._open() as db:
                kb = self._get_kb_by_slug(db, slug)
                if kb is None:
                    kb = Knowledgebase(
                        kb_id=KnowledgebaseId(new_knowledgebase_id()),
                        name=KnowledgebaseName(slug),
                        slug=KnowledgebaseSlug(slug),
                        schema_name=KnowledgebaseSchemaName(schema_name),
                        is_published=KnowledgebaseIsPublished(False),
                    )
                    Knowledgebase.manager(db).put(kb)
                    created["knowledgebases"] += 1

                team = Team.manager(db).filter(name=TeamName(slug)).first()
                if team is None:
                    team = Team(team_id=TeamId(new_team_id()), name=TeamName(slug))
                    Team.manager(db).put(team)
                    created["teams"] += 1

                if self._assignment(db, kb, team) is None:
                    assignment = TeamKnowledgebaseAssignment(
                        team=team,
                        knowledgebase=kb,
                        assignment_id=AssignmentId(new_assignment_id()),
                    )
                    TeamKnowledgebaseAssignment.manager(db).put(assignment)
                    created["assignments"] += 1
                record = self._record(kb)
                team_id = team.team_id.value

            # No registry transaction or lock is held while HP drains projection.
            self._provision_graph_db(record)

            # Same domain set-up as assign_team: the default catalog and every
            # value for a team that has none yet, committed together. It is
            # idempotent, so re-running the migration is safe.
            from app.services.graph_subset import graph_subset_service

            graph_subset_service.assign_defaults_if_unassigned(record.kb_id, team_id)

        return created


knowledgebase_service = KnowledgebaseService()
