"""Record validation and canvas-import access for ``.kb.yaml`` (no TypeDB, no collaboration server)."""

from __future__ import annotations

import contextlib
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi import HTTPException

from app.models.schemas import require_graph_schema
from app.portable import validation
from app.portable.codec import Document, TransferError, decode
from app.portable.limits import MAX_ISSUES
from app.portable.locations import Locations
from app.services import kb_canvas_import as canvas
from app.services.graph_service import GraphService, GraphStreamConflict
from app.services.graph_subset import SubsetValueRecord, TeamSubsetContext
from app.services.kb_import_registry import PreviewExpiredError, PreviewNotFoundError
from app.services.kb_transfer_control import KbTransferControlError
from app.services.kb_transfer_records import MAX_STRING_BYTES, graph_summary, validate_graph
from app.services.knowledgebase import AssignedTeamRecord, KnowledgebaseRecord
from app.services.user_registry import UserRecord

# ── validate_graph ───────────────────────────────────────────────


def field(name: str, kind: str, *, required: bool = False, multiple: bool = False, persisted: bool | None = None) -> dict[str, Any]:
    result: dict[str, Any] = {"name": name, "value_type": kind, "required": required, "multi_valued": multiple}
    if persisted is not None:
        result["persisted_required"] = persisted
    return result


ARROW_BASE = [
    field("label_forward", "string", required=True, persisted=True),
    field("label_backward", "string", required=True, persisted=True),
    field("description", "string", persisted=True),
    field("flipped_direction", "boolean"),
]


def fake_schema(subset_field: str | None = None) -> Any:
    concept_fields = [
        field("count", "integer"),
        field("ratio", "double"),
        field("done", "boolean"),
        field("seen", "datetime"),
        field("title", "string", required=True),
        field("tags", "string", multiple=True),
        field("domain", "string", multiple=True),
        field("must", "string", required=True, multiple=True),
    ]
    payload = {
        # needed_attributes is editor metadata: count is never storage-required.
        "concept_types": [{"type_name": "item", "attributes": concept_fields, "needed_attributes": ["count"]}],
        "arrow_types": [
            {"type_name": "link", "attributes": [*ARROW_BASE, field("code", "string", persisted=True)]},
            {"type_name": "plain", "attributes": ARROW_BASE},
        ],
    }
    return SimpleNamespace(graph_subset_field=subset_field, to_payload=lambda: payload)


def graph_document(concepts: list[dict[str, Any]], arrows: list[dict[str, Any]] | None = None, scope: str = "fragment") -> Document:
    value = {"format": "kennisbaas.kb", "version": 1, "graph": {"scope": scope, "concepts": concepts, "arrows": arrows or []}}
    return Document(value, Locations(None))


def item(identity: str = "c1", **attributes: Any) -> dict[str, Any]:
    return {"id": identity, "type": "item", "label": identity, "position": {"x": 1, "y": 2}, "attributes": {"title": "t", "must": ["m"], **attributes}}


def issue_codes(error: pytest.ExceptionInfo[TransferError]) -> list[str]:
    return [entry["code"] for entry in error.value.issues]


def test_defaults_are_filled_and_the_result_stays_a_valid_graph_section() -> None:
    graph = validate_graph(
        graph_document(
            [
                {"id": "a", "type": "item", "label": "", "position": {"x": 1.5, "y": 0}, "attributes": {"title": "t", "must": ["m"]}},
                {"id": "b", "type": "item", "label": "B", "attributes": {"title": "t", "must": ["m"]}},
            ],
            [{"id": "x", "type": "plain", "source": "a", "target": "b"}],
        ),
        fake_schema(),
    )

    placed, unplaced = graph["concepts"]
    assert placed["unplaced"] is False and placed["description"] == "" and "wiki" not in placed
    assert unplaced["unplaced"] is True and "position" not in unplaced
    assert graph["arrows"][0] == {
        "id": "x", "type": "plain", "source": "a", "target": "b", "label_forward": "", "label_backward": "",
        "description": "", "flipped_direction": False, "attributes": {},
    }
    assert validation.shape_issues(graph, validation.GRAPH_SCHEMA) == ([], False)


def test_falsy_values_survive_and_unplaced_keeps_coordinates() -> None:
    concept = item(count=0, ratio=0, done=False, seen="2026-01-31T12:00:00Z", tags=[])
    concept.update(unplaced=True, wiki="", label="")
    graph = validate_graph(graph_document([concept]), fake_schema())

    result = graph["concepts"][0]
    assert result["attributes"]["count"] == 0 and type(result["attributes"]["count"]) is int
    assert result["attributes"]["done"] is False and result["attributes"]["tags"] == []
    assert result["label"] == "" and result["wiki"] == "" and result["position"] == {"x": 1, "y": 2}
    assert result["unplaced"] is True
    assert graph_summary(graph) == {"concepts": 1, "arrows": 0, "wikis": 1}


@pytest.mark.parametrize(
    ("name", "value", "code"),
    [
        ("count", "3", "invalid_type"),
        ("count", True, "invalid_type"),
        ("count", 1.5, "invalid_type"),
        ("count", 2**53, "integer_out_of_range"),
        ("ratio", "1.5", "invalid_type"),
        ("ratio", False, "invalid_type"),
        ("done", 1, "invalid_type"),
        ("title", 5, "invalid_type"),
        ("seen", "yesterday", "invalid_datetime"),
        ("seen", 20260131, "invalid_type"),
        ("count", [1], "invalid_cardinality"),
        ("tags", "a", "invalid_cardinality"),
        ("tags", [1], "invalid_type"),
        ("tags", ["a", "a"], "duplicate_value"),
    ],
)
def test_scalar_types_and_cardinalities_are_never_coerced(name: str, value: Any, code: str) -> None:
    with pytest.raises(TransferError) as error:
        validate_graph(graph_document([item(**{name: value})]), fake_schema())

    assert issue_codes(error) == [code]
    assert error.value.issues[0]["path"].startswith("/graph/concepts/0/attributes/" + name)


@pytest.mark.parametrize("seen", ["2026-01-31T12:00:00Z", "2026-01-31T12:00:00+01:00", "2026-01-31T12:00:00", "2026-01-31"])
def test_datetimes_follow_the_storage_parser(seen: str) -> None:
    graph = validate_graph(graph_document([item(seen=seen)]), fake_schema())

    assert graph["concepts"][0]["attributes"]["seen"] == seen


def test_storage_required_is_enforced_but_needed_to_finish_is_not() -> None:
    document = graph_document([{"id": "c1", "type": "item", "label": "x", "position": {"x": 0, "y": 0}}])
    with pytest.raises(TransferError) as error:
        validate_graph(document, fake_schema())

    assert [(entry["code"], entry["path"]) for entry in error.value.issues] == [
        ("missing_required", "/graph/concepts/0/attributes/title"),
        ("missing_required", "/graph/concepts/0/attributes/must"),
    ]
    with pytest.raises(TransferError) as empty:
        validate_graph(graph_document([item(must=[])]), fake_schema())
    assert issue_codes(empty) == ["missing_required"]


def test_unknown_types_fields_and_top_level_names_are_rejected_with_file_locations() -> None:
    raw = b"""\
format: kennisbaas.kb
version: 1
graph:
  scope: fragment
  concepts:
    - id: c1
      type: item
      label: One
      attributes:
        title: x
        must: [m]
        label: again
        bogus: 1
    - id: c2
      type: ghost
      label: Two
      position: {x: 0, y: 0}
  arrows:
    - {id: a1, type: nope, source: c1, target: c2}
"""
    with pytest.raises(TransferError) as error:
        validate_graph(decode(raw), fake_schema())

    found = {entry["path"]: entry for entry in error.value.issues}
    assert found["/graph/concepts/0/attributes/label"]["code"] == "unknown_field"
    assert "top-level" in found["/graph/concepts/0/attributes/label"]["message"]
    assert found["/graph/concepts/0/attributes/bogus"]["line"] == 13
    assert found["/graph/concepts/1/type"]["code"] == "unknown_type"
    assert found["/graph/arrows/0/type"]["code"] == "unknown_type"


def test_arrow_base_fields_are_top_level_only_and_persisted_requirements_hold() -> None:
    arrows = [{"id": "x", "type": "link", "source": "a", "target": "b", "attributes": {"label_forward": "f"}}]
    with pytest.raises(TransferError) as error:
        validate_graph(graph_document([item("a"), item("b")], arrows), fake_schema())

    assert sorted(issue_codes(error)) == ["missing_required", "unknown_field"]


def test_topology_and_record_issues_are_reported_together() -> None:
    arrows = [{"id": "x", "type": "plain", "source": "a", "target": "gone"}]
    bad = {**item("b"), "type": "ghost"}
    with pytest.raises(TransferError) as error:
        validate_graph(graph_document([item("a"), bad], arrows), fake_schema())

    assert set(issue_codes(error)) == {"missing_endpoint", "unknown_type"}


def test_subset_tags_must_be_available_and_untagged_stays_untagged() -> None:
    schema = fake_schema("domain")
    tagged = item("a", domain=["Open"])
    untagged = item("b")
    graph = validate_graph(graph_document([tagged, untagged]), schema, subset_values=["Open", "Closed"])
    assert "domain" not in graph["concepts"][1]["attributes"]

    with pytest.raises(TransferError) as error:
        validate_graph(graph_document([item("a", domain=["Open", "Secret"])]), schema, subset_values=["Open"])
    assert error.value.issues[0]["code"] == "disallowed_tag"
    assert error.value.issues[0]["path"] == "/graph/concepts/0/attributes/domain/1"

    with pytest.raises(TransferError):
        validate_graph(graph_document([tagged]), schema, subset_values=[])
    assert validate_graph(graph_document([untagged]), schema, subset_values=[])["concepts"][0]["attributes"].get("domain") is None
    assert validate_graph(graph_document([item("a", domain=["Anything"])]), schema)["concepts"][0]["attributes"]["domain"] == ["Anything"]


def test_text_is_limited_to_the_storage_string_size_in_bytes() -> None:
    fits = "é" * (MAX_STRING_BYTES // 2)
    assert validate_graph(graph_document([{**item(), "label": fits}]), fake_schema())["concepts"][0]["label"] == fits
    for key, value in [("label", fits + "é"), ("wiki", "a" * (MAX_STRING_BYTES + 1)), ("description", fits + "é")]:
        with pytest.raises(TransferError) as error:
            validate_graph(graph_document([{**item(), key: value}]), fake_schema())
        assert issue_codes(error) == ["string_too_long"]
    with pytest.raises(TransferError) as attribute:
        validate_graph(graph_document([item(title="a" * (MAX_STRING_BYTES + 1))]), fake_schema())
    assert issue_codes(attribute) == ["string_too_long"]


def test_issues_are_capped_and_flagged() -> None:
    concepts = [{**item(f"c{n}"), "type": "ghost"} for n in range(MAX_ISSUES + 20)]
    with pytest.raises(TransferError) as error:
        validate_graph(graph_document(concepts), fake_schema())

    assert len(error.value.issues) == MAX_ISSUES and error.value.truncated


def test_real_schemas_match_by_identifier() -> None:
    music = require_graph_schema("music")
    good = {"id": "m", "type": "musician", "label": "Miles", "position": {"x": 0, "y": 0}, "attributes": {"birth_year": 0}}
    assert validate_graph(graph_document([good]), music)["concepts"][0]["attributes"] == {"birth_year": 0}
    for attributes in ({"tempo": 1}, {"birth_year": "1926"}, {"position_x": 1}):
        with pytest.raises(TransferError):
            validate_graph(graph_document([{**good, "attributes": attributes}]), music)

    demand = require_graph_schema("demand")
    problem = {"id": "p", "type": "problem", "label": "P", "position": {"x": 0, "y": 0}}
    assert validate_graph(graph_document([problem]), demand, subset_values=["DataOps"])["concepts"][0]["attributes"] == {}
    with pytest.raises(TransferError) as error:
        validate_graph(graph_document([{**problem, "attributes": {"domain": ["Elsewhere"]}}]), demand, subset_values=["DataOps"])
    assert issue_codes(error) == ["disallowed_tag"]


# ── canvas destination, preview and recheck ──────────────────────

ADMIN = UserRecord("u-admin", "admin@example.test", "Admin", True)
MEMBER = UserRecord("u-member", "member@example.test", "Member", False)
REVISION = "sha256:" + "a" * 64

FILE = b"""\
format: kennisbaas.kb
version: 1
graph:
  scope: fragment
  concepts:
    - id: a
      type: musician
      label: Miles
      position: {x: 1, y: 2}
      wiki: "See [Trumpet](#concept-b)."
    - id: b
      type: instrument
      label: Trumpet
  arrows: []
"""


class World:
    """In-memory stand-ins for the registry, subset, TypeDB and collaboration services."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch) -> None:
        self.kb: KnowledgebaseRecord | None = KnowledgebaseRecord("kb-1", "Music", "music", "music", schema_revision=REVISION)
        self.teams = {"team-a"}
        self.vocabulary: tuple[str, ...] = ()
        self.assigned: tuple[str, ...] = ()
        self.epoch = "epoch-1"
        self.subset_calls: list[str | None] = []
        self.checkpoint_reads = 0
        self.previews: dict[str, SimpleNamespace] = {}
        self.preview_error: Exception | None = None
        self.convert: Any = lambda direction, documents, targets: [
            {"id": entry["id"], "status": "ok", "markdown": entry["markdown"], "links_converted": 1, "warnings": [], "errors": []}
            for entry in documents
        ]
        self.converted: list[Any] = []
        world = self

        class Knowledgebases:
            def get_kb(self, kb_id: str) -> KnowledgebaseRecord | None:
                return world.kb if world.kb and world.kb.kb_id == kb_id else None

            def eligible_teams_for_user_in_kb(self, user_id: str, kb_id: str) -> list[AssignedTeamRecord]:
                return [AssignedTeamRecord(team, team) for team in sorted(world.teams)]

        class Subsets:
            def read_team_context(self, kb_id: str, team_id: str | None) -> TeamSubsetContext:
                world.subset_calls.append(team_id)
                field_name = "domain" if world.kb and world.kb.schema_name == "demand" else None
                values = tuple(SubsetValueRecord(f"v{n}", value) for n, value in enumerate(world.vocabulary))
                return TeamSubsetContext(field_name, values, world.vocabulary if team_id is None else world.assigned)

        class Registry:
            def create_canvas_preview(self, user_id: str, kb_id: str, team_id: str, revision: str, digest: str) -> SimpleNamespace:
                preview = SimpleNamespace(preview_id=f"p{len(world.previews) + 1}", user_id=user_id, kb_id=kb_id, team_id=team_id, schema_revision=revision, contract_digest=digest)
                world.previews[preview.preview_id] = preview
                return preview

            def get_canvas_preview(self, preview_id: str, user_id: str, kb_id: str) -> SimpleNamespace:
                if world.preview_error is not None:
                    raise world.preview_error
                if preview_id not in world.previews:
                    raise PreviewNotFoundError("missing")
                return world.previews[preview_id]

        class Stream:
            def __init__(self, db: Any, schema_name: str, kb_id: str | None = None) -> None:
                self.kb_id = kb_id

            def get_checkpoint(self) -> dict[str, Any]:
                world.checkpoint_reads += 1
                return {"kb_id": self.kb_id, "data_epoch": world.epoch, "applied_sequence": world.checkpoint_reads, "applied_batch_id": None}

        @contextlib.contextmanager
        def open_database(name: str) -> Any:
            yield object()

        def convert_wikis(direction: str, documents: list[Any], targets: list[Any]) -> list[Any]:
            world.converted.append((direction, documents, targets))
            return world.convert(direction, documents, targets)

        monkeypatch.setattr(canvas, "knowledgebase_service", Knowledgebases())
        monkeypatch.setattr(canvas, "graph_subset_service", Subsets())
        monkeypatch.setattr(canvas, "kb_import_registry", Registry())
        monkeypatch.setattr(canvas, "GraphService", Stream)
        monkeypatch.setattr(canvas, "typedb_service", SimpleNamespace(config=SimpleNamespace(database_name=lambda slug: slug), open_database=open_database))
        monkeypatch.setattr(canvas, "convert_wikis", convert_wikis)


@pytest.fixture
def world(monkeypatch: pytest.MonkeyPatch) -> World:
    return World(monkeypatch)


def denied(call: Any) -> HTTPException:
    with pytest.raises(HTTPException) as error:
        call()
    return error.value


def test_a_team_always_authorizes_through_real_membership_even_for_an_admin(world: World) -> None:
    assert denied(lambda: canvas.get_destination("kb-1", ADMIN, "team-z")).status_code == 403
    assert denied(lambda: canvas.get_destination("kb-1", MEMBER, "team-z")).status_code == 403

    destination = canvas.get_destination("kb-1", MEMBER, "team-a")
    assert destination.team_id == "team-a" and world.subset_calls == ["team-a"]
    assert canvas.get_destination("kb-1", ADMIN, "team-a").team_id == "team-a"


def test_without_a_team_only_an_admin_enters_and_the_sentinel_is_never_a_team(world: World) -> None:
    assert denied(lambda: canvas.get_destination("kb-1", MEMBER, None)).status_code == 403
    assert denied(lambda: canvas.get_destination("kb-1", MEMBER, canvas.ADMIN_TEAM_ID)).status_code == 403
    assert world.subset_calls == []

    assert canvas.get_destination("kb-1", ADMIN, None).team_id is None
    assert canvas.get_destination("kb-1", ADMIN, canvas.ADMIN_TEAM_ID).team_id is None
    assert world.subset_calls == [None, None]


def test_unknown_knowledgebase_is_404_and_the_checkpoint_is_read_only_on_request(world: World) -> None:
    assert denied(lambda: canvas.get_destination("kb-x", ADMIN, None)).status_code == 404

    assert canvas.get_destination("kb-1", ADMIN, None).checkpoint is None
    assert world.checkpoint_reads == 0
    assert canvas.get_destination("kb-1", ADMIN, None, checkpoint=True).checkpoint["data_epoch"] == "epoch-1"
    assert world.checkpoint_reads == 1


def test_access_is_resolved_before_the_upload_is_decoded(world: World, monkeypatch: pytest.MonkeyPatch) -> None:
    def explode(raw: bytes) -> None:
        raise AssertionError("decoded before authorization")

    monkeypatch.setattr(canvas, "decode", explode)

    assert denied(lambda: canvas.preview_canvas(FILE, "kb-1", MEMBER, "team-z")).status_code == 403
    assert denied(lambda: canvas.preview_canvas(FILE, "kb-1", MEMBER, None)).status_code == 403


def test_preview_returns_the_portable_graph_and_keeps_links_unrewritten(world: World) -> None:
    result = canvas.preview_canvas(FILE, "kb-1", MEMBER, "team-a")

    assert result["counts"] == {"concepts": 2, "arrows": 0, "wikis": 1}
    assert result["graph"]["concepts"][0]["wiki"] == "See [Trumpet](#concept-b)."
    assert result["warnings"] == []
    direction, documents, targets = world.converted[0]
    assert direction == "import" and documents == [{"id": "a", "markdown": "See [Trumpet](#concept-b)."}]
    assert [target["file_id"] for target in targets] == ["a", "b"]
    assert "Miles" not in str(targets) and "Trumpet" not in str(targets)
    stored = world.previews[result["preview_id"]]
    assert (stored.user_id, stored.kb_id, stored.team_id, stored.schema_revision) == (MEMBER.user_id, "kb-1", "team-a", REVISION)


def test_an_admin_without_a_team_is_previewed_under_the_registry_admin_team(world: World) -> None:
    result = canvas.preview_canvas(FILE, "kb-1", ADMIN, None)

    assert world.previews[result["preview_id"]].team_id == "__admin__"


def test_a_file_without_graph_data_is_not_an_add(world: World) -> None:
    schema_only = b"""\
format: kennisbaas.kb
version: 1
schema:
  source:
    kind: template
    template:
      format: kennisbaas.schema-template
      version: 1
      name: Field research
      concept_types:
        observation:
          attributes:
            sample_count: {type: integer}
"""
    with pytest.raises(TransferError) as error:
        canvas.preview_canvas(schema_only, "kb-1", ADMIN, None)

    assert issue_codes(error) == ["missing_graph"] and not world.previews


def test_incompatible_records_fail_before_any_preview_is_kept(world: World) -> None:
    raw = FILE.replace(b"type: instrument", b"type: tempo")
    with pytest.raises(TransferError) as error:
        canvas.preview_canvas(raw, "kb-1", ADMIN, None)

    assert issue_codes(error) == ["unknown_type"] and not world.previews and not world.converted


def test_wiki_failures_are_located_and_warnings_are_reported(world: World) -> None:
    world.convert = lambda direction, documents, targets: [
        {"id": "a", "status": "error", "markdown": None, "links_converted": 0, "warnings": [],
         "errors": [{"code": "missing_reference", "message": "Wiki link refers to missing concept."}]}
    ]
    with pytest.raises(TransferError) as error:
        canvas.preview_canvas(FILE, "kb-1", ADMIN, None)
    assert [(entry["code"], entry["path"]) for entry in error.value.issues] == [("missing_reference", "/graph/concepts/0/wiki")]
    assert not world.previews

    world.convert = lambda direction, documents, targets: [
        {"id": "a", "status": "ok", "markdown": "x", "links_converted": 0, "errors": [],
         "warnings": [{"code": "ambiguous_link", "message": "Two concepts share this title."}]}
    ]
    assert canvas.preview_canvas(FILE, "kb-1", ADMIN, None)["warnings"][0]["code"] == "ambiguous_link"


def resolving_convert(direction: str, documents: list[Any], targets: list[Any]) -> list[Any]:
    """Stand-in for the headless converter: links resolve by file ID and distinct titles."""

    titles = [target["title"] for target in targets]
    assert len(titles) == len(set(titles)), "targets must be unambiguous"
    known = {target["file_id"] for target in targets}
    results = []
    for entry in documents:
        missing = [part.split(")")[0] for part in entry["markdown"].split("(#concept-")[1:] if part.split(")")[0] not in known]
        errors = [{"code": "missing_reference", "message": f"Wiki link refers to missing concept '{identity}'."} for identity in missing]
        results.append({"id": entry["id"], "status": "error" if errors else "ok", "markdown": None if errors else entry["markdown"],
                        "links_converted": 0, "warnings": [], "errors": errors})
    return results


def test_links_resolve_by_file_id_even_when_initial_titles_repeat(world: World) -> None:
    world.convert = resolving_convert
    raw = FILE.replace(b"label: Miles", b"label: Trumpet")

    result = canvas.preview_canvas(raw, "kb-1", ADMIN, None)

    assert [concept["label"] for concept in result["graph"]["concepts"]] == ["Trumpet", "Trumpet"]
    assert result["graph"]["concepts"][0]["wiki"] == "See [Trumpet](#concept-b)."


def test_a_link_to_a_file_id_that_does_not_exist_is_rejected(world: World) -> None:
    world.convert = resolving_convert
    raw = FILE.replace(b"#concept-b", b"#concept-nobody")

    with pytest.raises(TransferError) as error:
        canvas.preview_canvas(raw, "kb-1", ADMIN, None)

    assert [(entry["code"], entry["path"]) for entry in error.value.issues] == [("missing_reference", "/graph/concepts/0/wiki")]
    assert not world.previews


def test_long_titles_do_not_limit_the_internal_verifier(world: World) -> None:
    raw = FILE.replace(b"label: Miles", b"label: " + b"m" * 5000)

    assert canvas.preview_canvas(raw, "kb-1", ADMIN, None)["counts"]["concepts"] == 2
    assert all(len(target["title"]) < 100 for target in world.converted[0][2])


def test_a_collaboration_outage_is_not_reported_as_an_invalid_file(world: World) -> None:
    def down(direction: str, documents: list[Any], targets: list[Any]) -> list[Any]:
        raise KbTransferControlError("down", code="UNAVAILABLE")

    world.convert = down
    error = denied(lambda: canvas.preview_canvas(FILE, "kb-1", ADMIN, None))

    assert error.status_code == 503 and not world.previews


def demand_file(tag: str) -> bytes:
    return (
        "format: kennisbaas.kb\nversion: 1\ngraph:\n  scope: fragment\n  concepts:\n"
        f"    - {{id: p, type: problem, label: P, position: {{x: 0, y: 0}}, attributes: {{domain: [{tag}]}}}}\n"
        "  arrows: []\n"
    ).encode()


def test_tags_must_be_assigned_to_the_active_team_and_are_never_added(world: World) -> None:
    world.kb = KnowledgebaseRecord("kb-1", "Demand", "demand", "demand", schema_revision=REVISION)
    world.vocabulary = ("DataOps", "Data Spaces")
    world.assigned = ("DataOps",)

    assert canvas.preview_canvas(demand_file("DataOps"), "kb-1", MEMBER, "team-a")["counts"]["concepts"] == 1
    with pytest.raises(TransferError) as error:
        canvas.preview_canvas(demand_file('"Data Spaces"'), "kb-1", MEMBER, "team-a")
    assert issue_codes(error) == ["disallowed_tag"]
    assert canvas.preview_canvas(demand_file('"Data Spaces"'), "kb-1", ADMIN, None)["graph"]["concepts"][0]["attributes"] == {"domain": ["Data Spaces"]}


def test_recheck_passes_when_nothing_changed_and_edits_do_not_invalidate(world: World) -> None:
    preview_id = canvas.preview_canvas(FILE, "kb-1", MEMBER, "team-a")["preview_id"]

    assert canvas.recheck_canvas("kb-1", preview_id, MEMBER) is None
    assert world.checkpoint_reads == 2  # preview and recheck; the sequence moved, the digest did not


@pytest.mark.parametrize("change", ["epoch", "assignment", "vocabulary", "revision"])
def test_recheck_rejects_a_changed_destination_contract(world: World, change: str) -> None:
    world.kb = KnowledgebaseRecord("kb-1", "Demand", "demand", "demand", schema_revision=REVISION)
    world.vocabulary, world.assigned = ("DataOps", "Data Spaces"), ("DataOps",)
    preview_id = canvas.preview_canvas(demand_file("DataOps"), "kb-1", MEMBER, "team-a")["preview_id"]

    if change == "epoch":
        world.epoch = "epoch-2"
    elif change == "assignment":
        world.assigned = ("DataOps", "Data Spaces")
    elif change == "vocabulary":
        world.vocabulary = ("DataOps",)
    else:
        world.kb = KnowledgebaseRecord("kb-1", "Demand", "demand", "demand", schema_revision="sha256:" + "b" * 64)

    error = denied(lambda: canvas.recheck_canvas("kb-1", preview_id, MEMBER))
    assert error.status_code == 409 and error.detail["errorCode"] == "IMPORT_DESTINATION_CHANGED"


def test_recheck_reauthorizes_the_saved_scope_not_a_client_choice(world: World) -> None:
    member_preview = canvas.preview_canvas(FILE, "kb-1", MEMBER, "team-a")["preview_id"]
    admin_preview = canvas.preview_canvas(FILE, "kb-1", ADMIN, None)["preview_id"]
    world.subset_calls.clear()

    world.teams = set()
    assert denied(lambda: canvas.recheck_canvas("kb-1", member_preview, MEMBER)).status_code == 403

    assert canvas.recheck_canvas("kb-1", admin_preview, ADMIN) is None
    assert world.subset_calls == [None]  # the sentinel became "no team", never a team id
    assert denied(lambda: canvas.recheck_canvas("kb-1", admin_preview, MEMBER)).status_code == 403


def test_recheck_reports_unknown_and_expired_previews(world: World) -> None:
    assert denied(lambda: canvas.recheck_canvas("kb-1", "nope", MEMBER)).status_code == 404
    world.preview_error = PreviewExpiredError("expired")
    assert denied(lambda: canvas.recheck_canvas("kb-1", "any", MEMBER)).status_code == 410


# ── GraphService.get_checkpoint ──────────────────────────────────


def checkpoint_service(monkeypatch: pytest.MonkeyPatch, stream: Any) -> tuple[GraphService, list[str]]:
    modes: list[str] = []

    @contextlib.contextmanager
    def transaction(mode: str) -> Any:
        modes.append(mode)
        yield object()

    manager = SimpleNamespace(filter=lambda **_: SimpleNamespace(first=lambda: stream))
    service = GraphService(SimpleNamespace(transaction=transaction, database_name="music_kb"), "music", kb_id="kb-1")
    monkeypatch.setattr(service, "_manager", lambda _cls: manager)
    return service, modes


def test_checkpoint_reads_the_stream_in_one_read_transaction(monkeypatch: pytest.MonkeyPatch) -> None:
    stream = SimpleNamespace(
        stream_kb_id=SimpleNamespace(value="kb-1"), data_epoch=SimpleNamespace(value="epoch-1"),
        applied_sequence=SimpleNamespace(value=7), applied_batch_id=None,
    )
    service, modes = checkpoint_service(monkeypatch, stream)

    assert service.get_checkpoint() == {"kb_id": "kb-1", "data_epoch": "epoch-1", "applied_sequence": 7, "applied_batch_id": None}
    assert modes == ["read"]


def test_checkpoint_never_creates_a_missing_stream(monkeypatch: pytest.MonkeyPatch) -> None:
    service, modes = checkpoint_service(monkeypatch, None)

    with pytest.raises(GraphStreamConflict) as error:
        service.get_checkpoint()

    assert error.value.error_code == "STREAM_NOT_INITIALIZED" and modes == ["read"]
