#!/usr/bin/env python3
# /// script
# requires-python = ">=3.13"
# dependencies = ["pyyaml>=6.0"]
# ///
"""Convert the DEMAND YAML+ export to the app's seed JSON contract."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

from convert_yaml_to_simplified_typeql import (
    ConversionError,
    build_wiki_content,
    concept_names,
    join_values,
    load_graph,
    validate_graph,
    values,
)


DEFAULT_INPUT = Path(__file__).with_name("DEMAND_KG_v2.2_COMMENTED.yaml")
DEFAULT_OUTPUT = Path(__file__).parents[1] / "knowledge-graph" / "demand-seed-data.json"
REVERSE_LABELS = {
    "p-p-link": "is related to",
    "p-s-link": "addresses",
    "s-p-link": "is addressed by",
    "s-s-link": "is related to",
}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", nargs="?", type=Path, default=DEFAULT_INPUT)
    parser.add_argument("output", nargs="?", type=Path, default=DEFAULT_OUTPUT)
    return parser.parse_args()


def convert_node(node: dict[str, Any], titles: dict[str, str]) -> dict[str, Any]:
    result: dict[str, Any] = {
        "id": node["id"],
        "type": node["type"],
        "title": titles[node["id"]],
        "description": "",
        "domain": values(node, "domain"),
    }
    if node["type"] == "solution":
        result["solution_kind"] = join_values(node, "solution-kind") or ""
    result["position"] = {"x": 0, "y": 0}
    result["wiki_content"] = build_wiki_content(node)
    return result


def convert_edge(edge: dict[str, Any]) -> dict[str, Any]:
    labels = values(edge, "name")
    if len(labels) > 1:
        raise ConversionError(f"{edge['id']}: link name must contain at most one value")
    return {
        "id": edge["id"],
        "source_id": edge["origin"],
        "target_id": edge["destination"],
        "label_forward": labels[0] if labels else "",
        "label_backward": REVERSE_LABELS[edge["type"]],
        "description": "",
    }


def convert_graph(graph: dict[str, Any]) -> dict[str, list[dict[str, Any]]]:
    nodes, edges = validate_graph(graph)
    titles, _ = concept_names(nodes)
    return {
        "nuggets": [convert_node(node, titles) for node in nodes],
        "relationships": [convert_edge(edge) for edge in edges],
    }


def convert(input_path: Path, output_path: Path) -> dict[str, list[dict[str, Any]]]:
    seed = convert_graph(load_graph(input_path))
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(
        json.dumps(seed, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    return seed


def main() -> None:
    args = parse_args()
    try:
        seed = convert(args.input, args.output)
    except ConversionError as error:
        raise SystemExit(f"Conversion failed: {error}") from error

    print(
        f"Wrote {len(seed['nuggets'])} concepts and "
        f"{len(seed['relationships'])} relationships to {args.output}"
    )


if __name__ == "__main__":
    main()