from __future__ import annotations

import json
from pathlib import Path

import pytest

from convert_yaml_to_seed import ConversionError, convert_graph
from convert_yaml_to_simplified_typeql import render_document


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