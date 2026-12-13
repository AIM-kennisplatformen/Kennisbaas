"""HTTP contract of the portable ``.kb.yaml`` transfer routes.

The services behind the routes (create, canvas preview, export, registry) have
their own tests; here they are replaced by recording fakes so these tests prove
only what the routes own: access before reading, bounded uploads, status and
error shapes, headers, and that a failure is never reported as a bad file.
"""

from __future__ import annotations

import json
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from httpx import ASGITransport, AsyncClient
from pytest_bdd import given, parsers, scenarios, then, when
from type_bridge_core import VersionError

from app import main
from app.models import schemas as model_schemas
from app.portable.errors import TransferError
from app.portable.limits import MAX_FILE_BYTES, MAX_ISSUES
from app.routers import kb_transfer, knowledgebases, schema
from app.services import kb_custom_schema
from app.services.kb_custom_schema import CustomSchemaBuildError, CustomSchemaUnavailableError
from app.services.kb_import_registry import (
    ImportJobStatus,
    OperationNotFoundError,
    PreviewExpiredError,
    PreviewNotFoundError,
)
from app.services.kb_transfer_control import KbTransferControlError
from app.services.knowledgebase import KnowledgebaseRecord
from app.services.user_registry import UserRecord
from app.utils.auth import create_user_access_token

scenarios("features/kb-transfer-api.feature")

BASE = "/registry/knowledgebases"
YAML = b"format: kennisbaas.kb\nversion: 1\n"


# ── Fixture: the production routers over recording fakes ─────────


@dataclass
class Transfer:
    app: FastAPI
    state: Any
    calls: list[tuple[str, tuple[Any, ...], dict[str, Any]]] = field(default_factory=list)
    failures: dict[str, Exception] = field(default_factory=dict)
    operations: dict[str, tuple[str, ImportJobStatus]] = field(default_factory=dict)
    export_result: SimpleNamespace = field(
        default_factory=lambda: SimpleNamespace(payload=b"format: kennisbaas.kb\n", filename="music-schema.kb.yaml", warnings=[])
    )

    def names(self) -> list[str]:
        return [name for name, _args, _kwargs in self.calls]

    def args(self, name: str) -> tuple[Any, ...]:
        return next(args for call, args, _kwargs in self.calls if call == name)

    def client(self) -> TestClient:
        return TestClient(self.app, raise_server_exceptions=False)

    def headers(self, user_id: str) -> dict[str, str]:
        user = self.state.users.users[user_id]
        token = create_user_access_token(
            user_id=user.user_id, email=user.email, name=user.name, is_admin=user.is_admin,
        )
        return {"Authorization": f"Bearer {token}"}

    def seed_operation(self, owner: str, status: str, **extra: Any) -> str:
        record = None
        if status == "ready":
            record = KnowledgebaseRecord("kb-new", "Field research", "field-research", "custom_" + "a" * 32)
        self.operations["op-1"] = (
            owner,
            ImportJobStatus("op-1", status, extra.pop("cleanup_state", "none"), extra.pop("failure_code", None),
                            extra.pop("failure_message", None), record),
        )
        return "op-1"


@pytest.fixture
def transfer(backend_state: Any, monkeypatch: pytest.MonkeyPatch) -> Transfer:
    state = backend_state
    state.users.users["other-admin"] = UserRecord("other-admin", "other-admin@example.com", "Other", True)
    # The transfer router goes first, exactly as in production, so these tests
    # also prove it is not shadowed by the ``/{kb_id}`` routes.
    app = FastAPI()
    app.include_router(kb_transfer.router, prefix=BASE)
    app.include_router(knowledgebases.router, prefix=BASE)
    app.include_router(schema.router)
    fakes = Transfer(app=app, state=state)

    def recorded(name: str, result: Callable[..., Any]) -> Callable[..., Any]:
        def call(*args: Any, **kwargs: Any) -> Any:
            fakes.calls.append((name, args, kwargs))
            if name in fakes.failures:
                raise fakes.failures[name]
            return result(*args, **kwargs)
        return call

    def confirm(preview_id: str, user_id: str) -> ImportJobStatus:
        operation = f"op-{preview_id}"
        fakes.operations.setdefault(operation, (user_id, ImportJobStatus(operation, "queued", "none", None, None, None)))
        return fakes.operations[operation][1]

    def status(operation_id: str, user_id: str) -> ImportJobStatus:
        owner, job = fakes.operations.get(operation_id, (None, None))
        if owner != user_id or job is None:
            raise OperationNotFoundError("Import operation was not found.")
        return job

    monkeypatch.setattr(kb_transfer, "knowledgebase_service", state.knowledgebases)
    monkeypatch.setattr(kb_transfer, "kb_create_import", SimpleNamespace(
        preview_create=recorded("preview_create", lambda _raw, _name, mode, _user: {"preview_id": "preview-1", "mode": mode}),
        confirm_create=recorded("confirm_create", confirm),
    ))
    monkeypatch.setattr(kb_transfer, "kb_import_registry", SimpleNamespace(get_status=recorded("get_status", status)))
    monkeypatch.setattr(kb_transfer, "kb_canvas_import", SimpleNamespace(
        preview_canvas=recorded("preview_canvas", lambda *_args: {"preview_id": "preview-1", "graph": {"concepts": [], "arrows": []}}),
        recheck_canvas=recorded("recheck_canvas", lambda *_args: None),
    ))
    monkeypatch.setattr(kb_transfer, "kb_export", SimpleNamespace(
        export_knowledgebase=recorded("export_knowledgebase", lambda *_args, **_kwargs: fakes.export_result),
    ))
    monkeypatch.setattr(schema, "knowledgebase_service", state.knowledgebases)
    monkeypatch.setattr(schema, "graph_subset_service", state.graph_subsets)
    return fakes


@pytest.fixture
def ctx() -> dict[str, Any]:
    return {}


# ── Access comes before the body ─────────────────────────────────


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("POST", f"{BASE}/import-previews?name=X&mode=schema_only"),
        ("POST", f"{BASE}/import-previews/p1/confirm"),
        ("GET", f"{BASE}/import-operations/op-1"),
        ("POST", f"{BASE}/kb-music/import-previews?team_id=team-a"),
        ("POST", f"{BASE}/kb-music/import-previews/p1/recheck"),
        ("POST", f"{BASE}/kb-music/exports"),
    ],
)
def test_every_route_requires_an_account_before_reading_anything(transfer: Transfer, method: str, path: str) -> None:
    # A body that no parser could accept: a 422 here would prove it was read first.
    response = transfer.client().request(method, path, content=b"{not json \xff")

    assert response.status_code == 401
    assert response.headers["x-auth-error-code"] == "MISSING_TOKEN"
    assert transfer.calls == []


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("POST", f"{BASE}/import-previews?name=X&mode=schema_only"),
        ("POST", f"{BASE}/import-previews/p1/confirm"),
        ("GET", f"{BASE}/import-operations/op-1"),
    ],
)
def test_creation_routes_are_admin_only(transfer: Transfer, method: str, path: str) -> None:
    response = transfer.client().request(method, path, headers=transfer.headers("member"), content=YAML)

    assert response.status_code == 403
    assert response.headers["x-auth-error-code"] == "ADMIN_REQUIRED"
    assert transfer.calls == []


@pytest.mark.asyncio
async def test_an_unauthorized_upload_is_never_read(transfer: Transfer) -> None:
    sent = 0

    async def body() -> AsyncIterator[bytes]:
        nonlocal sent
        for _ in range(8):
            sent += 1
            yield b"x" * 1024

    async with AsyncClient(transport=ASGITransport(app=transfer.app), base_url="http://test") as client:
        refused = await client.post(
            f"{BASE}/import-previews?name=X&mode=schema_only", content=body(), headers=transfer.headers("member")
        )
        outsider = await client.post(
            f"{BASE}/kb-music/import-previews?team_id=team-a", content=body(), headers=transfer.headers("outsider")
        )

    assert (refused.status_code, outsider.status_code) == (403, 403)
    assert sent == 0
    assert transfer.calls == []


# ── Bounded uploads ──────────────────────────────────────────────


@pytest.mark.asyncio
@pytest.mark.parametrize("path", [f"{BASE}/import-previews?name=X&mode=schema_only", f"{BASE}/kb-music/import-previews?team_id=team-a"])
async def test_an_upload_stops_being_read_at_the_limit(transfer: Transfer, path: str) -> None:
    sent = 0
    chunk = b"x" * (1024 * 1024)

    async def body() -> AsyncIterator[bytes]:
        nonlocal sent
        for _ in range(MAX_FILE_BYTES // len(chunk) * 4):
            sent += 1
            yield chunk

    async with AsyncClient(transport=ASGITransport(app=transfer.app), base_url="http://test") as client:
        response = await client.post(path, content=body(), headers=transfer.headers("admin"))

    assert response.status_code == 413
    assert response.json()["detail"]["issues"][0]["code"] == "file_too_large"
    assert sent <= MAX_FILE_BYTES // len(chunk) + 1  # the chunk that crossed the limit, nothing after
    assert transfer.calls == []


def test_a_declared_oversize_upload_is_refused_without_reading(transfer: Transfer) -> None:
    response = transfer.client().post(
        f"{BASE}/import-previews?name=X&mode=schema_only",
        content=b"x" * (MAX_FILE_BYTES + 1),
        headers=transfer.headers("admin"),
    )

    assert response.status_code == 413
    assert transfer.calls == []


def test_a_file_at_the_limit_reaches_the_service_unchanged(transfer: Transfer) -> None:
    raw = b"#" * MAX_FILE_BYTES
    response = transfer.client().post(
        f"{BASE}/import-previews?name=Field%20research&mode=schema_and_data", content=raw, headers=transfer.headers("admin"),
    )

    assert response.status_code == 200
    (sent, name, mode, user_id) = transfer.args("preview_create")
    assert sent == raw
    assert (name, mode, user_id) == ("Field research", "schema_and_data", "admin")


# ── Create from file ─────────────────────────────────────────────


@pytest.mark.parametrize(
    ("query", "path"),
    [("name=X&mode=everything", "/mode"), ("name=X", "/mode"), ("mode=schema_only", "/name"), ("name=%20%20&mode=schema_only", "/name")],
)
def test_preview_parameters_are_checked_before_the_file_is_read(transfer: Transfer, query: str, path: str) -> None:
    response = transfer.client().post(f"{BASE}/import-previews?{query}", content=YAML, headers=transfer.headers("admin"))

    assert response.status_code == 422
    assert [issue["path"] for issue in response.json()["detail"]["issues"]] == [path]
    assert transfer.calls == []


def test_a_preview_is_private_and_returned_as_the_service_built_it(transfer: Transfer) -> None:
    response = transfer.client().post(
        f"{BASE}/import-previews?name=X&mode=schema_only", content=YAML, headers=transfer.headers("admin")
    )

    assert response.status_code == 200
    assert response.json() == {"preview_id": "preview-1", "mode": "schema_only"}
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["content-type"] == "application/json"


def test_a_rejected_file_is_a_422_with_its_located_issues(transfer: Transfer) -> None:
    issues = [{"code": "unknown_field", "path": "/graph/concepts/2/attributes/tempo", "line": 14, "column": 7, "message": "Unknown field."}]
    transfer.failures["preview_create"] = TransferError(issues, truncated=True)

    response = transfer.client().post(
        f"{BASE}/import-previews?name=X&mode=schema_only", content=YAML, headers=transfer.headers("admin")
    )

    assert response.status_code == 422
    assert response.json() == {"detail": {"issues": issues, "truncated": True}}


def test_an_oversized_file_reported_by_the_codec_is_a_413(transfer: Transfer) -> None:
    transfer.failures["preview_create"] = TransferError(
        [{"code": "file_too_large", "path": "/", "message": "Too large."}], status=413
    )

    response = transfer.client().post(
        f"{BASE}/import-previews?name=X&mode=schema_only", content=YAML, headers=transfer.headers("admin")
    )

    assert response.status_code == 413
    assert response.json()["detail"]["truncated"] is False


def test_an_unavailable_pinned_schema_is_an_author_visible_422(transfer: Transfer) -> None:
    issue = {"code": "revision_unavailable", "path": "/schema/source/platform_revision", "message": "Not installed."}
    transfer.failures["preview_create"] = CustomSchemaUnavailableError([issue])

    response = transfer.client().post(
        f"{BASE}/import-previews?name=X&mode=schema_only", content=YAML, headers=transfer.headers("admin")
    )

    assert response.status_code == 422
    assert response.json()["detail"] == {"issues": [issue], "truncated": False}


def test_more_issues_than_the_cap_are_cut_and_flagged(transfer: Transfer) -> None:
    transfer.failures["preview_create"] = CustomSchemaUnavailableError(
        [{"code": "invalid_value", "path": f"/{index}", "message": "No."} for index in range(MAX_ISSUES + 5)]
    )

    response = transfer.client().post(
        f"{BASE}/import-previews?name=X&mode=schema_only", content=YAML, headers=transfer.headers("admin")
    )

    detail = response.json()["detail"]
    assert len(detail["issues"]) == MAX_ISSUES
    assert detail["truncated"] is True


@pytest.mark.parametrize(
    "failure",
    [
        KbTransferControlError("collaboration at http://internal-host:1235 refused", code=None, status=500),
        VersionError("internal-database-host is unreachable"),
        CustomSchemaBuildError("typedb console failed at /srv/secret"),
        TimeoutError("internal-database-host timed out"),
        RuntimeError("Isolation conflict while committing"),
    ],
    ids=["collaboration", "database", "toolchain", "timeout", "registry-conflict"],
)
def test_infrastructure_failures_are_503_and_never_a_bad_file(transfer: Transfer, failure: Exception) -> None:
    transfer.failures["preview_create"] = failure

    response = transfer.client().post(
        f"{BASE}/import-previews?name=X&mode=schema_only", content=YAML, headers=transfer.headers("admin")
    )

    assert response.status_code == 503
    assert response.json() == {"detail": "Import and export services are temporarily unavailable."}
    assert response.headers["retry-after"]


def test_a_programming_error_is_a_plain_500_without_details(transfer: Transfer) -> None:
    transfer.failures["preview_create"] = RuntimeError("internal-database-host exploded")

    response = transfer.client().post(
        f"{BASE}/import-previews?name=X&mode=schema_only", content=YAML, headers=transfer.headers("admin")
    )

    assert response.status_code == 500
    assert "internal-database-host" not in response.text


# ── Confirmation and status ──────────────────────────────────────


def test_confirming_twice_returns_the_same_operation(transfer: Transfer) -> None:
    client, headers = transfer.client(), transfer.headers("admin")

    first = client.post(f"{BASE}/import-previews/preview-1/confirm", headers=headers)
    again = client.post(f"{BASE}/import-previews/preview-1/confirm", headers=headers)

    assert first.status_code == again.status_code == 202
    assert first.json() == again.json()
    assert set(first.json()) == {"operation_id", "status", "status_url"}
    assert first.json()["status_url"] == f"{BASE}/import-operations/{first.json()['operation_id']}"
    assert first.headers["cache-control"] == "no-store"


@pytest.mark.parametrize(
    ("failure", "expected"),
    [(PreviewExpiredError("x"), 410), (PreviewNotFoundError("x"), 404), (HTTPException(409, "conflict"), 409)],
)
def test_confirmation_failures_keep_their_status(transfer: Transfer, failure: Exception, expected: int) -> None:
    transfer.failures["confirm_create"] = failure

    response = transfer.client().post(f"{BASE}/import-previews/preview-1/confirm", headers=transfer.headers("admin"))

    assert response.status_code == expected
    assert isinstance(response.json()["detail"], str)


def test_an_unreasonable_identifier_is_not_found_without_asking_the_registry(transfer: Transfer) -> None:
    response = transfer.client().get(f"{BASE}/import-operations/{'a' * 500}", headers=transfer.headers("admin"))

    assert response.status_code == 404
    assert transfer.calls == []


def test_a_pending_operation_has_no_knowledgebase(transfer: Transfer) -> None:
    for status in ("queued", "provisioning"):
        transfer.seed_operation("admin", status)
        response = transfer.client().get(f"{BASE}/import-operations/op-1", headers=transfer.headers("admin"))

        assert response.json() == {"operation_id": "op-1", "status": status}


def test_a_ready_operation_carries_the_new_knowledgebase(transfer: Transfer) -> None:
    transfer.seed_operation("admin", "ready")

    response = transfer.client().get(f"{BASE}/import-operations/op-1", headers=transfer.headers("admin"))

    assert response.json() == {
        "operation_id": "op-1",
        "status": "ready",
        "knowledgebase": {
            "kb_id": "kb-new", "name": "Field research", "slug": "field-research",
            "schema_name": "custom_" + "a" * 32, "is_published": False,
        },
    }
    assert response.headers["cache-control"] == "no-store"


def test_a_ready_operation_whose_knowledgebase_was_deleted_is_gone(transfer: Transfer) -> None:
    transfer.seed_operation("admin", "ready")
    owner, job = transfer.operations["op-1"]
    transfer.operations["op-1"] = (owner, ImportJobStatus(job.operation_id, "ready", "none", None, None, None))

    response = transfer.client().get(f"{BASE}/import-operations/op-1", headers=transfer.headers("admin"))

    assert response.status_code == 410


def test_a_failed_operation_reports_failure_and_cleanup(transfer: Transfer) -> None:
    transfer.seed_operation("admin", "failed", failure_code="provisioning_failed", failure_message="Provisioning failed.", cleanup_state="pending")

    response = transfer.client().get(f"{BASE}/import-operations/op-1", headers=transfer.headers("admin"))

    assert response.json() == {
        "operation_id": "op-1", "status": "failed", "failure_code": "provisioning_failed",
        "failure_message": "Provisioning failed.", "cleanup_state": "pending",
    }


def test_status_is_unavailable_not_missing_while_the_registry_is_down(transfer: Transfer) -> None:
    transfer.failures["get_status"] = VersionError("internal-database-host")

    response = transfer.client().get(f"{BASE}/import-operations/op-1", headers=transfer.headers("admin"))

    assert response.status_code == 503


# ── Canvas preview and recheck ───────────────────────────────────


@pytest.mark.parametrize(
    ("user", "query", "expected"),
    [("member", "", 403), ("member", "?team_id=team-b", 403), ("outsider", "?team_id=team-a", 403)],
    ids=["no-team", "other-team", "outsider"],
)
def test_a_member_cannot_target_a_team_they_cannot_enter(transfer: Transfer, user: str, query: str, expected: int) -> None:
    response = transfer.client().post(f"{BASE}/kb-music/import-previews{query}", content=YAML, headers=transfer.headers(user))

    assert response.status_code == expected
    assert transfer.calls == []


def test_a_missing_knowledgebase_is_not_found_before_the_upload_is_read(transfer: Transfer) -> None:
    response = transfer.client().post(f"{BASE}/kb-gone/import-previews?team_id=team-a", content=YAML, headers=transfer.headers("member"))

    assert response.status_code == 404
    assert transfer.calls == []


def test_an_eligible_member_hands_the_raw_file_to_the_canvas_service(transfer: Transfer) -> None:
    response = transfer.client().post(f"{BASE}/kb-music/import-previews?team_id=team-a", content=YAML, headers=transfer.headers("member"))

    assert response.status_code == 200
    assert response.json()["preview_id"] == "preview-1"
    assert response.headers["cache-control"] == "no-store"
    raw, kb_id, user, team_id = transfer.args("preview_canvas")
    assert (raw, kb_id, user.user_id, team_id) == (YAML, "kb-music", "member", "team-a")


def test_an_administrator_is_left_to_the_canvas_service_to_authorize(transfer: Transfer) -> None:
    transfer.client().post(f"{BASE}/kb-music/import-previews", content=YAML, headers=transfer.headers("admin"))

    raw, kb_id, user, team_id = transfer.args("preview_canvas")
    assert (kb_id, user.user_id, team_id) == ("kb-music", "admin", None)


@pytest.mark.parametrize(
    "failure",
    [HTTPException(403, "Access denied."), HTTPException(409, "Destination changed."), TransferError([{"code": "unknown_type", "path": "/graph", "message": "No."}])],
)
def test_canvas_service_failures_keep_their_status(transfer: Transfer, failure: Exception) -> None:
    transfer.failures["preview_canvas"] = failure
    expected = failure.status_code if isinstance(failure, HTTPException) else 422

    response = transfer.client().post(f"{BASE}/kb-music/import-previews?team_id=team-a", content=YAML, headers=transfer.headers("member"))

    assert response.status_code == expected


def test_a_valid_recheck_is_an_empty_204_and_never_reads_a_body(transfer: Transfer) -> None:
    response = transfer.client().post(f"{BASE}/kb-music/import-previews/preview-1/recheck", content=b"\xff", headers=transfer.headers("member"))

    assert response.status_code == 204
    assert response.content == b""
    kb_id, preview_id, user = transfer.args("recheck_canvas")
    assert (kb_id, preview_id, user.user_id) == ("kb-music", "preview-1", "member")


@pytest.mark.parametrize(
    ("failure", "expected"),
    [(HTTPException(409, "Destination changed."), 409), (PreviewExpiredError("x"), 410), (PreviewNotFoundError("x"), 404), (HTTPException(403, "Access denied."), 403)],
)
def test_recheck_failures_keep_their_status(transfer: Transfer, failure: Exception, expected: int) -> None:
    transfer.failures["recheck_canvas"] = failure

    response = transfer.client().post(f"{BASE}/kb-music/import-previews/preview-1/recheck", headers=transfer.headers("member"))

    assert response.status_code == expected


# ── Export ───────────────────────────────────────────────────────


def _export(transfer: Transfer, body: Any, user: str = "member") -> Any:
    content = body if isinstance(body, bytes) else json.dumps(body).encode()
    return transfer.client().post(f"{BASE}/kb-music/exports", content=content, headers=transfer.headers(user))


def test_an_export_is_a_private_yaml_attachment(transfer: Transfer) -> None:
    response = _export(transfer, {"scope": "schema"})

    assert response.status_code == 200
    assert response.content == b"format: kennisbaas.kb\n"
    assert response.headers["content-type"] == "application/yaml"
    assert response.headers["content-disposition"] == 'attachment; filename="music-schema.kb.yaml"'
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["x-content-type-options"] == "nosniff"
    exposed = {name.strip().lower() for name in response.headers["access-control-expose-headers"].split(",")}
    assert exposed == {"content-disposition", "x-kb-export-warnings"}
    assert response.headers["x-kb-export-warnings"] == "[]"


def test_the_request_is_passed_on_with_the_receipt_and_selectors(transfer: Transfer) -> None:
    receipt = {"kb_id": "kb-music", "data_epoch": "epoch-1", "accepted_sequence": 12, "room_generation": "gen-3"}

    _export(transfer, {"scope": "selection", "team_id": "team-a", "concept_ids": ["c1", "c2"], "receipt": receipt})

    _name, args, kwargs = transfer.calls[-1]
    assert (args[0], args[1].user_id) == ("kb-music", "member")
    assert kwargs == {"scope": "selection", "team_id": "team-a", "concept_ids": ("c1", "c2"), "receipt": receipt}


def test_omitted_options_reach_the_service_as_absent(transfer: Transfer) -> None:
    _export(transfer, {"scope": "full"}, user="admin")

    assert transfer.calls[-1][2] == {"scope": "full", "team_id": None, "concept_ids": (), "receipt": None}


@pytest.mark.parametrize(
    ("body", "path"),
    [
        ({"scope": "everything"}, "/scope"),
        ({}, "/scope"),
        ({"scope": "schema", "unexpected": 1}, "/unexpected"),
        ({"scope": "selection", "concept_ids": "c1"}, "/concept_ids"),
        ({"scope": "selection", "concept_ids": [1]}, "/concept_ids/0"),
        ({"scope": "selection", "receipt": {"kb_id": "kb-music", "data_epoch": "e", "accepted_sequence": "7"}}, "/receipt/accepted_sequence"),
        ({"scope": "selection", "receipt": {"kb_id": "kb-music", "data_epoch": "e", "accepted_sequence": -1}}, "/receipt/accepted_sequence"),
        ({"scope": "selection", "receipt": {"kb_id": "kb-music", "accepted_sequence": 1}}, "/receipt/data_epoch"),
    ],
)
def test_an_invalid_export_request_is_a_located_422_without_echoing_input(transfer: Transfer, body: Any, path: str) -> None:
    response = _export(transfer, body)

    assert response.status_code == 422
    detail = response.json()["detail"]
    assert path in [issue["path"] for issue in detail["issues"]]
    assert detail["truncated"] is False
    assert transfer.calls == []


def test_an_unreadable_export_request_is_a_422(transfer: Transfer) -> None:
    response = _export(transfer, b"{not json")

    assert response.status_code == 422
    assert response.json()["detail"]["issues"][0]["code"] == "invalid_request"


def test_an_oversized_export_request_is_a_413(transfer: Transfer) -> None:
    response = _export(transfer, b" " * (kb_transfer.MAX_REQUEST_JSON_BYTES + 1))

    assert response.status_code == 413
    assert transfer.calls == []


def test_export_warnings_are_summarized_without_messages_or_identifiers(transfer: Transfer) -> None:
    transfer.export_result.warnings = [
        {"code": "wiki_link_unresolved", "count": 2, "message": "Link to 'Secret plan' was flattened", "target_id": "concept-77"},
        {"code": "wiki_link_unresolved", "message": "Another private title"},
        {"code": "Not A Code!", "message": "free text"},
        {"message": "no code at all"},
        {"code": "selection_missing", "count": 0},
    ]

    response = _export(transfer, {"scope": "schema"})

    summary = response.headers["x-kb-export-warnings"]
    assert json.loads(summary) == [
        {"code": "other", "count": 2},
        {"code": "selection_missing", "count": 1},
        {"code": "wiki_link_unresolved", "count": 3},
    ]
    assert "Secret" not in summary and "concept-77" not in summary and "private" not in summary


def test_the_warning_header_is_bounded(transfer: Transfer) -> None:
    transfer.export_result.warnings = [{"code": f"warning_{index:03d}", "count": 10**9} for index in range(500)]

    response = _export(transfer, {"scope": "schema"})

    assert len(json.loads(response.headers["x-kb-export-warnings"])) == kb_transfer.MAX_WARNING_CODES
    assert len(response.headers["x-kb-export-warnings"]) < 2_000


def test_an_unusual_filename_cannot_inject_headers(transfer: Transfer) -> None:
    transfer.export_result.filename = "café\r\nSet-Cookie: x=1.kb.yaml"

    response = _export(transfer, {"scope": "schema"})

    assert response.status_code == 200
    assert "set-cookie" not in response.headers
    disposition = response.headers["content-disposition"]
    assert "\n" not in disposition and "\r" not in disposition
    assert disposition.startswith('attachment; filename="caf_Set-Cookie_x_1.kb.yaml"; filename*=UTF-8\'\'caf%C3%A9')


@pytest.mark.parametrize(
    ("failure", "expected"),
    [
        (HTTPException(403, "Access denied."), 403),
        (HTTPException(409, "Knowledgebase changed."), 409),
        (KbTransferControlError("x", code="RECEIPT_NOT_REACHED"), 409),
        (KbTransferControlError("x", code="CHECKPOINT_MISMATCH"), 409),
        (KbTransferControlError("collaboration refused", code="SOMETHING_ELSE"), 503),
        (TransferError([{"code": "domain_removed", "path": "/graph/concepts/0", "message": "Removed."}]), 422),
    ],
)
def test_export_failures_keep_their_status(transfer: Transfer, failure: Exception, expected: int) -> None:
    transfer.failures["export_knowledgebase"] = failure

    response = _export(transfer, {"scope": "full"}, user="admin")

    assert response.status_code == expected
    assert "collaboration refused" not in response.text


# ── Routing and wiring ───────────────────────────────────────────


def test_the_literal_segments_are_not_taken_by_the_knowledgebase_routes(transfer: Transfer) -> None:
    transfer.seed_operation("admin", "queued")
    client, headers = transfer.client(), transfer.headers("admin")

    assert client.get(f"{BASE}/import-operations/op-1", headers=headers).json()["status"] == "queued"
    assert client.get(BASE, headers=headers).status_code == 200  # the ordinary list still answers


def test_production_mounts_transfer_ahead_of_the_knowledgebase_routes() -> None:
    app = main.app
    while not isinstance(app, FastAPI):
        app = app.app
    paths = [getattr(route, "path", "") for route in app.routes]

    assert paths.index(f"{BASE}/import-previews") < paths.index(f"{BASE}/{{kb_id}}")
    assert paths.index(f"{BASE}/import-operations/{{operation_id}}") < paths.index(f"{BASE}/{{kb_id}}/teams")


@pytest.mark.asyncio
async def test_startup_installs_the_loader_before_workers_and_stops_workers_before_closing(monkeypatch: pytest.MonkeyPatch) -> None:
    events: list[str] = []

    class Worker:
        def __init__(self, name: str) -> None:
            self.name = name

        def start(self) -> None:
            events.append(f"start {self.name}")
            if self.name == "imports":
                assert kb_custom_schema._loader == main.knowledgebase_service.load_custom_template

        def stop(self) -> None:
            events.append(f"stop {self.name}")

    @asynccontextmanager
    async def listener() -> AsyncIterator[None]:
        events.append("listening")
        yield

    monkeypatch.setattr(main, "_initialize_registry", lambda: events.append("init"))
    monkeypatch.setattr(main, "ChangesRetentionWorker", lambda **_kwargs: Worker("retention"))
    monkeypatch.setattr(main, "ImportCreationWorker", lambda: Worker("imports"))
    monkeypatch.setattr(main, "backup_listener", listener)
    monkeypatch.setattr(main.typedb_service, "close", lambda: events.append("close"))
    monkeypatch.setattr(kb_custom_schema, "_loader", None)

    async with main.lifespan(main.app):
        assert kb_custom_schema._loader == main.knowledgebase_service.load_custom_template

    assert events == ["init", "start retention", "start imports", "listening", "stop imports", "stop retention", "close"]
    assert kb_custom_schema._loader is None


# ── The generic schema endpoint never serves a custom schema ─────


def test_the_anonymous_schema_endpoint_serves_only_shipped_schemas(transfer: Transfer, monkeypatch: pytest.MonkeyPatch) -> None:
    custom = "custom_" + "a" * 32
    # Even a schema that is activated in this process must stay invisible here.
    monkeypatch.setattr(kb_custom_schema, "resolve_custom_schema", lambda name: model_schemas.get_builtin_graph_schema("music"))
    assert model_schemas.get_graph_schema(custom) is not None
    client = transfer.client()

    shipped = client.get("/schema/concept-types", params={"schema_name": "music"})
    hidden = client.get("/schema/concept-types", params={"schema_name": custom})
    unknown = client.get("/schema/concept-types", params={"schema_name": "nothing"})
    catalogue = client.get("/schema/catalog")

    assert shipped.status_code == 200
    assert (hidden.status_code, unknown.status_code) == (404, 404)
    assert hidden.json() == unknown.json() == {"detail": "Schema not found."}
    assert custom not in catalogue.text


# ── Scenarios ────────────────────────────────────────────────────


def _store(ctx: dict[str, Any], response: Any) -> None:
    ctx["response"] = response


@given("the file will be rejected with an unknown field issue")
def _rejected_file(transfer: Transfer) -> None:
    transfer.failures["preview_create"] = TransferError(
        [{"code": "unknown_field", "path": "/graph/concepts/2/attributes/tempo", "line": 14, "column": 7, "message": "Unknown field."}]
    )


@given(parsers.parse('"{user}" has a valid creation preview'))
def _valid_preview(user: str, ctx: dict[str, Any]) -> None:
    ctx["preview"] = "preview-1"


@given(parsers.parse('the operation of "{user}" is ready'))
def _ready_operation(transfer: Transfer, ctx: dict[str, Any], user: str) -> None:
    ctx["operation"] = transfer.seed_operation(user, "ready")


@given(parsers.parse('the operation of "{user}" has failed with code "{code}"'))
def _failed_operation(transfer: Transfer, ctx: dict[str, Any], user: str, code: str) -> None:
    ctx["operation"] = transfer.seed_operation(
        user, "failed", failure_code=code, failure_message="Provisioning failed.", cleanup_state="pending"
    )


@given("the destination changed since the canvas preview")
def _destination_changed(transfer: Transfer) -> None:
    transfer.failures["recheck_canvas"] = HTTPException(409, "The destination changed. Upload the file again.")


@when(parsers.parse('"{user}" uploads a file to preview a new knowledgebase'))
def _upload_for_creation(transfer: Transfer, ctx: dict[str, Any], user: str) -> None:
    _store(ctx, transfer.client().post(
        f"{BASE}/import-previews?name=Field%20research&mode=schema_only", content=YAML, headers=transfer.headers(user),
    ))


@when(parsers.parse('"{user}" confirms the preview twice'))
def _confirm_twice(transfer: Transfer, ctx: dict[str, Any], user: str) -> None:
    client, headers = transfer.client(), transfer.headers(user)
    ctx["confirmations"] = [client.post(f"{BASE}/import-previews/{ctx['preview']}/confirm", headers=headers) for _ in range(2)]
    ctx["operation"] = ctx["confirmations"][0].json()["operation_id"]


@when(parsers.parse('"{user}" checks the operation'))
def _check_operation(transfer: Transfer, ctx: dict[str, Any], user: str) -> None:
    _store(ctx, transfer.client().get(f"{BASE}/import-operations/{ctx['operation']}", headers=transfer.headers(user)))


@when(parsers.parse('"{user}" uploads a file to add copies to the music knowledgebase as team "{team}"'))
def _upload_to_canvas(transfer: Transfer, ctx: dict[str, Any], user: str, team: str) -> None:
    _store(ctx, transfer.client().post(
        f"{BASE}/kb-music/import-previews?team_id={team}", content=YAML, headers=transfer.headers(user),
    ))


@when(parsers.parse('"{user}" rechecks the canvas preview'))
def _recheck(transfer: Transfer, ctx: dict[str, Any], user: str) -> None:
    _store(ctx, transfer.client().post(f"{BASE}/kb-music/import-previews/preview-1/recheck", headers=transfer.headers(user)))


@when(parsers.parse('"{user}" exports the schema of the music knowledgebase'))
def _export_schema(transfer: Transfer, ctx: dict[str, Any], user: str) -> None:
    transfer.export_result.warnings = [
        {"code": "wiki_link_unresolved", "count": 2, "message": "Link to 'Secret plan' was flattened"},
        {"code": "wiki_link_unresolved", "message": "Another private title", "target_id": "concept-77"},
    ]
    _store(ctx, _export(transfer, {"scope": "schema"}, user=user))


@when("an anonymous caller exports the music knowledgebase with an unreadable request")
def _anonymous_export(transfer: Transfer, ctx: dict[str, Any]) -> None:
    _store(ctx, transfer.client().post(f"{BASE}/kb-music/exports", content=b"{not json"))


@then(parsers.parse("the response status is {code:d}"))
def _status(ctx: dict[str, Any], code: int) -> None:
    assert ctx["response"].status_code == code, ctx["response"].text


@then("no import service was called")
def _nothing_called(transfer: Transfer) -> None:
    assert transfer.calls == []


@then(parsers.parse('the response lists the issue "{code}" at "{path}"'))
def _lists_issue(ctx: dict[str, Any], code: str, path: str) -> None:
    issues = ctx["response"].json()["detail"]["issues"]
    assert any(issue["code"] == code and issue["path"] == path and "line" in issue for issue in issues)


@then("the response is not truncated")
def _not_truncated(ctx: dict[str, Any]) -> None:
    assert ctx["response"].json()["detail"]["truncated"] is False


@then("both confirmations answer 202 with the same operation")
def _same_operation(ctx: dict[str, Any]) -> None:
    first, second = ctx["confirmations"]
    assert (first.status_code, second.status_code) == (202, 202)
    assert first.json() == second.json()


@then(parsers.parse('the operation reports "{status}" without a knowledgebase'))
def _pending(transfer: Transfer, ctx: dict[str, Any], status: str) -> None:
    response = transfer.client().get(f"{BASE}/import-operations/{ctx['operation']}", headers=transfer.headers("admin"))
    assert response.json() == {"operation_id": ctx["operation"], "status": status}


@then(parsers.parse('the operation reports "ready" with the new knowledgebase'))
def _ready(ctx: dict[str, Any]) -> None:
    body = ctx["response"].json()
    assert body["status"] == "ready"
    assert body["knowledgebase"]["slug"] == "field-research"


@then(parsers.parse('the operation reports "failed" with failure code "{code}" and cleanup "{cleanup}"'))
def _failed(ctx: dict[str, Any], code: str, cleanup: str) -> None:
    body = ctx["response"].json()
    assert (body["status"], body["failure_code"], body["cleanup_state"]) == ("failed", code, cleanup)
    assert "knowledgebase" not in body


@then(parsers.parse('the preview was prepared for team "{team}"'))
def _prepared_for(transfer: Transfer, team: str) -> None:
    assert transfer.args("preview_canvas")[3] == team


@then(parsers.parse('the response is a "{media_type}" attachment named "{filename}"'))
def _attachment(ctx: dict[str, Any], media_type: str, filename: str) -> None:
    response = ctx["response"]
    assert response.headers["content-type"] == media_type
    assert response.headers["content-disposition"] == f'attachment; filename="{filename}"'


@then("the export warning summary carries counts but no details")
def _warning_summary(ctx: dict[str, Any]) -> None:
    header = ctx["response"].headers["x-kb-export-warnings"]
    assert json.loads(header) == [{"code": "wiki_link_unresolved", "count": 3}]
    assert "Secret" not in header and "concept-77" not in header
