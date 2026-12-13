"""Worker that runs durable ``.kb.yaml`` knowledgebase creation jobs.

One worker per process, one job at a time, restart-safe at every step.

Ownership has three independent layers, all required before an external action:

1. A process-safe exclusive ``flock`` on one permanent lock file (in
   ``FULL_BACKUP_LOCK_DIR`` when the deployment has one). The descriptor is
   handed to every ``type-bridge`` child (``lock_fd``), so a worker that dies
   while its child still runs keeps the lock held until the child exits: no
   second worker overlaps it.
2. The registry lease, token and fence (``require_owner``), checked
   immediately before each step, and an attestation of exclusivity made only
   after the lock is held. Registry state cannot fence TypeDB itself; layer 1
   does, and layer 2 stops a worker whose lease lapsed from publishing.
3. The backup write gate (``application_background_gate``) around every phase
   that changes storage, so a backup never captures a half-applied phase. A
   phase that cannot get the gate within a bounded wait yields; the job is
   resumed from its last durable step after its lease lapses.

The job is hidden (not a knowledgebase row) until the final registry
transaction. The collaboration server's maintenance ownership is deliberately
not used: it expects a ready, visible knowledgebase.

Steps (``kb_import_registry.STEPS``): ``resources_claimed`` is recorded *before*
the database is created, and only when neither reserved database name exists on
the first attempt; otherwise the job is blocked for an operator and nothing is
touched. The schema is applied and verified, the stream is created, the initial
batch is committed in one transaction (schema-and-data only) and the job is
published. A failure after resources were claimed drops only the job's own
database pair; anything ambiguous blocks the cleanup instead.
"""

from __future__ import annotations

import fcntl
import hashlib
import json
import logging
import os
import stat
import tempfile
import threading
import time
import uuid
from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager, contextmanager
from pathlib import Path
from typing import Any, Protocol

from app.backup.write_fence import application_background_gate
from app.models.schemas import GRAPH_SCHEMAS, is_custom_schema_name
from app.services import kb_create_import as plan_format
from app.services import kb_import_registry as registry_module
from app.services.kb_import_registry import (
    CLEANUP_PENDING,
    DEFAULT_LEASE_SECONDS,
    STATUS_FAILED,
    STEP_INITIALIZED,
    STEP_RESOURCES_CLAIMED,
    STEP_SCHEMA_APPLIED,
    STEP_STREAM_INITIALIZED,
    STEPS,
    FenceError,
    JobClaim,
    JobStateError,
    KbImportRegistry,
    OperationNotFoundError,
)
from app.services.schema_provisioning import journal_database_name
from app.utils.identifiers import uuid7

logger = logging.getLogger(__name__)

LOCK_NAME = "kb-import-worker.lock"
POLL_SECONDS = 2.0
GATE_WAIT_SECONDS = 120.0
GATE_POLL_SECONDS = 0.5
PURGE_INTERVAL_SECONDS = 60.0
PURGE_GATE_RETRY_SECONDS = 10.0
DROP_ATTEMPTS = 3
DROP_BACKOFF_SECONDS = 1.0

FAILURE_SCHEMA_UNAVAILABLE = "schema_unavailable"
FAILURE_INVALID_PLAN = "invalid_plan"
FAILURE_STREAM_CONFLICT = "stream_conflict"
FAILURE_REGISTRY_CONFLICT = "registry_conflict"
FAILURE_PROVISIONING = "provisioning_failed"


# ── Errors ───────────────────────────────────────────────────────


class ImportLockError(RuntimeError):
    """The worker lock directory or file is not trustworthy."""


class SchemaUnavailable(Exception):
    """The pinned schema revision is not installed on this server."""


class _StepFailure(Exception):
    """A terminal, user-visible failure of the job (never carries infrastructure text)."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(code)
        self.code = code
        self.message = message


class _Yield(Exception):
    """Give the job up without failing it; it resumes after its lease lapses."""


# ── Process-safe lock ────────────────────────────────────────────


def lock_directory(explicit: str | os.PathLike[str] | None = None) -> tuple[Path, bool]:
    """``(directory, trusted)``: an explicit one, the backup lock directory, or a private fallback."""

    if explicit is not None:
        return Path(explicit), True
    configured = os.environ.get("FULL_BACKUP_LOCK_DIR")
    if configured:
        return Path(configured), True
    return Path(tempfile.gettempdir()) / f"kennisbaas-import-{os.geteuid()}", False


def try_acquire_lock(directory: Path, *, trusted: bool) -> int | None:
    """Take the exclusive worker lock without blocking; ``None`` when another holder has it.

    The file is a permanent inode that is never unlinked (as for the backup
    fences). A fallback directory outside the deployment's shared volume must
    be private to this user; the file must be a regular file and not a link.
    """

    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    if not trusted:
        info = os.lstat(directory)
        if stat.S_ISLNK(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & 0o022:
            raise ImportLockError("The import lock directory is not private to this user.")
    fd = os.open(directory / LOCK_NAME, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise ImportLockError("The import lock is not a regular file.")
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        os.close(fd)
        return None
    except BaseException:
        os.close(fd)
        raise
    return fd


def release_lock(fd: int) -> None:
    """Close our descriptor. A child that inherited it keeps the lock until it exits."""

    os.close(fd)


# ── Deterministic identities and the initial batch ───────────────


def derive_record_uuid(batch_id: str, kind: str, file_id: str) -> str:
    """A UUIDv7-shaped identity fixed by the persisted initial batch ID and the file-local ID.

    The time bits come from the batch ID (a UUIDv7 minted when resources were
    claimed), the rest from a digest, so recovery after a crash reproduces the
    same IDs and records still sort by creation time.
    """

    seed = uuid.UUID(batch_id)
    digest = hashlib.sha256(f"{batch_id}\0{kind}\0{file_id}".encode("utf-8")).digest()
    value = (seed.int >> 80) << 80
    value |= 0x7 << 76
    value |= (int.from_bytes(digest[:2], "big") & 0xFFF) << 64
    value |= 0x2 << 62
    value |= int.from_bytes(digest[2:10], "big") & ((1 << 62) - 1)
    return str(uuid.UUID(int=value))


def parse_plan(text: str) -> dict[str, Any]:
    """The retained plan; ``_StepFailure`` when it is not one this worker understands."""

    try:
        plan = json.loads(text)
    except ValueError:
        plan = None
    if (
        not isinstance(plan, dict)
        or plan.get("plan_version") != plan_format.PLAN_VERSION
        or plan.get("mode") not in registry_module.MODES
        or (plan["mode"] == plan_format.MODE_SCHEMA_AND_DATA and not isinstance(plan.get("graph"), dict))
    ):
        raise _StepFailure(FAILURE_INVALID_PLAN, "The retained import plan cannot be read.")
    return plan


def build_initial_batch(plan: dict[str, Any], *, kb_id: str, batch_id: str, data_epoch: str) -> dict[str, Any]:
    """The insertion-only ``apply_delta`` format 1 batch at sequence 1 for ``plan``.

    No activity is replayed (format 1 carries none). Final coordinates, the
    unplaced flag and every value, including ``0``, ``false`` and ``[]``, are
    carried as planned.
    """

    graph = plan["graph"]
    ids = {concept["id"]: derive_record_uuid(batch_id, "concept", concept["id"]) for concept in graph["concepts"]}
    concepts: list[dict[str, Any]] = []
    for concept in graph["concepts"]:
        position = concept.get("position") or {}
        record: dict[str, Any] = {
            "concept_uuid": ids[concept["id"]],
            "type_name": concept["type"],
            "label": concept["label"],
            "description": concept.get("description", ""),
            "position_x": position.get("x", 0.0),
            "position_y": position.get("y", 0.0),
            "is_unplaced": bool(concept.get("unplaced", "position" not in concept)),
            "attributes": dict(concept.get("attributes") or {}),
        }
        if concept.get("wiki"):
            record["wiki_content"] = concept["wiki"]
        concepts.append(record)
    arrows = [
        {
            "arrow_uuid": derive_record_uuid(batch_id, "arrow", arrow["id"]),
            "type_name": arrow["type"],
            "source_concept_uuid": ids[arrow["source"]],
            "target_concept_uuid": ids[arrow["target"]],
            "label_forward": arrow.get("label_forward", ""),
            "label_backward": arrow.get("label_backward", ""),
            "description": arrow.get("description", ""),
            "flipped_direction": bool(arrow.get("flipped_direction", False)),
            "attributes": dict(arrow.get("attributes") or {}),
        }
        for arrow in graph["arrows"]
    ]
    return {
        "format_version": 1,
        "kb_id": kb_id,
        "data_epoch": data_epoch,
        "sequence": 1,
        "batch_id": batch_id,
        "concepts": concepts,
        "arrows": arrows,
        "wikis": [],
        "deleted_concepts": [],
        "deleted_arrows": [],
    }


# ── External effects (the injected test seam) ────────────────────


class GraphPort(Protocol):
    def ensure_stream(self) -> None: ...

    def get_checkpoint(self) -> dict[str, Any]: ...

    def apply_delta(self, batch: dict[str, Any]) -> dict[str, Any]: ...


class ImportOps:
    """Everything the worker does outside the registry. Subclass or replace in tests."""

    def __init__(self, typedb: Any = None) -> None:
        from app.services.typedb import typedb_service

        self._typedb = typedb or typedb_service

    def database_name(self, slug: str) -> str:
        return self._typedb.config.database_name(slug)

    def database_exists(self, name: str) -> bool:
        return self._typedb.database_exists(name)

    def drop_database(self, name: str) -> None:
        """Delete ``name`` and its migration journal; the only destructive call."""

        self._typedb.drop_database(name)

    def activate_schema(self, claim: JobClaim) -> None:
        """Make the pinned schema resolvable by name here, or raise :class:`SchemaUnavailable`."""

        from app.services.kb_custom_schema import (
            CustomSchemaError,
            activate_custom_schema,
            compile_persisted,
        )
        from app.services.kb_schema_catalogue import builtin_revision

        if claim.schema_template is None:
            schema = GRAPH_SCHEMAS.get(claim.schema_name)
            if schema is None or claim.schema_revision != builtin_revision(schema):
                raise SchemaUnavailable(claim.schema_name)
            return
        try:
            compiled = compile_persisted(claim.schema_template, claim.schema_revision or "")
        except CustomSchemaError:
            raise SchemaUnavailable(claim.schema_name) from None
        if compiled.schema_name != claim.schema_name:
            raise SchemaUnavailable(claim.schema_name)
        activate_custom_schema(compiled)

    def provision(self, claim: JobClaim, lock_fd: int) -> None:
        """Create the database and apply the pinned migrations, holding ``lock_fd`` in the children."""

        from app.services.schema_provisioning import apply_schema, verify_schema

        apply_schema(claim.schema_name, claim.graph_database, lock_fd=lock_fd)
        # A custom schema's apply already verified through its compiled workspace.
        if not is_custom_schema_name(claim.schema_name):
            verify_schema(claim.schema_name, claim.graph_database, lock_fd=lock_fd)

    def artifact_ref(self, claim: JobClaim) -> str:
        scheme = "template" if claim.schema_template is not None else "builtin"
        return f"{scheme}:{claim.schema_name}@{claim.schema_revision}"

    @contextmanager
    def graph(self, claim: JobClaim) -> Iterator[GraphPort]:
        from app.services.graph_service import GraphService

        with self._typedb.open_database(claim.graph_database) as db:
            yield GraphService(db, claim.schema_name, kb_id=claim.kb_id)


# ── Worker ───────────────────────────────────────────────────────


def _index(step: str) -> int:
    return STEPS.index(step)


class _Heartbeat:
    """Renews the lease while a long external step runs, and records losing it."""

    def __init__(self, registry: KbImportRegistry, claim: JobClaim, lease_seconds: int) -> None:
        self._registry = registry
        self._claim = claim
        self._lease = lease_seconds
        self._stop = threading.Event()
        self._lost: BaseException | None = None
        self._thread = threading.Thread(target=self._run, name="kb-import-heartbeat", daemon=True)

    def __enter__(self) -> _Heartbeat:
        self._thread.start()
        return self

    def __exit__(self, *exc_info: object) -> None:
        self._stop.set()
        self._thread.join(timeout=5)

    def _run(self) -> None:
        while not self._stop.wait(max(1.0, self._lease / 3)):
            try:
                self._registry.renew(self._claim, lease_seconds=self._lease)
            except (FenceError, JobStateError, OperationNotFoundError) as exc:
                self._lost = exc
                return
            except Exception as exc:  # noqa: BLE001 - transient; the next beat retries
                logger.warning("Import lease renewal failed: %s", type(exc).__name__)

    def check(self) -> None:
        if self._lost is not None:
            raise FenceError("The import job lease was lost.") from self._lost


class ImportCreationWorker:
    """Runs durable creation jobs serially; ``start()`` and ``stop()`` bracket the process."""

    def __init__(
        self,
        *,
        registry: KbImportRegistry | None = None,
        ops: ImportOps | None = None,
        gate: Callable[[], AbstractContextManager[bool]] = application_background_gate,
        lock_dir: str | os.PathLike[str] | None = None,
        lease_seconds: int = DEFAULT_LEASE_SECONDS,
        poll_seconds: float = POLL_SECONDS,
        gate_wait_seconds: float = GATE_WAIT_SECONDS,
        drop_backoff_seconds: float = DROP_BACKOFF_SECONDS,
        purge_interval_seconds: float = PURGE_INTERVAL_SECONDS,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._registry = registry or registry_module.kb_import_registry
        self._ops = ops or ImportOps()
        self._gate = gate
        self._lock_dir, self._lock_trusted = lock_directory(lock_dir)
        self._lease = lease_seconds
        self._poll = poll_seconds
        self._gate_wait = gate_wait_seconds
        self._drop_backoff = drop_backoff_seconds
        self._purge_interval = purge_interval_seconds
        self._clock = clock
        self._next_purge = clock()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._heartbeat: _Heartbeat | None = None

    # ── Lifecycle ────────────────────────────────────────────────

    def start(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._loop, name="kb-import-worker", daemon=True)
        self._thread.start()

    def stop(self, timeout: float | None = None) -> None:
        """Stop between steps and wait until the worker is idle.

        A running external step (``type-bridge`` apply or verify, a database
        drop, the first batch) is never abandoned: every one of them has its
        own finite timeout, so the default waits for it and the caller may
        close the TypeDB driver afterwards. ``timeout`` is an explicit bound
        for tests; a caller that passes one owns the consequences.
        """

        self._stop.set()
        thread = self._thread
        if thread is None:
            return
        thread.join(timeout)
        if thread.is_alive():
            logger.warning("The import worker is still finishing an external step")
        else:
            self._thread = None

    def _loop(self) -> None:
        while not self._stop.is_set():
            worked = False
            try:
                worked = self.run_once()
            except Exception as exc:  # noqa: BLE001 - keep the worker alive; log only the class
                logger.warning("Import worker tick failed: %s", type(exc).__name__)
            self.purge_if_due()
            if not worked and self._stop.wait(self._poll):
                break

    def purge_if_due(self) -> None:
        """Sweep expired unconfirmed previews and old finished outcomes, about once a minute.

        Uploads also purge, but a quiet server would keep an expired private
        plan indefinitely. Runs under the backup gate. The next deadline always
        moves forward, whatever happened, so a cold or unavailable registry
        costs one bounded attempt per interval; a gate held by a backup is
        retried sooner because nothing was attempted.
        """

        now = self._clock()
        if now < self._next_purge:
            return
        self._next_purge = now + self._purge_interval
        try:
            with self._gate() as acquired:
                if acquired:
                    self._registry.purge_expired()
                else:
                    self._next_purge = now + min(self._purge_interval, PURGE_GATE_RETRY_SECONDS)
        except Exception as exc:  # noqa: BLE001 - retried at the next deadline
            logger.warning("Import preview purge failed: %s", type(exc).__name__)

    # ── One job ──────────────────────────────────────────────────

    def run_once(self) -> bool:
        """Claim and run one job if the lock, gate and registry allow; ``True`` when a job ran."""

        fd = try_acquire_lock(self._lock_dir, trusted=self._lock_trusted)
        if fd is None:
            return False
        try:
            with self._gate() as acquired:
                claim = self._registry.claim(lease_seconds=self._lease) if acquired else None
            if claim is None:
                return False
            self._process(claim, fd)
            return True
        finally:
            release_lock(fd)

    def _process(self, claim: JobClaim, fd: int) -> None:
        heartbeat = _Heartbeat(self._registry, claim, self._lease)
        try:
            with heartbeat:
                self._heartbeat = heartbeat
                if claim.status == STATUS_FAILED:
                    self._cleanup(claim, claim.step)
                else:
                    self._provision(claim, fd)
        except _Yield:
            logger.info("Import job %s yields; it resumes after its lease lapses", claim.operation_id)
        except (FenceError, JobStateError, OperationNotFoundError) as exc:
            # Ownership moved or the job is no longer ours: touch nothing more.
            logger.warning("Import job %s abandoned: %s", claim.operation_id, type(exc).__name__)
        finally:
            self._heartbeat = None

    def _check(self) -> None:
        if self._stop.is_set():
            raise _Yield()
        if self._heartbeat is not None:
            self._heartbeat.check()

    @contextmanager
    def _phase(self) -> Iterator[None]:
        """Hold the backup gate for one storage-changing phase (bounded wait)."""

        deadline = time.monotonic() + self._gate_wait
        while True:
            self._check()
            with self._gate() as acquired:
                if acquired:
                    yield
                    self._check()
                    return
            if time.monotonic() >= deadline or self._stop.wait(GATE_POLL_SECONDS):
                raise _Yield()

    # ── Provisioning ─────────────────────────────────────────────

    def _provision(self, claim: JobClaim, fd: int) -> None:
        try:
            plan = parse_plan(self._registry.load_plan(claim))
            self._steps(claim, plan, fd)
        except _StepFailure as failure:
            self._fail(claim, failure.code, failure.message)
        except (_Yield, FenceError, JobStateError, OperationNotFoundError):
            raise
        except Exception as exc:  # noqa: BLE001 - provisioning failures are terminal, never logged with text
            logger.warning("Import job %s failed at %s: %s", claim.operation_id, claim.step, type(exc).__name__)
            self._fail(claim, FAILURE_PROVISIONING, "The knowledgebase could not be provisioned.")

    def _steps(self, claim: JobClaim, plan: dict[str, Any], fd: int) -> None:
        registry, ops = self._registry, self._ops
        try:
            ops.activate_schema(claim)
        except SchemaUnavailable:
            raise _StepFailure(
                FAILURE_SCHEMA_UNAVAILABLE, "The pinned schema revision is no longer available on this server."
            ) from None
        data = plan["mode"] == plan_format.MODE_SCHEMA_AND_DATA

        if _index(claim.step) < _index(STEP_RESOURCES_CLAIMED):
            with self._phase():
                claimed = self._claim_resources(claim, data)
            if claimed is None:
                return
            claim = claimed
        else:
            with self._phase():
                registry.attest_exclusive(claim)

        if _index(claim.step) < _index(STEP_SCHEMA_APPLIED):
            with self._phase():
                registry.require_owner(claim, exclusive=True)
                ops.provision(claim, fd)
                claim = registry.record_progress(
                    claim, step=STEP_SCHEMA_APPLIED, schema_artifact_ref=ops.artifact_ref(claim)
                )

        if _index(claim.step) < _index(STEP_STREAM_INITIALIZED):
            with self._phase(), ops.graph(claim) as graph:
                registry.require_owner(claim, exclusive=True)
                graph.ensure_stream()
                claim = registry.record_progress(claim, step=STEP_STREAM_INITIALIZED)

        if _index(claim.step) < _index(STEP_INITIALIZED):
            with self._phase(), ops.graph(claim) as graph:
                registry.require_owner(claim, exclusive=True)
                self._initialize_data(claim, plan, graph, data)
                claim = registry.record_progress(claim, step=STEP_INITIALIZED)

        with self._phase():
            registry.require_owner(claim, exclusive=True)
            try:
                registry.mark_ready(claim)
            except JobStateError:
                raise _StepFailure(
                    FAILURE_REGISTRY_CONFLICT, "The reserved knowledgebase identity could not be published."
                ) from None

    def _claim_resources(self, claim: JobClaim, data: bool) -> JobClaim | None:
        """First attempt: only both-names-absent may claim; otherwise block and touch nothing."""

        registry, ops = self._registry, self._ops
        registry.require_owner(claim)
        names = (claim.graph_database, claim.journal_database)
        if claim.journal_database != journal_database_name(claim.graph_database) or any(
            ops.database_exists(name) for name in names
        ):
            registry.block_unowned_resources(
                claim, "A database with a reserved name already exists, so this job cannot own it."
            )
            logger.warning("Import job %s blocked: reserved database names are not free", claim.operation_id)
            return None
        registry.attest_exclusive(claim)
        registry.require_owner(claim, exclusive=True)
        # Set once: a resumed worker reuses the recorded batch ID, so IDs never change.
        return registry.record_progress(
            claim, step=STEP_RESOURCES_CLAIMED, initial_batch_id=str(uuid7()) if data else None
        )

    def _initialize_data(self, claim: JobClaim, plan: dict[str, Any], graph: GraphPort, data: bool) -> None:
        """Commit the first batch once; on retry only verify it, never replay to a new checkpoint."""

        checkpoint = graph.get_checkpoint()
        sequence, applied = checkpoint["applied_sequence"], checkpoint["applied_batch_id"]
        if not data:
            if sequence != 0 or applied is not None:
                raise _StepFailure(FAILURE_STREAM_CONFLICT, "The new knowledgebase stream was already written.")
            return
        batch_id = claim.initial_batch_id
        if not batch_id:
            raise _StepFailure(FAILURE_STREAM_CONFLICT, "The initial batch was not planned.")
        fresh = sequence == 0 and applied is None
        committed = sequence == 1 and applied == batch_id
        if not (fresh or committed):
            raise _StepFailure(FAILURE_STREAM_CONFLICT, "The new knowledgebase stream does not match its initial batch.")
        batch = build_initial_batch(plan, kb_id=claim.kb_id, batch_id=batch_id, data_epoch=checkpoint["data_epoch"])
        # For a committed batch the delta applicator only compares batch ID,
        # epoch and sequence and writes nothing, which verifies the epoch too.
        self._registry.require_owner(claim, exclusive=True)
        result = graph.apply_delta(batch)
        after = result["checkpoint"]
        if after["applied_sequence"] != 1 or after["applied_batch_id"] != batch_id or after["data_epoch"] != batch["data_epoch"]:
            raise _StepFailure(FAILURE_STREAM_CONFLICT, "The initial batch did not land at the expected checkpoint.")

    # ── Failure and cleanup ──────────────────────────────────────

    def _fail(self, claim: JobClaim, code: str, message: str) -> None:
        job = self._registry.fail(claim, code, message)
        if job.cleanup_state == CLEANUP_PENDING:
            self._cleanup(claim, job.step)

    def _cleanup(self, claim: JobClaim, step: str) -> None:
        """Drop only this job's own database pair, once exclusivity and identity are certain."""

        registry, ops = self._registry, self._ops
        with self._phase():
            registry.attest_exclusive(claim)
            registry.require_owner(claim, exclusive=True)
            expected = ops.database_name(claim.slug)
            if (
                claim.graph_database != expected
                or claim.journal_database != journal_database_name(expected)
                or _index(step) < _index(STEP_RESOURCES_CLAIMED)
            ):
                registry.block_cleanup(claim, "The job's databases cannot be confirmed as its own; an operator must clean up.")
                return
            for attempt in range(DROP_ATTEMPTS):
                registry.require_owner(claim, exclusive=True)
                try:
                    ops.drop_database(claim.graph_database)
                    break
                except Exception as exc:  # noqa: BLE001 - retried a bounded number of times
                    logger.warning("Import job %s cleanup attempt failed: %s", claim.operation_id, type(exc).__name__)
                    if attempt + 1 == DROP_ATTEMPTS or self._stop.wait(self._drop_backoff):
                        # Stay pending: the next claim after the lease retries.
                        return
            registry.require_owner(claim, exclusive=True)
            if any(ops.database_exists(name) for name in (claim.graph_database, claim.journal_database)):
                registry.block_cleanup(claim, "The job's databases remain after cleanup; an operator must check them.")
            else:
                registry.finish_cleanup(claim)
