"""Durable registry contracts for ``.kb.yaml`` previews and creation jobs.

These run against a real, disposable registry database: the contracts are
about TypeDB transactions (atomic readiness, unique reservations), so a fake
would prove nothing.
"""

from __future__ import annotations

import threading
import uuid
from collections.abc import Iterator

import pytest

from app.services import kb_import_registry as module
from app.services.kb_import_registry import (
    CLEANUP_BLOCKED,
    CLEANUP_COMPLETE,
    CLEANUP_PENDING,
    ExclusivityError,
    FenceError,
    JobStateError,
    KbImportRegistry,
    OperationNotFoundError,
    PreviewExpiredError,
    PreviewNotFoundError,
    STEP_INITIALIZED,
    STEP_RESOURCES_CLAIMED,
)
from app.services.knowledgebase import KnowledgebaseError, KnowledgebaseService
from app.services.typedb import typedb_service
from app.typebridge.generated import registry_models as R

ADMIN = "admin-1"
NOW = 1_000_000


@pytest.fixture
def stores() -> Iterator[tuple[KbImportRegistry, KnowledgebaseService]]:
    database_name = f"test_kb_import_{uuid.uuid4().hex}"
    knowledgebases = KnowledgebaseService()
    knowledgebases._db_name = lambda: database_name  # type: ignore[method-assign]
    try:
        knowledgebases.ensure_registry()
        yield KbImportRegistry(knowledgebases), knowledgebases
    finally:
        typedb_service.drop_database(database_name)


def _confirm(
    registry: KbImportRegistry,
    *,
    name: str = "Field research",
    plan: str = "{}",
    now: int = NOW,
    schema_name: str = "music",
    **options,
):
    preview = registry.create_preview(
        ADMIN, name, "schema_and_data", schema_name, plan, schema_revision="sha256:abc", now=now, **options
    )
    return registry.confirm_create(preview.preview_id, ADMIN, now=now)


def _initialized(registry: KbImportRegistry, claim, *, now: int = NOW):
    claim = registry.record_progress(claim, step=STEP_INITIALIZED, now=now)
    registry.attest_exclusive(claim, now=now)
    return claim


def _slug_candidate(knowledgebases: KnowledgebaseService, base: str) -> str:
    with knowledgebases._open() as db:
        return KnowledgebaseService._unique_slug(db, base)


def _count(knowledgebases: KnowledgebaseService, model) -> int:
    with knowledgebases._open() as db:
        return model.manager(db).count()


# ── Previews ─────────────────────────────────────────────────────


@pytest.mark.integration
def test_create_preview_is_private_and_expires(stores) -> None:
    registry, _ = stores
    preview = registry.create_preview(ADMIN, "Field research", "schema_only", "music", "{}", now=NOW)

    assert registry.get_create_preview(preview.preview_id, ADMIN, now=NOW).name == "Field research"
    with pytest.raises(PreviewNotFoundError):
        registry.get_create_preview(preview.preview_id, "someone-else", now=NOW)
    with pytest.raises(PreviewNotFoundError):
        registry.confirm_create(preview.preview_id, "someone-else", now=NOW)
    with pytest.raises(PreviewExpiredError):
        registry.get_create_preview(preview.preview_id, ADMIN, now=NOW + module.PREVIEW_TTL_SECONDS)
    with pytest.raises(PreviewNotFoundError):
        registry.get_create_preview(preview.preview_id, ADMIN, now=NOW)


@pytest.mark.integration
def test_expired_preview_cannot_start_a_job_and_its_plan_is_purged(stores) -> None:
    registry, knowledgebases = stores
    preview = registry.create_preview(ADMIN, "Field research", "schema_and_data", "music", "x" * 10, now=NOW)

    with pytest.raises(PreviewExpiredError):
        registry.confirm_create(preview.preview_id, ADMIN, now=NOW + module.PREVIEW_TTL_SECONDS)

    assert _count(knowledgebases, R.KbImportJob) == 0
    assert _count(knowledgebases, R.KbImportPlanChunk) == 0
    assert registry.claim(now=NOW + module.PREVIEW_TTL_SECONDS) is None


@pytest.mark.integration
def test_canvas_preview_is_scoped_and_retains_no_payload(stores) -> None:
    registry, knowledgebases = stores
    preview = registry.create_canvas_preview(ADMIN, "kb-1", "team-1", "sha256:abc", "digest-1", now=NOW)

    found = registry.get_canvas_preview(preview.preview_id, ADMIN, "kb-1", now=NOW)
    assert (found.team_id, found.schema_revision, found.contract_digest) == ("team-1", "sha256:abc", "digest-1")
    with pytest.raises(PreviewNotFoundError):
        registry.get_canvas_preview(preview.preview_id, "someone-else", "kb-1", now=NOW)
    with pytest.raises(PreviewNotFoundError):
        registry.get_canvas_preview(preview.preview_id, ADMIN, "kb-2", now=NOW)
    # A canvas preview is not a creation preview, and holds no graph data.
    with pytest.raises(PreviewNotFoundError):
        registry.confirm_create(preview.preview_id, ADMIN, now=NOW)
    with pytest.raises(PreviewNotFoundError):
        registry.get_create_preview(preview.preview_id, ADMIN, now=NOW)
    assert _count(knowledgebases, R.KbImportPlanChunk) == 0
    with knowledgebases._open() as db:
        row = R.KbImportPreview.manager(db).all()[0]
        assert row.name is None and row.import_mode is None and row.field_name is None

    with pytest.raises(PreviewExpiredError):
        registry.get_canvas_preview(preview.preview_id, ADMIN, "kb-1", now=NOW + module.PREVIEW_TTL_SECONDS)


@pytest.mark.integration
def test_subset_values_need_a_subset_field(stores) -> None:
    registry, _ = stores
    with pytest.raises(module.KbImportError):
        registry.create_preview(ADMIN, "Field research", "schema_only", "music", "{}", subset_values=[], now=NOW)


# ── Confirmation ─────────────────────────────────────────────────


@pytest.mark.integration
def test_confirmation_is_idempotent_and_the_pending_job_is_invisible(stores) -> None:
    registry, knowledgebases = stores
    preview = registry.create_preview(ADMIN, "Field research", "schema_and_data", "music", "{}", now=NOW)

    first = registry.confirm_create(preview.preview_id, ADMIN, now=NOW)
    repeated = registry.confirm_create(preview.preview_id, ADMIN, now=NOW + module.PREVIEW_TTL_SECONDS * 2)

    assert repeated == first
    assert first.status == "queued" and first.knowledgebase is None
    assert _count(knowledgebases, R.KbImportJob) == 1
    assert knowledgebases.list_kbs() == []
    assert knowledgebases.get_kb_by_slug("field-research") is None
    assert registry.get_status(first.operation_id, ADMIN) == first
    with pytest.raises(OperationNotFoundError):
        registry.get_status(first.operation_id, "someone-else")
    with pytest.raises(PreviewNotFoundError):
        registry.confirm_create(preview.preview_id, "someone-else", now=NOW)
    # The preview was consumed: it cannot be changed or confirmed as another job.
    with pytest.raises(PreviewNotFoundError):
        registry.get_create_preview(preview.preview_id, ADMIN, now=NOW)


@pytest.mark.integration
def test_every_job_reserves_its_own_slug_and_server_id(stores) -> None:
    registry, knowledgebases = stores
    _confirm(registry, name="Field research")
    _confirm(registry, name="Field research")

    first = registry.claim(now=NOW)
    second = registry.claim(now=NOW)

    assert {first.slug, second.slug} == {"field-research", "field-research-2"}
    assert first.kb_id != second.kb_id
    assert first.graph_database != second.graph_database
    assert first.journal_database == f"{first.graph_database}__tbv2_journal"
    # Ordinary creation honours the reservation through the same allocator.
    assert _slug_candidate(knowledgebases, "field-research") == "field-research-3"


@pytest.mark.integration
def test_plan_survives_the_attribute_size_limit(stores) -> None:
    registry, _ = stores
    plan = "é" * (module.PLAN_CHUNK_CHARS * 5 + 7)  # 1.25 MiB of UTF-8
    _confirm(registry, plan=plan)

    claim = registry.claim(now=NOW)

    assert registry.load_plan(claim, now=NOW) == plan


# ── Claims and fencing ───────────────────────────────────────────


@pytest.mark.integration
def test_claim_lease_and_takeover_fence_the_old_owner(stores) -> None:
    registry, _ = stores
    status = _confirm(registry)

    first = registry.claim(lease_seconds=60, now=NOW)
    assert first.fence == 1 and not first.resumed
    assert registry.get_status(status.operation_id, ADMIN).status == "provisioning"
    assert registry.claim(lease_seconds=60, now=NOW + 59) is None
    registry.attest_exclusive(first, now=NOW + 1)

    second = registry.claim(lease_seconds=60, now=NOW + 60)
    assert second.fence == 2 and second.resumed and second.owner_token != first.owner_token

    for stale_call in (
        lambda: registry.renew(first, now=NOW + 61),
        lambda: registry.record_progress(first, step=STEP_INITIALIZED, now=NOW + 61),
        lambda: registry.attest_exclusive(first, now=NOW + 61),
        lambda: registry.fail(first, "late", "late failure", now=NOW + 61),
        lambda: registry.require_owner(first, now=NOW + 61),
    ):
        with pytest.raises(FenceError):
            stale_call()
    # Exclusivity attested by the old owner does not carry over to the new one.
    registry.record_progress(second, step=STEP_INITIALIZED, now=NOW + 61)
    with pytest.raises(ExclusivityError):
        registry.mark_ready(second, now=NOW + 61)


@pytest.mark.integration
def test_expired_lease_rejects_its_own_owner_and_renewal_extends_it(stores) -> None:
    registry, _ = stores
    _confirm(registry)
    claim = registry.claim(lease_seconds=10, now=NOW)

    renewed = registry.renew(claim, lease_seconds=10, now=NOW + 9)
    registry.require_owner(renewed, now=NOW + 15)
    with pytest.raises(FenceError):
        registry.require_owner(renewed, min_remaining=5, now=NOW + 15)
    with pytest.raises(FenceError):
        registry.renew(renewed, now=NOW + 19)


@pytest.mark.integration
def test_progress_is_monotonic_and_planned_references_are_set_once(stores) -> None:
    registry, _ = stores
    _confirm(registry)
    claim = registry.claim(now=NOW)

    claim = registry.record_progress(claim, step=STEP_RESOURCES_CLAIMED, initial_batch_id="batch-1", now=NOW)
    again = registry.record_progress(claim, initial_batch_id="batch-2", schema_artifact_ref="artifact-1", now=NOW)
    assert (again.initial_batch_id, again.schema_artifact_ref) == ("batch-1", "artifact-1")
    with pytest.raises(JobStateError):
        registry.record_progress(claim, step=module.STEP_ALLOCATED, now=NOW)

    resumed = registry.claim(now=NOW + module.DEFAULT_LEASE_SECONDS)
    assert (resumed.step, resumed.initial_batch_id) == (STEP_RESOURCES_CLAIMED, "batch-1")


# ── Readiness ────────────────────────────────────────────────────


@pytest.mark.integration
def test_ready_publishes_knowledgebase_vocabulary_and_job_together(stores) -> None:
    registry, knowledgebases = stores
    status = _confirm(
        registry,
        schema_template='{"name":"x"}',
        subset_field="domain",
        subset_values=["Beta", "alpha", "ALPHA", " "],
    )
    claim = registry.claim(now=NOW)
    claim = _initialized(registry, claim)
    assert knowledgebases.get_kb(claim.kb_id) is None

    record = registry.mark_ready(claim, now=NOW)

    assert knowledgebases.get_kb(claim.kb_id) == record
    assert (record.slug, record.name, record.is_published) == ("field-research", "Field research", False)
    assert (record.schema_revision, record.schema_template, record.subset_initialized) == (
        "sha256:abc",
        '{"name":"x"}',
        True,
    )
    with knowledgebases._open() as db:
        labels = {value.subset_label.value for value in R.GraphSubsetValue.manager(db).all()}
        job = R.KbImportJob.manager(db).all()[0]
    assert labels == {"Beta", "alpha"}
    assert job.slug is None and job.owner_token is None and job.lease_expires_at_epoch is None
    assert _count(knowledgebases, R.KbImportPlanChunk) == 0
    ready = registry.get_status(status.operation_id, ADMIN)
    assert ready.status == "ready" and ready.knowledgebase == record
    assert registry.confirm_create(claim.preview_id, ADMIN, now=NOW) == ready
    assert registry.claim(now=NOW + module.DEFAULT_LEASE_SECONDS * 2) is None


@pytest.mark.integration
def test_an_empty_vocabulary_is_initialized_and_an_absent_one_is_not(stores) -> None:
    registry, _ = stores
    _confirm(registry, name="Explicitly empty", subset_field="domain", subset_values=[])
    _confirm(registry, name="No override")
    claims = {claim.name: claim for claim in (registry.claim(now=NOW), registry.claim(now=NOW))}
    empty, absent = claims["Explicitly empty"], claims["No override"]

    assert registry.mark_ready(_initialized(registry, empty), now=NOW).subset_initialized is True
    assert registry.mark_ready(_initialized(registry, absent), now=NOW).subset_initialized is False


@pytest.mark.integration
def test_crash_before_readiness_leaves_no_knowledgebase(stores) -> None:
    registry, knowledgebases = stores
    _confirm(registry)
    claim = registry.claim(now=NOW)
    claim = registry.record_progress(claim, step=module.STEP_STREAM_INITIALIZED, now=NOW)
    registry.attest_exclusive(claim, now=NOW)

    with pytest.raises(JobStateError):
        registry.mark_ready(claim, now=NOW)

    assert knowledgebases.list_kbs() == []
    assert registry.claim(now=NOW + module.DEFAULT_LEASE_SECONDS).fence == 2


@pytest.mark.integration
def test_an_old_owner_cannot_publish_after_takeover(stores) -> None:
    registry, knowledgebases = stores
    _confirm(registry)
    old = _initialized(registry, registry.claim(lease_seconds=60, now=NOW))
    new = registry.claim(lease_seconds=60, now=NOW + 60)

    with pytest.raises(FenceError):
        registry.mark_ready(old, now=NOW + 60)

    assert knowledgebases.list_kbs() == []
    registry.attest_exclusive(new, now=NOW + 60)
    assert registry.mark_ready(new, now=NOW + 60).slug == "field-research"


# ── Failure and cleanup ──────────────────────────────────────────


@pytest.mark.integration
def test_failure_before_any_resource_releases_the_slug_and_plan(stores) -> None:
    registry, knowledgebases = stores
    status = _confirm(registry, plan="payload")
    claim = registry.claim(now=NOW)

    failed = registry.fail(claim, "invalid_plan", "x" * 2000, now=NOW)

    assert failed.cleanup_state == CLEANUP_COMPLETE and failed.slug is None
    assert len(failed.failure_message) == module.MAX_FAILURE_MESSAGE_CHARS
    assert _count(knowledgebases, R.KbImportPlanChunk) == 0
    assert _slug_candidate(knowledgebases, "field-research") == "field-research"
    outcome = registry.get_status(status.operation_id, ADMIN)
    assert (outcome.status, outcome.failure_code, outcome.knowledgebase) == ("failed", "invalid_plan", None)
    assert registry.claim(now=NOW + module.DEFAULT_LEASE_SECONDS * 2) is None


@pytest.mark.integration
def test_failed_cleanup_stays_visible_and_keeps_the_slug_until_it_succeeds(stores) -> None:
    registry, knowledgebases = stores
    _confirm(registry)
    claim = registry.record_progress(registry.claim(now=NOW), step=STEP_RESOURCES_CLAIMED, now=NOW)

    failed = registry.fail(claim, "provisioning_failed", "boom", now=NOW)

    assert failed.cleanup_state == CLEANUP_PENDING and failed.slug == "field-research"
    assert [job.operation_id for job in registry.cleanup_attention()] == [failed.operation_id]
    assert _slug_candidate(knowledgebases, "field-research") == "field-research-2"
    with pytest.raises(ExclusivityError):
        registry.finish_cleanup(claim, now=NOW)

    registry.attest_exclusive(claim, now=NOW)
    done = registry.finish_cleanup(claim, now=NOW)

    assert done.cleanup_state == CLEANUP_COMPLETE and done.slug is None
    assert registry.cleanup_attention() == []
    assert _slug_candidate(knowledgebases, "field-research") == "field-research"


@pytest.mark.integration
def test_cleanup_resumes_under_a_new_fence_and_the_old_owner_cannot_destroy(stores) -> None:
    registry, _ = stores
    _confirm(registry)
    old = registry.record_progress(registry.claim(lease_seconds=60, now=NOW), step=STEP_RESOURCES_CLAIMED, now=NOW)
    registry.fail(old, "provisioning_failed", "boom", now=NOW)
    registry.attest_exclusive(old, now=NOW)

    assert registry.claim(lease_seconds=60, now=NOW + 59) is None
    new = registry.claim(lease_seconds=60, now=NOW + 60)
    assert new.status == "failed" and new.fence == 2

    with pytest.raises(FenceError):
        registry.finish_cleanup(old, now=NOW + 60)
    with pytest.raises(ExclusivityError):
        registry.finish_cleanup(new, now=NOW + 60)


@pytest.mark.integration
def test_unprovable_exclusivity_blocks_cleanup_fail_closed(stores) -> None:
    registry, knowledgebases = stores
    _confirm(registry)
    claim = registry.record_progress(registry.claim(now=NOW), step=STEP_RESOURCES_CLAIMED, now=NOW)
    registry.fail(claim, "provisioning_failed", "boom", now=NOW)

    blocked = registry.block_cleanup(claim, "database exists with unknown owner", now=NOW)

    assert blocked.cleanup_state == CLEANUP_BLOCKED
    assert [job.cleanup_state for job in registry.cleanup_attention()] == [CLEANUP_BLOCKED]
    assert registry.claim(now=NOW + module.DEFAULT_LEASE_SECONDS * 2) is None
    assert _slug_candidate(knowledgebases, "field-research") == "field-research-2"

    registry.retry_blocked_cleanup(blocked.operation_id)
    retry = registry.claim(now=NOW + module.DEFAULT_LEASE_SECONDS * 2)
    assert retry.status == "failed" and retry.fence == 2

    registry.block_cleanup(retry, "still unknown", now=NOW + module.DEFAULT_LEASE_SECONDS * 2)
    registry.resolve_blocked_cleanup(blocked.operation_id, now=NOW)
    assert registry.cleanup_attention() == []
    assert _slug_candidate(knowledgebases, "field-research") == "field-research"


@pytest.mark.integration
def test_preexisting_resources_block_a_job_that_never_owned_them(stores) -> None:
    registry, knowledgebases = stores
    status = _confirm(registry, plan="payload")
    claim = registry.claim(lease_seconds=60, now=NOW)

    blocked = registry.block_unowned_resources(claim, "graph database already exists", now=NOW)

    assert (blocked.status, blocked.cleanup_state) == ("failed", CLEANUP_BLOCKED)
    assert blocked.failure_code == module.FAILURE_UNOWNED_RESOURCES
    assert blocked.slug == "field-research" and blocked.step == module.STEP_ALLOCATED
    assert _count(knowledgebases, R.KbImportPlanChunk) == 0
    outcome = registry.get_status(status.operation_id, ADMIN)
    assert (outcome.status, outcome.cleanup_state) == ("failed", CLEANUP_BLOCKED)
    assert [job.operation_id for job in registry.cleanup_attention()] == [status.operation_id]
    # No automatic cleanup, no fresh claim, and retry is refused: it owns nothing to destroy.
    assert registry.claim(now=NOW + module.DEFAULT_LEASE_SECONDS * 2) is None
    with pytest.raises(JobStateError):
        registry.retry_blocked_cleanup(status.operation_id)
    with pytest.raises(FenceError):
        registry.finish_cleanup(claim, now=NOW)
    assert _slug_candidate(knowledgebases, "field-research") == "field-research-2"

    registry.resolve_blocked_cleanup(status.operation_id, now=NOW)

    assert registry.cleanup_attention() == []
    assert _slug_candidate(knowledgebases, "field-research") == "field-research"


@pytest.mark.integration
def test_unowned_block_needs_the_current_owner_at_the_allocated_step(stores) -> None:
    registry, _ = stores
    _confirm(registry)
    old = registry.claim(lease_seconds=60, now=NOW)
    new = registry.claim(lease_seconds=60, now=NOW + 60)

    with pytest.raises(FenceError):
        registry.block_unowned_resources(old, "late", now=NOW + 61)

    new = registry.record_progress(new, step=STEP_RESOURCES_CLAIMED, now=NOW + 61)
    with pytest.raises(JobStateError):
        registry.block_unowned_resources(new, "too late", now=NOW + 61)
    registry.require_owner(new, now=NOW + 61)


# ── Retention ────────────────────────────────────────────────────


@pytest.mark.integration
def test_outcomes_are_retained_then_purged_and_a_purged_id_cannot_restart(stores) -> None:
    registry, _ = stores
    status = _confirm(registry)
    claim = registry.claim(now=NOW)
    registry.fail(claim, "invalid_plan", "bad", now=NOW)
    preview_id = claim.preview_id

    registry.purge_expired(now=NOW + module.FINISHED_RETENTION_SECONDS - 1)
    assert registry.get_status(status.operation_id, ADMIN).status == "failed"
    assert registry.confirm_create(preview_id, ADMIN, now=NOW).operation_id == status.operation_id

    registry.purge_expired(now=NOW + module.FINISHED_RETENTION_SECONDS)
    with pytest.raises(OperationNotFoundError):
        registry.get_status(status.operation_id, ADMIN)
    with pytest.raises(PreviewNotFoundError):
        registry.confirm_create(preview_id, ADMIN, now=NOW + module.FINISHED_RETENTION_SECONDS)


# ── Cross-worker atomicity ───────────────────────────────────────


def _workers(knowledgebases: KnowledgebaseService, count: int) -> list[tuple[KbImportRegistry, KnowledgebaseService]]:
    """Independent service objects on one registry: no shared in-process lock."""

    workers = []
    for _ in range(count):
        service = KnowledgebaseService()
        service._db_name = knowledgebases._db_name  # type: ignore[method-assign]
        service._registry_ready = True
        workers.append((KbImportRegistry(service), service))
    return workers


def _race(calls) -> list:
    barrier = threading.Barrier(len(calls))
    results: list = [None] * len(calls)

    def run(index: int, call) -> None:
        barrier.wait()
        try:
            results[index] = call()
        except BaseException as exc:  # noqa: BLE001 - the test inspects every outcome
            results[index] = exc

    threads = [threading.Thread(target=run, args=(index, call)) for index, call in enumerate(calls)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    return results


@pytest.mark.integration
def test_concurrent_workers_cannot_both_claim_one_job(stores) -> None:
    registry, knowledgebases = stores
    _confirm(registry)
    workers = _workers(knowledgebases, 6)

    results = _race([lambda worker=worker: worker[0].claim(now=NOW) for worker in workers])

    errors = [result for result in results if isinstance(result, BaseException)]
    claims = [result for result in results if result is not None and not isinstance(result, BaseException)]
    assert errors == []
    assert len(claims) == 1 and claims[0].fence == 1
    assert registry.get_status(claims[0].operation_id, ADMIN).status == "provisioning"


@pytest.mark.integration
def test_ordinary_creation_and_import_confirmation_never_share_a_slug(stores) -> None:
    registry, knowledgebases = stores
    workers = _workers(knowledgebases, 6)
    previews = [
        worker[0].create_preview(ADMIN, "Field research", "schema_only", "music", "{}", now=NOW)
        for worker in workers[:3]
    ]
    calls = [
        lambda worker=worker, preview=preview: worker[0].confirm_create(preview.preview_id, ADMIN, now=NOW)
        for worker, preview in zip(workers[:3], previews)
    ] + [
        lambda worker=worker: worker[1].insert_registry_row("Field research", "music")
        for worker in workers[3:]
    ]

    results = _race(calls)

    assert [result for result in results if isinstance(result, BaseException)] == []
    with knowledgebases._open() as db:
        reserved = [job.slug.value for job in R.KbImportJob.manager(db).all() if job.slug is not None]
        created = [kb.slug.value for kb in R.Knowledgebase.manager(db).all()]
    assert len(reserved + created) == 6
    assert len(set(reserved + created)) == 6


@pytest.mark.integration
def test_ordinary_creation_refuses_custom_schema_names(stores) -> None:
    _, knowledgebases = stores
    for schema_name in ("custom_" + "0" * 32, "music_custom"):
        with pytest.raises(KnowledgebaseError):
            knowledgebases.create_kb("Field research", schema_name)
    assert knowledgebases.list_kbs() == []
    with knowledgebases._open() as db:
        assert R.KbImportJob.manager(db).count() == 0


@pytest.mark.integration
def test_custom_template_loads_only_after_readiness(stores) -> None:
    registry, knowledgebases = stores
    name = "custom_" + "a" * 32
    _confirm(registry, schema_name=name, schema_template='{"name":"x"}')
    claim = registry.claim(now=NOW)

    assert knowledgebases.load_custom_template(name) is None
    claim = _initialized(registry, claim)
    assert knowledgebases.load_custom_template(name) is None

    registry.mark_ready(claim, now=NOW)

    assert knowledgebases.load_custom_template(name) == ('{"name":"x"}', "sha256:abc")
    assert knowledgebases.load_custom_template("custom_" + "b" * 32) is None
    assert knowledgebases.load_custom_template("music") is None
