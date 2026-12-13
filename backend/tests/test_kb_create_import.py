"""Creating a knowledgebase from ``.kb.yaml``: preview, confirmation and the creation worker.

Preview tests decode real files against the real built-in schemas. Worker tests
run the real worker against a faithful in-memory registry (leases, fences,
set-once references, hidden jobs) and fake external effects, so crash and
restart are simulated by letting a ``BaseException`` escape one worker and
starting another. The ``integration`` test repeats the restart scenario against
the real registry.
"""

from __future__ import annotations

import json
import subprocess
import sys
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from app.models.schemas import GRAPH_SCHEMAS
from app.portable.codec import encode
from app.portable.errors import TransferError
from app.services import kb_create_import as module
from app.services import kb_create_worker as worker_module
from app.services.kb_create_worker import (
    ImportCreationWorker,
    ImportOps,
    SchemaUnavailable,
    build_initial_batch,
    derive_record_uuid,
    release_lock,
    try_acquire_lock,
)
from app.services.kb_custom_schema import CustomSchemaUnavailableError
from app.services.kb_import_registry import (
    CLEANUP_BLOCKED,
    CLEANUP_COMPLETE,
    CLEANUP_PENDING,
    STATUS_FAILED,
    STATUS_PROVISIONING,
    STATUS_QUEUED,
    STATUS_READY,
    STEP_ALLOCATED,
    STEPS,
    CreatePreview,
    FenceError,
    ImportJob,
    ImportJobStatus,
    JobClaim,
    JobStateError,
    PreviewNotFoundError,
)
from app.services.kb_schema_catalogue import builtin_revision, builtin_source, catalogue
from app.utils.identifiers import uuid7

ADMIN = "admin-1"
MUSIC = GRAPH_SCHEMAS["music"]
DEMAND = GRAPH_SCHEMAS["demand"]


# ── Files ────────────────────────────────────────────────────────


def _file(schema=MUSIC, *, graph: dict[str, Any] | None = None, subset_values: list[str] | None = None, **section: Any) -> bytes:
    body: dict[str, Any] = {"format": "kennisbaas.kb", "version": 1}
    body["schema"] = {"source": builtin_source(schema), "catalogue": catalogue(schema), **section}
    if subset_values is not None:
        body["schema"]["subset_values"] = subset_values
    if graph is not None:
        body["graph"] = graph
    return encode(body, topology=False)


def _concept(identity: str, label: str, type_name: str = "musician", **extra: Any) -> dict[str, Any]:
    return {"id": identity, "type": type_name, "label": label, "position": {"x": 1, "y": 2}, **extra}


def _graph(*concepts: dict[str, Any], arrows: list[dict[str, Any]] | None = None, scope: str = "fragment") -> dict[str, Any]:
    return {"scope": scope, "concepts": list(concepts), "arrows": arrows or []}


# ── In-memory registry, faithful to the fencing rules ────────────


class FakeRegistry:
    """The registry contract the worker relies on, with a controllable clock."""

    def __init__(self) -> None:
        self.now = 10_000
        self.previews: dict[str, CreatePreview] = {}
        self.plans: dict[str, str] = {}
        self.jobs: dict[str, dict[str, Any]] = {}
        self.ready: list[str] = []
        self.visible: set[str] = set()
        self.purges = 0
        self.purge_error: Exception | None = None
        self.on_purge = lambda: None
        self._sequence = 0

    def _next(self) -> int:
        # Previews are consumed on confirmation, so only a counter keeps identities unique and stable.
        self._sequence += 1
        return self._sequence

    def purge_expired(self, *, now=None) -> None:
        self.purges += 1
        self.on_purge()
        if self.purge_error is not None:
            raise self.purge_error

    # previews and confirmation
    def create_preview(self, user_id, name, mode, schema_name, plan_json, *, schema_revision=None, schema_template=None,
                       subset_field=None, subset_values=None, now=None) -> CreatePreview:
        preview = CreatePreview(
            preview_id=f"preview-{self._next()}", user_id=user_id, name=name, mode=mode, schema_name=schema_name,
            schema_revision=schema_revision, schema_template=schema_template, subset_field=subset_field,
            subset_values=None if subset_values is None else tuple(subset_values), created_at=self.now, expires_at=self.now + 1800,
        )
        self.previews[preview.preview_id] = preview
        self.plans[preview.preview_id] = plan_json
        return preview

    def get_create_preview(self, preview_id, user_id, *, now=None) -> CreatePreview:
        preview = self.previews.get(preview_id)
        if preview is None or preview.user_id != user_id:
            raise PreviewNotFoundError("Import preview was not found.")
        return preview

    def confirm_create(self, preview_id, user_id, *, now=None) -> ImportJobStatus:
        for job in self.jobs.values():
            if job["preview_id"] == preview_id:
                if job["user_id"] != user_id:
                    raise PreviewNotFoundError("Import preview was not found.")
                return self._status(job)
        preview = self.get_create_preview(preview_id, user_id)
        slug = preview.name.lower().replace(" ", "-")
        job = {
            "operation_id": f"op-{self._next()}", "preview_id": preview_id, "user_id": user_id, "name": preview.name,
            "kb_id": f"kb-{uuid.uuid4().hex[:8]}", "slug": slug, "status": STATUS_QUEUED, "cleanup": "none",
            "step": STEP_ALLOCATED, "graph_database": f"{slug}_kb", "journal_database": f"{slug}_kb__tbv2_journal",
            "schema_artifact_ref": None, "initial_batch_id": None, "failure_code": None, "failure_message": None,
            "fence": 0, "exclusive": 0, "token": None, "lease": None, "created": self.now, "mode": preview.mode,
            "schema_name": preview.schema_name, "schema_revision": preview.schema_revision,
            "schema_template": preview.schema_template, "subset_field": preview.subset_field,
            "subset_values": preview.subset_values,
        }
        self.jobs[job["operation_id"]] = job
        del self.previews[preview_id]
        return self._status(job)

    def _status(self, job) -> ImportJobStatus:
        record = SimpleNamespace(kb_id=job["kb_id"]) if job["status"] == STATUS_READY else None
        return ImportJobStatus(job["operation_id"], job["status"], job["cleanup"], job["failure_code"], job["failure_message"], record)

    # claims
    def _claim_of(self, job, *, resumed: bool) -> JobClaim:
        return JobClaim(
            operation_id=job["operation_id"], owner_token=job["token"], fence=job["fence"], lease_expires_at=job["lease"],
            resumed=resumed, status=job["status"], cleanup_state=job["cleanup"], step=job["step"], user_id=job["user_id"],
            name=job["name"], kb_id=job["kb_id"], slug=job["slug"], import_mode=job["mode"], schema_name=job["schema_name"],
            schema_revision=job["schema_revision"], schema_template=job["schema_template"], subset_field=job["subset_field"],
            subset_values=job["subset_values"], graph_database=job["graph_database"], journal_database=job["journal_database"],
            schema_artifact_ref=job["schema_artifact_ref"], initial_batch_id=job["initial_batch_id"], preview_id=job["preview_id"],
        )

    def claim(self, *, lease_seconds=300, now=None) -> JobClaim | None:
        def runnable(job) -> bool:
            live = job["lease"] is not None and job["lease"] > self.now
            if job["status"] == STATUS_QUEUED:
                return True
            if live or job["status"] == STATUS_READY:
                return False
            return job["status"] == STATUS_PROVISIONING or (job["status"] == STATUS_FAILED and job["cleanup"] == CLEANUP_PENDING)

        candidates = sorted((job for job in self.jobs.values() if runnable(job)), key=lambda job: (job["created"], job["operation_id"]))
        if not candidates:
            return None
        job = candidates[0]
        resumed = job["fence"] > 0
        job["fence"] += 1
        job["token"] = uuid.uuid4().hex
        job["lease"] = self.now + lease_seconds
        if job["status"] == STATUS_QUEUED:
            job["status"] = STATUS_PROVISIONING
        return self._claim_of(job, resumed=resumed)

    def _owned(self, claim, *, statuses, exclusive=False) -> dict[str, Any]:
        job = self.jobs[claim.operation_id]
        if job["token"] != claim.owner_token or job["fence"] != claim.fence:
            raise FenceError("Another worker owns this import job.")
        if job["lease"] is None or job["lease"] <= self.now:
            raise FenceError("The import job lease expired.")
        if job["status"] not in statuses:
            raise JobStateError(f"Import job is {job['status']}.")
        if exclusive and job["exclusive"] != job["fence"]:
            raise FenceError("Exclusive ownership is not attested.")
        return job

    def require_owner(self, claim, *, exclusive=False, min_remaining=0, now=None) -> None:
        self._owned(claim, statuses=(STATUS_PROVISIONING, STATUS_FAILED), exclusive=exclusive)

    def renew(self, claim, *, lease_seconds=300, now=None) -> JobClaim:
        self._owned(claim, statuses=(STATUS_PROVISIONING, STATUS_FAILED))["lease"] = self.now + lease_seconds
        return claim

    def attest_exclusive(self, claim, *, now=None) -> None:
        job = self._owned(claim, statuses=(STATUS_PROVISIONING, STATUS_FAILED))
        job["exclusive"] = claim.fence

    def load_plan(self, claim, *, now=None) -> str:
        self._owned(claim, statuses=(STATUS_PROVISIONING,))
        return self.plans[self.jobs[claim.operation_id]["preview_id"]]

    def record_progress(self, claim, *, step=None, schema_artifact_ref=None, initial_batch_id=None, now=None) -> JobClaim:
        job = self._owned(claim, statuses=(STATUS_PROVISIONING,))
        if step is not None:
            if STEPS.index(step) < STEPS.index(job["step"]):
                raise JobStateError("Import step cannot move back.")
            job["step"] = step
        if schema_artifact_ref is not None and job["schema_artifact_ref"] is None:
            job["schema_artifact_ref"] = schema_artifact_ref
        if initial_batch_id is not None and job["initial_batch_id"] is None:
            job["initial_batch_id"] = initial_batch_id
        return self._claim_of(job, resumed=claim.resumed)

    def mark_ready(self, claim, *, now=None):
        job = self._owned(claim, statuses=(STATUS_PROVISIONING,), exclusive=True)
        if job["step"] != "initialized":
            raise JobStateError("Import job is not initialized.")
        job.update(status=STATUS_READY, cleanup="none", slug=None, token=None, lease=None)
        self.visible.add(job["kb_id"])
        self.ready.append(job["kb_id"])
        return SimpleNamespace(kb_id=job["kb_id"])

    def _record(self, job) -> ImportJob:
        return ImportJob(
            job["operation_id"], job["preview_id"], job["user_id"], job["name"], job["kb_id"], job["slug"], job["status"],
            job["cleanup"], job["step"], job["graph_database"], job["journal_database"], job["schema_artifact_ref"],
            job["initial_batch_id"], job["failure_code"], job["failure_message"], job["fence"], job["lease"], job["created"], None,
        )

    def fail(self, claim, code, message, *, now=None) -> ImportJob:
        job = self._owned(claim, statuses=(STATUS_PROVISIONING,))
        owns = STEPS.index(job["step"]) >= STEPS.index("resources_claimed")
        job.update(status=STATUS_FAILED, failure_code=code, failure_message=message[:500],
                   cleanup=CLEANUP_PENDING if owns else CLEANUP_COMPLETE)
        if not owns:
            job.update(slug=None, token=None, lease=None)
        self.plans.pop(job["preview_id"], None)
        return self._record(job)

    def finish_cleanup(self, claim, *, now=None) -> ImportJob:
        job = self._owned(claim, statuses=(STATUS_FAILED,), exclusive=True)
        job.update(cleanup=CLEANUP_COMPLETE, slug=None, token=None, lease=None)
        return self._record(job)

    def block_cleanup(self, claim, reason, *, now=None) -> ImportJob:
        job = self._owned(claim, statuses=(STATUS_FAILED,))
        job.update(cleanup=CLEANUP_BLOCKED, failure_message=reason, token=None, lease=None)
        return self._record(job)

    def block_unowned_resources(self, claim, reason, *, now=None) -> ImportJob:
        job = self._owned(claim, statuses=(STATUS_PROVISIONING,))
        if job["step"] != STEP_ALLOCATED:
            raise JobStateError("Resources were already claimed.")
        job.update(status=STATUS_FAILED, cleanup=CLEANUP_BLOCKED, failure_code="unowned_resources", failure_message=reason,
                   token=None, lease=None)
        self.plans.pop(job["preview_id"], None)
        return self._record(job)


# ── Fake external effects ────────────────────────────────────────


class Crash(BaseException):
    """The process dies here: nothing after it runs, no handler can catch it."""


class FakeOps(ImportOps):
    def __init__(self) -> None:
        self.databases: set[str] = {"unrelated_kb", "unrelated_kb__tbv2_journal"}
        self.dropped: list[str] = []
        self.provisions: list[tuple[str, int]] = []
        self.stream: dict[str, Any] | None = None
        self.applied: dict[str, tuple[str, int]] = {}
        self.inserted: list[dict[str, Any]] = []
        self.deltas = 0
        self.crash_at: set[str] = set()
        self.raise_at: dict[str, Exception] = {}
        self.drop_failures = 0
        self.unavailable = False

    def _point(self, name: str) -> None:
        if name in self.crash_at:
            self.crash_at.discard(name)
            raise Crash(name)
        if name in self.raise_at:
            raise self.raise_at.pop(name)

    def database_name(self, slug: str) -> str:
        return f"{slug}_kb"

    def database_exists(self, name: str) -> bool:
        return name in self.databases

    def drop_database(self, name: str) -> None:
        if self.drop_failures:
            self.drop_failures -= 1
            raise RuntimeError("secret connection text")
        self.dropped.append(name)
        self.databases.discard(name)
        self.databases.discard(f"{name}__tbv2_journal")

    def activate_schema(self, claim) -> None:
        if self.unavailable:
            raise SchemaUnavailable(claim.schema_name)

    def provision(self, claim, lock_fd: int) -> None:
        self._point("provision_before")
        self.databases.update({claim.graph_database, claim.journal_database})
        self.provisions.append((claim.graph_database, lock_fd))
        self._point("provision_after")

    @contextmanager
    def graph(self, claim) -> Iterator[Any]:
        yield FakeGraph(self, claim)


class FakeGraph:
    def __init__(self, ops: FakeOps, claim: JobClaim) -> None:
        self.ops, self.claim = ops, claim

    def ensure_stream(self) -> None:
        self.ops._point("ensure_stream")
        if self.ops.stream is None:
            self.ops.stream = {"kb_id": self.claim.kb_id, "data_epoch": "epoch-1", "applied_sequence": 0, "applied_batch_id": None}
        assert self.ops.stream["kb_id"] == self.claim.kb_id

    def get_checkpoint(self) -> dict[str, Any]:
        self.ensure_stream()
        return dict(self.ops.stream)

    def apply_delta(self, batch: dict[str, Any]) -> dict[str, Any]:
        ops, stream = self.ops, self.ops.stream
        assert batch["format_version"] == 1 and "actions" not in batch and not batch["deleted_concepts"]
        assert batch["data_epoch"] == stream["data_epoch"]
        if batch["batch_id"] in ops.applied:
            assert ops.applied[batch["batch_id"]] == (batch["data_epoch"], batch["sequence"])
        else:
            assert batch["sequence"] == stream["applied_sequence"] + 1
            ops.deltas += 1
            ops.inserted = batch["concepts"] + batch["arrows"]
            ops.applied[batch["batch_id"]] = (batch["data_epoch"], batch["sequence"])
            stream.update(applied_sequence=batch["sequence"], applied_batch_id=batch["batch_id"])
            ops._point("apply_delta_after_commit")
        return {"checkpoint": dict(stream)}


@pytest.fixture
def registry() -> FakeRegistry:
    return FakeRegistry()


@pytest.fixture
def ops() -> FakeOps:
    return FakeOps()


def _worker(registry, ops, tmp_path: Path, *, gate=None, **options) -> ImportCreationWorker:
    return ImportCreationWorker(
        registry=registry, ops=ops, lock_dir=tmp_path, gate=gate or _open_gate, drop_backoff_seconds=0, **options
    )


@contextmanager
def _open_gate() -> Iterator[bool]:
    yield True


@contextmanager
def _closed_gate() -> Iterator[bool]:
    yield False


def _confirmed(registry: FakeRegistry, raw: bytes, *, name: str = "Field research", mode: str = "schema_and_data"):
    result = module.preview_create(raw, name, mode, ADMIN, registry=registry)
    return result, module.confirm_create(result["preview_id"], ADMIN, registry=registry)


def _plan_of(registry: FakeRegistry, preview_id: str) -> dict[str, Any]:
    return json.loads(registry.plans[preview_id])


def _data_file() -> bytes:
    return _file(
        graph=_graph(
            _concept("a", "Miles Davis", attributes={"birth_year": 1926}, wiki="Plays with [Coltrane](#concept-b)."),
            _concept("b", "John Coltrane", unplaced=True, wiki=""),
            arrows=[{"id": "e1", "type": "generic_arrow", "source": "a", "target": "b", "label_forward": "played with"}],
        )
    )


def _fake_convert(monkeypatch: pytest.MonkeyPatch) -> list[Any]:
    calls: list[Any] = []

    def convert(direction, documents, targets):
        calls.append((direction, documents, targets))
        return [
            {"id": doc["id"], "status": "ok", "markdown": "stored:" + doc["markdown"], "links_converted": 1, "warnings": [], "errors": []}
            for doc in documents
        ]

    monkeypatch.setattr(module, "convert_wikis", convert)
    return calls


# ── Titles ───────────────────────────────────────────────────────


def test_titles_follow_the_editor_rules_not_wider_casefolding() -> None:
    titles = module.assign_unique_titles(
        ["Alpha", "alpha", "ALPHA", "Alpha (copy)", "", "", "???? one", "???? one", "Straße", "STRASSE", "\u0130stanbul", "i\u0307stanbul"]
    )
    assert titles[:4] == ["Alpha", "alpha (copy)", "ALPHA (copy 2)", "Alpha (copy 3)"]
    assert titles[4:8] == ["", "", "???? one", "???? one"]  # empty and placeholders are left alone
    assert titles[8:10] == ["Straße", "STRASSE"]  # ß is not folded to ss: toLowerCase, not casefold
    # but toLowerCase does fold the dotted capital I to "i" plus a combining dot
    assert titles[10] == "\u0130stanbul" and titles[11] == "i\u0307stanbul (copy)"


def test_copy_suffix_is_matched_like_the_editor_end_of_string_only() -> None:
    assert module.assign_unique_titles(["Note", "Note (copy)", "Note (copy)"]) == ["Note", "Note (copy)", "Note (copy 2)"]
    # JavaScript's `$` does not match before a trailing newline, and `\d` is ASCII only.
    assert module.assign_unique_titles(["N (copy)\n", "N (copy)\n"]) == ["N (copy)\n", "N (copy)\n (copy)"]
    assert module.assign_unique_titles(["N (copy \u0663)", "N (copy \u0663)"]) == ["N (copy \u0663)", "N (copy \u0663) (copy)"]


# ── Preview ──────────────────────────────────────────────────────


def test_schema_only_ignores_a_shape_valid_but_incompatible_graph(registry: FakeRegistry) -> None:
    raw = _file(graph=_graph(_concept("a", "A", "no_such_type"), _concept("b", "B"), arrows=[
        {"id": "e1", "type": "generic_arrow", "source": "a", "target": "missing"}]))

    result = module.preview_create(raw, "  Field research ", "schema_only", ADMIN, registry=registry)

    assert result["counts"] == {"concepts": 0, "arrows": 0, "wikis": 0}
    assert result["skipped"] == {"concepts": 2, "arrows": 1, "wikis": 0}
    assert any(warning["code"] == "graph_skipped" for warning in result["warnings"])
    assert result["catalogue"] == catalogue(MUSIC) and result["schema_name"] == "music"
    assert _plan_of(registry, result["preview_id"]) == {"plan_version": 1, "mode": "schema_only"}
    assert registry.previews[result["preview_id"]].name == "Field research"


def test_schema_and_data_rejects_the_same_graph_with_located_issues(registry: FakeRegistry) -> None:
    raw = _file(graph=_graph(_concept("a", "A", "no_such_type")))

    with pytest.raises(TransferError) as caught:
        module.preview_create(raw, "Field research", "schema_and_data", ADMIN, registry=registry)

    assert caught.value.status == 422
    issue = caught.value.issues[0]
    assert (issue["code"], issue["path"]) == ("unknown_type", "/graph/concepts/0/type") and "line" in issue
    assert registry.previews == {}


def test_creation_needs_a_schema_and_a_graph_when_data_is_requested(registry: FakeRegistry) -> None:
    graph_only = encode({"format": "kennisbaas.kb", "version": 1, "graph": _graph(_concept("a", "A"))}, topology=False)
    with pytest.raises(TransferError) as caught:
        module.preview_create(graph_only, "X", "schema_only", ADMIN, registry=registry)
    assert caught.value.issues[0]["code"] == "schema_required"

    with pytest.raises(TransferError) as caught:
        module.preview_create(_file(), "X", "schema_and_data", ADMIN, registry=registry)
    assert caught.value.issues[0]["code"] == "graph_required"
    assert registry.previews == {}


@pytest.mark.parametrize(("name", "mode", "path"), [("   ", "schema_only", "/name"), ("x" * 201, "schema_only", "/name"),
                                                    ("a\x00b", "schema_only", "/name"), ("Ok", "everything", "/mode")])
def test_name_and_mode_rules_are_checked_before_anything_is_retained(registry: FakeRegistry, name: str, mode: str, path: str) -> None:
    with pytest.raises(TransferError) as caught:
        module.preview_create(_file(), name, mode, ADMIN, registry=registry)
    assert caught.value.issues[0]["path"] == path and registry.previews == {}


def test_catalogue_and_pin_are_checked_without_allocating_anything(registry: FakeRegistry) -> None:
    changed = catalogue(MUSIC)
    changed["concept_types"]["musician"]["attributes"]["birth_year"]["type"] = "string"
    body = {"format": "kennisbaas.kb", "version": 1, "schema": {"source": builtin_source(MUSIC), "catalogue": changed}}
    with pytest.raises(TransferError) as caught:
        module.preview_create(encode(body, topology=False), "X", "schema_only", ADMIN, registry=registry)
    issue = caught.value.issues[0]
    assert issue["code"] == "catalogue_mismatch" and issue["path"].startswith("/schema/catalogue/")

    body["schema"] = {"source": {**builtin_source(MUSIC), "revision": "sha256:" + "0" * 64}, "catalogue": catalogue(MUSIC)}
    with pytest.raises(TransferError) as caught:
        module.preview_create(encode(body, topology=False), "X", "schema_only", ADMIN, registry=registry)
    assert caught.value.issues[0]["path"] == "/schema/source/revision" and registry.previews == {}

    body["schema"]["source"] = {**builtin_source(MUSIC), "name": "unknown_schema"}
    with pytest.raises(TransferError) as caught:
        module.preview_create(encode(body, topology=False), "X", "schema_only", ADMIN, registry=registry)
    assert caught.value.issues[0]["code"] == "unknown_builtin"


def test_unknown_template_pin_is_a_located_422_never_an_upgrade(registry: FakeRegistry, monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[Any] = []

    def compile_template(template, pin=None):
        seen.append(pin)
        raise CustomSchemaUnavailableError(
            [{"code": "unavailable_revision", "path": "/platform_revision", "message": "this platform revision is not installed on the server"}]
        )

    monkeypatch.setattr(module, "compile_template", compile_template)
    pin = "sha256:" + "a" * 64
    raw = encode(
        {"format": "kennisbaas.kb", "version": 1, "schema": {"source": {
            "kind": "template", "platform_revision": pin,
            "template": {"format": "kennisbaas.schema-template", "version": 1, "name": "Field research",
                         "concept_types": {"observation": {"attributes": {"sample_count": {"type": "integer"}}}}}}}},
        topology=False,
    )

    with pytest.raises(TransferError) as caught:
        module.preview_create(raw, "X", "schema_only", ADMIN, registry=registry)

    issue = caught.value.issues[0]
    assert caught.value.status == 422 and seen == [pin]
    assert (issue["code"], issue["path"]) == ("unavailable_revision", "/schema/source/platform_revision") and "line" in issue


def test_custom_template_is_pinned_and_retained_in_normalized_form(registry: FakeRegistry, monkeypatch: pytest.MonkeyPatch) -> None:
    compiled = SimpleNamespace(
        schema=MUSIC, schema_name="custom_" + "b" * 32, platform_revision="sha256:" + "c" * 64,
        template={"name": "Field research"}, template_json='{"name":"Field research"}',
    )
    seen: list[Any] = []
    monkeypatch.setattr(module, "compile_template", lambda template, pin=None: seen.append(pin) or compiled)
    monkeypatch.setattr(module, "check_catalogue", lambda schema, supplied: None)
    raw = encode(
        {"format": "kennisbaas.kb", "version": 1, "schema": {"source": {
            "kind": "template", "template": {"format": "kennisbaas.schema-template", "version": 1, "name": "Field research",
                                              "concept_types": {"observation": {}}}}}},
        topology=False,
    )

    result = module.preview_create(raw, "Field research", "schema_only", ADMIN, registry=registry)

    stored = registry.previews[result["preview_id"]]
    assert seen == [None]  # no pin in the file: resolve the current revision now ...
    assert stored.schema_revision == compiled.platform_revision  # ... and pin it for confirmation
    assert stored.schema_template == compiled.template_json and stored.schema_name == compiled.schema_name
    assert result["schema_name"] == "Field research" and result["schema_revision"] == compiled.platform_revision


def test_subset_vocabulary_is_explicit_defaulted_or_refused(registry: FakeRegistry) -> None:
    data = _graph({"id": "p", "type": "problem", "label": "P", "position": {"x": 0, "y": 0}, "attributes": {"domain": ["DataOps"]}})

    omitted = module.preview_create(_file(DEMAND, graph=data), "X", "schema_and_data", ADMIN, registry=registry)
    assert omitted["subset_values"] == list(DEMAND.default_graph_subset_values)

    custom = module.preview_create(_file(DEMAND, graph=data, subset_values=["DataOps", "Extra"]), "X", "schema_and_data", ADMIN, registry=registry)
    assert custom["subset_values"] == ["DataOps", "Extra"]
    assert registry.previews[custom["preview_id"]].subset_values == ("DataOps", "Extra")

    # An explicit empty vocabulary is empty, not a request to seed the defaults, and no tag may remain.
    empty_schema_only = module.preview_create(_file(DEMAND, subset_values=[]), "X", "schema_only", ADMIN, registry=registry)
    assert empty_schema_only["subset_values"] == [] and registry.previews[empty_schema_only["preview_id"]].subset_values == ()
    with pytest.raises(TransferError) as caught:
        module.preview_create(_file(DEMAND, graph=data, subset_values=[]), "X", "schema_and_data", ADMIN, registry=registry)
    assert caught.value.issues[0]["code"] == "disallowed_tag"

    with pytest.raises(TransferError) as caught:
        module.preview_create(_file(DEMAND, subset_values=["A", "a"]), "X", "schema_only", ADMIN, registry=registry)
    assert caught.value.issues[0]["path"] == "/schema/subset_values/1"
    with pytest.raises(TransferError) as caught:
        module.preview_create(_file(MUSIC, subset_values=["A"]), "X", "schema_only", ADMIN, registry=registry)
    assert caught.value.issues[0]["code"] == "unsupported_subset"


def test_plan_has_final_titles_converted_wikis_and_untouched_values(registry: FakeRegistry, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _fake_convert(monkeypatch)
    raw = _file(
        graph=_graph(
            _concept("a", "Alpha", attributes={"birth_year": 0}, wiki="See [b](#concept-b)."),
            _concept("b", "alpha", unplaced=True, position={"x": -3.5, "y": 0}, wiki=""),
            _concept("c", "???? ", description=""),
            _concept("d", "???? ", type_name="unidentified_flying_concept"),
            arrows=[{"id": "e", "type": "generic_arrow", "source": "a", "target": "b", "flipped_direction": False}],
            scope="full",
        )
    )

    result = module.preview_create(raw, "Field research", "schema_and_data", ADMIN, registry=registry)

    plan = _plan_of(registry, result["preview_id"])
    concepts = {concept["id"]: concept for concept in plan["graph"]["concepts"]}
    assert [concept["label"] for concept in plan["graph"]["concepts"]] == ["Alpha", "alpha (copy)", "???? ", "???? "]
    assert concepts["a"]["wiki"] == "stored:See [b](#concept-b)." and "wiki" not in concepts["b"]
    assert concepts["a"]["attributes"] == {"birth_year": 0}
    assert concepts["b"]["position"] == {"x": -3.5, "y": 0} and concepts["b"]["unplaced"] is True
    assert plan["graph"]["arrows"][0]["flipped_direction"] is False
    assert result["counts"] == {"concepts": 4, "arrows": 1, "wikis": 2} and result["skipped"] == {"concepts": 0, "arrows": 0, "wikis": 0}
    assert {warning["code"] for warning in result["warnings"]} == {"titles_renamed"}
    direction, documents, targets = calls[0]
    assert direction == "import" and documents == [{"id": "a", "markdown": "See [b](#concept-b)."}]
    assert targets[:2] == [{"file_id": "a", "title": "Alpha"}, {"file_id": "b", "title": "alpha (copy)"}]  # final titles, not file titles


def test_wiki_that_cannot_be_converted_or_stored_blocks_the_preview(registry: FakeRegistry, monkeypatch: pytest.MonkeyPatch) -> None:
    def convert(direction, documents, targets):
        return [
            {"id": "a", "status": "error", "markdown": None, "links_converted": 0, "warnings": [],
             "errors": [{"code": "unresolved_link", "message": "Link target is missing."}]},
            {"id": "b", "status": "ok", "markdown": "x" * (module.MAX_STORED_BYTES + 1), "links_converted": 0, "warnings": [], "errors": []},
        ]

    monkeypatch.setattr(module, "convert_wikis", convert)
    raw = _file(graph=_graph(_concept("a", "A", wiki="[x](#concept-zzz)"), _concept("b", "B", wiki="b")))

    with pytest.raises(TransferError) as caught:
        module.preview_create(raw, "X", "schema_and_data", ADMIN, registry=registry)

    assert [(i["code"], i["path"]) for i in caught.value.issues] == [
        ("unresolved_link", "/graph/concepts/0/wiki"), ("value_too_long", "/graph/concepts/1/wiki")]
    assert registry.previews == {}


def test_title_too_long_for_conversion_is_rejected_before_calling_it(registry: FakeRegistry, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _fake_convert(monkeypatch)
    raw = _file(graph=_graph(_concept("a", "t" * (module.MAX_TITLE_CHARACTERS + 1), wiki="w")))
    with pytest.raises(TransferError) as caught:
        module.preview_create(raw, "X", "schema_and_data", ADMIN, registry=registry)
    assert caught.value.issues[0]["path"] == "/graph/concepts/0/label" and calls == []


# ── Confirmation ─────────────────────────────────────────────────


def test_confirmation_is_idempotent_and_needs_the_exact_installed_pin(registry: FakeRegistry, monkeypatch: pytest.MonkeyPatch) -> None:
    preview = module.preview_create(_file(), "Field research", "schema_only", ADMIN, registry=registry)

    first = module.confirm_create(preview["preview_id"], ADMIN, registry=registry)
    # The response was lost and the pin changed meanwhile: the existing operation is still returned.
    monkeypatch.setattr(module, "builtin_revision", lambda schema: "sha256:" + "f" * 64)
    again = module.confirm_create(preview["preview_id"], ADMIN, registry=registry)

    assert (first.operation_id, first.status) == (again.operation_id, STATUS_QUEUED) and len(registry.jobs) == 1
    with pytest.raises(PreviewNotFoundError):
        module.confirm_create(preview["preview_id"], "someone-else", registry=registry)


def test_unavailable_pin_blocks_a_new_job_with_a_conflict(registry: FakeRegistry, monkeypatch: pytest.MonkeyPatch) -> None:
    preview = module.preview_create(_file(), "Field research", "schema_only", ADMIN, registry=registry)
    monkeypatch.setattr(module, "builtin_revision", lambda schema: "sha256:" + "f" * 64)

    with pytest.raises(TransferError) as caught:
        module.confirm_create(preview["preview_id"], ADMIN, registry=registry)

    assert caught.value.status == 409 and caught.value.issues[0]["code"] == "revision_unavailable"
    assert registry.jobs == {} and preview["preview_id"] in registry.previews  # still retried or expired by the registry


def test_unknown_preview_is_not_found(registry: FakeRegistry) -> None:
    with pytest.raises(PreviewNotFoundError):
        module.confirm_create("nope", ADMIN, registry=registry)


# ── Deterministic identities and batch ───────────────────────────


def test_record_ids_are_fixed_by_the_persisted_batch_id() -> None:
    batch_id = str(uuid7())
    first = derive_record_uuid(batch_id, "concept", "a")

    assert first == derive_record_uuid(batch_id, "concept", "a")
    assert len({first, derive_record_uuid(batch_id, "concept", "b"), derive_record_uuid(batch_id, "arrow", "a"),
                derive_record_uuid(str(uuid7()), "concept", "a")}) == 4
    parsed = uuid.UUID(first)
    assert parsed.version == 7 and parsed.variant == uuid.RFC_4122
    assert parsed.int >> 80 == uuid.UUID(batch_id).int >> 80  # sorts with the creation time of the job


def test_initial_batch_is_insertion_only_and_keeps_every_planned_value() -> None:
    plan = {"plan_version": 1, "mode": "schema_and_data", "graph": {
        "concepts": [
            {"id": "a", "type": "musician", "label": "A", "description": "", "unplaced": False,
             "position": {"x": 0, "y": -2.5}, "attributes": {"birth_year": 0, "flags": [], "alive": False}, "wiki": "stored"},
            {"id": "b", "type": "musician", "label": "B", "description": "d", "unplaced": True, "attributes": {}},
        ],
        "arrows": [{"id": "e", "type": "generic_arrow", "source": "a", "target": "b", "label_forward": "", "label_backward": "x",
                    "description": "", "flipped_direction": True, "attributes": {}}],
    }}
    batch_id = str(uuid7())

    batch = build_initial_batch(plan, kb_id="kb-1", batch_id=batch_id, data_epoch="epoch-9")

    assert (batch["format_version"], batch["sequence"], batch["batch_id"], batch["data_epoch"], batch["kb_id"]) == (1, 1, batch_id, "epoch-9", "kb-1")
    assert batch["deleted_concepts"] == batch["deleted_arrows"] == batch["wikis"] == [] and "actions" not in batch and "inputs" not in batch
    first, second = batch["concepts"]
    assert (first["position_x"], first["position_y"], first["is_unplaced"]) == (0, -2.5, False)
    assert first["attributes"] == {"birth_year": 0, "flags": [], "alive": False} and first["wiki_content"] == "stored"
    assert (second["is_unplaced"], second["position_x"], "wiki_content" in second) == (True, 0.0, False)
    arrow = batch["arrows"][0]
    assert (arrow["source_concept_uuid"], arrow["target_concept_uuid"]) == (first["concept_uuid"], second["concept_uuid"])
    assert arrow["flipped_direction"] is True and arrow["label_forward"] == "" and arrow["label_backward"] == "x"


# ── Process lock ─────────────────────────────────────────────────


def test_lock_is_exclusive_and_outlives_a_dead_parent_while_a_child_runs(tmp_path: Path) -> None:
    fd = try_acquire_lock(tmp_path, trusted=True)
    assert fd is not None and try_acquire_lock(tmp_path, trusted=True) is None
    child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)"], pass_fds=(fd,))
    try:
        release_lock(fd)  # the worker is gone, its type-bridge child is not
        assert try_acquire_lock(tmp_path, trusted=True) is None
    finally:
        child.kill()
        child.wait()
    second = try_acquire_lock(tmp_path, trusted=True)
    assert second is not None
    release_lock(second)


def test_untrusted_lock_directory_must_be_private(tmp_path: Path) -> None:
    shared = tmp_path / "shared"
    shared.mkdir()
    shared.chmod(0o777)
    with pytest.raises(worker_module.ImportLockError):
        try_acquire_lock(shared, trusted=False)
    private = tmp_path / "private"
    fd = try_acquire_lock(private, trusted=False)
    assert fd is not None and oct(private.stat().st_mode & 0o777) == "0o700"
    release_lock(fd)


# ── Worker ───────────────────────────────────────────────────────


def _job(registry: FakeRegistry) -> dict[str, Any]:
    return next(iter(registry.jobs.values()))


def test_schema_only_job_creates_the_empty_stream_and_publishes(registry, ops, tmp_path) -> None:
    _confirmed(registry, _file(), mode="schema_only")

    assert _worker(registry, ops, tmp_path).run_once() is True

    job = _job(registry)
    assert job["status"] == STATUS_READY and job["kb_id"] in registry.visible
    assert ops.stream["applied_sequence"] == 0 and ops.deltas == 0
    assert job["schema_artifact_ref"] == "builtin:music@" + builtin_revision(MUSIC) and job["initial_batch_id"] is None
    assert len(ops.provisions) == 1 and isinstance(ops.provisions[0][1], int)  # lock descriptor handed to the children
    assert ops.dropped == []


def test_schema_and_data_job_lands_one_batch_at_sequence_one(registry, ops, tmp_path, monkeypatch) -> None:
    _fake_convert(monkeypatch)
    _confirmed(registry, _data_file())

    _worker(registry, ops, tmp_path).run_once()

    job = _job(registry)
    assert job["status"] == STATUS_READY
    assert ops.stream["applied_sequence"] == 1 and ops.stream["applied_batch_id"] == job["initial_batch_id"]
    ids = {record["concept_uuid"] for record in ops.inserted if "concept_uuid" in record}
    assert ids == {derive_record_uuid(job["initial_batch_id"], "concept", key) for key in "ab"}
    by_label = {record["label"]: record for record in ops.inserted if "label" in record}
    assert by_label["Miles Davis"]["attributes"] == {"birth_year": 1926} and by_label["John Coltrane"]["is_unplaced"] is True
    assert by_label["Miles Davis"]["wiki_content"].startswith("stored:")


def test_worker_restart_after_the_initial_batch_commits_never_inserts_again(registry, ops, tmp_path, monkeypatch) -> None:
    _fake_convert(monkeypatch)
    _confirmed(registry, _data_file())
    ops.crash_at.add("apply_delta_after_commit")

    with pytest.raises(Crash):
        _worker(registry, ops, tmp_path).run_once()
    job = _job(registry)
    assert job["status"] == STATUS_PROVISIONING and job["kb_id"] not in registry.visible
    committed = dict(ops.stream)
    assert registry.claim() is None  # the dead worker's lease still blocks every other claim

    registry.now += 301
    assert _worker(registry, ops, tmp_path).run_once() is True

    assert job["status"] == STATUS_READY and job["fence"] == 2
    assert ops.deltas == 1 and ops.stream == committed  # verified, never replayed
    assert registry.ready == [job["kb_id"]]


def test_restart_after_a_crash_during_provisioning_resumes_without_blocking(registry, ops, tmp_path) -> None:
    _confirmed(registry, _file(), mode="schema_only")
    ops.crash_at.add("provision_after")

    with pytest.raises(Crash):
        _worker(registry, ops, tmp_path).run_once()
    assert _job(registry)["step"] == "resources_claimed" and "field-research_kb" in ops.databases
    registry.now += 301

    _worker(registry, ops, tmp_path).run_once()  # the databases exist now, and they are this job's own

    assert _job(registry)["status"] == STATUS_READY and ops.dropped == []


def test_first_attempt_with_an_existing_database_blocks_and_touches_nothing(registry, ops, tmp_path) -> None:
    _confirmed(registry, _file(), mode="schema_only")
    ops.databases.add("field-research_kb__tbv2_journal")

    _worker(registry, ops, tmp_path).run_once()

    job = _job(registry)
    assert (job["status"], job["cleanup"], job["failure_code"]) == (STATUS_FAILED, CLEANUP_BLOCKED, "unowned_resources")
    assert job["step"] == STEP_ALLOCATED and job["slug"] == "field-research"  # slug stays reserved
    assert ops.dropped == [] and ops.provisions == [] and "field-research_kb__tbv2_journal" in ops.databases
    assert registry.claim() is None and job["kb_id"] not in registry.visible


def test_provisioning_failure_cleans_up_only_the_jobs_own_databases(registry, ops, tmp_path) -> None:
    _confirmed(registry, _file(), mode="schema_only")
    ops.raise_at["ensure_stream"] = RuntimeError("TypeDB at 10.0.0.1 password=hunter2")

    _worker(registry, ops, tmp_path).run_once()

    job = _job(registry)
    assert (job["status"], job["cleanup"], job["failure_code"]) == (STATUS_FAILED, CLEANUP_COMPLETE, "provisioning_failed")
    assert "hunter2" not in job["failure_message"] and "10.0.0.1" not in job["failure_message"]
    assert ops.dropped == ["field-research_kb"] and "unrelated_kb" in ops.databases and job["slug"] is None
    assert job["kb_id"] not in registry.visible and registry.ready == []


def test_unavailable_pin_fails_before_any_resource_exists(registry, ops, tmp_path) -> None:
    _confirmed(registry, _file(), mode="schema_only")
    ops.unavailable = True

    _worker(registry, ops, tmp_path).run_once()

    job = _job(registry)
    assert (job["status"], job["cleanup"], job["failure_code"]) == (STATUS_FAILED, CLEANUP_COMPLETE, "schema_unavailable")
    assert job["slug"] is None and ops.provisions == [] and ops.dropped == []


def test_retry_never_replays_the_batch_to_a_checkpoint_it_did_not_create(registry, ops, tmp_path, monkeypatch) -> None:
    _fake_convert(monkeypatch)
    _confirmed(registry, _data_file())
    ops.crash_at.add("ensure_stream")
    with pytest.raises(Crash):
        _worker(registry, ops, tmp_path).run_once()
    # Someone else moved the new stream on while the job was down.
    ops.stream = {"kb_id": _job(registry)["kb_id"], "data_epoch": "epoch-1", "applied_sequence": 4, "applied_batch_id": "someone-else"}
    registry.now += 301

    _worker(registry, ops, tmp_path).run_once()

    job = _job(registry)
    assert job["failure_code"] == "stream_conflict" and ops.deltas == 0 and job["status"] == STATUS_FAILED
    assert ops.dropped == ["field-research_kb"]


def test_cleanup_that_cannot_complete_stays_pending_then_finishes_on_the_next_claim(registry, ops, tmp_path) -> None:
    _confirmed(registry, _file(), mode="schema_only")
    ops.raise_at["ensure_stream"] = RuntimeError("boom")
    ops.drop_failures = 99

    _worker(registry, ops, tmp_path).run_once()

    job = _job(registry)
    assert (job["status"], job["cleanup"]) == (STATUS_FAILED, CLEANUP_PENDING) and job["slug"] == "field-research"
    assert ops.dropped == []  # retried a bounded number of times, then left for the next claim
    registry.now += 301
    ops.drop_failures = 0

    assert _worker(registry, ops, tmp_path).run_once() is True

    assert job["cleanup"] == CLEANUP_COMPLETE and job["slug"] is None and ops.dropped == ["field-research_kb"]


def test_cleanup_with_names_that_are_not_the_jobs_own_is_blocked_not_dropped(registry, ops, tmp_path) -> None:
    _confirmed(registry, _file(), mode="schema_only")
    ops.raise_at["ensure_stream"] = RuntimeError("boom")
    # The registry reserved a name the slug does not derive: ambiguous, so nothing may be dropped.
    ops.database_name = lambda slug: "mismatch_kb"  # type: ignore[method-assign]

    _worker(registry, ops, tmp_path).run_once()

    job = _job(registry)
    assert job["cleanup"] == CLEANUP_BLOCKED and ops.dropped == [] and job["slug"] == "field-research"
    assert "field-research_kb" in ops.databases and registry.claim() is None


def test_a_closed_backup_gate_claims_nothing_and_a_phase_yields_with_its_step_kept(registry, ops, tmp_path) -> None:
    _confirmed(registry, _file(), mode="schema_only")
    assert _worker(registry, ops, tmp_path, gate=_closed_gate).run_once() is False
    assert _job(registry)["status"] == STATUS_QUEUED and ops.provisions == []

    entries = {"count": 0}

    @contextmanager
    def closes_after_claim() -> Iterator[bool]:
        entries["count"] += 1
        yield entries["count"] == 1  # the claim passes, every storage phase finds the backup running

    assert _worker(registry, ops, tmp_path, gate=closes_after_claim, gate_wait_seconds=0).run_once() is True
    job = _job(registry)
    assert job["status"] == STATUS_PROVISIONING and job["step"] == STEP_ALLOCATED and ops.provisions == [] and ops.dropped == []

    registry.now += 301
    _worker(registry, ops, tmp_path).run_once()
    assert job["status"] == STATUS_READY


def test_a_held_process_lock_means_no_claim_and_no_overlap(registry, ops, tmp_path) -> None:
    _confirmed(registry, _file(), mode="schema_only")
    holder = try_acquire_lock(tmp_path, trusted=True)
    assert holder is not None
    try:
        assert _worker(registry, ops, tmp_path).run_once() is False
        assert _job(registry)["status"] == STATUS_QUEUED and _job(registry)["fence"] == 0
    finally:
        release_lock(holder)
    assert _worker(registry, ops, tmp_path).run_once() is True


def test_a_worker_that_lost_its_lease_publishes_and_cleans_nothing(registry, ops, tmp_path) -> None:
    _confirmed(registry, _file(), mode="schema_only")

    def taken_over() -> None:
        job = _job(registry)
        job["fence"] += 1  # another worker claimed the job while this one was inside a step
        job["token"] = "someone-else"
        raise RuntimeError("the step failed after the takeover")

    original = ops._point

    def point(name: str) -> None:
        if name == "ensure_stream":
            taken_over()
        original(name)

    ops._point = point  # type: ignore[method-assign]
    _worker(registry, ops, tmp_path).run_once()

    job = _job(registry)
    assert job["status"] == STATUS_PROVISIONING and registry.ready == [] and ops.dropped == []


def test_jobs_run_serially_oldest_first(registry, ops, tmp_path) -> None:
    for index in range(2):
        registry.now += 1
        _confirmed(registry, _file(), name=f"First {index}", mode="schema_only")
    worker = _worker(registry, ops, tmp_path)

    assert worker.run_once() and [job["status"] for job in registry.jobs.values()] == [STATUS_READY, STATUS_QUEUED]
    assert worker.run_once() and worker.run_once() is False
    assert [job["name"] for job in registry.jobs.values()] == ["First 0", "First 1"]


def test_start_and_stop_drive_the_loop(registry, ops, tmp_path) -> None:
    _confirmed(registry, _file(), mode="schema_only")
    worker = _worker(registry, ops, tmp_path, poll_seconds=0.01)

    worker.start()
    worker.start()  # idempotent
    for _ in range(500):
        if _job(registry)["status"] == STATUS_READY:
            break
        worker._stop.wait(0.01)
    worker.stop()

    assert _job(registry)["status"] == STATUS_READY and worker._thread is None


class _Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


def test_idle_purge_runs_once_per_interval_under_the_open_gate(registry, ops, tmp_path) -> None:
    clock = _Clock()
    worker = _worker(registry, ops, tmp_path, clock=clock, purge_interval_seconds=60)

    worker.purge_if_due()
    worker.purge_if_due()  # not due again: ticks every two seconds do not sweep
    clock.now += 59
    worker.purge_if_due()
    assert registry.purges == 1
    clock.now += 1
    worker.purge_if_due()
    assert registry.purges == 2


def test_idle_purge_waits_for_a_backup_and_retries_soon(registry, ops, tmp_path) -> None:
    clock = _Clock()
    worker = _worker(registry, ops, tmp_path, gate=_closed_gate, clock=clock, purge_interval_seconds=60)

    worker.purge_if_due()
    assert registry.purges == 0  # the backup owns the application: nothing is written
    clock.now += 9
    worker.purge_if_due()
    assert registry.purges == 0
    worker._gate = _open_gate
    clock.now += 1
    worker.purge_if_due()
    assert registry.purges == 1  # retried after seconds, not after a whole interval


def test_a_failing_purge_moves_the_deadline_so_a_cold_registry_is_not_hammered(registry, ops, tmp_path) -> None:
    clock = _Clock()
    registry.purge_error = RuntimeError("registry is starting")
    worker = _worker(registry, ops, tmp_path, clock=clock, purge_interval_seconds=60)

    worker.purge_if_due()
    clock.now += 30
    worker.purge_if_due()
    assert registry.purges == 1
    registry.purge_error = None
    clock.now += 30
    worker.purge_if_due()
    assert registry.purges == 2


def test_the_background_loop_sweeps_even_when_no_job_is_waiting(registry, ops, tmp_path) -> None:
    worker = _worker(registry, ops, tmp_path, poll_seconds=0)
    registry.on_purge = worker._stop.set  # one deterministic iteration, no sleeping

    worker._loop()

    assert registry.purges == 1


# ── Real registry ────────────────────────────────────────────────


@pytest.mark.integration
def test_lost_confirmation_and_restart_after_the_first_batch_against_the_real_registry(tmp_path, monkeypatch) -> None:
    from app.services.kb_import_registry import KbImportRegistry
    from app.services.knowledgebase import KnowledgebaseService
    from app.services.typedb import typedb_service

    database_name = f"test_kb_create_{uuid.uuid4().hex}"
    knowledgebases = KnowledgebaseService()
    knowledgebases._db_name = lambda: database_name  # type: ignore[method-assign]
    knowledgebases.ensure_registry()
    registry = KbImportRegistry(knowledgebases)
    ops = FakeOps()
    ops.database_name = lambda slug: typedb_service.config.database_name(slug)  # type: ignore[method-assign]
    _fake_convert(monkeypatch)
    try:
        preview = module.preview_create(_data_file(), "Field research", "schema_and_data", ADMIN, registry=registry)
        first = module.confirm_create(preview["preview_id"], ADMIN, registry=registry)
        again = module.confirm_create(preview["preview_id"], ADMIN, registry=registry)  # the response was lost
        assert first.operation_id == again.operation_id
        assert registry.get_status(first.operation_id, ADMIN).knowledgebase is None

        ops.crash_at.add("apply_delta_after_commit")
        with pytest.raises(Crash):
            ImportCreationWorker(registry=registry, ops=ops, lock_dir=tmp_path, gate=_open_gate, lease_seconds=3).run_once()
        assert registry.get_status(first.operation_id, ADMIN).status == STATUS_PROVISIONING
        assert knowledgebases.list_kbs() == []  # a pending job is never a knowledgebase

        import time

        time.sleep(4.1)
        ImportCreationWorker(registry=registry, ops=ops, lock_dir=tmp_path, gate=_open_gate).run_once()

        status = registry.get_status(first.operation_id, ADMIN)
        assert status.status == STATUS_READY and status.knowledgebase is not None
        assert ops.deltas == 1 and ops.stream["applied_sequence"] == 1
    finally:
        typedb_service.drop_database(database_name)


@pytest.mark.integration
def test_custom_schema_with_data_is_provisioned_for_real_and_survives_a_restart(tmp_path, monkeypatch) -> None:
    """Real TypeDB, real type-bridge apply/verify, real registry and the real ``ImportOps``.

    Only the collaboration server's wiki conversion is faked; it is not reachable here.
    """

    from app.models import schemas
    from app.services import kb_custom_schema as custom
    from app.services.graph_service import GraphService
    from app.services.kb_import_registry import KbImportRegistry
    from app.services.knowledgebase import KnowledgebaseService
    from app.services.typedb import typedb_service
    from app.typebridge.generated import registry_models as R

    monkeypatch.setenv(custom.ROOT_ENVIRONMENT_VARIABLE, str(tmp_path / "custom-schemas"))
    for name in ("_compiled", "_activated"):
        monkeypatch.setattr(custom, name, {})
    monkeypatch.setattr(custom, "_verified", set())
    monkeypatch.setattr(custom, "_loader", None)
    _fake_convert(monkeypatch)

    registry_database = f"test_kb_create_custom_{uuid.uuid4().hex}"
    knowledgebases = KnowledgebaseService()
    knowledgebases._db_name = lambda: registry_database  # type: ignore[method-assign]
    knowledgebases.ensure_registry()
    registry = KbImportRegistry(knowledgebases)
    graph_database = typedb_service.config.database_name("custom-import")
    template = {
        "format": "kennisbaas.schema-template", "version": 1, "name": "Field research",
        "concept_types": {"observation": {"attributes": {
            "amount": {"type": "integer"}, "verified": {"type": "boolean"}, "domain": {"type": "string", "multiple": True}}}},
        "graph_subset": {"field": "domain", "values": ["Water", "Air"]},
    }
    compiled = custom.compile_template(template)
    raw = encode(
        {
            "format": "kennisbaas.kb", "version": 1,
            "schema": {
                "source": {"kind": "template", "template": template, "platform_revision": compiled.platform_revision},
                "catalogue": catalogue(compiled.schema), "subset_values": ["Water", "Air", "Soil"],
            },
            "graph": _graph(
                _concept("a", "Sample", "observation", attributes={"amount": 0, "verified": False, "domain": ["Soil"]},
                         wiki="See [b](#concept-b)."),
                _concept("b", "sample", "observation", unplaced=True, position={"x": -4.5, "y": 0}),
                arrows=[{"id": "e", "type": "generic_arrow", "source": "a", "target": "b", "label_forward": "next to"}],
                scope="full",
            ),
        },
        topology=False,
    )
    try:
        preview = module.preview_create(raw, "Custom import", "schema_and_data", ADMIN, registry=registry)
        assert preview["subset_values"] == ["Water", "Air", "Soil"] and preview["counts"]["concepts"] == 2
        status = module.confirm_create(preview["preview_id"], ADMIN, registry=registry)

        assert ImportCreationWorker(registry=registry, lock_dir=tmp_path, gate=_open_gate).run_once() is True

        status = registry.get_status(status.operation_id, ADMIN)
        assert status.status == STATUS_READY and status.knowledgebase is not None
        kb = status.knowledgebase
        assert kb.schema_name == compiled.schema_name
        with knowledgebases._open() as db:
            job = R.KbImportJob.manager(db).all()[0]
            batch_id = job.initial_batch_id.value
        with typedb_service.open_database(graph_database) as db:
            snapshot = GraphService(db, compiled.schema_name, kb_id=kb.kb_id).get_snapshot()
        assert snapshot["checkpoint"]["applied_sequence"] == 1 and snapshot["checkpoint"]["applied_batch_id"] == batch_id
        by_label = {concept["label"]: concept for concept in snapshot["concepts"]}
        assert set(by_label) == {"Sample", "sample (copy)"}
        sample = by_label["Sample"]
        assert sample["amount"] == 0 and type(sample["amount"]) is int and sample["verified"] is False
        assert sample["domain"] == ["Soil"] and sample["wiki_content"] == "stored:See [b](#concept-b)."
        assert by_label["sample (copy)"]["is_unplaced"] is True and by_label["sample (copy)"]["position_x"] == -4.5
        assert [arrow["label_forward"] for arrow in snapshot["arrows"]] == ["next to"]
        assert sample["concept_uuid"] == derive_record_uuid(batch_id, "concept", "a")

        # Restart: nothing is activated in memory, only the registry knows the pinned definition.
        custom.deactivate_custom_schema(compiled.schema_name)
        custom.set_custom_schema_loader(knowledgebases.load_custom_template)
        assert schemas.get_graph_schema(compiled.schema_name) is not None
    finally:
        typedb_service.drop_database(graph_database)
        typedb_service.drop_database(registry_database)
