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
from typing import TYPE_CHECKING

from app.config import get_settings
from app.models.schemas import require_builtin_graph_schema, require_graph_schema
from app.services.registry_queries import (
    first_relation_with_players,
    relations_with_players,
)
from app.services.schema_provisioning import apply_schema
from app.services.typedb import typedb_service
from app.services.graph_service import graph_stream_lock
from app.services.stream_maintenance import stream_maintenance
from app.typebridge.generated import registry_models as R
from app.utils.auth import normalize_team_slug
from app.utils.identifiers import (
    new_assignment_id,
    new_knowledgebase_id,
    new_team_id,
)

if TYPE_CHECKING:
    from type_bridge import Database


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
    # Portable-import pins and the subset-vocabulary marker. `schema_template`
    # is only set for custom schemas; `subset_initialized` is true once the
    # vocabulary was durably initialized, even when it is empty.
    schema_revision: str | None = None
    schema_template: str | None = None
    subset_initialized: bool = False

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

    def _db_name(self) -> str:
        return get_settings().registry_database_name

    def ensure_registry(self) -> None:
        if self._registry_ready:
            return
        with self._lock:
            if self._registry_ready:
                return
            apply_schema("registry", self._db_name())
            self._registry_ready = True

    def mark_registry_stale(self) -> None:
        self._registry_ready = False

    def _open(self) -> Database:
        return typedb_service.open_database(self._db_name())

    # ── Serialization ────────────────────────────────────────────

    @staticmethod
    def _record(kb: R.Knowledgebase) -> KnowledgebaseRecord:
        # A registry row written before the flag existed carries no such
        # attribute (the optional field reads as None), and reading that as
        # published would put every pre-existing knowledgebase on the public
        # site. Absent means private.
        published = kb.is_published
        revision = kb.schema_revision
        template = kb.schema_template
        initialized = kb.subset_initialized
        return KnowledgebaseRecord(
            kb_id=kb.kb_id.value,
            name=kb.name.value,
            slug=kb.slug.value,
            schema_name=kb.schema_name.value,
            is_published=bool(published.value) if published is not None else False,
            schema_revision=revision.value if revision is not None else None,
            schema_template=template.value if template is not None else None,
            subset_initialized=bool(initialized.value) if initialized is not None else False,
        )

    # ── Low-level fetch helpers ──────────────────────────────────

    @staticmethod
    def _get_kb(db, kb_id: str) -> R.Knowledgebase | None:
        return R.Knowledgebase.manager(db).filter(kb_id=R.KbId(kb_id)).first()

    @staticmethod
    def _get_kb_by_slug(db, slug: str) -> R.Knowledgebase | None:
        return R.Knowledgebase.manager(db).filter(slug=R.Slug(slug)).first()

    @classmethod
    def _slug_exists(cls, db, slug: str) -> bool:
        """True for a knowledgebase slug or one reserved by an import job."""

        return (
            cls._get_kb_by_slug(db, slug) is not None
            or R.KbImportJob.manager(db).filter(slug=R.Slug(slug)).first() is not None
        )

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
        """Migrate the KB's backing graph database and open its stream.

        Lock order: maintenance ownership (existing database only), registry
        mutex, graph-stream mutex. A database this call created is dropped
        again when provisioning fails; an existing one is never dropped.
        """

        from app.services.graph_service import GraphService

        slug, schema_name = record.slug, record.schema_name
        db_name = typedb_service.config.database_name(slug)
        existed = typedb_service.database_exists(db_name)
        ownership = stream_maintenance(slug, record.kb_id) if existed else nullcontext()
        with ownership, self._lock, graph_stream_lock(record.kb_id):
            with self._open() as registry_db:
                current_kb = self._get_kb_by_slug(registry_db, slug)
                current = self._record(current_kb) if current_kb is not None else None
            if current is None or current.kb_id != record.kb_id:
                raise KnowledgebaseNotFoundError(f"Knowledgebase '{record.kb_id}' was not found.")
            if current.schema_name != schema_name:
                raise KnowledgebaseError("Knowledgebase schema changed before provisioning.")
            if not existed and typedb_service.database_exists(db_name):
                raise KnowledgebaseError("Backing database changed before provisioning; retry with maintenance ownership.")
            try:
                apply_schema(require_graph_schema(schema_name).schema_name, db_name)
                with typedb_service.open_database(db_name) as db:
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

    # ── Slug allocation ──────────────────────────────────────────

    SLUG_CONFLICT_RETRIES = 12

    @staticmethod
    def is_isolation_conflict(exc: BaseException) -> bool:
        """True when TypeDB rejected a commit because a concurrent one won."""

        return isinstance(exc, RuntimeError) and "isolation conflict" in str(exc).lower()

    @staticmethod
    def touch_slug_guard(tx) -> None:
        """Make this transaction conflict with every concurrent slug allocator.

        ``slug`` is unique per owner type only, so an ordinary knowledgebase and
        an import job reserving the same slug can both commit from different
        workers. Every transaction that allocates a slug or inserts a
        knowledgebase row bumps this shared row; TypeDB then fails the second
        commit and the caller retries against the first one's result.
        """

        guards = R.KbSlugGuard.manager(tx)
        guard = guards.filter(slug_guard_id=R.SlugGuardId("registry")).first()
        if guard is None:
            guards.insert(
                R.KbSlugGuard(slug_guard_id=R.SlugGuardId("registry"), guard_version=R.GuardVersion(1))
            )
            return
        guard.guard_version = R.GuardVersion(guard.guard_version.value + 1)
        guards.update(guard)

    def insert_registry_row(self, name: str, schema_name: str) -> KnowledgebaseRecord:
        """Allocate a unique slug and insert the knowledgebase row atomically.

        Built-in schemas only: a custom schema name is owned by the import job
        that activated it and can never be reused through ordinary creation.
        Does not provision the graph database.
        """

        clean_name = (name or "").strip()
        if not clean_name:
            raise KnowledgebaseError("Knowledgebase name is required.")
        try:
            clean_schema = require_builtin_graph_schema(schema_name).schema_name
        except ValueError as exc:
            raise KnowledgebaseError(str(exc)) from exc
        base_slug = normalize_team_slug(clean_name) or "kb"

        self.ensure_registry()
        for attempt in range(self.SLUG_CONFLICT_RETRIES):
            try:
                with self._lock, self._open() as db, db.transaction("write") as tx:
                    slug = self._unique_slug(tx, base_slug)
                    self.touch_slug_guard(tx)
                    kb = R.Knowledgebase(
                        kb_id=R.KbId(new_knowledgebase_id()),
                        name=R.Name(clean_name),
                        slug=R.Slug(slug),
                        schema_name=R.SchemaName(clean_schema),
                        is_published=R.IsPublished(False),
                    )
                    R.Knowledgebase.manager(tx).insert(kb)
                    return self._record(kb)
            except RuntimeError as exc:
                if not self.is_isolation_conflict(exc) or attempt == self.SLUG_CONFLICT_RETRIES - 1:
                    raise
        raise AssertionError("unreachable")

    # ── CRUD ─────────────────────────────────────────────────────

    def create_kb(self, name: str, schema_name: str) -> KnowledgebaseRecord:
        """Create a knowledgebase and provision its backing graph DB (AC-1)."""

        record = self.insert_registry_row(name, schema_name)


        # The committed registry row reserves the slug. Do not hold its lock
        # while acquiring remote ownership or waiting for graph projection. If
        # provisioning fails, roll back the registry row so we never leave a
        # knowledgebase without a backing database.
        try:
            self._provision_graph_db(record)
        except Exception as exc:
            with self._lock:
                with self._open() as db:
                    orphan = self._get_kb(db, record.kb_id)
                    if orphan is not None:
                        R.Knowledgebase.manager(db).delete(orphan)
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
                kb.name = R.Name(clean_name)
                R.Knowledgebase.manager(db).update(kb)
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
                kb.is_published = R.IsPublished(bool(is_published))
                R.Knowledgebase.manager(db).update(kb)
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
                for subset_assignment in relations_with_players(
                    db, R.TeamSubsetAssignment, knowledgebase=kb
                ):
                    R.TeamSubsetAssignment.manager(db).delete(subset_assignment)
                subset_relations = relations_with_players(
                    db, R.KnowledgebaseSubsetValue, knowledgebase=kb
                )
                subset_values = [
                    relation.subset_value
                    for relation in subset_relations
                    if relation.subset_value is not None
                ]
                for relation in subset_relations:
                    R.KnowledgebaseSubsetValue.manager(db).delete(relation)
                for subset_value in subset_values:
                    R.GraphSubsetValue.manager(db).delete(subset_value)
                for a in self._assignments_for_kb(db, kb):
                    R.TeamKnowledgebaseAssignment.manager(db).delete(a)
                R.Knowledgebase.manager(db).delete(kb)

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
                with urllib.request.urlopen(request, timeout=settings.hocuspocus_unload_timeout_seconds) as resp:  # noqa: S310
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
            return [self._record(kb) for kb in R.Knowledgebase.manager(db).all()]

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

    def load_custom_template(self, schema_name: str) -> tuple[str, str] | None:
        """``(template_json, pin)`` for a custom schema, from a READY knowledgebase row only.

        ``pin`` is the opaque platform revision. Pending import jobs are not
        knowledgebase rows, so they never resolve before readiness; rows without
        a stored template (built-ins) and unknown names return ``None``.
        """

        self.ensure_registry()
        with self._open() as db:
            kb = R.Knowledgebase.manager(db).filter(schema_name=R.SchemaName(schema_name)).first()
            if kb is None or kb.schema_template is None or kb.schema_revision is None:
                return None
            return kb.schema_template.value, kb.schema_revision.value

    # ── Team↔KB assignment (Phase 2, AC-2/AC-5) ──────────────────

    @staticmethod
    def _get_team(db, team_id: str) -> R.Team | None:
        return R.Team.manager(db).filter(team_id=R.TeamId(team_id)).first()

    @staticmethod
    def _get_user(db, user_id: str) -> R.User | None:
        return R.User.manager(db).filter(user_id=R.UserId(user_id)).first()

    @staticmethod
    def _assignments_for_kb(db, kb: R.Knowledgebase) -> list[R.TeamKnowledgebaseAssignment]:
        return relations_with_players(db, R.TeamKnowledgebaseAssignment, knowledgebase=kb)

    @classmethod
    def _assignment(
        cls, db, kb: R.Knowledgebase, team: Team
    ) -> R.TeamKnowledgebaseAssignment | None:
        return first_relation_with_players(
            db, R.TeamKnowledgebaseAssignment, knowledgebase=kb, team=team
        )

    @staticmethod
    def _teams_for_user(db, user: R.User) -> list[R.Team]:
        memberships = relations_with_players(db, R.Membership, member=user)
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
                    assignment = R.TeamKnowledgebaseAssignment(
                        team=team,
                        knowledgebase=kb,
                        assignment_id=R.AssignmentId(new_assignment_id()),
                    )
                    R.TeamKnowledgebaseAssignment.manager(db).put(assignment)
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
                    R.TeamKnowledgebaseAssignment.manager(db).delete(assignment)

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
            assignments = relations_with_players(db, R.TeamKnowledgebaseAssignment, team=team)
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
                assignments = relations_with_players(
                    db, R.TeamKnowledgebaseAssignment, team=team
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
                assignments = relations_with_players(
                    db, R.TeamKnowledgebaseAssignment, team=team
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
                definition = require_builtin_graph_schema(raw_schema)
            except ValueError:
                # Skip containers whose schema is unknown to this build.
                continue
            schema_name = definition.schema_name

            with self._lock, self._open() as db:
                kb = self._get_kb_by_slug(db, slug)
                if kb is None:
                    kb = R.Knowledgebase(
                        kb_id=R.KbId(new_knowledgebase_id()),
                        name=R.Name(slug),
                        slug=R.Slug(slug),
                        schema_name=R.SchemaName(schema_name),
                        is_published=R.IsPublished(False),
                    )
                    R.Knowledgebase.manager(db).put(kb)
                    created["knowledgebases"] += 1

                # A global team named after the slug (idempotent by name).
                team = R.Team.manager(db).filter(name=slug).first()
                if team is None:
                    team = R.Team(team_id=R.TeamId(new_team_id()), name=R.Name(slug))
                    R.Team.manager(db).put(team)
                    created["teams"] += 1

                if self._assignment(db, kb, team) is None:
                    assignment = R.TeamKnowledgebaseAssignment(
                        team=team,
                        knowledgebase=kb,
                        assignment_id=R.AssignmentId(new_assignment_id()),
                    )
                    R.TeamKnowledgebaseAssignment.manager(db).put(assignment)
                    created["assignments"] += 1
                record = self._record(kb)

            # No registry transaction or lock is held while HP drains projection.
            self._provision_graph_db(record)

        return created


knowledgebase_service = KnowledgebaseService()
