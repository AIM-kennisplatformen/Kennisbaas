#!/usr/bin/env python3
# /// script
# requires-python = ">=3.13"
# dependencies = ["pyyaml>=6.0"]
# ///
"""Convert the DEMAND YAML+ export to the simplified schema from the docs."""

from __future__ import annotations

import argparse
from collections import Counter
from pathlib import Path
from typing import Any, cast

import yaml


DEFAULT_INPUT = Path(__file__).with_name("DEMAND_KG_v2.2_COMMENTED.yaml")
DEFAULT_OUTPUT = Path(__file__).with_name("DEMAND_KG_v2.2_SIMPLIFIED.tql")

NODE_TYPE_MAP = {"problem": "Problem", "solution": "Solution"}
STORY_HEADING = {
    "problem": "Problem Story",
    "solution": "Solution Description",
}
EXPECTED_EDGE_TYPES = {"p-p-link", "p-s-link", "s-p-link", "s-s-link"}


class ConversionError(ValueError):
    """Raised when source data cannot satisfy the simplified schema."""


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", nargs="?", type=Path, default=DEFAULT_INPUT)
    parser.add_argument("output", nargs="?", type=Path, default=DEFAULT_OUTPUT)
    return parser.parse_args()


def load_graph(path: Path) -> dict[str, Any]:
    with path.open(encoding="utf-8") as source:
        document = yaml.safe_load(source)

    if not isinstance(document, dict):
        raise ConversionError("Expected a YAML mapping at the document root")
    try:
        graph = cast(dict[str, Any], document)["knowledge_graph"]
        graph["nodes"]
        graph["edges"]
    except (KeyError, TypeError) as error:
        raise ConversionError("Expected knowledge_graph.nodes and knowledge_graph.edges") from error
    return graph


def values(record: dict[str, Any], attribute: str) -> list[str]:
    raw_values = (record.get("attributes") or {}).get(attribute, [])
    if not isinstance(raw_values, list) or not all(
        isinstance(value, str) for value in raw_values
    ):
        raise ConversionError(
            f"{record.get('id', '<unknown>')}: attribute {attribute!r} must be a string array"
        )
    return raw_values


def one_value(record: dict[str, Any], attribute: str) -> str:
    attribute_values = values(record, attribute)
    if len(attribute_values) != 1:
        raise ConversionError(
            f"{record.get('id', '<unknown>')}: attribute {attribute!r} must contain exactly one value"
        )
    return attribute_values[0]


def join_values(record: dict[str, Any], attribute: str) -> str | None:
    attribute_values = values(record, attribute)
    return ", ".join(attribute_values) if attribute_values else None


def escape_typeql(value: str) -> str:
    return (
        value.replace("\\", "\\\\")
        .replace('"', '\\"')
        .replace("\n", "\\n")
        .replace("\r", "\\r")
        .replace("\t", "\\t")
    )


def markdown_link(url: str) -> str:
    escaped_url = url.replace("\\", "\\\\").replace(")", "\\)")
    return f"<{escaped_url}>"


def build_wiki_content(node: dict[str, Any]) -> str:
    node_type = node["type"]
    sections = [f"## {STORY_HEADING[node_type]}", one_value(node, "story")]

    notes = values(node, "notes")
    if notes:
        sections.extend(["## Notes", "\n\n".join(notes)])

    urls = values(node, "url-primary") + values(node, "url-source")
    if urls:
        unique_urls = list(dict.fromkeys(urls))
        references = "\n".join(f"- {markdown_link(url)}" for url in unique_urls)
        sections.extend(["## References", references])

    return "\n\n".join(sections) + "\n"


def concept_names(nodes: list[dict[str, Any]]) -> tuple[dict[str, str], list[str]]:
    source_names = {node["id"]: one_value(node, "name") for node in nodes}
    names = dict(source_names)
    if len(names) != len(nodes):
        raise ConversionError("Node IDs must be unique")

    duplicate_names = {
        name for name, count in Counter(source_names.values()).items() if count > 1
    }
    disambiguations = []
    for node_id, source_name in source_names.items():
        if source_name in duplicate_names:
            names[node_id] = f"{source_name} [{node_id}]"
            disambiguations.append(f"{source_name!r} -> {names[node_id]!r}")
    return names, disambiguations


def derive_link_label(edge: dict[str, Any], names: dict[str, str]) -> str:
    labels = values(edge, "name")
    if len(labels) > 1:
        raise ConversionError(f"{edge['id']}: link name must contain at most one value")
    if labels:
        return labels[0]

    return f"{names[edge['origin']]} -> {names[edge['destination']]}"


def validate_graph(graph: dict[str, Any]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    nodes = graph["nodes"]
    edges = graph["edges"]
    if not isinstance(nodes, list) or not isinstance(edges, list):
        raise ConversionError("knowledge_graph.nodes and knowledge_graph.edges must be arrays")

    node_types: dict[str, str] = {}
    for node in nodes:
        node_id = node.get("id")
        node_type = node.get("type")
        if not isinstance(node_id, str) or node_type not in NODE_TYPE_MAP:
            raise ConversionError(f"Invalid node: {node!r}")
        if node_id in node_types:
            raise ConversionError(f"Duplicate node ID: {node_id}")
        node_types[node_id] = node_type
        one_value(node, "name")
        one_value(node, "story")
        if not values(node, "domain"):
            raise ConversionError(f"{node_id}: domain must contain at least one value")

    for edge in edges:
        edge_id = edge.get("id")
        edge_type = edge.get("type")
        origin = edge.get("origin")
        destination = edge.get("destination")
        if not isinstance(edge_id, str) or edge_type not in EXPECTED_EDGE_TYPES:
            raise ConversionError(f"Invalid edge: {edge!r}")
        if origin not in node_types or destination not in node_types:
            raise ConversionError(f"{edge_id}: edge references an unknown node")
        expected_type = f"{node_types[origin][0]}-{node_types[destination][0]}-link"
        if edge_type != expected_type:
            raise ConversionError(
                f"{edge_id}: type {edge_type!r} does not match its endpoints; expected {expected_type!r}"
            )

    return nodes, edges


def render_schema() -> str:
    return """define

attribute ConceptName, value string;
attribute LinkLabel, value string;
attribute WikiContent, value string;
attribute Domains, value string;
attribute SolutionKinds, value string;

entity Problem,
    owns ConceptName @key,
    owns WikiContent @card(0..1),
    owns Domains @card(1),
    plays Link:Source,
    plays Link:Target;

entity Solution,
    owns ConceptName @key,
    owns WikiContent @card(0..1),
    owns Domains @card(1),
    owns SolutionKinds @card(0..1),
    plays Link:Source,
    plays Link:Target;

relation Link,
    relates Source @card(1),
    relates Target @card(1),
    owns LinkLabel @card(1);
"""


def render_entity(node: dict[str, Any], names: dict[str, str]) -> str:
    attributes = [
        ("ConceptName", names[node["id"]]),
        ("WikiContent", build_wiki_content(node)),
        ("Domains", join_values(node, "domain")),
    ]
    if node["type"] == "solution":
        attributes.append(("SolutionKinds", join_values(node, "solution-kind")))

    clauses = [f"${node['id']} isa {NODE_TYPE_MAP[node['type']]}" ]
    clauses.extend(
        f'    has {attribute} "{escape_typeql(value)}"'
        for attribute, value in attributes
        if value is not None
    )
    return ",\n".join(clauses) + ";"


def render_edge(edge: dict[str, Any], names: dict[str, str]) -> str:
    label = escape_typeql(derive_link_label(edge, names))
    return (
        f"${edge['id']} isa Link "
        f"(Source: ${edge['origin']}, Target: ${edge['destination']}),\n"
        f'    has LinkLabel "{label}";'
    )


def render_document(graph: dict[str, Any], input_path: Path) -> str:
    nodes, edges = validate_graph(graph)
    names, disambiguations = concept_names(nodes)
    metadata = graph.get("metadata") or {}
    source_hash = metadata.get("source_sha256", "unknown")

    header = (
        "# Generated by convert_yaml_to_simplified_typeql.py.\n"
        f"# Source: {input_path.name}\n"
        f"# Original TypeQL SHA-256: {source_hash}\n"
        "# Unnamed links receive a deterministic '<source name> -> <target name>' label.\n"
        "# Node URLs are moved into WikiContent references and duplicate URLs are removed.\n\n"
    )
    if disambiguations:
        header += "# Duplicate ConceptName values disambiguated to satisfy @key:\n"
        header += "".join(f"# - {change}\n" for change in disambiguations) + "\n"

    entity_data = "\n\n".join(render_entity(node, names) for node in nodes)
    edge_data = "\n\n".join(render_edge(edge, names) for edge in edges)
    return f"{header}{render_schema()}\ninsert\n{entity_data}\n\n{edge_data}\n"


def convert(input_path: Path, output_path: Path) -> None:
    graph = load_graph(input_path)
    document = render_document(graph, input_path)
    output_path.write_text(document, encoding="utf-8")


def main() -> None:
    args = parse_args()
    try:
        convert(args.input, args.output)
    except ConversionError as error:
        raise SystemExit(f"Conversion failed: {error}") from error

    graph = load_graph(args.input)
    print(
        f"Wrote {len(graph['nodes'])} concepts and {len(graph['edges'])} links "
        f"to {args.output}"
    )


if __name__ == "__main__":
    main()