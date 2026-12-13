"""Published site: public addresses, publication state and snapshot storage.

Contract: plans/published-site-contracts.md. Everything lives in the registry
database next to the knowledgebase rows so that activation, takedown, address
lookup and snapshot storage commit together and are covered by one backup.

* A *public address* is the URL path segment of a knowledgebase's published site. It is
  allocated once (``public_slug`` is a TypeDB key, so concurrent allocations
  cannot share a label), survives renames, and is retired but never reassigned
  when the knowledgebase is deleted.
* A *publication state* row per live knowledgebase holds the active snapshot
  pointer, the generation that invalidates obsolete attempts, a metadata version
  for the published title/subset catalog, and the current or last attempt.
* A *snapshot* is staged as ``published_snapshot`` + ``published_record`` rows in
  bounded transactions and becomes readable only when the final transaction
  flips it to ``ready`` and moves the active pointer.
"""

from __future__ import annotations

import json
import logging
import re
import time
import unicodedata
import uuid
from collections.abc import Callable, Collection, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
from itertools import chain
from threading import Lock, Thread
from typing import Any

from type_bridge.crud.formatting import format_value

from app.backup.write_fence import application_background_gate
from app.config import get_settings
from app.models.schemas import require_graph_schema
from app.services.graph_service import GraphService
from app.services.graph_subset import graph_subset_service
from app.services.knowledgebase import (
    KnowledgebaseNotFoundError,
    KnowledgebaseRecord,
    knowledgebase_service,
)
from app.services.published_snapshot import (
    SnapshotIntegrityError,
    SnapshotTooLargeError,
    build_snapshot,
    canonical_json,
    live_content_digest,
)
from app.services.registry_queries import relations_with_players
from app.services.schema_provisioning import apply_schema
from app.services.typedb import typedb_service
from app.services.user_registry import UserRecord, user_registry_service
from app.typebridge.generated import registry_models as R

logger = logging.getLogger(__name__)


# ── Public slug rules (pure) ─────────────────────────────────────

RESERVED_PUBLIC_LABELS: frozenset[str] = frozenset(
    (
        "api collab collab-status www assets static fonts admin mail status kennisbaas app editor public published "
        "help docs login logout forgot-password reset-password accept-invite accept-invitation "
        "decline-invitation teams knowledgebases kb src node-modules sitemap robots"
    ).split()
)
_LABEL = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")
# Leaves room for "-NNNNNN" inside the 63-octet label limit.
_BASE_LENGTH = 56
_NEUTRAL_BASE = "site"


def is_valid_public_slug(label: str) -> bool:
    return _LABEL.fullmatch(label) is not None


def derive_public_slug_base(name: str) -> str:
    """ASCII, lowercase, hyphen-separated label base; ``site`` when nothing is left."""

    ascii_name = unicodedata.normalize("NFKD", name or "").encode("ascii", "ignore").decode("ascii")
    base = re.sub(r"[^a-z0-9]+", "-", ascii_name.lower()).strip("-")
    base = base[:_BASE_LENGTH].strip("-")
    return base or _NEUTRAL_BASE


def candidate_public_slugs(base: str) -> Iterator[str]:
    """``base``, ``base-2``, ``base-3``, … without reserved labels."""

    n = 1
    while True:
        label = base if n == 1 else f"{base}-{n}"
        if label not in RESERVED_PUBLIC_LABELS:
            yield label
        n += 1


def pick_public_slug(base: str, taken: Collection[str] | Callable[[str], bool]) -> str:
    is_taken = taken if callable(taken) else taken.__contains__
    for label in candidate_public_slugs(base):
        if not is_taken(label):
            return label
    raise RuntimeError("unreachable")  # pragma: no cover - the generator never ends


def preferred_existing_slug(editor_slug: str, taken: Collection[str] | Callable[[str], bool]) -> str | None:
    """The editor slug itself when it is already a usable public label."""

    is_taken = taken if callable(taken) else taken.__contains__
    if not is_valid_public_slug(editor_slug) or editor_slug in RESERVED_PUBLIC_LABELS or is_taken(editor_slug):
        return None
    return editor_slug


# ── Errors and values ────────────────────────────────────────────


class PublicationError(Exception):
    """A publication operation failed with a machine-readable code."""

    def __init__(self, status_code: int, error_code: str, message: str | None = None) -> None:
        super().__init__(message or error_code)
        self.status_code = status_code
        self.error_code = error_code
        self.message = message or error_code


@dataclass(frozen=True)
class SiteResolution:
    kind: str  # "unknown" | "under_construction" | "published"
    title: str | None = None
    snapshot_id: str | None = None
    kb_id: str | None = None
    public_slug: str | None = None


@dataclass(frozen=True)
class LoadedSnapshot:
    snapshot_id: str
    manifest: dict[str, Any]
    concepts: list[dict[str, Any]]
    relationships: list[dict[str, Any]]


@dataclass(frozen=True)
class AttemptReservation:
    attempt_id: str
    publication: dict[str, Any]


@dataclass(frozen=True)
class CapturedPublication:
    """Everything detached by the capture; the build needs no further reads."""

    kb_id: str
    kb_slug: str
    attempt_id: str
    snapshot_id: str
    user_id: str
    public_slug: str
    title: str
    schema_payload: dict[str, Any]
    subset_catalog: tuple[str, ...]
    graph: dict[str, Any]
    checkpoint: dict[str, Any]
    metadata_version: int
    captured_at: datetime


@dataclass(frozen=True)
class _State:
    kb_id: str
    generation: int
    metadata_version: int
    active_snapshot_id: str | None
    last_published_at: int | None
    last_published_by_user_id: str | None
    last_published_by_name: str | None
    attempt_id: str | None
    attempt_status: str | None
    attempt_error_code: str | None
    attempt_user_id: str | None
    attempt_user_name: str | None
    attempt_started_at: int | None
    attempt_expires_at: int | None
    attempt_generation: int | None
    attempt_metadata_version: int | None
    attempt_snapshot_id: str | None


LIVE_STATUSES = ("reserved", "capturing", "building")
# A stored string value above this cannot be read back by TypeBridge (about 1 MiB).
MAX_RECORD_BYTES = 1_000_000
_BATCH_RECORDS = 500
_BATCH_BYTES = 16_000_000
_PAGE = 500
_CHECKPOINT_KEYS = ("kb_id", "data_epoch", "applied_sequence")
_ERROR_CODE = re.compile(r"^[A-Z0-9_]{1,64}$")

_STATE_FIELDS: dict[str, type] = {
    "active_snapshot_id": R.ActiveSnapshotId,
    "last_published_at_epoch": R.LastPublishedAtEpoch,
    "last_published_by_user_id": R.LastPublishedByUserId,
    "last_published_by_name": R.LastPublishedByName,
    "attempt_id": R.AttemptId,
    "attempt_status": R.AttemptStatus,
    "attempt_error_code": R.AttemptErrorCode,
    "attempt_user_id": R.AttemptUserId,
    "attempt_user_name": R.AttemptUserName,
    "attempt_started_at_epoch": R.AttemptStartedAtEpoch,
    "attempt_expires_at_epoch": R.AttemptExpiresAtEpoch,
    "attempt_generation": R.AttemptGeneration,
    "attempt_metadata_version": R.AttemptMetadataVersion,
    "attempt_snapshot_id": R.AttemptSnapshotId,
    "publication_generation": R.PublicationGeneration,
    "metadata_version": R.MetadataVersion,
}


def _val(attribute: Any) -> Any:
    return attribute.value if attribute is not None else None


def _set(entity: Any, **fields: Any) -> None:
    for name, value in fields.items():
        setattr(entity, name, _STATE_FIELDS[name](value) if value is not None else None)


def _to_state(entity: Any) -> _State:
    return _State(
        kb_id=entity.kb_id.value,
        generation=entity.publication_generation.value,
        metadata_version=entity.metadata_version.value,
        active_snapshot_id=_val(entity.active_snapshot_id),
        last_published_at=_val(entity.last_published_at_epoch),
        last_published_by_user_id=_val(entity.last_published_by_user_id),
        last_published_by_name=_val(entity.last_published_by_name),
        attempt_id=_val(entity.attempt_id),
        attempt_status=_val(entity.attempt_status),
        attempt_error_code=_val(entity.attempt_error_code),
        attempt_user_id=_val(entity.attempt_user_id),
        attempt_user_name=_val(entity.attempt_user_name),
        attempt_started_at=_val(entity.attempt_started_at_epoch),
        attempt_expires_at=_val(entity.attempt_expires_at_epoch),
        attempt_generation=_val(entity.attempt_generation),
        attempt_metadata_version=_val(entity.attempt_metadata_version),
        attempt_snapshot_id=_val(entity.attempt_snapshot_id),
    )


def _iso(epoch: int | None) -> str | None:
    if epoch is None:
        return None
    return datetime.fromtimestamp(epoch, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _is_live(state: _State) -> bool:
    return state.attempt_id is not None and state.attempt_status in LIVE_STATUSES


def _is_expired(state: _State, now: int) -> bool:
    return state.attempt_expires_at is not None and now > state.attempt_expires_at


def _is_conflict(exc: BaseException) -> bool:
    return "[STC2]" in str(exc)


class _Abort(Exception):
    """Internal: stop a publish with a failure code."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class PublicationService:
    def __init__(self) -> None:
        self._lock = Lock()
        self._schema_ready = False
        self._registry_ready = False
        self._threads: set[Thread] = set()
        # kb_id -> ((active snapshot, live checkpoint, metadata version), result).
        # A full digest reads the whole graph, so status polls reuse the
        # result until the checkpoint, metadata or active snapshot moves.
        self._comparisons: dict[str, tuple[tuple[Any, ...], bool]] = {}

    # ── Connection helpers ───────────────────────────────────────

    def _db_name(self) -> str:
        return get_settings().registry_database_name

    def _open(self):
        return typedb_service.open_database(self._db_name())

    @contextmanager
    def _write(self):
        with self._open() as db:
            with db.transaction("write") as tx:
                yield tx

    @contextmanager
    def _read(self):
        with self._open() as db:
            with db.transaction("read") as tx:
                yield tx

    def _ensure_schema(self) -> None:
        if self._schema_ready:
            return
        with self._lock:
            if self._schema_ready:
                return
            apply_schema("registry", self._db_name())
            self._schema_ready = True

    def ensure_registry(self) -> None:
        """Apply the registry schema, then give every existing knowledgebase an address."""

        if self._registry_ready:
            return
        self._ensure_schema()
        self.backfill_addresses()
        self._registry_ready = True

    def mark_registry_stale(self) -> None:
        self._schema_ready = False
        self._registry_ready = False

    # ── Settings ─────────────────────────────────────────────────

    def publishing_enabled(self, kb_id: str) -> bool:
        settings = get_settings()
        if settings.publishing_mode == "all":
            return True
        if settings.publishing_mode == "pilot":
            pilot = {item.strip() for item in settings.publishing_pilot_kb_ids.split(",") if item.strip()}
            return kb_id in pilot
        return False

    @staticmethod
    def public_url(public_slug: str) -> str:
        return get_settings().frontend_base_url.rstrip("/") + "/" + public_slug

    # ── Low-level registry access ────────────────────────────────

    @staticmethod
    def _address_by_kb(tx: Any, kb_id: str) -> Any | None:
        return R.PublicAddress.manager(tx).filter(kb_id=R.KbId(kb_id)).first()

    @staticmethod
    def _address_by_slug(tx: Any, public_slug: str) -> Any | None:
        return R.PublicAddress.manager(tx).filter(public_slug=R.PublicSlug(public_slug)).first()

    @staticmethod
    def _state_entity(tx: Any, kb_id: str) -> Any | None:
        return R.PublicationState.manager(tx).filter(kb_id=R.KbId(kb_id)).first()

    def _state_entity_or_create(self, tx: Any, kb_id: str) -> Any:
        entity = self._state_entity(tx, kb_id)
        if entity is None:
            R.PublicationState.manager(tx).insert(
                R.PublicationState(
                    kb_id=R.KbId(kb_id),
                    publication_generation=R.PublicationGeneration(1),
                    metadata_version=R.MetadataVersion(1),
                )
            )
            entity = self._state_entity(tx, kb_id)
        return entity

    @staticmethod
    def _snapshot_entity(tx: Any, snapshot_id: str) -> Any | None:
        return R.PublishedSnapshot.manager(tx).filter(snapshot_id=R.SnapshotId(snapshot_id)).first()

    @staticmethod
    def _set_snapshot_status(tx: Any, snapshot_id: str | None, status: str, *, only_from: tuple[str, ...]) -> None:
        if snapshot_id is None:
            return
        entity = R.PublishedSnapshot.manager(tx).filter(snapshot_id=R.SnapshotId(snapshot_id)).first()
        if entity is not None and entity.snapshot_status.value in only_from:
            entity.snapshot_status = R.SnapshotStatus(status)
            R.PublishedSnapshot.manager(tx).update(entity)

    # ── Address allocation ───────────────────────────────────────

    def public_slug_for_kb(self, kb_id: str) -> str | None:
        self._ensure_schema()
        with self._read() as tx:
            address = self._address_by_kb(tx, kb_id)
            if address is None or address.is_retired.value:
                return None
            return address.public_slug.value

    def public_slugs_by_kb(self) -> dict[str, str]:
        """``kb_id`` → public slug of every live address, in one registry read."""

        self._ensure_schema()
        with self._read() as tx:
            return {
                address.kb_id.value: address.public_slug.value
                for address in R.PublicAddress.manager(tx).all()
                if not address.is_retired.value
            }

    def kb_id_for_public_slug(self, public_slug: str) -> str | None:
        self._ensure_schema()
        with self._read() as tx:
            address = self._address_by_slug(tx, public_slug)
            if address is None or address.is_retired.value:
                return None
            return address.kb_id.value

    def list_published_sites(self) -> list[dict[str, Any]]:
        """Sites with an active ready snapshot (one registry read), by title then slug."""

        self._ensure_schema()
        sites: list[dict[str, Any]] = []
        with self._read() as tx:
            for address in R.PublicAddress.manager(tx).all():
                if address.is_retired.value:
                    continue
                entity = self._state_entity(tx, address.kb_id.value)
                active = _val(entity.active_snapshot_id) if entity is not None else None
                if active is None:
                    continue
                snapshot = self._snapshot_entity(tx, active)
                if snapshot is None or snapshot.snapshot_status.value != "ready":
                    continue
                manifest = json.loads(_val(snapshot.snapshot_manifest) or "{}")
                public_slug = address.public_slug.value
                sites.append(
                    {
                        "public_slug": public_slug,
                        "title": manifest.get("title") or public_slug,
                        "url": self.public_url(public_slug),
                        "last_published_at": _iso(_val(entity.last_published_at_epoch)),
                    }
                )
        return sorted(sites, key=lambda site: (site["title"].casefold(), site["public_slug"]))

    def public_url_for_editor_slug(self, editor_slug: str) -> str | None:
        """Canonical homepage of a live knowledgebase addressed by its editor slug."""

        kb = knowledgebase_service.get_kb_by_slug(editor_slug)
        if kb is None:
            return None
        slug = self.public_slug_for_kb(kb.kb_id)
        return self.public_url(slug) if slug is not None else None

    def allocate_for_kb(self, kb_id: str, name: str, *, preferred_slug: str | None = None) -> str:
        """Assign the knowledgebase its permanent public label (idempotent)."""

        self._ensure_schema()
        with self._lock:
            with self._open() as db:
                return self._allocate(db, kb_id, name, preferred_slug)

    def _allocate(self, db: Any, kb_id: str, name: str, preferred_slug: str | None) -> str:
        def taken(label: str) -> bool:
            with db.transaction("read") as tx:
                return self._address_by_slug(tx, label) is not None

        def existing() -> str | None:
            with db.transaction("read") as tx:
                address = self._address_by_kb(tx, kb_id)
                return address.public_slug.value if address is not None else None

        current = existing()
        if current is not None:
            return current
        labels: Iterator[str] = candidate_public_slugs(derive_public_slug_base(name))
        if preferred_slug is not None and preferred_existing_slug(preferred_slug, taken) is not None:
            labels = chain([preferred_slug], labels)
        for label in labels:
            if taken(label):
                continue
            try:
                with db.transaction("write") as tx:
                    R.PublicAddress.manager(tx).insert(
                        R.PublicAddress(
                            public_slug=R.PublicSlug(label),
                            kb_id=R.KbId(kb_id),
                            is_retired=R.IsRetired(False),
                        )
                    )
                    self._state_entity_or_create(tx, kb_id)
                return label
            except Exception:
                # The public_slug key decides races: another allocation may have
                # taken this label (try the next one) or already given this
                # knowledgebase its address (use it).
                current = existing()
                if current is not None:
                    return current
                if taken(label):
                    continue
                raise
        raise RuntimeError("unreachable")  # pragma: no cover

    def backfill_addresses(self) -> int:
        """Give every knowledgebase without an address one, in stable ``kb_id`` order.

        Idempotent. Creates no snapshot and never reads the legacy ``is_published`` flag.
        """

        self._ensure_schema()
        allocated = 0
        with self._lock:
            with self._open() as db:
                with db.transaction("read") as tx:
                    kbs = sorted(
                        ((kb.kb_id.value, kb.name.value, kb.slug.value) for kb in R.Knowledgebase.manager(tx).all()),
                        key=lambda item: item[0],
                    )
                    missing = [item for item in kbs if self._address_by_kb(tx, item[0]) is None]
                for kb_id, name, editor_slug in missing:
                    self._allocate(db, kb_id, name, editor_slug)
                    allocated += 1
        return allocated

    def retire_for_deleted_kb(self, kb_id: str) -> None:
        """Retire the address and invalidate publication state; run before the graph DB is dropped.

        The label stays reserved forever. Bumping the generation and clearing the
        pointer makes a concurrent build unable to activate, and every snapshot of
        the knowledgebase becomes unreadable.
        """

        self._ensure_schema()
        with self._lock, self._write() as tx:
            address = self._address_by_kb(tx, kb_id)
            if address is not None and not address.is_retired.value:
                address.is_retired = R.IsRetired(True)
                R.PublicAddress.manager(tx).update(address)
            self._invalidate(tx, kb_id, error_code="KB_DELETED", create_state=False)
        self._spawn(self.cleanup_snapshots, kb_id)

    def _invalidate(self, tx: Any, kb_id: str, *, error_code: str, create_state: bool) -> Any | None:
        """Clear the active pointer, bump the generation, cancel a live attempt, retire snapshots."""

        entity = self._state_entity_or_create(tx, kb_id) if create_state else self._state_entity(tx, kb_id)
        if entity is not None:
            state = _to_state(entity)
            fields: dict[str, Any] = {
                "active_snapshot_id": None,
                "publication_generation": state.generation + 1,
            }
            if _is_live(state):
                fields.update(attempt_status="cancelled", attempt_error_code=error_code)
            _set(entity, **fields)
            R.PublicationState.manager(tx).update(entity)
        snapshots = R.PublishedSnapshot.manager(tx)
        for snapshot in snapshots.filter(kb_id=R.KbId(kb_id)).all():
            if snapshot.snapshot_status.value != "retired":
                snapshot.snapshot_status = R.SnapshotStatus("retired")
                snapshots.update(snapshot)
        return entity

    def bump_metadata_version(self, kb_id: str) -> None:
        """Published title/subset catalog changed: a capture taken before this must not activate."""

        self._ensure_schema()
        with self._lock, self._write() as tx:
            if self._address_by_kb(tx, kb_id) is None:
                return
            entity = self._state_entity_or_create(tx, kb_id)
            _set(entity, metadata_version=entity.metadata_version.value + 1)
            R.PublicationState.manager(tx).update(entity)

    # ── Access ───────────────────────────────────────────────────

    def user_can_access(self, user: UserRecord, kb: KnowledgebaseRecord) -> bool:
        return user.is_admin or knowledgebase_service.user_can_access_kb(user.user_id, kb.kb_id)

    def _assigned_subset_values(self, kb_id: str, team_ids: set[str]) -> set[str]:
        with self._read() as tx:
            kb = R.Knowledgebase.manager(tx).filter(kb_id=R.KbId(kb_id)).first()
            if kb is None:
                return set()
            values: set[str] = set()
            for team_id in team_ids:
                team = R.Team.manager(tx).filter(team_id=R.TeamId(team_id)).first()
                if team is None:
                    continue
                for assignment in relations_with_players(tx, R.TeamSubsetAssignment, knowledgebase=kb, team=team):
                    if assignment.subset_value is not None:
                        values.add(assignment.subset_value.subset_label.value.casefold())
            return values

    def user_subset_values(self, user: UserRecord, kb: KnowledgebaseRecord) -> set[str] | None:
        """Casefolded subset values the user can read; ``None`` means every value (full access)."""

        if self.has_full_access(user, kb):
            return None
        try:
            teams = knowledgebase_service.eligible_teams_for_user_in_kb(user.user_id, kb.kb_id)
        except KnowledgebaseNotFoundError:
            return set()
        return self._assigned_subset_values(kb.kb_id, {team.team_id for team in teams})

    def has_full_access(self, user: UserRecord, kb: KnowledgebaseRecord) -> bool:
        """Admin, or eligible through a team covering the whole subset catalog (when the schema has one)."""

        if user.is_admin:
            return True
        try:
            teams = knowledgebase_service.eligible_teams_for_user_in_kb(user.user_id, kb.kb_id)
        except KnowledgebaseNotFoundError:
            return False
        if not teams:
            return False
        if require_graph_schema(kb.schema_name).graph_subset_field is None:
            return True
        catalog = graph_subset_service.read_values(kb.kb_id).values
        if not catalog:
            return False
        assigned = self._assigned_subset_values(kb.kb_id, {team.team_id for team in teams})
        return all(item.value.casefold() in assigned for item in catalog)

    # ── Status ───────────────────────────────────────────────────

    def _require_kb(self, kb_id: str) -> KnowledgebaseRecord:
        kb = knowledgebase_service.get_kb(kb_id)
        if kb is None:
            raise PublicationError(404, "KB_NOT_FOUND", "Knowledgebase was not found.")
        return kb

    def _expire_stale_attempt(self, kb_id: str) -> None:
        now = int(time.time())
        with self._read() as tx:
            entity = self._state_entity(tx, kb_id)
            state = _to_state(entity) if entity is not None else None
        if state is not None and _is_live(state) and _is_expired(state, now):
            if self._finish_attempt(kb_id, state.attempt_id or "", "failed", "ATTEMPT_EXPIRED", only_expired=True):
                self._spawn(self.cleanup_snapshots, kb_id)

    def _read_state(self, kb: KnowledgebaseRecord) -> tuple[str, _State]:
        self._ensure_schema()
        self._expire_stale_attempt(kb.kb_id)
        with self._read() as tx:
            address = self._address_by_kb(tx, kb.kb_id)
            entity = self._state_entity(tx, kb.kb_id) if address is not None else None
            if address is not None and entity is not None and not address.is_retired.value:
                return address.public_slug.value, _to_state(entity)
        # A live knowledgebase always has an address and state; heal one that predates them.
        public_slug = self.allocate_for_kb(kb.kb_id, kb.name, preferred_slug=kb.slug)
        with self._lock, self._write() as tx:
            return public_slug, _to_state(self._state_entity_or_create(tx, kb.kb_id))

    def status(self, kb_id: str, user: UserRecord | None = None, *, compare: bool = True) -> dict[str, Any]:
        """``PublicationStatus`` for the editor."""

        kb = self._require_kb(kb_id)
        public_slug, state = self._read_state(kb)
        published = state.active_snapshot_id is not None
        enabled = self.publishing_enabled(kb_id)
        can_publish = bool(user is not None and enabled and self.has_full_access(user, kb))
        attempt = None
        if state.attempt_id is not None:
            attempt = {
                "attempt_id": state.attempt_id,
                "status": state.attempt_status,
                "started_at": _iso(state.attempt_started_at),
                "user_name": state.attempt_user_name,
                "error_code": state.attempt_error_code,
            }
        return {
            "kb_id": kb_id,
            "public_slug": public_slug,
            "public_url": self.public_url(public_slug),
            "state": "published" if published else "unpublished",
            "can_publish": can_publish,
            "can_take_down": bool(user is not None and user.is_admin and published),
            "requires_confirmation": not published,
            "publishing_enabled": enabled,
            "last_published_at": _iso(state.last_published_at),
            "last_published_by": state.last_published_by_name,
            "attempt": attempt,
            "has_unpublished_changes": self._has_unpublished_changes(kb, state) if published and compare else None,
        }

    def _live_checkpoint(self, kb: KnowledgebaseRecord) -> dict[str, Any]:
        with typedb_service.open_database(typedb_service.config.database_name(kb.slug)) as db:
            graph = GraphService(db, kb.schema_name, kb_id=kb.kb_id)
            graph.ensure_stream()
            with db.transaction("read") as tx:
                stream = graph.schema.package.GraphStream.manager(tx).filter(stream_kb_id=kb.kb_id).first()
                if stream is None:
                    raise LookupError("stream missing")
                return {
                    "kb_id": stream.stream_kb_id.value,
                    "data_epoch": stream.data_epoch.value,
                    "applied_sequence": stream.applied_sequence.value,
                }

    def _subset_catalog(self, kb_id: str) -> tuple[str, ...]:
        return tuple(item.value for item in graph_subset_service.read_values(kb_id).values)

    def _has_unpublished_changes(self, kb: KnowledgebaseRecord, state: _State) -> bool | None:
        """``False`` only when the checkpoint+metadata or the content digest equals the active snapshot's."""

        try:
            with self._read() as tx:
                snapshot = self._snapshot_entity(tx, state.active_snapshot_id or "")
                if snapshot is None or snapshot.snapshot_status.value != "ready":
                    return None
                manifest = json.loads(_val(snapshot.snapshot_manifest) or "{}")
                digest = _val(snapshot.content_digest)
            checkpoint = self._live_checkpoint(kb)
            captured = manifest.get("checkpoint") or {}
            if (
                all(captured.get(key) == checkpoint[key] for key in _CHECKPOINT_KEYS)
                and manifest.get("metadata_version") == state.metadata_version
            ):
                return False
            memo_key = (
                state.active_snapshot_id,
                tuple(checkpoint[key] for key in _CHECKPOINT_KEYS),
                state.metadata_version,
            )
            memo = self._comparisons.get(kb.kb_id)
            if memo is not None and memo[0] == memo_key:
                return memo[1]
            with typedb_service.open_database(typedb_service.config.database_name(kb.slug)) as db:
                graph = GraphService(db, kb.schema_name, kb_id=kb.kb_id).get_snapshot()
            live = live_content_digest(
                title=kb.name,
                schema_payload=require_graph_schema(kb.schema_name).to_payload(),
                subset_catalog=self._subset_catalog(kb.kb_id),
                graph={"concepts": graph["concepts"], "arrows": graph["arrows"]},
            )
            # The applied sequence moves with every projected change, so an
            # unchanged key means the graph read above is still current.
            result = live != digest
            self._comparisons[kb.kb_id] = (memo_key, result)
            return result
        except Exception:  # noqa: BLE001 - an unknown comparison is reported as unknown
            logger.warning("Could not compare knowledgebase %s with its published snapshot", kb.kb_id, exc_info=True)
            return None

    # ── Attempts ─────────────────────────────────────────────────

    def reserve_attempt(self, kb_id: str, user: UserRecord, confirm_public: bool) -> AttemptReservation:
        kb = self._require_kb(kb_id)
        self._ensure_schema()
        if not self.publishing_enabled(kb_id):
            raise PublicationError(403, "PUBLISHING_DISABLED", "Publishing is not enabled for this knowledgebase.")
        if not self.has_full_access(user, kb):
            raise PublicationError(403, "FULL_ACCESS_REQUIRED", "Publishing needs access to the whole knowledgebase.")
        attempt_id = str(uuid.uuid4())
        now = int(time.time())
        try:
            with self._lock, self._write() as tx:
                address = self._address_by_kb(tx, kb_id)
                if address is None or address.is_retired.value:
                    raise PublicationError(404, "KB_NOT_FOUND", "Knowledgebase has no public address.")
                entity = self._state_entity_or_create(tx, kb_id)
                state = _to_state(entity)
                if _is_live(state):
                    if not _is_expired(state, now):
                        raise PublicationError(409, "PUBLISH_IN_PROGRESS", "A publish is already in progress.")
                    self._set_snapshot_status(tx, state.attempt_snapshot_id, "retired", only_from=("staging",))
                if state.active_snapshot_id is None and not confirm_public:
                    raise PublicationError(
                        409, "CONFIRMATION_REQUIRED", "Publishing makes the whole knowledgebase publicly readable."
                    )
                _set(
                    entity,
                    attempt_id=attempt_id,
                    attempt_status="reserved",
                    attempt_error_code=None,
                    attempt_user_id=user.user_id,
                    attempt_user_name=user.name,
                    attempt_started_at_epoch=now,
                    attempt_expires_at_epoch=now + get_settings().publish_attempt_timeout_seconds,
                    attempt_generation=state.generation,
                    attempt_metadata_version=state.metadata_version,
                    attempt_snapshot_id=str(uuid.uuid4()),
                )
                R.PublicationState.manager(tx).update(entity)
        except RuntimeError as exc:
            if _is_conflict(exc):
                raise PublicationError(409, "PUBLISH_IN_PROGRESS", "A publish is already in progress.") from exc
            raise
        self._spawn(self.cleanup_snapshots, kb_id)
        # No content comparison here: it can read the whole graph while the
        # attempt's deadline runs, and the editor refreshes status right after.
        return AttemptReservation(attempt_id=attempt_id, publication=self.status(kb_id, user, compare=False))

    def fail_attempt(self, kb_id: str, user: UserRecord, attempt_id: str, error_code: str) -> None:
        """The publisher reports a failed barrier. Owner only; idempotent."""

        self._require_kb(kb_id)
        self._ensure_schema()
        code = error_code if _ERROR_CODE.fullmatch(error_code or "") else "CLIENT_FAILED"
        with self._read() as tx:
            entity = self._state_entity(tx, kb_id)
            state = _to_state(entity) if entity is not None else None
        if state is None or state.attempt_id != attempt_id:
            return
        if state.attempt_user_id != user.user_id:
            raise PublicationError(403, "ATTEMPT_NOT_OWNED", "Only the publisher can fail this attempt.")
        if self._finish_attempt(kb_id, attempt_id, "failed", code, from_statuses=("reserved",)):
            self._spawn(self.cleanup_snapshots, kb_id)

    def _finish_attempt(
        self,
        kb_id: str,
        attempt_id: str,
        status: str,
        error_code: str | None,
        *,
        from_statuses: tuple[str, ...] = LIVE_STATUSES,
        only_expired: bool = False,
    ) -> bool:
        """Move a still-matching attempt to a final status (compare-and-set)."""

        with self._lock, self._write() as tx:
            entity = self._state_entity(tx, kb_id)
            if entity is None:
                return False
            state = _to_state(entity)
            if state.attempt_id != attempt_id or state.attempt_status not in from_statuses:
                return False
            if only_expired and not _is_expired(state, int(time.time())):
                return False
            _set(entity, attempt_status=status, attempt_error_code=error_code)
            R.PublicationState.manager(tx).update(entity)
            if status in ("failed", "cancelled"):
                self._set_snapshot_status(tx, state.attempt_snapshot_id, "retired", only_from=("staging",))
            return True

    # ── Capture ──────────────────────────────────────────────────

    def capture_attempt(
        self, kb_slug: str, attempt_id: str, user_id: str, checkpoint: dict[str, Any]
    ) -> CapturedPublication:
        """Verify the attempt, mark it capturing and detach graph, name and subset catalog."""

        kb = knowledgebase_service.get_kb_by_slug(kb_slug)
        if kb is None:
            raise PublicationError(404, "KB_NOT_FOUND", "Knowledgebase was not found.")
        self._ensure_schema()
        user = user_registry_service.get_user_by_id(user_id)
        if user is None:
            raise PublicationError(403, "FULL_ACCESS_REQUIRED", "The publisher no longer exists.")
        now = int(time.time())
        with self._lock, self._write() as tx:
            address = self._address_by_kb(tx, kb.kb_id)
            entity = self._state_entity(tx, kb.kb_id)
            if address is None or address.is_retired.value or entity is None:
                raise PublicationError(404, "KB_NOT_FOUND", "Knowledgebase has no public address.")
            state = _to_state(entity)
            public_slug = address.public_slug.value
            if state.attempt_id != attempt_id:
                raise PublicationError(404, "ATTEMPT_NOT_FOUND", "This publish attempt is not current.")
            if state.attempt_status == "cancelled":
                raise PublicationError(409, "ATTEMPT_CANCELLED", "This publish attempt was cancelled.")
            if state.attempt_status != "reserved":
                raise PublicationError(409, "ATTEMPT_NOT_ACTIVE", "This publish attempt cannot be captured.")
            if _is_expired(state, now):
                raise PublicationError(409, "ATTEMPT_EXPIRED", "This publish attempt expired.")
            if state.attempt_user_id != user_id:
                raise PublicationError(403, "ATTEMPT_NOT_OWNED", "Only the publisher can capture this attempt.")
            if state.attempt_generation != state.generation:
                raise PublicationError(409, "ATTEMPT_CANCELLED", "This publish attempt was superseded.")
            _set(entity, attempt_status="capturing", attempt_metadata_version=state.metadata_version)
            R.PublicationState.manager(tx).update(entity)
            metadata_version = state.metadata_version
            snapshot_id = state.attempt_snapshot_id or str(uuid.uuid4())
        try:
            if not self.has_full_access(user, kb):
                raise _Abort("FULL_ACCESS_REQUIRED")
            # The version above was recorded before any data is read, so a rename or
            # catalog change committed after it makes activation fail.
            current = knowledgebase_service.get_kb(kb.kb_id)
            if current is None:
                raise _Abort("KB_NOT_FOUND")
            with typedb_service.open_database(typedb_service.config.database_name(current.slug)) as db:
                snapshot = GraphService(db, current.schema_name, kb_id=current.kb_id).get_snapshot()
            live = snapshot["checkpoint"]
            wanted = {key: checkpoint.get(key) for key in _CHECKPOINT_KEYS}
            if {key: live.get(key) for key in _CHECKPOINT_KEYS} != wanted:
                raise _Abort("CHECKPOINT_MISMATCH")
            captured = CapturedPublication(
                kb_id=current.kb_id,
                kb_slug=current.slug,
                attempt_id=attempt_id,
                snapshot_id=snapshot_id,
                user_id=user_id,
                public_slug=public_slug,
                title=current.name,
                schema_payload=require_graph_schema(current.schema_name).to_payload(),
                subset_catalog=self._subset_catalog(current.kb_id),
                graph={"concepts": snapshot["concepts"], "arrows": snapshot["arrows"]},
                checkpoint=wanted,
                metadata_version=metadata_version,
                captured_at=datetime.now(timezone.utc),
            )
        except _Abort as abort:
            self._fail_and_clean(kb.kb_id, attempt_id, abort.code)
            if abort.code == "CHECKPOINT_MISMATCH":
                raise PublicationError(409, abort.code, "The graph is not at the requested checkpoint.") from abort
            if abort.code == "FULL_ACCESS_REQUIRED":
                raise PublicationError(403, abort.code, "Publishing needs access to the whole knowledgebase.") from abort
            raise PublicationError(404, abort.code, abort.code) from abort
        except Exception as exc:
            self._fail_and_clean(kb.kb_id, attempt_id, "CAPTURE_FAILED")
            raise PublicationError(503, "CAPTURE_FAILED", "The knowledgebase could not be read.") from exc
        return captured

    # ── Build, stage, activate ───────────────────────────────────

    def start_build(self, captured: CapturedPublication) -> None:
        """Build, stage and activate in the background (the detached capture is all it needs)."""

        self._spawn(self._build_in_background, captured)

    def _build_in_background(self, captured: CapturedPublication) -> None:
        try:
            self.build_and_activate(captured)
        except PublicationError:
            pass  # recorded on the attempt
        except Exception:  # noqa: BLE001 - never leave a thread's failure unrecorded
            logger.exception("Publication build for knowledgebase %s crashed", captured.kb_id)
            self._fail_and_clean(captured.kb_id, captured.attempt_id, "PUBLISH_FAILED")

    def publish_now(self, kb_slug: str, attempt_id: str, user_id: str, checkpoint: dict[str, Any]) -> None:
        """Capture, build and activate synchronously."""

        self.build_and_activate(self.capture_attempt(kb_slug, attempt_id, user_id, checkpoint))

    def build_and_activate(self, captured: CapturedPublication) -> None:
        kb_id, attempt_id = captured.kb_id, captured.attempt_id
        try:
            with application_background_gate() as acquired:
                if not acquired:
                    raise _Abort("MAINTENANCE_ACTIVE")
                self._mark_building(captured)
                built = self._build(captured)
                self._stage(captured, built)
                self._activate(captured)
        except _Abort as abort:
            self._fail_and_clean(kb_id, attempt_id, abort.code)
            raise PublicationError(409, abort.code, abort.code) from abort
        except Exception:
            self._fail_and_clean(kb_id, attempt_id, "PUBLISH_FAILED")
            raise
        self._spawn(self.cleanup_snapshots, kb_id)

    def _mark_building(self, captured: CapturedPublication) -> None:
        if not self._finish_attempt(
            captured.kb_id, captured.attempt_id, "building", None, from_statuses=("capturing",)
        ):
            raise _Abort("ATTEMPT_CANCELLED")

    @staticmethod
    def _build(captured: CapturedPublication) -> Any:
        try:
            return build_snapshot(
                snapshot_id=captured.snapshot_id,
                kb_id=captured.kb_id,
                public_slug=captured.public_slug,
                title=captured.title,
                schema_payload=captured.schema_payload,
                subset_catalog=list(captured.subset_catalog),
                graph=captured.graph,
                checkpoint=captured.checkpoint,
                captured_at=captured.captured_at,
            )
        except SnapshotTooLargeError as exc:
            raise _Abort("SNAPSHOT_TOO_LARGE") from exc
        except SnapshotIntegrityError as exc:
            raise _Abort("SNAPSHOT_INVALID") from exc

    def _assert_attempt_building(self, captured: CapturedPublication) -> None:
        with self._read() as tx:
            entity = self._state_entity(tx, captured.kb_id)
            state = _to_state(entity) if entity is not None else None
        if (
            state is None
            or state.attempt_id != captured.attempt_id
            or state.attempt_status != "building"
            or state.generation != state.attempt_generation
        ):
            raise _Abort("ATTEMPT_CANCELLED")

    def _stage(self, captured: CapturedPublication, built: Any) -> None:
        manifest = {**built.manifest, "metadata_version": captured.metadata_version}
        manifest_json = canonical_json(manifest)
        payloads: list[tuple[str, str, str, int]] = []
        for kind, records in (("concept", built.concepts), ("relationship", built.relationships)):
            for order, record in enumerate(records):
                payload = canonical_json(record)
                if len(payload.encode("utf-8")) > MAX_RECORD_BYTES:
                    raise _Abort("SNAPSHOT_TOO_LARGE")
                payloads.append((kind, record["uuid"], payload, order))
        if len(manifest_json.encode("utf-8")) > MAX_RECORD_BYTES:
            raise _Abort("SNAPSHOT_TOO_LARGE")

        self._assert_attempt_building(captured)
        with self._write() as tx:
            R.PublishedSnapshot.manager(tx).insert(
                R.PublishedSnapshot(
                    snapshot_id=R.SnapshotId(captured.snapshot_id),
                    kb_id=R.KbId(captured.kb_id),
                    snapshot_status=R.SnapshotStatus("staging"),
                    snapshot_manifest=R.SnapshotManifest(manifest_json),
                    content_digest=R.ContentDigest(built.content_digest),
                    created_at_epoch=R.CreatedAtEpoch(int(time.time())),
                )
            )
        batch: list[Any] = []
        batch_bytes = 0

        def flush() -> None:
            nonlocal batch, batch_bytes
            if not batch:
                return
            self._assert_attempt_building(captured)
            with self._write() as tx:
                R.PublishedRecord.manager(tx).insert_many(batch)
            batch, batch_bytes = [], 0

        for kind, record_uuid, payload, order in payloads:
            batch.append(
                R.PublishedRecord(
                    record_id=R.RecordId(f"{captured.snapshot_id}:{kind}:{record_uuid}"),
                    snapshot_id=R.SnapshotId(captured.snapshot_id),
                    record_kind=R.RecordKind(kind),
                    record_uuid=R.RecordUuid(record_uuid),
                    record_payload=R.RecordPayload(payload),
                    record_order=R.RecordOrder(order),
                )
            )
            batch_bytes += len(payload)
            if len(batch) >= _BATCH_RECORDS or batch_bytes >= _BATCH_BYTES:
                flush()
        flush()

    def _activate(self, captured: CapturedPublication) -> None:
        user = user_registry_service.get_user_by_id(captured.user_id)
        kb = knowledgebase_service.get_kb(captured.kb_id)
        if user is None or kb is None:
            raise _Abort("FULL_ACCESS_REQUIRED" if kb is not None else "KB_NOT_FOUND")
        if not self.has_full_access(user, kb):
            raise _Abort("FULL_ACCESS_REQUIRED")
        now = int(time.time())
        with self._lock, self._write() as tx:
            entity = self._state_entity(tx, captured.kb_id)
            if entity is None:
                raise _Abort("ATTEMPT_CANCELLED")
            state = _to_state(entity)
            if (
                state.attempt_id != captured.attempt_id
                or state.attempt_status != "building"
                or state.generation != state.attempt_generation
            ):
                raise _Abort("ATTEMPT_CANCELLED")
            if _is_expired(state, now):
                raise _Abort("ATTEMPT_EXPIRED")
            if state.metadata_version != captured.metadata_version:
                raise _Abort("METADATA_CHANGED")
            snapshot = self._snapshot_entity(tx, captured.snapshot_id)
            if snapshot is None or snapshot.snapshot_status.value != "staging":
                raise _Abort("ATTEMPT_CANCELLED")
            snapshot.snapshot_status = R.SnapshotStatus("ready")
            R.PublishedSnapshot.manager(tx).update(snapshot)
            if state.active_snapshot_id is not None and state.active_snapshot_id != captured.snapshot_id:
                self._set_snapshot_status(tx, state.active_snapshot_id, "retired", only_from=("ready",))
            _set(
                entity,
                active_snapshot_id=captured.snapshot_id,
                last_published_at_epoch=now,
                last_published_by_user_id=user.user_id,
                last_published_by_name=user.name,
                attempt_status="succeeded",
                attempt_error_code=None,
            )
            R.PublicationState.manager(tx).update(entity)

    def _fail_and_clean(self, kb_id: str, attempt_id: str, code: str) -> None:
        try:
            if self._finish_attempt(kb_id, attempt_id, "failed", code):
                self._spawn(self.cleanup_snapshots, kb_id)
        except Exception:  # noqa: BLE001 - the original failure is the one to report
            logger.warning("Could not record publish failure for knowledgebase %s", kb_id, exc_info=True)

    # ── Takedown ─────────────────────────────────────────────────

    def take_down(self, kb_id: str, user: UserRecord | None = None) -> dict[str, Any]:
        """Return the site to *Under construction*; cancels a live attempt. Idempotent."""

        self._require_kb(kb_id)
        self._ensure_schema()
        with self._lock, self._write() as tx:
            address = self._address_by_kb(tx, kb_id)
            if address is None or address.is_retired.value:
                raise PublicationError(404, "KB_NOT_FOUND", "Knowledgebase has no public address.")
            self._invalidate(tx, kb_id, error_code="TAKEN_DOWN", create_state=True)
        self._spawn(self.cleanup_snapshots, kb_id)
        return self.status(kb_id, user, compare=False)

    # ── Background work ──────────────────────────────────────────

    def _spawn(self, target: Callable[..., object], *args: Any) -> None:
        def run() -> None:
            try:
                target(*args)
            except Exception:  # noqa: BLE001 - background work is best-effort
                logger.warning("Background publication task failed", exc_info=True)
            finally:
                self._threads.discard(thread)

        thread = Thread(target=run, daemon=True, name="publication")
        self._threads.add(thread)
        thread.start()

    def wait_for_background(self, timeout: float = 30.0) -> None:
        deadline = time.monotonic() + timeout
        for thread in list(self._threads):
            thread.join(max(0.0, deadline - time.monotonic()))

    def cleanup_snapshots(self, kb_id: str | None = None) -> int:
        """Delete retired snapshots and abandoned staging rows with their records, in bounded batches."""

        self._ensure_schema()
        now = int(time.time())
        with self._read() as tx:
            keep: set[str] = set()
            for entity in R.PublicationState.manager(tx).all():
                state = _to_state(entity)
                if state.active_snapshot_id:
                    keep.add(state.active_snapshot_id)
                if _is_live(state) and not _is_expired(state, now) and state.attempt_snapshot_id:
                    keep.add(state.attempt_snapshot_id)
            manager = R.PublishedSnapshot.manager(tx)
            candidates = manager.filter(kb_id=R.KbId(kb_id)).all() if kb_id else manager.all()
            doomed = [
                snapshot.snapshot_id.value
                for snapshot in candidates
                if snapshot.snapshot_id.value not in keep and snapshot.snapshot_status.value != "ready"
            ]
        for snapshot_id in doomed:
            # Delete in bounded batches until no record is left. The loop
            # checks for leftovers with a read instead of trusting the delete
            # pipeline's returned row count.
            match_records = f"match $r isa published_record, has snapshot_id {format_value(snapshot_id)};"
            while True:
                with self._write() as tx:
                    tx.execute(f"{match_records} limit {_PAGE}; delete $r;")
                with self._read() as tx:
                    if not list(tx.execute(f"{match_records} limit 1; select $r;")):
                        break
            with self._write() as tx:
                snapshot = self._snapshot_entity(tx, snapshot_id)
                if snapshot is not None and snapshot.snapshot_status.value != "ready":
                    R.PublishedSnapshot.manager(tx).delete(snapshot)
        return len(doomed)

    # ── Storage read API (reader server) ─────────────────────────

    def resolve_site(self, public_slug: str) -> SiteResolution:
        self._ensure_schema()
        with self._read() as tx:
            address = self._address_by_slug(tx, public_slug)
            if address is None or address.is_retired.value:
                return SiteResolution(kind="unknown")
            kb_id = address.kb_id.value
            kb = R.Knowledgebase.manager(tx).filter(kb_id=R.KbId(kb_id)).first()
            if kb is None:
                return SiteResolution(kind="unknown")
            entity = self._state_entity(tx, kb_id)
            active = _val(entity.active_snapshot_id) if entity is not None else None
            if active is not None:
                snapshot = self._snapshot_entity(tx, active)
                if snapshot is not None and snapshot.snapshot_status.value == "ready":
                    manifest = json.loads(_val(snapshot.snapshot_manifest) or "{}")
                    return SiteResolution(
                        kind="published",
                        title=manifest.get("title") or kb.name.value,
                        snapshot_id=active,
                        kb_id=kb_id,
                        public_slug=public_slug,
                    )
            return SiteResolution(
                kind="under_construction", title=kb.name.value, kb_id=kb_id, public_slug=public_slug
            )

    def is_active(self, public_slug: str, snapshot_id: str) -> bool:
        self._ensure_schema()
        with self._read() as tx:
            address = self._address_by_slug(tx, public_slug)
            if address is None or address.is_retired.value:
                return False
            entity = self._state_entity(tx, address.kb_id.value)
            if entity is None or _val(entity.active_snapshot_id) != snapshot_id:
                return False
            snapshot = self._snapshot_entity(tx, snapshot_id)
            return snapshot is not None and snapshot.snapshot_status.value == "ready"

    def load_snapshot(self, snapshot_id: str) -> LoadedSnapshot:
        """Manifest and ordered records of a ready snapshot. The caller confirms it is active."""

        self._ensure_schema()
        with self._read() as tx:
            snapshot = self._snapshot_entity(tx, snapshot_id)
            if snapshot is None or snapshot.snapshot_status.value != "ready":
                raise LookupError(f"Snapshot '{snapshot_id}' is not available.")
            manifest = json.loads(_val(snapshot.snapshot_manifest) or "{}")
            concepts = self._read_records(tx, snapshot_id, "concept")
            relationships = self._read_records(tx, snapshot_id, "relationship")
        return LoadedSnapshot(snapshot_id, manifest, concepts, relationships)

    @staticmethod
    def _read_records(tx: Any, snapshot_id: str, kind: str) -> list[dict[str, Any]]:
        records: list[dict[str, Any]] = []
        while True:
            rows = tx.execute(
                f"match $r isa published_record, has snapshot_id {format_value(snapshot_id)}, "
                f"has record_kind {format_value(kind)}, has record_order $o, has record_payload $p; "
                f'sort $o asc; offset {len(records)}; limit {_PAGE}; fetch {{"p": $p}};'
            )
            records.extend(json.loads(row["p"]) for row in rows)
            if len(rows) < _PAGE:
                return records

    # ── Editor bridge ────────────────────────────────────────────

    def editor_access(self, public_slug: str, user: UserRecord, concept_uuid: str | None) -> dict[str, Any]:
        """Whether this account may open the knowledgebase (and concept) behind a public address."""

        self._ensure_schema()
        with self._read() as tx:
            address = self._address_by_slug(tx, public_slug)
            if address is None or address.is_retired.value:
                raise PublicationError(404, "NOT_FOUND", "Unknown public address.")
            kb_id = address.kb_id.value
        kb = knowledgebase_service.get_kb(kb_id)
        if kb is None:
            raise PublicationError(404, "NOT_FOUND", "Unknown public address.")
        if not self.user_can_access(user, kb):
            return {"can_open": False, "editor_path": None}
        path = f"/{public_slug}/editor"
        if concept_uuid and self._concept_openable(user, kb, concept_uuid):
            path = f"{path}/concepts/{concept_uuid}"
        return {"can_open": True, "editor_path": path}

    def _concept_openable(self, user: UserRecord, kb: KnowledgebaseRecord, concept_uuid: str) -> bool:
        try:
            with typedb_service.open_database(typedb_service.config.database_name(kb.slug)) as db:
                concept = GraphService(db, kb.schema_name, kb_id=kb.kb_id).get_concept_by_uuid(concept_uuid)
        except Exception:  # noqa: BLE001 - fall back to the knowledgebase itself
            return False
        if concept is None:
            return False
        field = require_graph_schema(kb.schema_name).graph_subset_field
        allowed = self.user_subset_values(user, kb) if field else None
        if allowed is None:
            return True
        raw = concept.get(field) or (concept.get("attributes") or {}).get(field) or []
        values = raw if isinstance(raw, (list, tuple, set)) else [raw]
        return any(isinstance(item, str) and item.casefold() in allowed for item in values)


publication_service = PublicationService()
