from __future__ import annotations

import io
import json
import urllib.error
import urllib.request
from typing import Any

import pytest

from app.config import Settings
from app.services import kb_transfer_control as control_module
from app.services.kb_transfer_control import KbTransferControlError, accepted_snapshot, convert_wikis

IDENTITY = {"slug": "music", "kb_id": "kb-id", "data_epoch": "epoch-1"}
CHECKPOINT = {"kb_id": "kb-id", "data_epoch": "epoch-1", "applied_sequence": 3, "applied_batch_id": "batch-3"}


class ControlResponse:
    def __init__(self, payload: object) -> None:
        self.payload = json.dumps(payload).encode()

    def __enter__(self) -> ControlResponse:
        return self

    def __exit__(self, *_: object) -> None:
        pass

    def read(self) -> bytes:
        return self.payload


def snapshot_payload(**overrides: Any) -> dict[str, Any]:
    return {
        "status": "ok", "kb_id": "kb-id", "data_epoch": "epoch-1", "accepted_sequence": 5, "checkpoint": CHECKPOINT,
        "concepts": [{"concept_uuid": "a", "label": "A"}], "arrows": [], **overrides,
    }


def install(monkeypatch: pytest.MonkeyPatch, reply: Any) -> list[tuple[urllib.request.Request, float]]:
    calls: list[tuple[urllib.request.Request, float]] = []

    def urlopen(request: urllib.request.Request, timeout: float) -> ControlResponse:
        calls.append((request, timeout))
        result = reply(request) if callable(reply) else reply
        if isinstance(result, Exception):
            raise result
        return ControlResponse(result)

    monkeypatch.setattr(urllib.request, "urlopen", urlopen)
    return calls


def http_error(status: int, body: object) -> urllib.error.HTTPError:
    return urllib.error.HTTPError("http://hocuspocus/x", status, "error", {}, io.BytesIO(json.dumps(body).encode()))  # type: ignore[arg-type]


def test_accepted_snapshot_sends_identity_receipt_and_service_token_only(monkeypatch: pytest.MonkeyPatch) -> None:
    settings = Settings(room_eviction_drain_timeout_ms=2_000, room_store_settle_timeout_ms=10_000)
    monkeypatch.setattr(control_module, "get_settings", lambda: settings)
    calls = install(monkeypatch, snapshot_payload())
    receipt = {"kb_id": "kb-id", "data_epoch": "epoch-1", "accepted_sequence": 5, "applied_sequence": 1, "batch_id": "b"}

    snapshot = accepted_snapshot(IDENTITY, receipt)

    request, timeout = calls[0]
    assert request.method == "POST"
    assert request.full_url.endswith("/accepted-snapshot/kb-music")
    assert request.get_header("Authorization") == f"Bearer {settings.hocuspocus_service_token}"
    assert json.loads(request.data) == {
        "kb_id": "kb-id", "data_epoch": "epoch-1",
        "receipt": {"kb_id": "kb-id", "data_epoch": "epoch-1", "accepted_sequence": 5},
    }
    assert timeout == settings.hocuspocus_unload_timeout_seconds
    assert snapshot == {
        "concepts": [{"concept_uuid": "a", "label": "A"}], "arrows": [], "checkpoint": CHECKPOINT, "accepted_sequence": 5,
    }


def test_accepted_snapshot_without_receipt_and_with_unsafe_slug_is_encoded(monkeypatch: pytest.MonkeyPatch) -> None:
    calls = install(monkeypatch, snapshot_payload())
    accepted_snapshot({**IDENTITY, "slug": "a/b?c"})
    request, _ = calls[0]
    assert request.full_url.endswith("/accepted-snapshot/kb-a%2Fb%3Fc")
    assert "receipt" not in json.loads(request.data)


@pytest.mark.parametrize("identity", [
    {}, {"slug": "music", "kb_id": "kb-id"}, {"slug": "", "kb_id": "kb-id", "data_epoch": "e"},
    {"slug": "music", "kb_id": 1, "data_epoch": "e"},
])
def test_accepted_snapshot_requires_a_complete_identity_before_any_request(
    monkeypatch: pytest.MonkeyPatch, identity: dict[str, Any],
) -> None:
    calls = install(monkeypatch, snapshot_payload())
    with pytest.raises(ValueError):
        accepted_snapshot(identity)
    assert calls == []


def test_accepted_snapshot_rejects_a_foreign_or_malformed_receipt_without_asking(monkeypatch: pytest.MonkeyPatch) -> None:
    calls = install(monkeypatch, snapshot_payload())
    with pytest.raises(KbTransferControlError) as foreign:
        accepted_snapshot(IDENTITY, {"kb_id": "kb-id", "data_epoch": "epoch-2", "accepted_sequence": 1})
    assert foreign.value.code == "CHECKPOINT_MISMATCH"
    for receipt in ({"kb_id": "kb-id", "data_epoch": "epoch-1"}, {"kb_id": "kb-id", "data_epoch": "epoch-1", "accepted_sequence": -1},
                    {"kb_id": "kb-id", "data_epoch": "epoch-1", "accepted_sequence": True}):
        with pytest.raises(ValueError):
            accepted_snapshot(IDENTITY, receipt)
    assert calls == []


@pytest.mark.parametrize("override", [
    {"kb_id": "replacement"}, {"data_epoch": "epoch-2"}, {"status": "error"},
    {"checkpoint": {**CHECKPOINT, "data_epoch": "epoch-2"}}, {"checkpoint": {**CHECKPOINT, "applied_sequence": 9}},
    {"checkpoint": None}, {"accepted_sequence": "5"}, {"accepted_sequence": True}, {"accepted_sequence": 2},
    {"concepts": {}}, {"arrows": [1]}, {"concepts": [None]},
])
def test_accepted_snapshot_refuses_a_response_for_another_stream_or_below_the_checkpoint(
    monkeypatch: pytest.MonkeyPatch, override: dict[str, Any],
) -> None:
    install(monkeypatch, snapshot_payload(**override))
    with pytest.raises(KbTransferControlError, match="Invalid"):
        accepted_snapshot(IDENTITY)


def test_accepted_snapshot_refuses_a_response_before_the_requested_receipt(monkeypatch: pytest.MonkeyPatch) -> None:
    install(monkeypatch, snapshot_payload(accepted_sequence=5))
    receipt = {"kb_id": "kb-id", "data_epoch": "epoch-1", "accepted_sequence": 6}
    with pytest.raises(KbTransferControlError) as error:
        accepted_snapshot(IDENTITY, receipt)
    assert error.value.code == "RECEIPT_NOT_REACHED"


def test_control_failures_keep_a_closed_code_and_no_response_detail(monkeypatch: pytest.MonkeyPatch) -> None:
    install(monkeypatch, lambda _request: http_error(409, {"status": "error", "errorCode": "CHECKPOINT_MISMATCH", "detail": "secret-host"}))
    with pytest.raises(KbTransferControlError) as mismatch:
        accepted_snapshot(IDENTITY)
    assert (mismatch.value.code, mismatch.value.status) == ("CHECKPOINT_MISMATCH", 409)
    assert "secret-host" not in str(mismatch.value)

    install(monkeypatch, lambda _request: http_error(503, "not an object"))
    with pytest.raises(KbTransferControlError) as unknown:
        accepted_snapshot(IDENTITY)
    assert (unknown.value.code, unknown.value.status) == (None, 503)

    install(monkeypatch, lambda _request: http_error(503, {"errorCode": "bad code with spaces and secret-host"}))
    with pytest.raises(KbTransferControlError) as unsafe:
        accepted_snapshot(IDENTITY)
    assert unsafe.value.code is None
    assert "secret-host" not in str(unsafe.value)

    install(monkeypatch, lambda _request: urllib.error.URLError("connection refused secret-host"))
    with pytest.raises(KbTransferControlError) as unreachable:
        accepted_snapshot(IDENTITY)
    assert unreachable.value.status is None
    assert "secret-host" not in str(unreachable.value)

    install(monkeypatch, [1, 2])
    with pytest.raises(KbTransferControlError, match="Invalid"):
        accepted_snapshot(IDENTITY)


DOCUMENTS = [{"id": "uuid-a", "markdown": "[[B]]"}, {"id": "uuid-b", "markdown": ""}]
TARGETS = [{"id": "uuid-b", "title": "B", "file_id": "c2"}, {"title": "Hidden", "file_id": None}]


def conversion_payload(direction: str = "export", **overrides: Any) -> dict[str, Any]:
    documents = [
        {"id": "uuid-a", "status": "ok", "markdown": "[B](#concept-c2)", "links_converted": 1, "warnings": [], "errors": []},
        {"id": "uuid-b", "status": "error", "markdown": None, "links_converted": 0, "warnings": [],
         "errors": [{"code": "unsupported_markdown", "message": "no"}]},
    ]
    return {"status": "ok", "direction": direction, "documents": documents, **overrides}


def test_convert_wikis_sends_only_the_requested_texts_and_target_facts(monkeypatch: pytest.MonkeyPatch) -> None:
    calls = install(monkeypatch, conversion_payload())
    results = convert_wikis(
        "export", [{**DOCUMENTS[0], "extra": "dropped"}, DOCUMENTS[1]],
        [{**TARGETS[0], "label": "dropped"}, TARGETS[1]],
    )
    request, _ = calls[0]
    assert request.full_url.endswith("/wiki-conversion")
    assert request.get_header("Authorization").startswith("Bearer ")
    assert json.loads(request.data) == {"direction": "export", "documents": DOCUMENTS, "targets": TARGETS}
    assert [result["id"] for result in results] == ["uuid-a", "uuid-b"]
    assert results[0]["markdown"] == "[B](#concept-c2)"
    assert results[1]["status"] == "error"


@pytest.mark.parametrize("override", [
    {"direction": "import"}, {"status": "error"}, {"documents": "x"},
    {"documents": conversion_payload()["documents"][:1]},
    {"documents": list(reversed(conversion_payload()["documents"]))},
    {"documents": [{"id": "uuid-a", "status": "ok", "markdown": 1}, conversion_payload()["documents"][1]]},
    {"documents": [{"id": "uuid-a", "status": "maybe", "markdown": "x"}, conversion_payload()["documents"][1]]},
])
def test_convert_wikis_refuses_responses_that_do_not_answer_the_request(
    monkeypatch: pytest.MonkeyPatch, override: dict[str, Any],
) -> None:
    install(monkeypatch, conversion_payload(**override))
    with pytest.raises(KbTransferControlError, match="Invalid"):
        convert_wikis("export", DOCUMENTS, TARGETS)


@pytest.mark.parametrize(("direction", "documents", "targets"), [
    ("sideways", DOCUMENTS, TARGETS),
    ("export", [{"id": "a"}], TARGETS),
    ("export", [{"id": "a", "markdown": 1}], TARGETS),
    ("export", [{"id": "a", "markdown": ""}, {"id": "a", "markdown": ""}], TARGETS),
    ("export", DOCUMENTS, [{"file_id": "c1"}]),
    ("export", DOCUMENTS, [{"title": "B", "file_id": 3}]),
    ("export", "text", TARGETS),
])
def test_convert_wikis_validates_inputs_before_any_request(
    monkeypatch: pytest.MonkeyPatch, direction: str, documents: Any, targets: Any,
) -> None:
    calls = install(monkeypatch, conversion_payload())
    with pytest.raises(ValueError):
        convert_wikis(direction, documents, targets)  # type: ignore[arg-type]
    assert calls == []


def test_convert_wikis_reports_invalid_requests_by_closed_code(monkeypatch: pytest.MonkeyPatch) -> None:
    install(monkeypatch, lambda _request: http_error(413, {"status": "error", "errorCode": "PAYLOAD_TOO_LARGE"}))
    with pytest.raises(KbTransferControlError) as error:
        convert_wikis("import", DOCUMENTS, TARGETS)
    assert (error.value.code, error.value.status) == ("PAYLOAD_TOO_LARGE", 413)
