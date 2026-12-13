"""Contract tests for the pure ``.kb.yaml`` codec (app.portable)."""

from __future__ import annotations

import copy
from pathlib import Path
from typing import Any

import pytest
from jsonschema import Draft202012Validator

from app.portable import validation
from app.portable.codec import (
    Document,
    TransferError,
    check_topology,
    decode,
    encode,
    topology_issues,
)
from app.portable.limits import MAX_FILE_BYTES, MAX_GRAPH_RECORDS

TEMPLATE = """\
format: kennisbaas.schema-template
version: 1
name: Field research
concept_types:
  observation:
    attributes:
      sample_count: {type: integer}
"""

SCHEMA_SECTION = """\
schema:
  source:
    kind: template
    template:
""" + "".join(f"      {line}\n" for line in TEMPLATE.splitlines())

GRAPH_SECTION = """\
graph:
  scope: fragment
  concepts:
    - id: c1
      type: observation
      label: First sample
      position: {x: 120, y: 80}
      attributes: {sample_count: 3}
  arrows: []
"""

HEAD = "format: kennisbaas.kb\nversion: 1\n"

LEGACY = """\
format: kennisbaas.graph
version: 1
scope: fragment
concepts:
  - id: miles-davis
    type: musician
    label: Miles Davis
    position: { x: 100, y: 160 }
    attributes:
      birth_year: 1926
    wiki: |-
      Davis played the [trumpet](#concept-trumpet).
  - id: trumpet
    type: instrument
    label: Trumpet
arrows:
  - id: miles-plays-trumpet
    type: generic_arrow
    source: miles-davis
    target: trumpet
    label_forward: plays
    label_backward: played by
    flipped_direction: false
"""


def _reject(text: str | bytes, status: int = 422) -> TransferError:
    raw = text if isinstance(text, bytes) else text.encode()
    with pytest.raises(TransferError) as caught:
        decode(raw)
    assert caught.value.status == status
    return caught.value


def _only(error: TransferError) -> dict[str, Any]:
    assert len(error.issues) == 1, error.issues
    return error.issues[0]


def _line_of(text: str, needle: str) -> int:
    return next(number for number, line in enumerate(text.splitlines(), 1) if needle in line)


# ── section combinations ──────────────────────────────────────────────


@pytest.mark.parametrize(
    ("body", "schema", "graph"),
    [
        (SCHEMA_SECTION, True, False),
        (GRAPH_SECTION, False, True),
        (SCHEMA_SECTION + GRAPH_SECTION, True, True),
    ],
)
def test_accepts_every_non_empty_section_combination(body: str, schema: bool, graph: bool) -> None:
    document = decode((HEAD + body).encode())

    assert isinstance(document, Document)
    assert (document.schema is not None, document.graph is not None) == (schema, graph)
    assert document.value["version"] == 1
    assert not document.legacy


def test_an_empty_envelope_is_refused() -> None:
    issue = _only(_reject(HEAD))

    assert issue["code"] == "missing_section"
    assert (issue["line"], issue["column"]) == (1, 1)


def test_unknown_keys_and_missing_keys_carry_paths_and_positions() -> None:
    text = HEAD + GRAPH_SECTION.replace("label: First sample", "colour: red")

    codes = {(item["code"], item["path"]): item for item in _reject(text).issues}

    unknown = codes[("unknown_key", "/graph/concepts/0/colour")]
    assert (unknown["line"], unknown["column"]) == (_line_of(text, "colour"), 7)
    assert ("missing_key", "/graph/concepts/0/label") in codes


# ── format and version dispatch ───────────────────────────────────────


@pytest.mark.parametrize(
    ("version_line", "code"),
    [
        ("version: 1.0", "invalid_type"),
        ("version: '1'", "invalid_type"),
        ("version: true", "invalid_type"),
        ("version: 2", "unsupported_version"),
    ],
)
def test_version_must_be_the_yaml_integer_one(version_line: str, code: str) -> None:
    issue = _only(_reject(f"format: kennisbaas.kb\n{version_line}\n{GRAPH_SECTION}"))

    assert (issue["code"], issue["path"], issue["line"]) == (code, "/version", 2)


def test_nested_template_version_must_also_be_an_integer() -> None:
    text = HEAD + SCHEMA_SECTION.replace("version: 1", "version: 1.0")

    issue = _only(_reject(text))

    assert issue["path"] == "/schema/source/template/version"
    assert issue["line"] == _line_of(text, "version: 1.0")


def test_unknown_format_and_legacy_schema_catalogue_are_distinct_errors() -> None:
    assert _only(_reject("format: something.else\nversion: 1\n"))["code"] == "unsupported_format"
    old = _only(_reject("format: kennisbaas.schema\nversion: 1\nschema: music\n"))
    assert old["code"] == "legacy_schema_file"
    standalone = _only(_reject(TEMPLATE))
    assert standalone["code"] == "unsupported_format"


# ── legacy fragment ───────────────────────────────────────────────────


def test_legacy_graph_fragment_is_adapted_to_a_data_only_envelope() -> None:
    document = decode(LEGACY.encode())

    assert document.legacy
    assert document.schema is None
    assert set(document.value) == {"format", "version", "graph"}
    assert document.graph is not None
    assert document.graph["scope"] == "fragment"
    assert [concept["id"] for concept in document.graph["concepts"]] == ["miles-davis", "trumpet"]
    assert document.graph["concepts"][0]["wiki"] == "Davis played the [trumpet](#concept-trumpet)."
    assert document.graph["arrows"][0]["flipped_direction"] is False


def test_legacy_errors_are_reported_in_the_uploaded_files_coordinates() -> None:
    text = LEGACY.replace("birth_year: 1926", "birth_year: null")

    issue = _only(_reject(text))

    assert issue["path"] == "/concepts/0/attributes/birth_year"
    assert issue["line"] == _line_of(text, "birth_year")


def test_legacy_file_rejects_full_scope_and_foreign_keys() -> None:
    text = LEGACY.replace("scope: fragment", "scope: full\nschema: {}")

    found = {(item["code"], item["path"]) for item in _reject(text).issues}

    assert ("invalid_value", "/scope") in found
    assert ("unknown_key", "/schema") in found


# ── YAML source restrictions ──────────────────────────────────────────


@pytest.mark.parametrize(
    ("text", "code", "line"),
    [
        (HEAD + "version: 1\n", "duplicate_key", 3),
        (HEAD + "1: x\n", "non_string_key", 3),
        (HEAD + "true: x\n", "non_string_key", 3),
        (HEAD + "? [a]\n: x\n", "non_string_key", 3),
        (HEAD + "<<: {a: 1}\n", "merge_key_not_allowed", 3),
        (HEAD + "x: &a 1\n", "anchor_not_allowed", 3),
        (HEAD + "x: &a 1\ny: *a\n", "anchor_not_allowed", 3),
        (HEAD + "x: !!str 1\n", "tag_not_allowed", 3),
        (HEAD + "x: !custom 1\n", "tag_not_allowed", 3),
        ("%YAML 1.2\n---\n" + HEAD, "directive_not_allowed", 1),
        ("%TAG ! tag:x,2000:\n---\n" + HEAD, "directive_not_allowed", 1),
        ("%FOO bar\n---\n" + HEAD, "directive_not_allowed", 1),
        (HEAD + "---\nformat: kennisbaas.kb\n", "multiple_documents", 3),
        ("", "empty_document", None),
        ("# nothing\n", "empty_document", None),
        ("format: [unclosed\n", "yaml_syntax", None),
        (HEAD + "x: .inf\n", "non_finite_number", 3),
        (HEAD + "x: 9007199254740993\n", "integer_out_of_range", 3),
    ],
)
def test_source_restrictions(text: str, code: str, line: int | None) -> None:
    issue = _reject(text).issues[0]

    assert issue["code"] == code
    if line is not None:
        assert issue["line"] == line


def test_duplicate_key_names_the_first_definition() -> None:
    issue = _reject(HEAD + "version: 1\n").issues[0]

    assert issue["path"] == "/version"
    assert "line 2" in issue["message"]


def test_quoted_and_core_scalars_keep_their_types() -> None:
    text = HEAD + (
        "graph:\n  scope: full\n  arrows: []\n  concepts:\n"
        "    - id: c1\n      type: t\n      label: 'true'\n"
        "      attributes: {a: yes, b: 0x1F, c: 0o17, d: 1e3, e: '1', f: 007, g: [false, 0]}\n"
    )

    attributes = decode(text.encode()).value["graph"]["concepts"][0]["attributes"]

    assert attributes == {"a": "yes", "b": 31, "c": 15, "d": 1000.0, "e": "1", "f": 7, "g": [False, 0]}
    assert type(attributes["d"]) is float
    assert attributes["g"][0] is False


def test_invalid_utf8_and_oversized_files() -> None:
    issue = _reject(b"format: kennisbaas.kb\nversion: 1\nx: \xff\n").issues[0]
    assert (issue["code"], issue["line"]) == ("invalid_encoding", 3)

    issue = _reject(b"a" * (MAX_FILE_BYTES + 1), status=413).issues[0]
    assert issue["code"] == "file_too_large"


def test_nesting_limit_stops_before_materializing() -> None:
    text = HEAD + "graph: " + "[" * 40 + "]" * 40 + "\n"

    assert _reject(text).issues[0]["code"] == "depth_limit_exceeded"


def test_template_limits_apply_to_the_template_not_the_whole_file() -> None:
    filler = "'" + "a" * 15_000 + "'"
    types = "".join(f"        t{n}:\n          wiki_template: {filler}\n" for n in range(9))
    big_template = (
        HEAD
        + "schema:\n  source:\n    kind: template\n    template:\n"
        + "      format: kennisbaas.schema-template\n      version: 1\n      name: Big\n"
        + "      concept_types:\n"
        + types
    )

    issue = _reject(big_template).issues[0]
    assert (issue["code"], issue["path"]) == ("template_too_large", "/schema/source/template")

    # The same bytes outside the template are fine for the whole-file limit.
    wiki = "a" * 200_000
    document = decode(
        (HEAD + f"graph:\n  scope: full\n  arrows: []\n  concepts:\n    - {{id: c1, type: t, label: x, wiki: '{wiki}'}}\n").encode()
    )
    assert len(document.value["graph"]["concepts"][0]["wiki"]) == 200_000


def test_template_nesting_limit() -> None:
    deep = "x: " + "{a: " * 17 + "1" + "}" * 17
    text = HEAD + "schema:\n  source:\n    kind: template\n    template:\n      " + deep + "\n"

    assert _reject(text).issues[0]["code"] == "template_depth_exceeded"


def test_graph_record_limit_counts_concepts_and_arrows_together() -> None:
    concepts = "".join(f"    - {{id: c{n}, type: t, label: x}}\n" for n in range(MAX_GRAPH_RECORDS))
    text = HEAD + f"graph:\n  scope: full\n  concepts:\n{concepts}  arrows:\n    - {{id: a1, type: t, source: c0, target: c1}}\n"

    issue = _only(_reject(text))

    assert (issue["code"], issue["path"]) == ("graph_limit_exceeded", "/graph")


# ── shape rules of the two sections ───────────────────────────────────


def test_fragment_needs_a_concept_but_a_full_graph_may_be_empty() -> None:
    empty = "graph:\n  scope: {scope}\n  concepts: []\n  arrows: []\n"

    assert _reject(HEAD + empty.format(scope="fragment")).issues[0]["path"] == "/graph/concepts"
    assert decode((HEAD + empty.format(scope="full")).encode()).graph == {
        "scope": "full",
        "concepts": [],
        "arrows": [],
    }


def test_placed_concepts_need_positions_and_unplaced_ones_may_keep_coordinates() -> None:
    base = "graph:\n  scope: full\n  arrows: []\n  concepts:\n    - {{id: c1, type: t, label: x, {extra}}}\n"

    assert _reject(HEAD + base.format(extra="position: {x: '1', y: 2}")).issues[0]["path"] == "/graph/concepts/0/position/x"
    missing = _reject(HEAD + base.format(extra="unplaced: false")).issues[0]
    assert (missing["code"], missing["path"]) == ("missing_key", "/graph/concepts/0/position")
    kept = decode((HEAD + base.format(extra="unplaced: true, position: {x: 1.5, y: -2}")).encode())
    assert kept.graph is not None
    assert kept.graph["concepts"][0]["position"] == {"x": 1.5, "y": -2}


@pytest.mark.parametrize(
    ("attributes", "path"),
    [
        ("{a: null}", "/graph/concepts/0/attributes/a"),
        ("{a: {b: 1}}", "/graph/concepts/0/attributes/a"),
        ("{a: [[1]]}", "/graph/concepts/0/attributes/a/0"),
        ("{a: [null]}", "/graph/concepts/0/attributes/a/0"),
        ("[a]", "/graph/concepts/0/attributes"),
    ],
)
def test_attribute_values_are_scalars_or_lists_of_scalars(attributes: str, path: str) -> None:
    text = HEAD + f"graph:\n  scope: full\n  arrows: []\n  concepts:\n    - {{id: c1, type: t, label: x, attributes: {attributes}}}\n"

    issue = _reject(text).issues[0]

    assert (issue["code"], issue["path"]) == ("invalid_type", path)


def test_builtin_source_needs_its_catalogue_and_template_catalogue_needs_a_pin() -> None:
    revision = "sha256:" + "a" * 64
    builtin = HEAD + f"schema:\n  source: {{kind: builtin, name: music, revision: '{revision}'}}\n"
    assert _only(_reject(builtin))["path"] == "/schema/catalogue"

    catalogue = "  catalogue: {base_concept_attributes: {}, concept_types: {}, arrow_types: {}}\n"
    pinned = decode((builtin + catalogue).encode())
    assert pinned.schema is not None and pinned.schema["source"]["name"] == "music"

    unpinned = HEAD + SCHEMA_SECTION + catalogue
    issue = _only(_reject(unpinned))
    assert (issue["code"], issue["path"]) == ("missing_key", "/schema/source/platform_revision")


def test_catalogue_is_a_closed_mapping_without_author_controls() -> None:
    revision = "sha256:" + "b" * 64
    text = HEAD + (
        f"schema:\n  source: {{kind: builtin, name: music, revision: '{revision}'}}\n"
        "  catalogue:\n    base_concept_attributes: {}\n    arrow_types: {}\n"
        "    concept_types:\n      note: {attributes: {}, icon: star}\n"
    )

    codes = {(item["code"], item["path"]) for item in _reject(text).issues}

    assert ("unknown_key", "/schema/catalogue/concept_types/note/icon") in codes


def test_source_kind_selects_the_permitted_keys_and_subset_values_stay_labels() -> None:
    text = HEAD + 'schema:\n  source: {kind: template, name: music}\n  subset_values: ["", "a\\nb", 3]\n'

    found = {(item["code"], item["path"]) for item in _reject(text).issues}

    assert ("missing_key", "/schema/source/template") in found
    assert ("unknown_key", "/schema/source/name") in found
    assert ("invalid_value", "/schema/subset_values/0") in found
    assert ("invalid_value", "/schema/subset_values/1") in found
    assert ("invalid_type", "/schema/subset_values/2") in found


def test_multi_valued_string_fields_may_declare_static_options() -> None:
    declared = "{type: string, multiple: true, options: [draft, reviewed]}"
    text = HEAD + SCHEMA_SECTION.replace("{type: integer}", declared)

    attribute = _template_attribute(decode(text.encode()))

    assert attribute == {"type": "string", "multiple": True, "options": ["draft", "reviewed"]}


@pytest.mark.parametrize("kind", ["integer", "double", "boolean"])
def test_options_stay_limited_to_string_fields_even_when_multi_valued(kind: str) -> None:
    declared = "{type: %s, multiple: true, options: [a, b]}" % kind
    text = HEAD + SCHEMA_SECTION.replace("{type: integer}", declared)

    issue = _only(_reject(text))

    assert issue["code"] == "invalid_value"
    assert issue["path"] == "/schema/source/template/concept_types/observation/attributes/sample_count/type"


def _template_attribute(document: Document) -> dict[str, Any]:
    assert document.schema is not None
    template = document.schema["source"]["template"]
    return template["concept_types"]["observation"]["attributes"]["sample_count"]


def test_template_shape_violations_are_located_inside_the_template() -> None:
    text = HEAD + SCHEMA_SECTION.replace("{type: integer}", "{type: integer, default: 3}")

    issue = _only(_reject(text))

    assert issue["code"] == "unknown_key"
    assert issue["path"] == "/schema/source/template/concept_types/observation/attributes/sample_count/default"
    assert issue["line"] == _line_of(text, "default: 3")


def test_an_empty_subset_vocabulary_is_preserved() -> None:
    document = decode((HEAD + SCHEMA_SECTION + "  subset_values: []\n").encode())

    assert document.schema is not None
    assert document.schema["subset_values"] == []


# ── topology is separate from shape ───────────────────────────────────

BROKEN_GRAPH = """\
graph:
  scope: fragment
  concepts:
    - {id: a, type: t, label: A}
    - {id: a, type: t, label: B}
    - {id: c, type: t, label: C}
  arrows:
    - {id: x, type: g, source: a, target: a}
    - {id: y, type: g, source: a, target: missing}
    - {id: z, type: g, source: a, target: c}
    - {id: w, type: g, source: c, target: a}
    - {id: z, type: g, source: c, target: c}
"""


def test_decode_ignores_topology_so_a_schema_only_import_can_use_the_file() -> None:
    document = decode((HEAD + SCHEMA_SECTION + BROKEN_GRAPH).encode())

    assert document.schema is not None


def test_topology_check_reports_every_graph_defect_with_locations() -> None:
    text = HEAD + SCHEMA_SECTION + BROKEN_GRAPH
    document = decode(text.encode())

    issues, truncated = topology_issues(document)

    assert not truncated
    by_code = {(item["code"], item["path"]) for item in issues}
    assert by_code == {
        ("duplicate_id", "/graph/concepts/1/id"),
        ("self_arrow", "/graph/arrows/0"),
        ("missing_endpoint", "/graph/arrows/1/target"),
        ("duplicate_arrow", "/graph/arrows/3"),
        ("duplicate_id", "/graph/arrows/4/id"),
        ("self_arrow", "/graph/arrows/4"),
    }
    located = {item["path"]: item for item in issues}
    assert located["/graph/arrows/1/target"]["line"] == _line_of(text, "target: missing")
    with pytest.raises(TransferError) as caught:
        check_topology(document)
    assert caught.value.status == 422
    assert len(caught.value.issues) == len(issues)


def test_topology_of_a_legacy_file_is_reported_in_file_coordinates() -> None:
    document = decode(LEGACY.replace("target: trumpet", "target: nowhere").encode())

    (issue,) = topology_issues(document)[0]

    assert (issue["code"], issue["path"]) == ("missing_endpoint", "/arrows/0/target")


def test_a_consistent_graph_has_no_topology_issues() -> None:
    assert topology_issues(decode(LEGACY.encode())) == ([], False)
    assert topology_issues(decode((HEAD + SCHEMA_SECTION).encode())) == ([], False)


# ── emitter ───────────────────────────────────────────────────────────

WIKI = "# Heading\n\n- [Trumpet](#concept-trumpet)\n  continued\n\n    code\n\u200b\nend\n"


def _template() -> dict[str, Any]:
    schema = decode((HEAD + SCHEMA_SECTION).encode()).schema
    assert schema is not None
    return schema["source"]["template"]


def _value() -> dict[str, Any]:
    return {
        "format": "kennisbaas.kb",
        "version": 1,
        "schema": {
            "source": {"kind": "template", "template": _template()},
            "subset_values": [],
        },
        "graph": {
            "scope": "full",
            "concepts": [
                {
                    "id": "c1",
                    "type": "observation",
                    "label": "true",
                    "description": "",
                    "wiki": WIKI,
                    "position": {"x": 0, "y": -0.0},
                    "attributes": {
                        "zero": 0,
                        "no": False,
                        "empty": [],
                        "whole": 1.0,
                        "int": 1,
                        "tiny": 1.5e-07,
                        "huge": 1e22,
                        "text_bool": "yes",
                        "text_int": "123",
                        "date": "2024-01-01T00:00:00Z",
                        "multi": ["b", "a", "a"],
                        "nums": [3, 2.5],
                        "colon": "key: value # note",
                        "quote": "it's \"quoted\"",
                        "spaces": "  padded  ",
                        "tab": "a\tb",
                        "crlf": "a\r\nb\r\n",
                        "unicode": "Zażółć 🎺 \u2028 \x85",
                        "null_word": "null",
                        "tilde": "~",
                        "merge": "<<",
                        "dash": "- item",
                    },
                },
                {"id": "c2", "type": "observation", "label": "", "unplaced": True, "position": {"x": 1, "y": 2}},
                {"id": "c3", "type": "observation", "label": "x", "wiki": "\n\nleading blank\n\n\n"},
                {"id": "c4", "type": "observation", "label": "y", "wiki": "  indented first\nsecond"},
                {"id": "c5", "type": "observation", "label": "z", "wiki": "trailing space \nline  "},
            ],
            "arrows": [
                {
                    "id": "a1",
                    "type": "generic_arrow",
                    "source": "c2",
                    "target": "c1",
                    "label_forward": "plays",
                    "label_backward": "played by",
                    "flipped_direction": True,
                    "attributes": {"code": "A-1"},
                }
            ],
        },
    }


def _same(left: Any, right: Any) -> bool:
    if type(left) is not type(right):
        return False
    if isinstance(left, dict):
        return list(left) == list(right) and all(_same(left[key], right[key]) for key in left)
    if isinstance(left, list):
        return len(left) == len(right) and all(_same(a, b) for a, b in zip(left, right))
    return left == right


def test_round_trip_preserves_values_types_order_and_literal_wiki() -> None:
    value = _value()
    original = copy.deepcopy(value)

    raw = encode(value)
    decoded = decode(raw).value

    assert value == original
    assert _same(decoded, original)
    text = raw.decode()
    assert text.startswith("format: kennisbaas.kb\nversion: 1\n")
    assert text.endswith("\n")
    assert "wiki: |\n" in text
    assert "        - [Trumpet](#concept-trumpet)\n" in text


def test_encode_is_deterministic() -> None:
    assert encode(_value()) == encode(_value())


@pytest.mark.parametrize("sections", ["schema", "graph"])
def test_encode_accepts_single_section_values(sections: str) -> None:
    value = _value()
    single = {"format": value["format"], "version": 1, sections: value[sections]}

    assert _same(decode(encode(single)).value, single)


def test_encoded_file_is_the_native_envelope_not_a_legacy_fragment() -> None:
    legacy = decode(LEGACY.encode()).value

    assert _same(decode(encode(legacy)).value, legacy)
    with pytest.raises(TransferError):
        encode({"format": "kennisbaas.graph", "version": 1, "scope": "fragment", "concepts": [], "arrows": []})


@pytest.mark.parametrize(
    ("mutate", "code"),
    [
        (lambda v: v["graph"]["concepts"][0].update(colour="red"), "unknown_key"),
        (lambda v: v["graph"]["concepts"][0]["attributes"].update(bad=None), "invalid_type"),
        (lambda v: v["graph"]["concepts"][0]["attributes"].update(bad=float("nan")), "non_finite_number"),
        (lambda v: v["graph"]["concepts"][0]["attributes"].update(bad=float("inf")), "non_finite_number"),
        (lambda v: v["graph"]["concepts"][0]["attributes"].update(bad=2**60), "integer_out_of_range"),
        (lambda v: v["graph"]["concepts"][0]["attributes"].update(bad=(1, 2)), "invalid_type"),
        (lambda v: v["graph"]["concepts"][0]["attributes"].update({1: "x"}), "non_string_key"),
        (lambda v: v["graph"]["concepts"][0].update(label="\ud800"), "invalid_string"),
        (lambda v: v.update(version=True), "invalid_type"),
        (lambda v: v.update(version=1.0), "invalid_type"),
        (lambda v: v["graph"]["arrows"].append(dict(v["graph"]["arrows"][0], id="a2")), "duplicate_arrow"),
        (lambda v: v["graph"]["arrows"][0].update(target="nowhere"), "missing_endpoint"),
    ],
)
def test_encode_refuses_values_the_importer_would_reject(mutate: Any, code: str) -> None:
    value = _value()
    mutate(value)

    with pytest.raises(TransferError) as caught:
        encode(value)

    assert caught.value.status == 422
    assert code in {item["code"] for item in caught.value.issues}
    assert all("line" not in item for item in caught.value.issues)


def test_topology_can_be_skipped_when_the_caller_checks_it_separately() -> None:
    value = _value()
    value["graph"]["arrows"][0]["target"] = "nowhere"

    assert decode(encode(value, topology=False)).graph is not None


def test_encode_refuses_a_file_over_the_whole_file_limit() -> None:
    value = _value()
    value["graph"]["concepts"][0]["wiki"] = "a" * (MAX_FILE_BYTES + 1)

    with pytest.raises(TransferError) as caught:
        encode(value)

    assert caught.value.status == 413


# ── bundled schemas ───────────────────────────────────────────────────


@pytest.mark.parametrize("uri", [validation.ENVELOPE_SCHEMA, validation.GRAPH_SCHEMA, validation.TEMPLATE_SCHEMA])
def test_bundled_schemas_are_valid_draft_2020_12(uri: str) -> None:
    document = validation.schema_document(uri)

    assert document["$schema"] == "https://json-schema.org/draft/2020-12/schema"
    Draft202012Validator.check_schema(document)


def test_published_plan_schemas_are_the_bundled_files() -> None:
    plans = Path(__file__).resolve().parents[2] / "plans"
    bundled = Path(__file__).resolve().parents[1] / "app" / "portable" / "schemas"

    for name in ("kb-yaml.schema.json", "kb-graph.schema.json", "custom-schema-templates.schema.json"):
        assert (plans / name).resolve() == (bundled / name).resolve()


def test_shared_record_and_template_schemas_validate_standalone() -> None:
    graph = {"scope": "full", "concepts": [{"id": "c1", "type": "t", "label": ""}], "arrows": []}
    assert validation.shape_issues(graph, validation.GRAPH_SCHEMA) == ([], False)

    issues, _ = validation.shape_issues({"format": "kennisbaas.schema-template"}, validation.TEMPLATE_SCHEMA)
    assert {(code, tuple(parts)) for code, parts, _ in issues} == {
        ("missing_key", ("version",)),
        ("missing_key", ("name",)),
        ("missing_key", ("concept_types",)),
    }
