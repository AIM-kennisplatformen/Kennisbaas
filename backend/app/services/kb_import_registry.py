"""Durable registry state for portable ``.kb.yaml`` imports.

Everything an import must remember across requests and restarts lives in the
registry database next to the knowledgebase rows:

* **Previews** are private to the authenticated user and expire. A *create*
  preview retains the normalized plan (as chunks, because one TypeDB string
  attribute holds at most 1 MiB); a *canvas* preview retains only the
  destination identity and contract digest for the recheck and never a payload.
* **Creation jobs** reserve the server-allocated knowledgebase ID and slug
  without being a knowledgebase: the ``knowledgebase`` row only appears in the
  atomic ready transaction, so a pending job is invisible to every list, slug
  lookup, team assignment, public route, and room admission.
* **Claims** carry a lease, an opaque owner token, and a monotonic fence. A
  worker attests exclusive ownership of the job's resources for its *current*
  fence only; publication and cleanup require that attestation, so a resumed
  worker must prove exclusivity again and an expired owner is rejected by every
  mutator. Registry state cannot fence external TypeDB or CLI calls; workers
  must call :meth:`KbImportRegistry.require_owner` immediately before each
  destructive or graph-mutating step and renew the lease during long steps.
  If exclusivity cannot be proven the cleanup is *blocked*: the job stays failed,
  its slug stays reserved, and it is listed by :meth:`KbImportRegistry.cleanup_attention`.

Every fencing decision (claim eligibility, owner token, fence, lease,
exclusivity) is read and applied inside one registry write transaction, and a
commit that loses a race to a concurrent one fails with an isolation conflict
and is retried against the winner. Slug allocation, import confirmation and
ordinary creation additionally bump one shared guard row, because ``slug`` is
only unique per owner type; that makes them conflict across processes as well
as under the in-process knowledgebase lock.
"""

from __future__ import annotations

import functools
import json
import secrets
import time
from dataclasses import dataclass, replace
from threading import RLock
from typing import Any

from app.services.knowledgebase import (
    KnowledgebaseError,
    KnowledgebaseRecord,
    KnowledgebaseService,
    knowledgebase_service,
)
from app.services.schema_provisioning import journal_database_name
from app.services.typedb import typedb_service
from app.typebridge.generated import registry_models as R
from app.utils.auth import normalize_team_slug
from app.utils.identifiers import (
    new_graph_subset_value_id,
    new_knowledgebase_id,
)

PREVIEW_TTL_SECONDS = 30 * 60
FINISHED_RETENTION_SECONDS = 7 * 24 * 60 * 60
DEFAULT_LEASE_SECONDS = 300

# One TypeDB string attribute holds at most 1 MiB of UTF-8. A chunk of 128 Ki
# characters is at most 512 KiB, whatever the characters are.
PLAN_CHUNK_CHARS = 128 * 1024
MAX_FIELD_BYTES = 1024 * 1024
MAX_FAILURE_MESSAGE_CHARS = 500

KIND_CREATE = "create"
KIND_CANVAS = "canvas"
MODES = ("schema_only", "schema_and_data")

STATUS_QUEUED = "queued"
STATUS_PROVISIONING = "provisioning"
STATUS_READY = "ready"
STATUS_FAILED = "failed"

CLEANUP_NONE = "none"
CLEANUP_PENDING = "pending"
CLEANUP_BLOCKED = "blocked"
CLEANUP_COMPLETE = "complete"

FAILURE_UNOWNED_RESOURCES = "unowned_resources"

# Durable provisioning steps, in order. ``resources_claimed`` is recorded
# before the graph database is created, so recovery can tell a database this
# job may own from one that existed beforehand.
STEP_ALLOCATED = "allocated"
STEP_RESOURCES_CLAIMED = "resources_claimed"
STEP_SCHEMA_APPLIED = "schema_applied"
STEP_STREAM_INITIALIZED = "stream_initialized"
STEP_INITIALIZED = "initialized"
STEPS = (
    STEP_ALLOCATED,
    STEP_RESOURCES_CLAIMED,
    STEP_SCHEMA_APPLIED,
    STEP_STREAM_INITIALIZED,
    STEP_INITIALIZED,
)


# ── Errors ───────────────────────────────────────────────────────


class KbImportError(ValueError):
    """Invalid import registry input."""


class PreviewNotFoundError(LookupError):
    """Unknown preview, or one this user or scope may not use."""


class PreviewExpiredError(LookupError):
    """The preview expired before it was confirmed."""


class OperationNotFoundError(LookupError):
    """Unknown creation operation, or one this user does not own."""


class JobStateError(RuntimeError):
    """The job is not in a state that permits the requested transition."""


class FenceError(RuntimeError):
    """The caller does not hold the job's current, unexpired lease."""


class ExclusivityError(FenceError):
    """Exclusive ownership of the job's resources is not attested."""


# ── Records ──────────────────────────────────────────────────────


@dataclass(frozen=True)
class CreatePreview:
    preview_id: str
    user_id: str
    name: str
    mode: str
    schema_name: str
    schema_revision: str | None
    schema_template: str | None
    subset_field: str | None
    subset_values: tuple[str, ...] | None
    created_at: int
    expires_at: int


@dataclass(frozen=True)
class CanvasPreview:
    preview_id: str
    user_id: str
    kb_id: str
    team_id: str
    schema_revision: str
    contract_digest: str
    created_at: int
    expires_at: int


@dataclass(frozen=True)
class ImportJob:
    """Full job state for workers and operators."""

    operation_id: str
    preview_id: str
    user_id: str
    name: str
    kb_id: str
    slug: str | None
    status: str
    cleanup_state: str
    step: str
    graph_database: str | None
    journal_database: str | None
    schema_artifact_ref: str | None
    initial_batch_id: str | None
    failure_code: str | None
    failure_message: str | None
    lease_fence: int
    lease_expires_at: int | None
    created_at: int
    finished_at: int | None


@dataclass(frozen=True)
class ImportJobStatus:
    """What the originating admin may see; the knowledgebase only once ready."""

    operation_id: str
    status: str
    cleanup_state: str
    failure_code: str | None
    failure_message: str | None
    knowledgebase: KnowledgebaseRecord | None


@dataclass(frozen=True)
class JobClaim:
    """A worker's lease. Pass it to every fenced registry call."""

    operation_id: str
    owner_token: str
    fence: int
    lease_expires_at: int
    resumed: bool
    status: str
    cleanup_state: str
    step: str
    user_id: str
    name: str
    kb_id: str
    slug: str
    import_mode: str
    schema_name: str
    schema_revision: str | None
    schema_template: str | None
    subset_field: str | None
    subset_values: tuple[str, ...] | None
    graph_database: str
    journal_database: str
    schema_artifact_ref: str | None
    initial_batch_id: str | None
    preview_id: str


# ── Helpers ──────────────────────────────────────────────────────


def _now(now: float | None) -> int:
    return int(time.time() if now is None else now)


def _opt(value: Any) -> Any:
    return value.value if value is not None else None


def _wrap(cls: type, value: Any) -> Any:
    return cls(value) if value is not None else None


def _bounded(label: str, value: str | None) -> str | None:
    if value is not None and len(value.encode("utf-8")) > MAX_FIELD_BYTES:
        raise KbImportError(f"{label} is too large to retain.")
    return value


def _normalize_subset_values(values: list[str] | tuple[str, ...] | None) -> tuple[str, ...] | None:
    if values is None:
        return None
    clean: list[str] = []
    seen: set[str] = set()
    for raw in values:
        value = str(raw or "").strip()
        key = value.casefold()
        if value and key not in seen:
            seen.add(key)
            clean.append(value)
    return tuple(clean)


def _subset_json(values: tuple[str, ...] | None) -> str | None:
    return None if values is None else json.dumps(list(values), ensure_ascii=False)


def _subset_values(raw: R.SubsetValuesJson | None) -> tuple[str, ...] | None:
    return None if raw is None else tuple(json.loads(raw.value))


def _step_index(step: str) -> int:
    return STEPS.index(step)


def _retry_conflicts(method):
    """Re-run a whole transaction when a concurrent commit wins an isolation conflict.

    Every fenced transaction re-reads ownership, so a retry after losing a race
    observes the winner and fails or yields accordingly.
    """

    @functools.wraps(method)
    def wrapper(*args, **kwargs):
        for attempt in range(KnowledgebaseService.SLUG_CONFLICT_RETRIES):
            try:
                return method(*args, **kwargs)
            except RuntimeError as exc:
                if not KnowledgebaseService.is_isolation_conflict(exc) or attempt == (
                    KnowledgebaseService.SLUG_CONFLICT_RETRIES - 1
                ):
                    raise

    return wrapper


class KbImportRegistry:
    def __init__(self, knowledgebases: KnowledgebaseService | None = None) -> None:
        self._kbs = knowledgebases or knowledgebase_service
        self._lock = RLock()

    # ── Connections ──────────────────────────────────────────────

    def _open(self):
        self._kbs.ensure_registry()
        return self._kbs._open()

    # ── Serialization ────────────────────────────────────────────

    @staticmethod
    def _create_preview_record(row: R.KbImportPreview) -> CreatePreview:
        return CreatePreview(
            preview_id=row.preview_id.value,
            user_id=row.user_id.value,
            name=row.name.value,
            mode=row.import_mode.value,
            schema_name=row.schema_name.value,
            schema_revision=_opt(row.schema_revision),
            schema_template=_opt(row.schema_template),
            subset_field=_opt(row.field_name),
            subset_values=_subset_values(row.subset_values_json),
            created_at=row.created_at_epoch.value,
            expires_at=row.expires_at_epoch.value,
        )

    @staticmethod
    def _canvas_preview_record(row: R.KbImportPreview) -> CanvasPreview:
        return CanvasPreview(
            preview_id=row.preview_id.value,
            user_id=row.user_id.value,
            kb_id=row.kb_id.value,
            team_id=row.team_id.value,
            schema_revision=row.schema_revision.value,
            contract_digest=row.contract_digest.value,
            created_at=row.created_at_epoch.value,
            expires_at=row.expires_at_epoch.value,
        )

    @staticmethod
    def _job_record(job: R.KbImportJob) -> ImportJob:
        return ImportJob(
            operation_id=job.operation_id.value,
            preview_id=job.preview_id.value,
            user_id=job.user_id.value,
            name=job.name.value,
            kb_id=job.kb_id.value,
            slug=_opt(job.slug),
            status=job.job_status.value,
            cleanup_state=job.cleanup_state.value,
            step=_opt(job.job_step) or STEP_ALLOCATED,
            graph_database=_opt(job.graph_database),
            journal_database=_opt(job.journal_database),
            schema_artifact_ref=_opt(job.schema_artifact_ref),
            initial_batch_id=_opt(job.initial_batch_id),
            failure_code=_opt(job.failure_code),
            failure_message=_opt(job.failure_message),
            lease_fence=job.lease_fence.value,
            lease_expires_at=_opt(job.lease_expires_at_epoch),
            created_at=job.created_at_epoch.value,
            finished_at=_opt(job.finished_at_epoch),
        )

    @staticmethod
    def _claim(job: R.KbImportJob, *, resumed: bool) -> JobClaim:
        return JobClaim(
            operation_id=job.operation_id.value,
            owner_token=job.owner_token.value,
            fence=job.lease_fence.value,
            lease_expires_at=job.lease_expires_at_epoch.value,
            resumed=resumed,
            status=job.job_status.value,
            cleanup_state=job.cleanup_state.value,
            step=_opt(job.job_step) or STEP_ALLOCATED,
            user_id=job.user_id.value,
            name=job.name.value,
            kb_id=job.kb_id.value,
            slug=job.slug.value,
            import_mode=job.import_mode.value,
            schema_name=job.schema_name.value,
            schema_revision=_opt(job.schema_revision),
            schema_template=_opt(job.schema_template),
            subset_field=_opt(job.field_name),
            subset_values=_subset_values(job.subset_values_json),
            graph_database=job.graph_database.value,
            journal_database=job.journal_database.value,
            schema_artifact_ref=_opt(job.schema_artifact_ref),
            initial_batch_id=_opt(job.initial_batch_id),
            preview_id=job.preview_id.value,
        )

    # ── Row access ───────────────────────────────────────────────

    @staticmethod
    def _preview_row(conn, preview_id: str) -> R.KbImportPreview | None:
        return R.KbImportPreview.manager(conn).filter(preview_id=R.PreviewId(preview_id)).first()

    @staticmethod
    def _job_row(conn, operation_id: str) -> R.KbImportJob | None:
        return R.KbImportJob.manager(conn).filter(operation_id=R.OperationId(operation_id)).first()

    @classmethod
    def _require_job(cls, conn, operation_id: str) -> R.KbImportJob:
        job = cls._job_row(conn, operation_id)
        if job is None:
            raise OperationNotFoundError("Import operation was not found.")
        return job

    @staticmethod
    def _job_for_preview(conn, preview_id: str) -> R.KbImportJob | None:
        return R.KbImportJob.manager(conn).filter(preview_id=R.PreviewId(preview_id)).first()

    @staticmethod
    def _delete_plan(conn, preview_id: str) -> None:
        R.KbImportPlanChunk.manager(conn).filter(preview_id=R.PreviewId(preview_id)).delete()

    def _delete_preview(self, db, preview_id: str) -> None:
        with db.transaction("write") as tx:
            R.KbImportPreview.manager(tx).filter(preview_id=R.PreviewId(preview_id)).delete()
            self._delete_plan(tx, preview_id)

    # ── Previews ─────────────────────────────────────────────────

    def create_preview(
        self,
        user_id: str,
        name: str,
        mode: str,
        schema_name: str,
        plan_json: str,
        *,
        schema_revision: str | None = None,
        schema_template: str | None = None,
        subset_field: str | None = None,
        subset_values: list[str] | tuple[str, ...] | None = None,
        now: float | None = None,
    ) -> CreatePreview:
        """Retain a validated, normalized creation plan privately for ``user_id``."""

        clean_name = (name or "").strip()
        if not clean_name:
            raise KbImportError("Knowledgebase name is required.")
        if mode not in MODES:
            raise KbImportError(f"Unsupported import mode: {mode!r}.")
        if not schema_name:
            raise KbImportError("A resolved schema is required.")
        values = _normalize_subset_values(subset_values)
        if values is not None and not subset_field:
            raise KbImportError("Subset values require a subset field.")
        _bounded("Schema template", schema_template)
        subset_raw = _bounded("Subset vocabulary", _subset_json(values))

        stamp = _now(now)
        preview_id = secrets.token_urlsafe(32)
        row = R.KbImportPreview(
            preview_id=R.PreviewId(preview_id),
            preview_kind=R.PreviewKind(KIND_CREATE),
            user_id=R.UserId(user_id),
            created_at_epoch=R.CreatedAtEpoch(stamp),
            expires_at_epoch=R.ExpiresAtEpoch(stamp + PREVIEW_TTL_SECONDS),
            name=R.Name(clean_name),
            import_mode=R.ImportMode(mode),
            schema_name=R.SchemaName(schema_name),
            schema_revision=_wrap(R.SchemaRevision, schema_revision),
            schema_template=_wrap(R.SchemaTemplate, schema_template),
            field_name=_wrap(R.FieldName, subset_field),
            subset_values_json=_wrap(R.SubsetValuesJson, subset_raw),
        )
        chunks = [
            R.KbImportPlanChunk(
                plan_chunk_id=R.PlanChunkId(f"{preview_id}:{index:06d}"),
                preview_id=R.PreviewId(preview_id),
                chunk_index=R.ChunkIndex(index),
                chunk_text=R.ChunkText(plan_json[start : start + PLAN_CHUNK_CHARS]),
            )
            for index, start in enumerate(range(0, len(plan_json), PLAN_CHUNK_CHARS))
        ]
        with self._lock:
            self._purge_expired_locked(stamp)
            with self._open() as db, db.transaction("write") as tx:
                R.KbImportPreview.manager(tx).insert(row)
                if chunks:
                    R.KbImportPlanChunk.manager(tx).insert_many(chunks)
        return self._create_preview_record(row)

    def get_create_preview(self, preview_id: str, user_id: str, *, now: float | None = None) -> CreatePreview:
        stamp = _now(now)
        with self._lock, self._open() as db:
            row = self._preview_row(db, preview_id)
            if row is None or row.user_id.value != user_id or row.preview_kind.value != KIND_CREATE:
                raise PreviewNotFoundError("Import preview was not found.")
            if row.expires_at_epoch.value <= stamp:
                self._delete_preview(db, preview_id)
                raise PreviewExpiredError("Import preview expired.")
            return self._create_preview_record(row)

    def create_canvas_preview(
        self,
        user_id: str,
        kb_id: str,
        team_id: str,
        schema_revision: str,
        contract_digest: str,
        *,
        now: float | None = None,
    ) -> CanvasPreview:
        """Retain identity and access context for a canvas recheck, no graph data."""

        if not (kb_id and team_id and schema_revision and contract_digest):
            raise KbImportError("Canvas previews need the destination identity and contract.")
        stamp = _now(now)
        row = R.KbImportPreview(
            preview_id=R.PreviewId(secrets.token_urlsafe(32)),
            preview_kind=R.PreviewKind(KIND_CANVAS),
            user_id=R.UserId(user_id),
            created_at_epoch=R.CreatedAtEpoch(stamp),
            expires_at_epoch=R.ExpiresAtEpoch(stamp + PREVIEW_TTL_SECONDS),
            kb_id=R.KbId(kb_id),
            team_id=R.TeamId(team_id),
            schema_revision=R.SchemaRevision(schema_revision),
            contract_digest=R.ContractDigest(contract_digest),
        )
        with self._lock:
            self._purge_expired_locked(stamp)
            with self._open() as db:
                R.KbImportPreview.manager(db).insert(row)
        return self._canvas_preview_record(row)

    def get_canvas_preview(
        self, preview_id: str, user_id: str, kb_id: str, *, now: float | None = None
    ) -> CanvasPreview:
        """Look a canvas preview up for recheck. Compare the live contract in the caller."""

        stamp = _now(now)
        with self._lock, self._open() as db:
            row = self._preview_row(db, preview_id)
            if (
                row is None
                or row.user_id.value != user_id
                or row.preview_kind.value != KIND_CANVAS
                or row.kb_id.value != kb_id
            ):
                raise PreviewNotFoundError("Import preview was not found.")
            if row.expires_at_epoch.value <= stamp:
                self._delete_preview(db, preview_id)
                raise PreviewExpiredError("Import preview expired.")
            return self._canvas_preview_record(row)

    def purge_expired(self, *, now: float | None = None) -> None:
        """Delete expired previews and finished job outcomes past retention."""

        with self._lock:
            self._purge_expired_locked(_now(now))

    def _purge_expired_locked(self, stamp: int) -> None:
        with self._open() as db:
            expired = [
                row.preview_id.value
                for row in R.KbImportPreview.manager(db).all()
                if row.expires_at_epoch.value <= stamp
            ]
            stale = [
                job.operation_id.value
                for job in R.KbImportJob.manager(db).all()
                if job.finished_at_epoch is not None
                and job.finished_at_epoch.value + FINISHED_RETENTION_SECONDS <= stamp
            ]
            for preview_id in expired:
                self._delete_preview(db, preview_id)
            for operation_id in stale:
                with db.transaction("write") as tx:
                    R.KbImportJob.manager(tx).filter(operation_id=R.OperationId(operation_id)).delete()

    # ── Confirmation and status ──────────────────────────────────

    def confirm_create(self, preview_id: str, user_id: str, *, now: float | None = None) -> ImportJobStatus:
        """Atomically turn a create preview into one durable job (idempotent).

        Allocates the knowledgebase ID, reserves the slug and graph database
        names, and consumes the preview. Repeating the call returns the existing
        operation; a purged or expired preview that never started a job cannot.
        """

        stamp = _now(now)
        self._kbs.ensure_registry()
        status = self._confirm_once(preview_id, user_id, stamp)
        if status is None:
            raise PreviewExpiredError("Import preview expired.")
        return status

    @_retry_conflicts
    def _confirm_once(self, preview_id: str, user_id: str, stamp: int) -> ImportJobStatus | None:
        """One transaction: lookup, slug allocation, job insert, preview consumption.

        Returns ``None`` after deleting an expired preview. A concurrent
        confirmation or slug allocation fails this commit (isolation conflict)
        and the retry sees its result, so identity never forks.
        """

        # Slug allocation shares the knowledgebase lock with ordinary creation
        # in this process; the slug guard row covers other processes.
        with self._lock, self._kbs._lock, self._kbs._open() as db, db.transaction("write") as tx:
            existing = self._job_for_preview(tx, preview_id)
            if existing is not None:
                if existing.user_id.value != user_id:
                    raise PreviewNotFoundError("Import preview was not found.")
                return self._status(tx, existing)
            preview = self._preview_row(tx, preview_id)
            if preview is None or preview.user_id.value != user_id or preview.preview_kind.value != KIND_CREATE:
                raise PreviewNotFoundError("Import preview was not found.")
            if preview.expires_at_epoch.value <= stamp:
                R.KbImportPreview.manager(tx).filter(preview_id=R.PreviewId(preview_id)).delete()
                self._delete_plan(tx, preview_id)
                return None
            slug = KnowledgebaseService._unique_slug(tx, normalize_team_slug(preview.name.value) or "kb")
            KnowledgebaseService.touch_slug_guard(tx)
            database = typedb_service.config.database_name(slug)
            job = R.KbImportJob(
                operation_id=R.OperationId(secrets.token_urlsafe(24)),
                preview_id=R.PreviewId(preview_id),
                user_id=R.UserId(preview.user_id.value),
                name=R.Name(preview.name.value),
                kb_id=R.KbId(new_knowledgebase_id()),
                slug=R.Slug(slug),
                schema_name=R.SchemaName(preview.schema_name.value),
                import_mode=R.ImportMode(preview.import_mode.value),
                schema_revision=_wrap(R.SchemaRevision, _opt(preview.schema_revision)),
                schema_template=_wrap(R.SchemaTemplate, _opt(preview.schema_template)),
                field_name=_wrap(R.FieldName, _opt(preview.field_name)),
                subset_values_json=_wrap(R.SubsetValuesJson, _opt(preview.subset_values_json)),
                job_status=R.JobStatus(STATUS_QUEUED),
                cleanup_state=R.CleanupState(CLEANUP_NONE),
                created_at_epoch=R.CreatedAtEpoch(stamp),
                lease_fence=R.LeaseFence(0),
                exclusive_fence=R.ExclusiveFence(0),
                graph_database=R.GraphDatabase(database),
                journal_database=R.JournalDatabase(journal_database_name(database)),
                job_step=R.JobStep(STEP_ALLOCATED),
            )
            R.KbImportJob.manager(tx).insert(job)
            # The plan chunks stay (keyed by preview) until the job ends.
            R.KbImportPreview.manager(tx).filter(preview_id=R.PreviewId(preview_id)).delete()
            return self._status(tx, job)

    def get_status(self, operation_id: str, user_id: str) -> ImportJobStatus:
        with self._lock, self._open() as db:
            job = self._job_row(db, operation_id)
            if job is None or job.user_id.value != user_id:
                raise OperationNotFoundError("Import operation was not found.")
            return self._status(db, job)

    def _status(self, db, job: R.KbImportJob) -> ImportJobStatus:
        record = None
        if job.job_status.value == STATUS_READY:
            kb = KnowledgebaseService._get_kb(db, job.kb_id.value)
            record = KnowledgebaseService._record(kb) if kb is not None else None
        return ImportJobStatus(
            operation_id=job.operation_id.value,
            status=job.job_status.value,
            cleanup_state=job.cleanup_state.value,
            failure_code=_opt(job.failure_code),
            failure_message=_opt(job.failure_message),
            knowledgebase=record,
        )

    # ── Worker claims ────────────────────────────────────────────

    def claim(
        self,
        *,
        lease_seconds: int = DEFAULT_LEASE_SECONDS,
        now: float | None = None,
    ) -> JobClaim | None:
        """Claim the oldest runnable job with a fresh lease, token, and fence.

        Runnable: queued; provisioning whose lease expired (a resumed worker);
        failed with cleanup pending and no live lease. Blocked cleanups are not
        claimed. A claim never carries exclusivity: attest it after acquiring
        graph-side ownership. Eligibility is read and the claim written in one
        write transaction, so concurrent workers cannot both win.
        """

        return self._claim_once(lease_seconds, _now(now))

    @_retry_conflicts
    def _claim_once(self, lease_seconds: int, stamp: int) -> JobClaim | None:
        with self._lock, self._open() as db, db.transaction("write") as tx:
            candidates = sorted(
                (job for job in R.KbImportJob.manager(tx).all() if self._runnable(job, stamp)),
                key=lambda job: (job.created_at_epoch.value, job.operation_id.value),
            )
            if not candidates:
                return None
            row = candidates[0]
            resumed = row.lease_fence.value > 0
            row.lease_fence = R.LeaseFence(row.lease_fence.value + 1)
            row.owner_token = R.OwnerToken(secrets.token_urlsafe(24))
            row.lease_expires_at_epoch = R.LeaseExpiresAtEpoch(stamp + lease_seconds)
            if row.job_status.value == STATUS_QUEUED:
                row.job_status = R.JobStatus(STATUS_PROVISIONING)
            R.KbImportJob.manager(tx).update(row)
            return self._claim(row, resumed=resumed)

    @staticmethod
    def _runnable(job: R.KbImportJob, stamp: int) -> bool:
        status = job.job_status.value
        if status == STATUS_QUEUED:
            return True
        if status == STATUS_READY:
            return False
        lease = job.lease_expires_at_epoch
        live = lease is not None and lease.value > stamp
        if live:
            return False
        if status == STATUS_PROVISIONING:
            return True
        return job.cleanup_state.value == CLEANUP_PENDING

    def _owned(
        self,
        conn,
        claim: JobClaim,
        stamp: int,
        *,
        statuses: tuple[str, ...],
        exclusive: bool = False,
        min_remaining: int = 0,
    ) -> R.KbImportJob:
        job = self._job_row(conn, claim.operation_id)
        if job is None:
            raise OperationNotFoundError("Import operation was not found.")
        if (
            job.owner_token is None
            or job.owner_token.value != claim.owner_token
            or job.lease_fence.value != claim.fence
        ):
            raise FenceError("Another worker owns this import job.")
        lease = job.lease_expires_at_epoch
        if lease is None or lease.value - min_remaining <= stamp:
            raise FenceError("The import job lease expired.")
        if job.job_status.value not in statuses:
            raise JobStateError(f"Import job is {job.job_status.value}.")
        if exclusive and job.exclusive_fence.value != job.lease_fence.value:
            raise ExclusivityError("Exclusive ownership of the job's resources is not attested.")
        return job

    def require_owner(
        self,
        claim: JobClaim,
        *,
        exclusive: bool = False,
        min_remaining: int = 0,
        now: float | None = None,
    ) -> None:
        """Check immediately before a destructive or graph-mutating step.

        Raises when the lease expired, was taken over, has less than
        ``min_remaining`` seconds left, or (``exclusive``) exclusivity is not
        attested for this fence.
        """

        with self._lock, self._open() as db:
            self._owned(
                db,
                claim,
                _now(now),
                statuses=(STATUS_PROVISIONING, STATUS_FAILED),
                exclusive=exclusive,
                min_remaining=min_remaining,
            )

    def renew(
        self, claim: JobClaim, *, lease_seconds: int = DEFAULT_LEASE_SECONDS, now: float | None = None
    ) -> JobClaim:
        stamp = _now(now)
        self._renew_once(claim, lease_seconds, stamp)
        return replace(claim, lease_expires_at=stamp + lease_seconds)

    @_retry_conflicts
    def _renew_once(self, claim: JobClaim, lease_seconds: int, stamp: int) -> None:
        with self._lock, self._open() as db, db.transaction("write") as tx:
            row = self._owned(tx, claim, stamp, statuses=(STATUS_PROVISIONING, STATUS_FAILED))
            row.lease_expires_at_epoch = R.LeaseExpiresAtEpoch(stamp + lease_seconds)
            R.KbImportJob.manager(tx).update(row)

    @_retry_conflicts
    def attest_exclusive(self, claim: JobClaim, *, now: float | None = None) -> None:
        """Record that this fence holds exclusive ownership of the job's resources.

        Call only after the graph-side ownership (maintenance ownership, stream
        lock, database identity) is actually held. A later claim has a higher
        fence and must attest again.
        """

        stamp = _now(now)
        with self._lock, self._open() as db, db.transaction("write") as tx:
            row = self._owned(tx, claim, stamp, statuses=(STATUS_PROVISIONING, STATUS_FAILED))
            row.exclusive_fence = R.ExclusiveFence(claim.fence)
            R.KbImportJob.manager(tx).update(row)

    def load_plan(self, claim: JobClaim, *, now: float | None = None) -> str:
        """The retained normalized plan; only while the job is provisioning."""

        with self._lock, self._open() as db:
            self._owned(db, claim, _now(now), statuses=(STATUS_PROVISIONING,))
            chunks = sorted(
                R.KbImportPlanChunk.manager(db).filter(preview_id=R.PreviewId(claim.preview_id)).all(),
                key=lambda chunk: chunk.chunk_index.value,
            )
        if [chunk.chunk_index.value for chunk in chunks] != list(range(len(chunks))):
            raise JobStateError("The retained import plan is incomplete.")
        return "".join(chunk.chunk_text.value for chunk in chunks)

    @_retry_conflicts
    def record_progress(
        self,
        claim: JobClaim,
        *,
        step: str | None = None,
        schema_artifact_ref: str | None = None,
        initial_batch_id: str | None = None,
        now: float | None = None,
    ) -> JobClaim:
        """Persist a durable step and set-once references; returns the authoritative claim.

        ``initial_batch_id`` and ``schema_artifact_ref`` are set once: when one is
        already recorded, the recorded value is kept and returned, so a resumed
        worker reuses the planned batch instead of inventing another.
        """

        if step is not None and step not in STEPS:
            raise KbImportError(f"Unknown import step: {step!r}.")
        stamp = _now(now)
        with self._lock, self._open() as db, db.transaction("write") as tx:
            row = self._owned(tx, claim, stamp, statuses=(STATUS_PROVISIONING,))
            current = _opt(row.job_step) or STEP_ALLOCATED
            if step is not None and _step_index(step) < _step_index(current):
                raise JobStateError(f"Import step cannot move back from {current} to {step}.")
            if step is not None:
                row.job_step = R.JobStep(step)
            if schema_artifact_ref is not None and row.schema_artifact_ref is None:
                row.schema_artifact_ref = R.SchemaArtifactRef(schema_artifact_ref)
            if initial_batch_id is not None and row.initial_batch_id is None:
                row.initial_batch_id = R.InitialBatchId(initial_batch_id)
            R.KbImportJob.manager(tx).update(row)
            return replace(
                self._claim(row, resumed=claim.resumed),
                lease_expires_at=claim.lease_expires_at,
            )

    # ── Terminal transitions ─────────────────────────────────────

    @_retry_conflicts
    def mark_ready(self, claim: JobClaim, *, now: float | None = None) -> KnowledgebaseRecord:
        """Publish the knowledgebase and finish the job in ONE registry transaction.

        Ownership, exclusivity, step and identity checks are read in that same
        transaction, so a takeover committed meanwhile fails this commit.
        """

        stamp = _now(now)
        # ensure_registry takes the knowledgebase lock, so run it before holding that lock.
        self._kbs.ensure_registry()
        with self._lock, self._kbs._lock, self._kbs._open() as db, db.transaction("write") as tx:
            row = self._owned(tx, claim, stamp, statuses=(STATUS_PROVISIONING,), exclusive=True)
            if (_opt(row.job_step) or STEP_ALLOCATED) != STEP_INITIALIZED:
                raise JobStateError("Import job is not initialized.")
            if KnowledgebaseService._get_kb(tx, claim.kb_id) is not None or KnowledgebaseService._get_kb_by_slug(
                tx, claim.slug
            ) is not None:
                raise JobStateError("The reserved knowledgebase identity is already in use.")
            KnowledgebaseService.touch_slug_guard(tx)
            values = _subset_values(row.subset_values_json)
            kb = R.Knowledgebase(
                kb_id=R.KbId(row.kb_id.value),
                name=R.Name(row.name.value),
                slug=R.Slug(row.slug.value),
                schema_name=R.SchemaName(row.schema_name.value),
                is_published=R.IsPublished(False),
                schema_revision=_wrap(R.SchemaRevision, _opt(row.schema_revision)),
                schema_template=_wrap(R.SchemaTemplate, _opt(row.schema_template)),
                subset_initialized=R.SubsetInitialized(True) if values is not None else None,
            )
            R.Knowledgebase.manager(tx).insert(kb)
            for label in values or ():
                entity = R.GraphSubsetValue(
                    subset_value_id=R.SubsetValueId(new_graph_subset_value_id()),
                    field_name=R.FieldName(_opt(row.field_name) or ""),
                    subset_label=R.SubsetLabel(label),
                )
                R.GraphSubsetValue.manager(tx).insert(entity)
                R.KnowledgebaseSubsetValue.manager(tx).insert(
                    R.KnowledgebaseSubsetValue(knowledgebase=kb, subset_value=entity)
                )
            self._finish(tx, row, stamp, status=STATUS_READY, cleanup=CLEANUP_NONE)
            self._delete_plan(tx, row.preview_id.value)
            return KnowledgebaseService._record(kb)

    @staticmethod
    def _finish(
        tx, row: R.KbImportJob, stamp: int, *, status: str, cleanup: str, finished: bool = True
    ) -> None:
        row.job_status = R.JobStatus(status)
        row.cleanup_state = R.CleanupState(cleanup)
        if finished:
            # The slug now belongs to the knowledgebase row, or to nobody.
            row.slug = None
            row.owner_token = None
            row.lease_expires_at_epoch = None
            row.finished_at_epoch = R.FinishedAtEpoch(stamp)
        R.KbImportJob.manager(tx).update(row)

    @_retry_conflicts
    def fail(self, claim: JobClaim, code: str, message: str, *, now: float | None = None) -> ImportJob:
        """Record a terminal failure and drop the retained plan.

        Resources may exist once ``resources_claimed`` was recorded: cleanup is
        then pending, the slug stays reserved, and the same owner (or the next
        claim) must attest exclusivity and clean up. Before that nothing was
        created, so the slug is released immediately.
        """

        stamp = _now(now)
        with self._lock, self._open() as db, db.transaction("write") as tx:
            row = self._owned(tx, claim, stamp, statuses=(STATUS_PROVISIONING,))
            row.failure_code = R.FailureCode(code)
            row.failure_message = R.FailureMessage(message[:MAX_FAILURE_MESSAGE_CHARS])
            owns_resources = _step_index(_opt(row.job_step) or STEP_ALLOCATED) >= _step_index(
                STEP_RESOURCES_CLAIMED
            )
            self._finish(
                tx,
                row,
                stamp,
                status=STATUS_FAILED,
                cleanup=CLEANUP_PENDING if owns_resources else CLEANUP_COMPLETE,
                finished=not owns_resources,
            )
            self._delete_plan(tx, row.preview_id.value)
            return self._job_record(row)

    def _cleanup_row(self, tx, claim: JobClaim, stamp: int, *, exclusive: bool) -> R.KbImportJob:
        job = self._owned(tx, claim, stamp, statuses=(STATUS_FAILED,), exclusive=exclusive)
        if job.cleanup_state.value != CLEANUP_PENDING:
            raise JobStateError("Import job has no pending cleanup.")
        return job

    @_retry_conflicts
    def finish_cleanup(self, claim: JobClaim, *, now: float | None = None) -> ImportJob:
        """Release the slug once the job's resources are gone (exclusivity required)."""

        stamp = _now(now)
        with self._lock, self._open() as db, db.transaction("write") as tx:
            row = self._cleanup_row(tx, claim, stamp, exclusive=True)
            self._finish(tx, row, stamp, status=STATUS_FAILED, cleanup=CLEANUP_COMPLETE)
            return self._job_record(row)

    @_retry_conflicts
    def block_cleanup(self, claim: JobClaim, reason: str, *, now: float | None = None) -> ImportJob:
        """Fail closed: exclusivity cannot be proven, so nothing is destroyed.

        The job stays failed with its slug reserved, is not claimed again, and
        appears in :meth:`cleanup_attention` until an operator resolves it.
        """

        stamp = _now(now)
        with self._lock, self._open() as db, db.transaction("write") as tx:
            row = self._cleanup_row(tx, claim, stamp, exclusive=False)
            row.cleanup_state = R.CleanupState(CLEANUP_BLOCKED)
            row.failure_message = R.FailureMessage(reason[:MAX_FAILURE_MESSAGE_CHARS])
            row.owner_token = None
            row.lease_expires_at_epoch = None
            R.KbImportJob.manager(tx).update(row)
            return self._job_record(row)

    @_retry_conflicts
    def block_unowned_resources(self, claim: JobClaim, reason: str, *, now: float | None = None) -> ImportJob:
        """Terminal fail-closed: a graph database or journal already exists for a job that never owned one.

        Only valid while the owned job is still ``allocated`` (``resources_claimed``
        was never recorded). Atomically fails the job as ``blocked`` and drops
        the plan, but keeps the slug reserved. Nothing is queued for cleanup
        (the job cannot lawfully destroy resources it does not own) and
        :meth:`retry_blocked_cleanup` refuses it. An operator who verified the
        external resources are resolved releases it with
        :meth:`resolve_blocked_cleanup`.
        """

        stamp = _now(now)
        with self._lock, self._open() as db, db.transaction("write") as tx:
            row = self._owned(tx, claim, stamp, statuses=(STATUS_PROVISIONING,))
            if (_opt(row.job_step) or STEP_ALLOCATED) != STEP_ALLOCATED:
                raise JobStateError("The job already recorded owned resources; use fail and cleanup.")
            row.failure_code = R.FailureCode(FAILURE_UNOWNED_RESOURCES)
            row.failure_message = R.FailureMessage(reason[:MAX_FAILURE_MESSAGE_CHARS])
            row.job_status = R.JobStatus(STATUS_FAILED)
            row.cleanup_state = R.CleanupState(CLEANUP_BLOCKED)
            row.owner_token = None
            row.lease_expires_at_epoch = None
            R.KbImportJob.manager(tx).update(row)
            self._delete_plan(tx, row.preview_id.value)
            return self._job_record(row)

    # ── Operators ────────────────────────────────────────────────

    def cleanup_attention(self) -> list[ImportJob]:
        """Failed jobs whose cleanup is unfinished, oldest first."""

        with self._lock, self._open() as db:
            jobs = [
                self._job_record(job)
                for job in R.KbImportJob.manager(db).all()
                if job.job_status.value == STATUS_FAILED
                and job.cleanup_state.value in (CLEANUP_PENDING, CLEANUP_BLOCKED)
            ]
        return sorted(jobs, key=lambda job: (job.created_at, job.operation_id))

    def retry_blocked_cleanup(self, operation_id: str) -> None:
        """Make a blocked cleanup claimable again."""

        self._operator_cleanup(operation_id, CLEANUP_PENDING)

    def resolve_blocked_cleanup(self, operation_id: str, *, now: float | None = None) -> None:
        """An operator confirms the resources are gone; release the slug."""

        self._operator_cleanup(operation_id, CLEANUP_COMPLETE, _now(now))

    @_retry_conflicts
    def _operator_cleanup(self, operation_id: str, target: str, stamp: int = 0) -> None:
        with self._lock, self._open() as db, db.transaction("write") as tx:
            row = self._job_row(tx, operation_id)
            if row is None:
                raise OperationNotFoundError("Import operation was not found.")
            if row.job_status.value != STATUS_FAILED or row.cleanup_state.value != CLEANUP_BLOCKED:
                raise JobStateError("Import job cleanup is not blocked.")
            if target == CLEANUP_PENDING and (_opt(row.job_step) or STEP_ALLOCATED) == STEP_ALLOCATED:
                # The job never owned a resource, so it has nothing it may clean up.
                raise JobStateError("Unowned resources must be resolved by an operator, not retried.")
            if target == CLEANUP_COMPLETE:
                self._finish(tx, row, stamp, status=STATUS_FAILED, cleanup=CLEANUP_COMPLETE)
            else:
                row.cleanup_state = R.CleanupState(target)
                R.KbImportJob.manager(tx).update(row)


kb_import_registry = KbImportRegistry()
