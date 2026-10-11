from __future__ import annotations

import json
import subprocess
import sys
from collections import Counter
from pathlib import Path

import pytest

from convert_yaml_to_seed import (
    ConversionError,
    convert,
    convert_graph,
    split_title_and_code,
)
from convert_yaml_to_simplified_typeql import (
    fallback_page_title,
    load_graph,
    markdown_link,
    render_document,
)

FULL_FIXTURE = Path(__file__).with_name("DEMAND_KG_v2.2_COMMENTED.yaml")
EXPECTED_REVERSE_LABELS = {
    "p-p-link": "is related to",
    "p-s-link": "addresses",
    "s-p-link": "is addressed by",
    "s-s-link": "is related to",
}
# The fixture's umbrella nodes use their published domain codes; numbered
# DataOps/AI Engineering nodes expand the abbreviated ID family below.
EXPECTED_UMBRELLA_CODES = {
    "P_RDF_U0": "RDF P-U0",
    "S_RDF": "RDF S0",
    "P_DG_U0": "DG P-U0",
    "S_DG": "DG S0",
    "P_DSD_U0": "DSD P-U0",
    "S_DSD": "DSD S0",
    "P_DS_U0": "DS P-U0",
    "S_DS": "DS S0",
    "P_DO_U0": "DATAOPS P-U0",
    "S_DO": "DATAOPS S0",
    "P_AI_U0": "AIENG P-U0",
    "S_AI": "AIENG S0",
}
EXPECTED_COLON_TITLES = {
    "DOX_Framework_Chapter": "DataOps: The Missing Piece in the Data Management Puzzle",
    "AIX_MLOpsDataOps_Instance": "From MLOps to DataOps: Data Engineering for AI-Based Systems",
}


def _source_values(record: dict, attribute: str) -> list[str]:
    result = (record.get("attributes") or {}).get(attribute, [])
    assert isinstance(result, list)
    assert all(isinstance(value, str) for value in result)
    return result


def _assert_full_seed_contract(graph: dict, seed: dict) -> None:
    nuggets = seed["nuggets"]
    relationships = seed["relationships"]
    assert len(nuggets) == 475
    assert len(relationships) == 873

    source_node_ids = [node["id"] for node in graph["nodes"]]
    source_edge_ids = [edge["id"] for edge in graph["edges"]]
    assert len(set(source_node_ids)) == 475
    assert len(set(source_edge_ids)) == 873
    assert {nugget["id"] for nugget in nuggets} == set(source_node_ids)
    assert {relationship["id"] for relationship in relationships} == set(
        source_edge_ids
    )

    nugget_by_id = {nugget["id"]: nugget for nugget in nuggets}
    source_titles = {
        node["id"]: _source_values(node, "name")[0] for node in graph["nodes"]
    }
    assert {
        title: count for title, count in Counter(source_titles.values()).items()
        if count > 1
    } == {"Collibra Business Glossary": 2}
    expected_node_values = {}
    expanded_families = {"DO": "DATAOPS", "AI": "AIENG"}
    for node_id, source_title in source_titles.items():
        # Only two fixture titles contain a colon that is not a code separator.
        expected_title = EXPECTED_COLON_TITLES.get(
            node_id, source_title.partition(": ")[2] or source_title
        )
        if source_title == "Collibra Business Glossary":
            expected_title = f"{source_title} [{node_id}]"
        family, _, suffix = node_id.partition("_")
        expected_code = EXPECTED_UMBRELLA_CODES.get(node_id, node_id)
        if family in expanded_families and suffix[1:2].isdigit():
            expected_code = f"{expanded_families[family]} {suffix}"
        expected_node_values[node_id] = expected_code, expected_title
    stripped_title_counts = Counter(
        title.casefold() for _, title in expected_node_values.values()
    )
    base_nugget_fields = {
        "id",
        "type",
        "code",
        "title",
        "description",
        "domain",
        "position",
        "wiki_content",
    }

    for source_node in graph["nodes"]:
        node_id = source_node["id"]
        nugget = nugget_by_id[node_id]
        expected_fields = base_nugget_fields | (
            {"solution_kind"} if source_node["type"] == "solution" else set()
        )
        assert set(nugget) == expected_fields
        assert nugget["type"] == source_node["type"]
        expected_code, expected_title = expected_node_values[node_id]
        if stripped_title_counts[expected_title.casefold()] > 1:
            expected_title = f"{expected_title} ({expected_code})"
        assert nugget["code"] == expected_code
        assert nugget["title"] == expected_title
        assert nugget["description"] == ""
        assert nugget["domain"] == _source_values(source_node, "domain")
        assert nugget["position"] == {"x": 0, "y": 0}
        assert isinstance(nugget["wiki_content"], str)
        assert nugget["wiki_content"].strip()
        if source_node["type"] == "solution":
            assert nugget["solution_kind"] == ", ".join(
                _source_values(source_node, "solution-kind")
            )

        urls = list(
            dict.fromkeys(
                _source_values(source_node, "url-primary")
                + _source_values(source_node, "url-source")
            )
        )
        # Literal helper tests cover link/title formatting; here their composition
        # checks reference membership, ordering and deduplication for every node.
        expected_references = [
            f"- {markdown_link(url, fallback_page_title(url))}" for url in urls
        ]
        actual_references = [
            line
            for line in nugget["wiki_content"].splitlines()
            if line.startswith("- [")
        ]
        assert actual_references == expected_references

    assert len({nugget["title"].casefold() for nugget in nuggets}) == len(nuggets)

    relationship_by_id = {
        relationship["id"]: relationship for relationship in relationships
    }
    relationship_fields = {
        "id",
        "type",
        "code",
        "source_id",
        "target_id",
        "label_forward",
        "label_backward",
        "description",
    }
    for source_edge in graph["edges"]:
        relationship = relationship_by_id[source_edge["id"]]
        assert set(relationship) == relationship_fields
        assert relationship["type"] == "demand_arrow"
        assert relationship["code"] == source_edge["id"]
        assert relationship["source_id"] == source_edge["origin"]
        assert relationship["target_id"] == source_edge["destination"]
        assert relationship["source_id"] in nugget_by_id
        assert relationship["target_id"] in nugget_by_id
        source_labels = _source_values(source_edge, "name")
        assert len(source_labels) <= 1
        assert relationship["label_forward"] == (
            source_labels[0] if source_labels else ""
        )
        assert relationship["label_backward"] == EXPECTED_REVERSE_LABELS[
            source_edge["type"]
        ]
        assert relationship["description"] == ""


def test_full_fixture_matches_runtime_seed_contract_without_network(
    tmp_path: Path,
) -> None:
    output_path = tmp_path / "generated" / "seed.json"

    seed = convert(
        FULL_FIXTURE,
        output_path,
        title_cache=tmp_path / "titles.json",
        offline=True,
    )

    assert json.loads(output_path.read_text(encoding="utf-8")) == seed
    _assert_full_seed_contract(load_graph(FULL_FIXTURE), seed)


@pytest.mark.parametrize(
    ("script_name", "output_name", "expected_summary"),
    [
        (
            "convert_yaml_to_seed.py",
            "seed.json",
            "Wrote 475 concepts and 873 relationships",
        ),
        (
            "convert_yaml_to_simplified_typeql.py",
            "seed.tql",
            "Wrote 475 concepts and 873 links",
        ),
    ],
)
def test_converter_clis_create_nested_output_directories_offline(
    tmp_path: Path,
    script_name: str,
    output_name: str,
    expected_summary: str,
) -> None:
    output_path = tmp_path / script_name / "nested" / output_name

    result = subprocess.run(
        [
            sys.executable,
            str(Path(__file__).with_name(script_name)),
            str(FULL_FIXTURE),
            str(output_path),
            "--offline",
            "--title-cache",
            str(tmp_path / script_name / "titles.json"),
        ],
        capture_output=True,
        check=False,
        text=True,
        timeout=30,
    )

    assert result.returncode == 0, result.stderr
    assert output_path.is_file()
    assert expected_summary in result.stdout


def sample_graph() -> dict:
    return {
        "nodes": [
            {
                "id": "P1",
                "type": "problem",
                "attributes": {
                    "name": ["Problem one"],
                    "story": ["A problem story."],
                    "domain": ["Data", "AI"],
                    "url-primary": ["https://example.com/a"],
                    "url-source": [
                        "https://example.com/a",
                        "https://example.com/b",
                    ],
                },
            },
            {
                "id": "S1",
                "type": "solution",
                "attributes": {
                    "name": ["Solution one"],
                    "story": ["A solution story."],
                    "notes": ["Keep this note."],
                    "domain": ["Data"],
                    "solution-kind": ["tool", "method"],
                },
            },
        ],
        "edges": [
            {
                "id": "E1",
                "type": "p-s-link",
                "origin": "P1",
                "destination": "S1",
                "attributes": {"name": ["addresses"]},
            },
            {
                "id": "E2",
                "type": "s-p-link",
                "origin": "S1",
                "destination": "P1",
                "attributes": {},
            },
        ],
    }


def test_convert_graph_matches_legacy_seed_loader_contract() -> None:
    titles = {
        "https://example.com/a": "Example A",
        "https://example.com/b": "Example B",
    }
    seed = convert_graph(sample_graph(), titles.__getitem__)

    assert seed == {
        "nuggets": [
            {
                "id": "P1",
                "type": "problem",
                "title": "Problem one",
                "code": "P1",
                "description": "",
                "domain": ["Data", "AI"],
                "position": {"x": 0, "y": 0},
                "wiki_content": (
                    "## Problem Story\n\n"
                    "A problem story.\n\n"
                    "## References\n\n"
                    "- [Example A -example.com](https://example.com/a)\n"
                    "- [Example B -example.com](https://example.com/b)\n"
                ),
            },
            {
                "id": "S1",
                "type": "solution",
                "title": "Solution one",
                "code": "S1",
                "description": "",
                "domain": ["Data"],
                "solution_kind": "tool, method",
                "position": {"x": 0, "y": 0},
                "wiki_content": (
                    "## Solution Description\n\n"
                    "A solution story.\n\n"
                    "## Notes\n\n"
                    "Keep this note.\n"
                ),
            },
        ],
        "relationships": [
            {
                "id": "E1",
                "type": "demand_arrow",
                "code": "E1",
                "source_id": "P1",
                "target_id": "S1",
                "label_forward": "addresses",
                "label_backward": "addresses",
                "description": "",
            },
            {
                "id": "E2",
                "source_id": "S1",
                "target_id": "P1",
                "type": "demand_arrow",
                "code": "E2",
                "label_forward": "",
                "label_backward": "is addressed by",
                "description": "",
            },
        ],
    }


@pytest.mark.parametrize(
    ("edge_type", "expected"),
    [
        ("p-p-link", "is related to"),
        ("p-s-link", "addresses"),
        ("s-p-link", "is addressed by"),
        ("s-s-link", "is related to"),
    ],
)
def test_reverse_labels_follow_endpoint_semantics(edge_type: str, expected: str) -> None:
    graph = sample_graph()
    node_type_by_prefix = {"p": "problem", "s": "solution"}
    source_type, target_type, _ = edge_type.split("-")
    graph["nodes"][0]["type"] = node_type_by_prefix[source_type]
    graph["nodes"][1]["type"] = node_type_by_prefix[target_type]
    graph["edges"] = [
        {
            "id": "E1",
            "type": edge_type,
            "origin": "P1",
            "destination": "S1",
            "attributes": {},
        }
    ]

    seed = convert_graph(graph)

    assert seed["relationships"][0]["label_backward"] == expected


def test_duplicate_titles_are_disambiguated_with_source_ids() -> None:
    graph = sample_graph()
    graph["nodes"][1]["attributes"]["name"] = ["Problem one"]

    seed = convert_graph(graph)

    assert [node["title"] for node in seed["nuggets"]] == [
        "Problem one [P1]",
        "Problem one [S1]",
    ]


def test_unique_titles_remain_unchanged() -> None:
    seed = convert_graph(sample_graph())

    assert [node["title"] for node in seed["nuggets"]] == [
        "Problem one",
        "Solution one",
    ]


@pytest.mark.parametrize(
    ("source_id", "source_title", "expected_code", "expected_title"),
    [
        (
            "RDF_P1h",
            "RDF P1h: Incident response unclear",
            "RDF_P1h",
            "Incident response unclear",
        ),
        (
            "DO_P1g",
            "DATAOPS P1g: Incident response unclear",
            "DATAOPS P1g",
            "Incident response unclear",
        ),
        (
            "DSD_P_KeyTermsNotConsistentlyDefined",
            "DSD P-new: Key terms not consistently defined",
            "DSD_P_KeyTermsNotConsistentlyDefined",
            "Key terms not consistently defined",
        ),
        (
            "P_RDF_U0",
            "RDF P-U0: No coherent approach",
            "RDF P-U0",
            "No coherent approach",
        ),
        (
            "S_RDF",
            "RDF S0: Responsible Data Framework",
            "RDF S0",
            "Responsible Data Framework",
        ),
        (
            "DOX_Framework_Chapter",
            "DataOps: The Missing Piece",
            "DOX_Framework_Chapter",
            "DataOps: The Missing Piece",
        ),
    ],
)
def test_title_prefixes_are_stripped_and_richest_codes_are_retained(
    source_id: str,
    source_title: str,
    expected_code: str,
    expected_title: str,
) -> None:
    assert split_title_and_code(source_id, source_title) == (
        expected_code,
        expected_title,
    )


def test_titles_that_collide_after_prefix_removal_append_the_curated_code() -> None:
    graph = sample_graph()
    graph["nodes"][0]["id"] = "RDF_P1h"
    graph["nodes"][0]["attributes"]["name"] = [
        "RDF P1h: Incident response unclear"
    ]
    graph["nodes"][1]["id"] = "DO_P1g"
    graph["nodes"][1]["type"] = "problem"
    graph["nodes"][1]["attributes"]["name"] = [
        "DATAOPS P1g: Incident response unclear"
    ]
    graph["edges"] = [
        {
            "id": "E1",
            "type": "p-p-link",
            "origin": "RDF_P1h",
            "destination": "DO_P1g",
            "attributes": {},
        }
    ]

    seed = convert_graph(graph)

    assert [node["title"] for node in seed["nuggets"]] == [
        "Incident response unclear (RDF_P1h)",
        "Incident response unclear (DATAOPS P1g)",
    ]


def test_edge_type_must_match_endpoint_types() -> None:
    graph = sample_graph()
    graph["edges"][0]["type"] = "s-s-link"

    with pytest.raises(ConversionError, match="does not match its endpoints"):
        convert_graph(graph)


def test_generated_json_round_trips_without_data_loss(tmp_path: Path) -> None:
    output_path = tmp_path / "seed.json"
    seed = convert_graph(sample_graph())
    output_path.write_text(
        json.dumps(seed, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    assert json.loads(output_path.read_text(encoding="utf-8")) == seed


def test_seed_and_typeql_generators_use_equivalent_reference_labels() -> None:
    titles = {
        "https://example.com/a": "Example A",
        "https://example.com/b": "Example B",
    }

    graph = sample_graph()
    seed = convert_graph(graph, titles.__getitem__)
    typeql = render_document(graph, Path("source.yaml"), titles.__getitem__)
    wiki_content = seed["nuggets"][0]["wiki_content"]

    assert "[Example A -example.com](https://example.com/a)" in wiki_content
    assert "[Example B -example.com](https://example.com/b)" in wiki_content
    assert "<https://" not in wiki_content
    assert "[Example A -example.com](https://example.com/a)" in typeql
    assert "[Example B -example.com](https://example.com/b)" in typeql