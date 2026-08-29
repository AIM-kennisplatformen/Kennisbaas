from __future__ import annotations

from pathlib import Path

import pytest

from convert_yaml_to_simplified_typeql import (
    ConversionError,
    build_wiki_content,
    derive_link_label,
    render_document,
)


def sample_graph() -> dict:
    return {
        "metadata": {"source_sha256": "abc123"},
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
                "attributes": {},
            }
        ],
    }


def test_render_document_maps_nodes_and_edges() -> None:
    document = render_document(sample_graph(), Path("source.yaml"))

    assert "$P1 isa Problem" in document
    assert 'has Domains "Data, AI"' in document
    assert "$S1 isa Solution" in document
    assert 'has SolutionKinds "tool, method"' in document
    assert "$E1 isa Link (Source: $P1, Target: $S1)" in document
    assert 'has LinkLabel "Problem one -> Solution one"' in document


def test_build_wiki_content_moves_story_notes_and_unique_urls() -> None:
    problem = sample_graph()["nodes"][0]
    solution = sample_graph()["nodes"][1]

    assert build_wiki_content(problem) == (
        "## Problem Story\n\n"
        "A problem story.\n\n"
        "## References\n\n"
        "- <https://example.com/a>\n"
        "- <https://example.com/b>\n"
    )
    assert build_wiki_content(solution) == (
        "## Solution Description\n\n"
        "A solution story.\n\n"
        "## Notes\n\n"
        "Keep this note.\n"
    )


def test_derive_link_label_preserves_source_label() -> None:
    edge = sample_graph()["edges"][0]
    edge["attributes"] = {"name": ["addresses"]}

    assert derive_link_label(edge, {"P1": "Problem", "S1": "Solution"}) == "addresses"


def test_duplicate_concept_names_are_disambiguated_with_source_ids() -> None:
    graph = sample_graph()
    graph["nodes"][1]["attributes"]["name"] = ["Problem one"]

    document = render_document(graph, Path("source.yaml"))

    assert 'has ConceptName "Problem one [P1]"' in document
    assert 'has ConceptName "Problem one [S1]"' in document
    assert "Duplicate ConceptName values disambiguated" in document


def test_edge_type_must_match_endpoint_types() -> None:
    graph = sample_graph()
    graph["edges"][0]["type"] = "s-s-link"

    with pytest.raises(ConversionError, match="does not match its endpoints"):
        render_document(graph, Path("source.yaml"))


def test_missing_required_domain_fails_validation() -> None:
    graph = sample_graph()
    del graph["nodes"][0]["attributes"]["domain"]

    with pytest.raises(ConversionError, match="domain must contain at least one value"):
        render_document(graph, Path("source.yaml"))