"""Behavior of the ``.kb.yaml`` export: scopes, team visibility, epoch checks and leaks.

The destination read, the accepted snapshot and the headless wiki conversion are
faked at their service boundary; the codec, the catalogue and the importer's
record validator are the real ones, so every exported file must read back and
pass the importer's checks.
"""

from __future__ import annotations

import dataclasses
import re
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi import HTTPException

from app.models.schemas import GRAPH_SCHEMAS
from app.portable.codec import decode
from app.portable.errors import TransferError
from app.services import kb_export
from app.services.graph_subset import SubsetValueRecord, TeamSubsetContext
from app.services.kb_export import export_knowledgebase
from app.services.kb_schema_catalogue import builtin_source, catalogue
from app.services.kb_transfer_control import KbTransferControlError
from app.services.knowledgebase import KnowledgebaseRecord
from app.services.user_registry import UserRecord

ADMIN = UserRecord(user_id="u-admin", email="a@example.org", name="Admin", is_admin=True)
MEMBER = UserRecord(user_id="u-member", email="m@example.org", name="Member", is_admin=False)
RECEIPT = {"kb_id": "kb-1", "data_epoch": "epoch-1", "accepted_sequence": 5}
VOCABULARY = ("Data Quality", "DataOps", "Responsible Data")
TEMPLATE = {
    "format": "kennisbaas.schema-template",
    "version": 1,
    "name": "Field research",
    "concept_types": {"observation": {"attributes": {"sample_count": {"type": "integer"}}}},
}
REVISION = "sha256:" + "a" * 64


@dataclasses.dataclass
class Destination:
    kb: KnowledgebaseRecord
    schema: Any
    subset: TeamSubsetContext
    checkpoint: dict[str, Any] | None


def kb_record(**overrides: Any) -> KnowledgebaseRecord:
    values: dict[str, Any] = {
        "kb_id": "kb-1", "name": "DEMAND", "slug": "demand-kb", "schema_name": "demand", "subset_initialized": True,
    }
    return KnowledgebaseRecord(**{**values, **overrides})


def subset(values: tuple[str, ...] = VOCABULARY, assigned: tuple[str, ...] = ("Data Quality",), field: str | None = "domain") -> TeamSubsetContext:
    return TeamSubsetContext(field, tuple(SubsetValueRecord(f"v{i}", value) for i, value in enumerate(values)), assigned)


def destination(*, checkpoint: bool = True, kb: KnowledgebaseRecord | None = None, schema: str = "demand", context: TeamSubsetContext | None = None, epoch: str = "epoch-1") -> Destination:
    return Destination(
        kb=kb or kb_record(),
        schema=GRAPH_SCHEMAS[schema],
        subset=context or subset(),
        checkpoint={"kb_id": "kb-1", "data_epoch": epoch, "applied_sequence": 4, "applied_batch_id": "b4"} if checkpoint else None,
    )


def concept(uuid: str, type_name: str, label: str, *, x: float | None = 10.0, y: float | None = 20.0, **fields: Any) -> dict[str, Any]:
    return {
        "concept_uuid": uuid, "type_name": type_name, "label": label, "description": "", "position_x": x, "position_y": y,
        "is_unplaced": False, "created_at": "2026-01-01T00:00:00", "updated_at": "2026-01-02T00:00:00",
        "wiki_content": None, "code": None, "domain": [], **fields,
    }


def arrow(uuid: str, source: str, target: str, **fields: Any) -> dict[str, Any]:
    return {
        "arrow_uuid": uuid, "type_name": "demand_arrow", "source_concept_uuid": source, "target_concept_uuid": target,
        "label_forward": "solves", "label_backward": "solved by", "description": "", "flipped_direction": False,
        "code": None, "created_at": "2026-01-01T00:00:00", "updated_at": "2026-01-01T00:00:00", **fields,
    }


def graph_records() -> dict[str, Any]:
    return {
        "concepts": [
            concept("h1", "problem", "Hidden problem", domain=["DataOps"], code="H1"),
            concept("p1", "problem", "Problem A", domain=["Data Quality"], code="P1", wiki_content="See [[Solution S1]] and [[Hidden problem]]."),
            concept("s1", "solution", "Solution S1", x=30.0, y=40.0, domain=["Data Quality", "DataOps"], solution_kind="tool"),
            concept("u1", "unidentified_flying_concept", "Loose idea", x=0.0, y=0.0, is_unplaced=True),
        ],
        "arrows": [
            arrow("a1", "p1", "s1", code="D1"),
            arrow("a2", "p1", "h1"),
            arrow("a3", "s1", "u1", flipped_direction=True, label_forward="inspires", label_backward="inspired by"),
        ],
        "checkpoint": {"kb_id": "kb-1", "data_epoch": "epoch-1", "applied_sequence": 4, "applied_batch_id": "b4"},
        "accepted_sequence": 5,
    }


class Harness:
    """Fakes of the three service boundaries; every call is recorded."""

    def __init__(self, destinations: list[Destination], snapshot: dict[str, Any] | Exception) -> None:
        self.destinations = list(destinations)
        self.snapshot = snapshot
        self.destination_calls: list[tuple[Any, ...]] = []
        self.snapshot_calls: list[tuple[Any, Any]] = []
        self.wiki_calls: list[tuple[str, list[dict[str, str]], list[dict[str, Any]]]] = []
        self.wiki_override: Any = None
        self.validated: list[tuple[Any, Any]] = []

    def get_destination(self, kb_id: str, user: UserRecord, team_id: str | None, checkpoint: bool = False) -> Destination:
        self.destination_calls.append((kb_id, user.user_id, team_id, checkpoint))
        return self.destinations.pop(0) if len(self.destinations) > 1 else self.destinations[0]

    def accepted_snapshot(self, identity: dict[str, Any], receipt: dict[str, Any] | None = None) -> dict[str, Any]:
        self.snapshot_calls.append((identity, receipt))
        if isinstance(self.snapshot, Exception):
            raise self.snapshot
        return self.snapshot

    def convert_wikis(self, direction: str, documents: list[dict[str, str]], targets: list[dict[str, Any]]) -> list[dict[str, Any]]:
        self.wiki_calls.append((direction, documents, targets))
        if self.wiki_override is not None:
            return self.wiki_override(documents)
        by_title = {target["title"]: target.get("file_id") for target in targets}
        results = []
        for document in documents:
            warnings: list[dict[str, Any]] = []

            def link(match: re.Match[str]) -> str:
                title = match.group(1)
                if by_title.get(title):
                    return f"[{title}](#concept-{by_title[title]})"
                warnings.append({"code": "link_excluded", "message": "Link target is not part of this file.", "target": title})
                return title

            markdown = re.sub(r"\[\[([^\]|]+)\]\]", link, document["markdown"])
            results.append({"id": document["id"], "status": "ok", "markdown": markdown, "links_converted": 0, "warnings": warnings, "errors": []})
        return results


@pytest.fixture
def harness(monkeypatch: pytest.MonkeyPatch) -> Harness:
    state = Harness([destination(), destination()], graph_records())
    real_validate = kb_export.validate_graph

    def validate(document: Any, definition: Any, **kwargs: Any) -> Any:
        state.validated.append((document, kwargs))
        return real_validate(document, definition, **kwargs)

    monkeypatch.setattr(kb_export, "get_destination", state.get_destination)
    monkeypatch.setattr(kb_export, "accepted_snapshot", state.accepted_snapshot)
    monkeypatch.setattr(kb_export, "convert_wikis", state.convert_wikis)
    monkeypatch.setattr(kb_export, "validate_graph", validate)
    return state


def read(result: Any) -> dict[str, Any]:
    return decode(result.payload).value


def concept_labels(value: dict[str, Any]) -> list[str]:
    return [item["label"] for item in value["graph"]["concepts"]]


def selection(user: UserRecord = MEMBER, ids: tuple[str, ...] = ("p1", "s1", "u1"), **overrides: Any) -> Any:
    options: dict[str, Any] = {"scope": "selection", "team_id": "team-1", "concept_ids": ids, "receipt": RECEIPT, **overrides}
    return export_knowledgebase("kb-1", user, **options)


# ── schema ───────────────────────────────────────────────────────


def test_schema_export_has_the_full_schema_and_vocabulary_and_never_reads_the_graph(harness: Harness) -> None:
    harness.destinations = [destination(checkpoint=False), destination(checkpoint=False)]

    result = export_knowledgebase("kb-1", MEMBER, scope="schema", team_id="team-1", receipt=RECEIPT)

    value = read(result)
    assert result.filename == "demand-kb-schema.kb.yaml"
    assert result.warnings == []
    assert "graph" not in value
    schema = value["schema"]
    assert schema["source"] == builtin_source(GRAPH_SCHEMAS["demand"])
    assert schema["catalogue"] == catalogue(GRAPH_SCHEMAS["demand"])
    assert set(schema["catalogue"]["concept_types"]) == {"problem", "solution", "unidentified_flying_concept"}
    # The complete vocabulary, not only the labels this team may use.
    assert schema["subset_values"] == list(VOCABULARY)
    assert harness.snapshot_calls == [] and harness.wiki_calls == [] and harness.validated == []
    assert [call[3] for call in harness.destination_calls] == [False, False]


def test_every_scope_exports_the_same_schema(harness: Harness) -> None:
    harness.destinations = [destination(checkpoint=False), destination(checkpoint=False)]
    schema_only = read(export_knowledgebase("kb-1", MEMBER, scope="schema", team_id="team-1"))["schema"]
    harness.destinations = [destination(), destination()]
    picked = read(selection())["schema"]
    harness.destinations = [destination(), destination()]
    whole = read(export_knowledgebase("kb-1", ADMIN, scope="full"))["schema"]

    assert schema_only == picked == whole


def test_subset_vocabulary_can_be_explicitly_empty(harness: Harness) -> None:
    harness.destinations = [destination(checkpoint=False, context=subset(values=(), assigned=()))] * 2

    value = read(export_knowledgebase("kb-1", ADMIN, scope="schema"))

    assert value["schema"]["subset_values"] == []


def test_uninitialized_legacy_vocabulary_exports_the_defaults_initialization_would_seed(harness: Harness) -> None:
    legacy = destination(checkpoint=False, kb=kb_record(subset_initialized=False), context=subset(values=(), assigned=()))
    harness.destinations = [legacy, legacy]

    value = read(export_knowledgebase("kb-1", ADMIN, scope="schema"))

    assert value["schema"]["subset_values"] == list(GRAPH_SCHEMAS["demand"].default_graph_subset_values)


def test_schema_without_subset_field_carries_no_vocabulary(harness: Harness) -> None:
    plain = destination(checkpoint=False, schema="music", kb=kb_record(schema_name="music"), context=subset(values=(), assigned=(), field=None))
    harness.destinations = [plain, plain]

    value = read(export_knowledgebase("kb-1", ADMIN, scope="schema"))

    assert "subset_values" not in value["schema"]
    assert value["schema"]["source"]["name"] == "music"


def test_custom_schema_exports_its_normalized_template_and_platform_pin(harness: Harness, monkeypatch: pytest.MonkeyPatch) -> None:
    kb = kb_record(schema_name="custom_demo", schema_template='{"stored":"form"}', schema_revision=REVISION)
    custom = destination(checkpoint=False, schema="music", kb=kb, context=subset(values=(), assigned=(), field=None))
    harness.destinations = [custom, custom]
    compiled = SimpleNamespace(schema_name="custom_demo", template=TEMPLATE, platform_revision=REVISION)
    loaded: list[tuple[str, str]] = []
    monkeypatch.setattr(kb_export, "compile_persisted", lambda template, revision: loaded.append((template, revision)) or compiled)

    value = read(export_knowledgebase("kb-1", ADMIN, scope="schema"))

    assert loaded == [('{"stored":"form"}', REVISION)]
    assert value["schema"]["source"] == {"kind": "template", "template": TEMPLATE, "platform_revision": REVISION}


def test_custom_schema_without_a_stored_source_cannot_be_exported(harness: Harness) -> None:
    bare = destination(checkpoint=False, schema="music", kb=kb_record(schema_name="custom_demo"), context=subset(values=(), assigned=(), field=None))
    harness.destinations = [bare, bare]

    with pytest.raises(HTTPException) as caught:
        export_knowledgebase("kb-1", ADMIN, scope="schema")

    assert caught.value.status_code == 409


# ── selection ────────────────────────────────────────────────────


def test_selection_follows_the_active_teams_view_and_trims_tags(harness: Harness) -> None:
    result = selection(ids=("s1", "p1", "h1", "u1", "ghost"))

    value = read(result)
    graph = value["graph"]
    assert result.filename == "demand-kb-selection.kb.yaml"
    assert graph["scope"] == "fragment"
    # The hidden concept and the unknown ID export nothing; untagged concepts stay visible.
    assert concept_labels(value) == ["Problem A", "Solution S1", "Loose idea"]
    by_label = {item["label"]: item for item in graph["concepts"]}
    assert by_label["Solution S1"]["attributes"]["domain"] == ["Data Quality"]
    assert "Hidden problem" not in result.payload.decode().replace("Hidden problem.", "")
    # Only arrows whose two endpoints survive; endpoint order, both labels and flip stay as stored.
    assert [(item["source"], item["target"]) for item in graph["arrows"]] == [("c1", "c2"), ("c2", "c3")]
    assert graph["arrows"][1] == {
        "id": "a2", "type": "demand_arrow", "source": "c2", "target": "c3",
        "label_forward": "inspires", "label_backward": "inspired by", "flipped_direction": True, "description": "",
    }
    assert graph["arrows"][0]["attributes"] == {"code": "D1"}
    by_code = {warning["code"]: warning for warning in result.warnings}
    assert by_code["selection_unavailable"]["count"] == 2
    assert by_code["selection_unavailable"]["ids"] == ["ghost", "h1"]
    assert by_code["subset_tags_trimmed"]["count"] == 1
    assert len(harness.validated) == 1
    assert harness.validated[0][1] == {"subset_values": list(VOCABULARY)}


def test_selection_hand_written_selectors_cannot_reach_hidden_records(harness: Harness) -> None:
    value = read(selection(ids=("p1", "h1")))

    assert concept_labels(value) == ["Problem A"]
    assert value["graph"]["arrows"] == []


def test_selection_of_only_unavailable_concepts_exports_nothing(harness: Harness) -> None:
    with pytest.raises(TransferError) as caught:
        selection(ids=("h1", "gone"))

    assert [issue["code"] for issue in caught.value.issues] == ["selection_unavailable"]
    assert "Hidden problem" not in str(caught.value.issues)


def test_subset_team_without_assigned_values_sees_nothing_not_even_untagged_concepts(harness: Harness) -> None:
    harness.destinations = [destination(context=subset(assigned=()))] * 2

    with pytest.raises(TransferError) as caught:
        selection(ids=("u1",))

    assert caught.value.issues[0]["code"] == "selection_unavailable"


def test_schema_without_subset_ignores_team_value_filtering(harness: Harness) -> None:
    plain = destination(schema="music", kb=kb_record(schema_name="music"), context=subset(values=(), assigned=(), field=None))
    harness.destinations = [plain, plain]
    harness.snapshot = {
        **graph_records(),
        "concepts": [{**concept("m1", "musician", "Miles", birth_year=1926.0), "domain": None, "code": None}],
        "arrows": [],
    }

    value = read(selection(ids=("m1",)))

    assert value["graph"]["concepts"][0]["attributes"] == {"birth_year": 1926}
    assert "subset_values" not in value["schema"]


def test_admin_outside_a_team_selects_without_a_team_filter(harness: Harness) -> None:
    value = read(selection(ADMIN, ids=("h1", "p1"), team_id=None))

    assert concept_labels(value) == ["Hidden problem", "Problem A"]
    assert harness.destination_calls[0][2] is None


def test_selection_authorizes_with_the_requested_team_and_passes_the_receipt(harness: Harness) -> None:
    selection()

    assert harness.destination_calls == [("kb-1", "u-member", "team-1", True)] * 2
    assert harness.snapshot_calls == [({"slug": "demand-kb", "kb_id": "kb-1", "data_epoch": "epoch-1"}, RECEIPT)]


def test_selection_requires_a_receipt_and_checks_before_reading_anything(harness: Harness) -> None:
    with pytest.raises(TransferError) as caught:
        selection(receipt=None)

    assert caught.value.issues[0]["code"] == "receipt_required"
    assert harness.destination_calls == [] and harness.snapshot_calls == []


@pytest.mark.parametrize(
    ("options", "code"),
    [
        ({"scope": "everything"}, "invalid_scope"),
        ({"scope": "selection", "concept_ids": ()}, "invalid_selection"),
        ({"scope": "selection", "concept_ids": "p1"}, "invalid_selection"),
        ({"scope": "selection", "concept_ids": ("p1", 7)}, "invalid_selection"),
        ({"scope": "selection", "concept_ids": ("",)}, "invalid_selection"),
        ({"scope": "selection", "concept_ids": ("x" * 129,)}, "invalid_selection"),
        ({"scope": "selection", "concept_ids": ["p1"] * 3 + [f"c{i}" for i in range(10_000)]}, "invalid_selection"),
        ({"scope": "schema", "concept_ids": ("p1",)}, "unexpected_selection"),
        ({"scope": "full", "concept_ids": ("p1",)}, "unexpected_selection"),
    ],
)
def test_wrong_selectors_are_rejected_before_any_access(harness: Harness, options: dict[str, Any], code: str) -> None:
    with pytest.raises(TransferError) as caught:
        export_knowledgebase("kb-1", ADMIN, receipt=RECEIPT, **options)

    assert caught.value.issues[0]["code"] == code
    assert harness.destination_calls == []


def test_duplicate_selectors_export_a_concept_once(harness: Harness) -> None:
    value = read(selection(ids=("p1", "p1", "s1")))

    assert concept_labels(value) == ["Problem A", "Solution S1"]


# ── whole knowledgebase ──────────────────────────────────────────


def test_whole_export_is_admin_only_and_decided_before_anything_is_read(harness: Harness) -> None:
    with pytest.raises(HTTPException) as caught:
        export_knowledgebase("kb-1", MEMBER, scope="full", team_id="team-1")

    assert caught.value.status_code == 403
    assert harness.destination_calls == [] and harness.snapshot_calls == []


def test_whole_export_keeps_every_record_unfiltered_with_stored_layout(harness: Harness) -> None:
    result = export_knowledgebase("kb-1", ADMIN, scope="full", team_id="team-1")

    value = read(result)
    graph = value["graph"]
    assert result.filename == "demand-kb.kb.yaml"
    assert graph["scope"] == "full"
    # No team context applies, whatever team the admin happened to be working in.
    assert harness.destination_calls[0][2] is None
    assert harness.snapshot_calls[0][1] is None
    assert concept_labels(value) == ["Hidden problem", "Problem A", "Solution S1", "Loose idea"]
    by_label = {item["label"]: item for item in graph["concepts"]}
    assert by_label["Solution S1"]["attributes"] == {"domain": ["Data Quality", "DataOps"], "solution_kind": "tool"}
    assert by_label["Problem A"]["position"] == {"x": 10.0, "y": 20.0}
    # Unplaced stays unplaced and keeps its stored coordinates (zero is a value, not an absence).
    assert by_label["Loose idea"]["unplaced"] is True
    assert by_label["Loose idea"]["position"] == {"x": 0.0, "y": 0.0}
    assert by_label["Problem A"]["unplaced"] is False
    # Flattened nulls are omitted.
    assert "code" not in by_label["Solution S1"].get("attributes", {})
    assert len(graph["arrows"]) == 3
    # Every title resolves inside a whole export, so nothing is excluded.
    assert result.warnings == []


def test_whole_export_accepts_an_optional_receipt(harness: Harness) -> None:
    export_knowledgebase("kb-1", ADMIN, scope="full", receipt=RECEIPT)

    assert harness.snapshot_calls[0][1] == RECEIPT


def test_whole_export_of_an_empty_graph_is_a_valid_file(harness: Harness) -> None:
    harness.snapshot = {**graph_records(), "concepts": [], "arrows": []}

    value = read(export_knowledgebase("kb-1", ADMIN, scope="full"))

    assert value["graph"] == {"scope": "full", "concepts": [], "arrows": []}


def test_whole_export_reports_records_using_a_label_removed_from_the_vocabulary(harness: Harness) -> None:
    harness.snapshot = {**graph_records(), "concepts": [*graph_records()["concepts"], concept("z1", "problem", "Retired tag", domain=["Retired"])]}

    with pytest.raises(TransferError) as caught:
        export_knowledgebase("kb-1", ADMIN, scope="full")

    [issue] = caught.value.issues
    assert issue["code"] == "subset_value_removed"
    assert issue["path"] == "/graph/concepts/4/attributes/domain"
    assert "Retired" in issue["message"] and "z1" in issue["message"]


def test_team_selection_trims_a_removed_label_like_any_unassigned_value(harness: Harness) -> None:
    harness.snapshot = {**graph_records(), "concepts": [concept("z1", "problem", "Retired tag", domain=["Data Quality", "Retired"])], "arrows": []}

    value = read(selection(ids=("z1",)))

    assert value["graph"]["concepts"][0]["attributes"]["domain"] == ["Data Quality"]


def test_admin_selection_without_a_team_still_reports_a_removed_label(harness: Harness) -> None:
    harness.snapshot = {**graph_records(), "concepts": [concept("z1", "problem", "Retired tag", domain=["Data Quality", "Retired"])], "arrows": []}

    with pytest.raises(TransferError) as caught:
        selection(ADMIN, ids=("z1",), team_id=None)

    assert caught.value.issues[0]["code"] == "subset_value_removed"


def test_whole_export_reports_dangling_arrows_instead_of_dropping_them(harness: Harness) -> None:
    harness.snapshot = {**graph_records(), "arrows": [arrow("a9", "p1", "missing")]}

    with pytest.raises(TransferError) as caught:
        export_knowledgebase("kb-1", ADMIN, scope="full")

    assert caught.value.issues[0]["code"] == "dangling_arrow"


# ── catalogue fidelity ───────────────────────────────────────────


def test_unknown_types_and_unexpected_meaningful_fields_are_reported_not_dropped(harness: Harness) -> None:
    harness.snapshot = {
        **graph_records(),
        "concepts": [
            concept("p1", "problem", "Problem A", mood="secret mood", legacy=None, extra=[]),
            concept("x1", "spaceship", "Odd"),
        ],
        "arrows": [],
    }

    with pytest.raises(TransferError) as caught:
        export_knowledgebase("kb-1", ADMIN, scope="full")

    issues = {(issue["code"], issue["path"]) for issue in caught.value.issues}
    assert issues == {("unknown_field", "/graph/concepts/0/attributes/mood"), ("unknown_type", "/graph/concepts/1/type")}
    assert "secret mood" not in str(caught.value.issues)


def test_scalar_values_keep_their_catalogued_type_and_zero(harness: Harness) -> None:
    plain = destination(schema="music", kb=kb_record(schema_name="music"), context=subset(values=(), assigned=(), field=None))
    harness.destinations = [plain, plain]
    harness.snapshot = {
        **graph_records(),
        "concepts": [{**concept("m1", "musician", "Zero", birth_year=0.0, death_year=1991), "domain": None, "code": None}],
        "arrows": [],
    }

    value = read(export_knowledgebase("kb-1", ADMIN, scope="full"))

    attributes = value["graph"]["concepts"][0]["attributes"]
    assert attributes == {"birth_year": 0, "death_year": 1991}
    assert type(attributes["birth_year"]) is int


def test_concepts_without_stored_coordinates_export_as_unplaced(harness: Harness) -> None:
    harness.snapshot = {**graph_records(), "concepts": [concept("p1", "problem", "No place", x=None, y=None)], "arrows": []}

    [item] = read(export_knowledgebase("kb-1", ADMIN, scope="full"))["graph"]["concepts"]

    assert item["unplaced"] is True and "position" not in item


# ── wiki ─────────────────────────────────────────────────────────


def test_wiki_links_resolve_only_to_selected_concepts_and_nothing_else_leaks(harness: Harness) -> None:
    result = selection(ids=("p1", "s1"))

    _, documents, targets = harness.wiki_calls[0]
    assert documents == [{"id": "c1", "markdown": "See [[Solution S1]] and [[Hidden problem]]."}]
    # Link resolution knows every title, but only selected concepts get file IDs.
    assert {target["title"]: target.get("file_id") for target in targets} == {
        "Hidden problem": None, "Problem A": "c1", "Solution S1": "c2", "Loose idea": None,
    }
    assert all(set(target) <= {"title", "file_id"} for target in targets)
    wiki = read(result)["graph"]["concepts"][0]["wiki"]
    assert wiki == "See [Solution S1](#concept-c2) and Hidden problem."
    # Warnings count categories only: no titles, no converter detail.
    excluded = next(warning for warning in result.warnings if warning["code"] == "link_excluded")
    assert excluded["count"] == 1
    assert "Hidden problem" not in str(result.warnings)


def test_wikis_that_cannot_be_exported_fail_with_a_located_issue(harness: Harness) -> None:
    harness.wiki_override = lambda documents: [
        {"id": document["id"], "status": "error", "markdown": None, "links_converted": 0, "warnings": [],
         "errors": [{"code": "invalid_url", "message": "Wiki link has an unsupported external URL.", "target": "javascript:x"}]}
        for document in documents
    ]

    with pytest.raises(TransferError) as caught:
        export_knowledgebase("kb-1", ADMIN, scope="full")

    [issue] = caught.value.issues
    assert (issue["code"], issue["path"]) == ("invalid_url", "/graph/concepts/1/wiki")
    assert "javascript" not in str(issue)


def test_unknown_converter_warning_codes_become_one_generic_category(harness: Harness) -> None:
    harness.wiki_override = lambda documents: [
        {"id": document["id"], "status": "ok", "markdown": document["markdown"], "links_converted": 0,
         "errors": [], "warnings": [{"code": "Private Title!", "message": "m", "target": "Private Title"}]}
        for document in documents
    ]

    result = export_knowledgebase("kb-1", ADMIN, scope="full")

    assert result.warnings == [{"code": "wiki_warning", "count": 1, "message": kb_export._WARNING_MESSAGES["wiki_warning"]}]


def test_no_wiki_conversion_runs_when_no_selected_concept_has_a_wiki(harness: Harness) -> None:
    selection(ids=("s1", "u1"))

    assert harness.wiki_calls == []


# ── destination changes ──────────────────────────────────────────


@pytest.mark.parametrize(
    "changed",
    [
        destination(epoch="epoch-2"),
        destination(kb=kb_record(slug="renamed")),
        destination(kb=kb_record(schema_revision="sha256:" + "b" * 64)),
        destination(kb=kb_record(schema_template='{"changed":true}')),
        destination(context=subset(values=(*VOCABULARY, "Added"))),
        destination(context=subset(values=("Data Quality", "DataOps"))),
        destination(context=subset(assigned=("Data Quality", "DataOps"))),
        destination(context=subset(assigned=())),
    ],
    ids=["epoch", "slug", "revision", "template", "vocabulary-added", "vocabulary-removed", "assignment-added", "assignment-removed"],
)
def test_a_destination_that_changed_during_the_export_is_rejected(harness: Harness, changed: Destination) -> None:
    harness.destinations = [destination(), changed]

    with pytest.raises(HTTPException) as caught:
        selection()

    assert caught.value.status_code == 409


def test_schema_export_also_rejects_a_vocabulary_that_changed(harness: Harness) -> None:
    harness.destinations = [destination(checkpoint=False), destination(checkpoint=False, context=subset(values=("Data Quality",)))]

    with pytest.raises(HTTPException) as caught:
        export_knowledgebase("kb-1", MEMBER, scope="schema", team_id="team-1")

    assert caught.value.status_code == 409


@pytest.mark.parametrize("code", ["CHECKPOINT_MISMATCH", "RECEIPT_NOT_REACHED"])
def test_a_snapshot_from_another_epoch_or_before_the_receipt_is_a_conflict(harness: Harness, code: str) -> None:
    harness.snapshot = KbTransferControlError("rejected", code=code, status=409)

    with pytest.raises(HTTPException) as caught:
        selection()

    assert caught.value.status_code == 409
    assert harness.wiki_calls == []


def test_collaboration_failures_are_not_reported_as_conflicts(harness: Harness) -> None:
    harness.snapshot = KbTransferControlError("down", code=None, status=503)

    with pytest.raises(KbTransferControlError):
        selection()


def test_authorization_failure_stops_before_the_snapshot(harness: Harness, monkeypatch: pytest.MonkeyPatch) -> None:
    def denied(*_: Any, **__: Any) -> Destination:
        raise HTTPException(status_code=403, detail="no")

    monkeypatch.setattr(kb_export, "get_destination", denied)

    with pytest.raises(HTTPException) as caught:
        selection()

    assert caught.value.status_code == 403
    assert harness.snapshot_calls == []


def test_a_file_the_importer_would_reject_is_never_returned(harness: Harness, monkeypatch: pytest.MonkeyPatch) -> None:
    def reject(*_: Any, **__: Any) -> None:
        raise TransferError([{"code": "unknown_field", "path": "/graph/concepts/0/attributes/x", "message": "no"}])

    monkeypatch.setattr(kb_export, "validate_graph", reject)

    with pytest.raises(TransferError):
        export_knowledgebase("kb-1", ADMIN, scope="full")


def test_issue_lists_are_bounded(harness: Harness) -> None:
    harness.snapshot = {
        **graph_records(),
        "concepts": [concept(f"r{i:04}", "problem", f"Retired {i}", domain=["Retired"]) for i in range(150)],
        "arrows": [],
    }

    with pytest.raises(TransferError) as caught:
        export_knowledgebase("kb-1", ADMIN, scope="full")

    assert len(caught.value.issues) == 100
    assert caught.value.truncated is True
