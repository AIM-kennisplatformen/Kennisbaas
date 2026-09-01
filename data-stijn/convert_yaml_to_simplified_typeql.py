#!/usr/bin/env python3
# /// script
# requires-python = ">=3.13"
# dependencies = ["pyyaml>=6.0"]
# ///
"""Convert the DEMAND YAML+ export to the simplified schema from the docs."""

from __future__ import annotations

import argparse
from collections import Counter
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import socket
from typing import Any, Callable, cast
from urllib.error import URLError
from urllib.parse import unquote, urlsplit
from urllib.request import Request, urlopen

import yaml


DEFAULT_INPUT = Path(__file__).with_name("DEMAND_KG_v2.2_COMMENTED.yaml")
DEFAULT_OUTPUT = Path(__file__).with_name("DEMAND_KG_v2.2_SIMPLIFIED.tql")
DEFAULT_TITLE_CACHE = Path(__file__).with_name("url-title-cache.json")
DEFAULT_TITLE_TIMEOUT = 5.0

NODE_TYPE_MAP = {"problem": "Problem", "solution": "Solution"}
STORY_HEADING = {
    "problem": "Problem Story",
    "solution": "Solution Description",
}
EXPECTED_EDGE_TYPES = {"p-p-link", "p-s-link", "s-p-link", "s-s-link"}
MULTI_LABEL_PUBLIC_SUFFIXES = {
    "ac.uk",
    "co.jp",
    "co.nz",
    "co.uk",
    "com.au",
    "com.br",
    "com.cn",
    "com.sg",
    "gov.uk",
    "net.au",
    "org.au",
    "org.uk",
}


class ConversionError(ValueError):
    """Raised when source data cannot satisfy the simplified schema."""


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


def display_domain(hostname: str) -> str:
    """Return a registrable-looking domain using an explicit suffix rule.

    Normal hosts use their last two labels. A small documented set of common
    multi-label public suffixes, such as ``co.uk``, keeps one extra label.
    """
    labels = hostname.lower().strip(".").split(".")
    if len(labels) <= 2:
        return ".".join(labels)
    suffix = ".".join(labels[-2:])
    label_count = 3 if suffix in MULTI_LABEL_PUBLIC_SUFFIXES else 2
    return ".".join(labels[-label_count:])


def fallback_page_title(url: str) -> str:
    """Derive a stable readable title when an HTML title is unavailable."""
    parsed = urlsplit(url)
    path_segments = [segment for segment in parsed.path.split("/") if segment]
    if path_segments:
        candidate = unquote(path_segments[-1]).replace("_", " ").replace("-", " ")
        candidate = re.sub(r"\s+", " ", candidate).strip()
        if candidate:
            return candidate
    return display_domain(parsed.hostname or parsed.netloc or url)


def normalize_page_title(url: str, title: str) -> str:
    """Remove a site's redundant suffix when the generated label names it."""
    hostname = (urlsplit(url).hostname or "").lower()
    if hostname == "wikipedia.org" or hostname.endswith(".wikipedia.org"):
        title = re.sub(r"\s+-\s+Wikipedia$", "", title, flags=re.IGNORECASE)
    return title.strip()


class _TitleParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.in_head = False
        self.in_body = False
        self.in_title = False
        self.title_found = False
        self.parts: list[str] = []

    def handle_starttag(self, tag: str, _attrs) -> None:
        tag = tag.lower()
        if tag == "head":
            self.in_head = True
        elif tag == "body":
            self.in_body = True
        elif tag == "title" and not self.in_body and not self.title_found:
            self.in_title = True

    def handle_endtag(self, tag: str) -> None:
        tag = tag.lower()
        if tag == "title" and self.in_title:
            self.in_title = False
            self.title_found = True
        elif tag == "head":
            self.in_head = False
        elif tag == "body":
            self.in_body = False

    def handle_data(self, data: str) -> None:
        if self.in_title:
            self.parts.append(data)


class PageTitleResolver:
    """Resolve HTML page titles once and persist both titles and fallbacks."""

    def __init__(
        self,
        cache_path: Path = DEFAULT_TITLE_CACHE,
        timeout: float = DEFAULT_TITLE_TIMEOUT,
        offline: bool = False,
        refresh: bool = False,
        open_url: Callable[..., Any] = urlopen,
    ) -> None:
        if timeout <= 0:
            raise ConversionError("Page-title timeout must be greater than zero")
        self.cache_path = cache_path
        self.timeout = timeout
        self.offline = offline
        self.refresh = refresh
        self.open_url = open_url
        self.cache, self.dirty = self._load_cache()

    def _load_cache(self) -> tuple[dict[str, dict[str, str]], bool]:
        if not self.cache_path.exists():
            return {}, False
        try:
            cached = json.loads(self.cache_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as error:
            raise ConversionError(f"Invalid page-title cache: {self.cache_path}") from error

        if isinstance(cached, dict) and all(
            isinstance(url, str) and isinstance(title, str)
            for url, title in cached.items()
        ):
            entries = {
                url: {
                    "title": title,
                    "source": (
                        "legacy-fallback"
                        if title == fallback_page_title(url)
                        else "fetched"
                    ),
                }
                for url, title in cached.items()
            }
            return entries, True

        if not isinstance(cached, dict) or cached.get("version") != 1:
            raise ConversionError(f"Invalid page-title cache: {self.cache_path}")
        entries = cached.get("entries")
        if not isinstance(entries, dict) or not all(
            isinstance(url, str)
            and isinstance(entry, dict)
            and isinstance(entry.get("title"), str)
            and entry.get("source") in {"fetched", "fallback", "legacy-fallback"}
            for url, entry in entries.items()
        ):
            raise ConversionError(f"Invalid page-title cache: {self.cache_path}")
        return entries, False

    def resolve(self, url: str) -> str:
        cached = self.cache.get(url)
        should_fetch = not self.offline and (
            cached is None
            or cached["source"] == "legacy-fallback"
            or self.refresh
        )
        if cached is not None and not should_fetch:
            return cached["title"]

        fallback = cached["title"] if cached is not None else fallback_page_title(url)
        fetched = self._fetch_title(url) if should_fetch else None
        title = fetched or fallback
        source = "fetched" if fetched else (
            cached["source"]
            if cached is not None and cached["source"] != "legacy-fallback"
            else "fallback"
        )

        next_entry = {"title": title, "source": source}
        if cached != next_entry:
            self.cache[url] = next_entry
            self.dirty = True
        return title

    def _fetch_title(self, url: str) -> str | None:
        request = Request(
            url,
            headers={
                "Accept": "text/html,application/xhtml+xml",
                "User-Agent": "Kennisbaas-seed-generator/1.0",
            },
        )
        try:
            with self.open_url(request, timeout=self.timeout) as response:
                if response.headers.get_content_type() not in {
                    "text/html",
                    "application/xhtml+xml",
                }:
                    return None
                body = response.read(1_000_000)
                charset_getter = getattr(response.headers, "get_content_charset", None)
                charset = charset_getter() if charset_getter else None
        except (TimeoutError, socket.timeout, URLError, OSError):
            return None

        try:
            html = body.decode(charset or "utf-8", errors="replace")
        except LookupError:
            html = body.decode("utf-8", errors="replace")
        parser = _TitleParser()
        parser.feed(html)
        title = re.sub(r"\s+", " ", "".join(parser.parts)).strip()
        return normalize_page_title(url, title) or None

    def save(self) -> None:
        if not self.dirty:
            return
        self.cache_path.parent.mkdir(parents=True, exist_ok=True)
        self.cache_path.write_text(
            json.dumps(
                {"version": 1, "entries": self.cache},
                ensure_ascii=False,
                indent=2,
                sort_keys=True,
            ) + "\n",
            encoding="utf-8",
        )
        self.dirty = False


def markdown_link(url: str, page_title: str) -> str:
    escaped_title = page_title.replace("\\", "\\\\").replace("[", "\\[").replace("]", "\\]")
    escaped_url = url.replace("\\", "\\\\").replace(")", "\\)")
    hostname = urlsplit(url).hostname or urlsplit(url).netloc
    return f"[{escaped_title} -{display_domain(hostname)}]({escaped_url})"


def build_wiki_content(
    node: dict[str, Any],
    title_lookup: Callable[[str], str] = fallback_page_title,
) -> str:
    node_type = node["type"]
    sections = [f"## {STORY_HEADING[node_type]}", one_value(node, "story")]

    notes = values(node, "notes")
    if notes:
        sections.extend(["## Notes", "\n\n".join(notes)])

    urls = values(node, "url-primary") + values(node, "url-source")
    if urls:
        unique_urls = list(dict.fromkeys(urls))
        references = "\n".join(
            f"- {markdown_link(url, title_lookup(url))}" for url in unique_urls
        )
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


def render_entity(
    node: dict[str, Any],
    names: dict[str, str],
    title_lookup: Callable[[str], str] = fallback_page_title,
) -> str:
    attributes = [
        ("ConceptName", names[node["id"]]),
        ("WikiContent", build_wiki_content(node, title_lookup)),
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


def render_document(
    graph: dict[str, Any],
    input_path: Path,
    title_lookup: Callable[[str], str] = fallback_page_title,
) -> str:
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

    entity_data = "\n\n".join(
        render_entity(node, names, title_lookup) for node in nodes
    )
    edge_data = "\n\n".join(render_edge(edge, names) for edge in edges)
    return f"{header}{render_schema()}\ninsert\n{entity_data}\n\n{edge_data}\n"


def convert(
    input_path: Path,
    output_path: Path,
    title_cache: Path = DEFAULT_TITLE_CACHE,
    title_timeout: float = DEFAULT_TITLE_TIMEOUT,
    offline: bool = False,
    refresh_titles: bool = False,
) -> None:
    graph = load_graph(input_path)
    resolver = PageTitleResolver(
        title_cache,
        title_timeout,
        offline,
        refresh_titles,
    )
    document = render_document(graph, input_path, resolver.resolve)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(document, encoding="utf-8")
    resolver.save()


def main() -> None:
    args = parse_args()
    try:
        convert(
            args.input,
            args.output,
            args.title_cache,
            args.title_timeout,
            args.offline,
            args.refresh_titles,
        )
    except ConversionError as error:
        raise SystemExit(f"Conversion failed: {error}") from error

    graph = load_graph(args.input)
    print(
        f"Wrote {len(graph['nodes'])} concepts and {len(graph['edges'])} links "
        f"to {args.output}"
    )


if __name__ == "__main__":
    main()