#!/usr/bin/env python3
# /// script
# requires-python = ">=3.13"
# dependencies = ["pyyaml>=6.0"]
# ///
"""Convert the DEMAND YAML+ export to the app's seed JSON contract."""

from __future__ import annotations

import argparse
import json
import re
from collections import Counter
from pathlib import Path
from typing import Any, Callable

from convert_yaml_to_simplified_typeql import (
    ConversionError,
    DEFAULT_TITLE_CACHE,
    DEFAULT_TITLE_TIMEOUT,
    PageTitleResolver,
    build_wiki_content,
    concept_names,
    fallback_page_title,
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

TITLE_CODE_PATTERN = re.compile(
    r"^(?P<prefix>(?:[A-Z][A-Z0-9]*\s+(?:P|S)(?:-U0|-new|\d+[a-z0-9]*)|"
    r"[A-Z][A-Z0-9]*\s+DEP|DEP)):\s+(?P<title>.+)$"
)

# Manually curated after reviewing all 133 substantive source-ID/title-prefix
# differences. Entries are the cases where the title prefix carries the richer
# code. Reviewed differences not listed here intentionally retain the source ID.
CURATED_TITLE_PREFIX_CODES = {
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
    "DO_P1a": "DATAOPS P1a",
    "DO_P1b": "DATAOPS P1b",
    "DO_P1c": "DATAOPS P1c",
    "DO_P1d": "DATAOPS P1d",
    "DO_P1e": "DATAOPS P1e",
    "DO_P1f": "DATAOPS P1f",
    "DO_P1g": "DATAOPS P1g",
    "DO_P1h": "DATAOPS P1h",
    "DO_P1i": "DATAOPS P1i",
    "DO_P1j": "DATAOPS P1j",
    "DO_S1a": "DATAOPS S1a",
    "DO_S1b": "DATAOPS S1b",
    "DO_S1c": "DATAOPS S1c",
    "DO_S2a": "DATAOPS S2a",
    "DO_S2b": "DATAOPS S2b",
    "DO_S2c": "DATAOPS S2c",
    "DO_S3a": "DATAOPS S3a",
    "DO_S3b": "DATAOPS S3b",
    "DO_S3c": "DATAOPS S3c",
    "DO_S4a": "DATAOPS S4a",
    "DO_S4b": "DATAOPS S4b",
    "DO_S4c": "DATAOPS S4c",
    "DO_S5a": "DATAOPS S5a",
    "DO_S5b": "DATAOPS S5b",
    "DO_S5c": "DATAOPS S5c",
    "DO_S6a": "DATAOPS S6a",
    "DO_S6b": "DATAOPS S6b",
    "DO_S6c": "DATAOPS S6c",
    "DO_S7a": "DATAOPS S7a",
    "DO_S7b": "DATAOPS S7b",
    "DO_S7c": "DATAOPS S7c",
    "DO_S8a": "DATAOPS S8a",
    "DO_S8b": "DATAOPS S8b",
    "DO_S8c": "DATAOPS S8c",
    "DO_S8d": "DATAOPS S8d",
    "DO_S8e": "DATAOPS S8e",
    "DO_S9a": "DATAOPS S9a",
    "DO_S9b": "DATAOPS S9b",
    "DO_S9c": "DATAOPS S9c",
    "DO_S10a": "DATAOPS S10a",
    "DO_S10b": "DATAOPS S10b",
    "DO_S10c": "DATAOPS S10c",
    "AI_P1a": "AIENG P1a",
    "AI_P1b": "AIENG P1b",
    "AI_P1c": "AIENG P1c",
    "AI_P1d": "AIENG P1d",
    "AI_P1e": "AIENG P1e",
    "AI_P1f": "AIENG P1f",
    "AI_P1g": "AIENG P1g",
    "AI_P1h": "AIENG P1h",
    "AI_P1i": "AIENG P1i",
    "AI_P1j": "AIENG P1j",
    "AI_P2a": "AIENG P2a",
    "AI_S1a": "AIENG S1a",
    "AI_S1b": "AIENG S1b",
    "AI_S1c": "AIENG S1c",
    "AI_S2a": "AIENG S2a",
    "AI_S2b": "AIENG S2b",
    "AI_S2c": "AIENG S2c",
    "AI_S3a": "AIENG S3a",
    "AI_S3b": "AIENG S3b",
    "AI_S3c": "AIENG S3c",
    "AI_S4a": "AIENG S4a",
    "AI_S4b": "AIENG S4b",
    "AI_S4c": "AIENG S4c",
    "AI_S5a": "AIENG S5a",
    "AI_S5b": "AIENG S5b",
    "AI_S5c": "AIENG S5c",
    "AI_S6a": "AIENG S6a",
    "AI_S6b": "AIENG S6b",
    "AI_S6c": "AIENG S6c",
    "AI_S7a": "AIENG S7a",
    "AI_S7b": "AIENG S7b",
    "AI_S7c": "AIENG S7c",
    "AI_S8a": "AIENG S8a",
    "AI_S8b": "AIENG S8b",
    "AI_S8c": "AIENG S8c",
    "AI_S9a": "AIENG S9a",
    "AI_S9b": "AIENG S9b",
    "AI_S9c": "AIENG S9c",
    "AI_S10a": "AIENG S10a",
    "AI_S10b": "AIENG S10b",
    "AI_S10c": "AIENG S10c",
}


def split_title_and_code(source_id: str, source_title: str) -> tuple[str, str]:
    """Strip a recognized title prefix and apply the reviewed code choice."""

    match = TITLE_CODE_PATTERN.match(source_title)
    if match is None:
        return source_id, source_title
    return CURATED_TITLE_PREFIX_CODES.get(source_id, source_id), match.group("title")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", nargs="?", type=Path, default=DEFAULT_INPUT)
    parser.add_argument("output", nargs="?", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--title-cache", type=Path, default=DEFAULT_TITLE_CACHE)
    parser.add_argument("--title-timeout", type=float, default=DEFAULT_TITLE_TIMEOUT)
    parser.add_argument(
        "--refresh-titles",
        action="store_true",
        help="Refetch titles even when a cached fetched title exists",
    )
    parser.add_argument(
        "--offline",
        action="store_true",
        help="Use cached titles and deterministic URL-derived fallbacks without fetching",
    )
    return parser.parse_args()


def convert_node(
    node: dict[str, Any],
    titles: dict[str, str],
    title_lookup: Callable[[str], str],
) -> dict[str, Any]:
    code, title = split_title_and_code(node["id"], titles[node["id"]])
    result: dict[str, Any] = {
        "id": node["id"],
        "type": node["type"],
        "title": title,
        "code": code,
        "description": "",
        "domain": values(node, "domain"),
    }
    if node["type"] == "solution":
        result["solution_kind"] = join_values(node, "solution-kind") or ""
    result["position"] = {"x": 0, "y": 0}
    result["wiki_content"] = build_wiki_content(node, title_lookup)
    return result


def disambiguate_duplicate_titles(nuggets: list[dict[str, Any]]) -> None:
    """Append codes to titles that collide after recognized prefixes are removed."""

    title_counts = Counter(nugget["title"].casefold() for nugget in nuggets)
    for nugget in nuggets:
        if title_counts[nugget["title"].casefold()] > 1:
            nugget["title"] = f"{nugget['title']} ({nugget['code']})"


def convert_edge(edge: dict[str, Any]) -> dict[str, Any]:
    labels = values(edge, "name")
    if len(labels) > 1:
        raise ConversionError(f"{edge['id']}: link name must contain at most one value")
    return {
        "id": edge["id"],
        "type": "demand_arrow",
        "code": edge["id"],
        "source_id": edge["origin"],
        "target_id": edge["destination"],
        "label_forward": labels[0] if labels else "",
        "label_backward": REVERSE_LABELS[edge["type"]],
        "description": "",
    }


def convert_graph(
    graph: dict[str, Any],
    title_lookup: Callable[[str], str] = fallback_page_title,
) -> dict[str, list[dict[str, Any]]]:
    nodes, edges = validate_graph(graph)
    titles, _ = concept_names(nodes)
    nuggets = [convert_node(node, titles, title_lookup) for node in nodes]
    disambiguate_duplicate_titles(nuggets)
    return {
        "nuggets": nuggets,
        "relationships": [convert_edge(edge) for edge in edges],
    }

def convert(
    input_path: Path,
    output_path: Path,
    title_cache: Path = DEFAULT_TITLE_CACHE,
    title_timeout: float = DEFAULT_TITLE_TIMEOUT,
    offline: bool = False,
    refresh_titles: bool = False,
) -> dict[str, list[dict[str, Any]]]:
    resolver = PageTitleResolver(
        title_cache,
        title_timeout,
        offline,
        refresh_titles,
    )
    seed = convert_graph(load_graph(input_path), resolver.resolve)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(
        json.dumps(seed, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    resolver.save()
    return seed


def main() -> None:
    args = parse_args()
    try:
        seed = convert(
            args.input,
            args.output,
            args.title_cache,
            args.title_timeout,
            args.offline,
            args.refresh_titles,
        )
    except ConversionError as error:
        raise SystemExit(f"Conversion failed: {error}") from error

    print(
        f"Wrote {len(seed['nuggets'])} concepts and "
        f"{len(seed['relationships'])} relationships to {args.output}"
    )


if __name__ == "__main__":
    main()