from __future__ import annotations

import json
import socket
from collections import Counter
from pathlib import Path
from urllib.error import URLError

import pytest

from convert_yaml_to_simplified_typeql import (
    ConversionError,
    PageTitleResolver,
    build_wiki_content,
    convert,
    derive_link_label,
    display_domain,
    escape_typeql,
    fallback_page_title,
    load_graph,
    markdown_link,
    render_document,
)
FULL_FIXTURE = Path(__file__).with_name("DEMAND_KG_v2.2_COMMENTED.yaml")


def test_full_fixture_typeql_entry_point_preserves_graph_semantics_offline(
    tmp_path: Path,
) -> None:
    graph = load_graph(FULL_FIXTURE)
    output_path = tmp_path / "generated" / "demand.tql"

    convert(
        FULL_FIXTURE,
        output_path,
        title_cache=tmp_path / "titles.json",
        offline=True,
    )

    document = output_path.read_text(encoding="utf-8")
    assert len(graph["nodes"]) == 475
    assert len(graph["edges"]) == 873
    assert sum(
        line.startswith("$") and (" isa Problem," in line or " isa Solution," in line)
        for line in document.splitlines()
    ) == 475
    assert sum(
        line.startswith("$") and " isa Link (" in line
        for line in document.splitlines()
    ) == 873

    blocks = document.split("\ninsert\n", 1)[1].split("\n\n")
    names = {node["id"]: node["attributes"]["name"][0] for node in graph["nodes"]}
    assert {
        name: count for name, count in Counter(names.values()).items() if count > 1
    } == {"Collibra Business Glossary": 2}
    for node_id, name in names.items():
        if name == "Collibra Business Glossary":
            names[node_id] = f"{name} [{node_id}]"
    typeql_types = {"problem": "Problem", "solution": "Solution"}
    for node in graph["nodes"]:
        node_header = f"${node['id']} isa {typeql_types[node['type']]},"
        node_blocks = [
            block for block in blocks if block.startswith(node_header)
        ]
        assert len(node_blocks) == 1
        wiki_clause = next(
            line for line in node_blocks[0].splitlines()
            if line.startswith("    has WikiContent ")
        )
        # Decode the emitted string independently instead of escaping an expected
        # value with the converter's own implementation.
        wiki_content = json.loads(
            wiki_clause.removeprefix("    has WikiContent ").removesuffix(",")
        )

        attributes = node.get("attributes") or {}
        urls = list(
            dict.fromkeys(
                attributes.get("url-primary", []) + attributes.get("url-source", [])
            )
        )
        expected_references = [
            f"- {markdown_link(url, fallback_page_title(url))}" for url in urls
        ]
        # Literal helper tests cover link/title formatting; this checks their
        # composition and reference ownership across the full fixture.
        assert [
            line for line in wiki_content.splitlines() if line.startswith("- [")
        ] == expected_references

    for edge in graph["edges"]:
        expected_header = (
            f"${edge['id']} isa Link "
            f"(Source: ${edge['origin']}, Target: ${edge['destination']}),\n"
        )
        edge_blocks = [
            block for block in blocks
            if block.startswith(expected_header)
        ]
        assert len(edge_blocks) == 1
        source_labels = (edge.get("attributes") or {}).get("name", [])
        assert len(source_labels) <= 1
        expected_label = (
            source_labels[0] if source_labels
            else f"{names[edge['origin']]} -> {names[edge['destination']]}"
        )
        assert json.loads(
            edge_blocks[0].rstrip().removeprefix(expected_header)
            .removeprefix("    has LinkLabel ").removesuffix(";")
        ) == expected_label

    expected_reference_count = sum(
        len(
            dict.fromkeys(
                (node.get("attributes") or {}).get("url-primary", [])
                + (node.get("attributes") or {}).get("url-source", [])
            )
        )
        for node in graph["nodes"]
    )
    assert expected_reference_count == 400
    assert document.count(r"\n- [") == expected_reference_count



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


def test_build_wiki_content_moves_story_notes_and_unique_titled_urls() -> None:
    problem = sample_graph()["nodes"][0]
    solution = sample_graph()["nodes"][1]
    titles = {
        "https://example.com/a": "Example A",
        "https://example.com/b": "Example B",
    }

    assert build_wiki_content(problem, titles.__getitem__) == (
        "## Problem Story\n\n"
        "A problem story.\n\n"
        "## References\n\n"
        "- [Example A -example.com](https://example.com/a)\n"
        "- [Example B -example.com](https://example.com/b)\n"
    )
    assert build_wiki_content(solution, titles.__getitem__) == (
        "## Solution Description\n\n"
        "A solution story.\n\n"
        "## Notes\n\n"
        "Keep this note.\n"
    )


def test_markdown_link_preserves_path_query_and_fragment() -> None:
    url = "https://docs.example.com/path/page?mode=full#details"

    assert markdown_link(url, "Page title") == (
        "[Page title -example.com]"
        "(https://docs.example.com/path/page?mode=full#details)"
    )


def test_markdown_link_escapes_label_and_url_delimiters() -> None:
    assert markdown_link(
        "https://en.wikipedia.org/wiki/Ontology_(information_science)",
        r"[Data]\path",
    ) == (
        r"[\[Data\]\\path -wikipedia.org]"
        r"(https://en.wikipedia.org/wiki/Ontology_(information_science\))"
    )


@pytest.mark.parametrize(
    ("url", "expected"),
    [
        ("https://example.com/some_page", "some page"),
        (
            "https://en.wikipedia.org/wiki/Retrieval-augmented_generation",
            "Retrieval augmented generation",
        ),
        ("https://example.com/%5BData%5D%20%20quality/", "[Data] quality"),
        ("https://docs.example.com/path/page?mode=full#details", "page"),
        ("https://docs.example.co.uk/", "example.co.uk"),
    ],
)
def test_fallback_page_title_has_literal_url_derived_expectations(
    url: str, expected: str,
) -> None:
    assert fallback_page_title(url) == expected


def test_escape_typeql_preserves_quotes_backslashes_and_control_characters() -> None:
    assert escape_typeql('a\\b"c\n\r\t') == r'a\\b\"c\n\r\t'


@pytest.mark.parametrize(
    ("hostname", "expected"),
    [
        ("en.wikipedia.org", "wikipedia.org"),
        ("www.example.com", "example.com"),
        ("docs.example.co.uk", "example.co.uk"),
    ],
)
def test_display_domain_handles_subdomains_and_known_public_suffixes(
    hostname: str,
    expected: str,
) -> None:
    assert display_domain(hostname) == expected


class FakeHeaders:
    def __init__(self, content_type: str) -> None:
        self.content_type = content_type

    def get_content_type(self) -> str:
        return self.content_type


class FakeResponse:
    def __init__(
        self,
        body: bytes,
        content_type: str = "text/html",
        final_url: str = "https://example.com/final",
    ) -> None:
        self.body = body
        self.headers = FakeHeaders(content_type)
        self.final_url = final_url

    def __enter__(self):
        return self

    def __exit__(self, *_args) -> None:
        return None

    def read(self, _limit: int) -> bytes:
        return self.body

    def geturl(self) -> str:
        return self.final_url


def test_page_title_resolver_fetches_redirected_html_once_and_caches_it(
    tmp_path: Path,
) -> None:
    calls: list[tuple[str, float]] = []

    def open_url(request, timeout: float):
        calls.append((request.full_url, timeout))
        return FakeResponse(b"<html><title> Redirected title </title></html>")

    cache_path = tmp_path / "titles.json"
    resolver = PageTitleResolver(cache_path=cache_path, timeout=2.5, open_url=open_url)

    assert resolver.resolve("https://example.com/start") == "Redirected title"
    resolver.save()
    assert calls == [("https://example.com/start", 2.5)]

    cached_resolver = PageTitleResolver(
        cache_path=cache_path,
        timeout=9,
        open_url=lambda *_args, **_kwargs: pytest.fail("cached URL was fetched again"),
    )
    assert cached_resolver.resolve("https://example.com/start") == "Redirected title"


def test_page_title_resolver_ignores_svg_and_body_titles(tmp_path: Path) -> None:
    response = FakeResponse(
        b"<html><head><title>Document title</title></head>"
        b"<body><svg><title>GitHub icon</title></svg></body></html>"
    )
    resolver = PageTitleResolver(
        cache_path=tmp_path / "titles.json",
        open_url=lambda *_args, **_kwargs: response,
    )

    assert resolver.resolve("https://example.com/page") == "Document title"


def test_wikipedia_title_omits_redundant_site_suffix(tmp_path: Path) -> None:
    resolver = PageTitleResolver(
        cache_path=tmp_path / "titles.json",
        open_url=lambda *_args, **_kwargs: FakeResponse(
            b"<html><head><title>Data governance - Wikipedia</title></head></html>"
        ),
    )

    assert resolver.resolve("https://en.wikipedia.org/wiki/Data_governance") == (
        "Data governance"
    )


def test_legacy_fallback_cache_entry_is_refetched_and_upgraded(tmp_path: Path) -> None:
    url = "https://arxiv.org/abs/2005.11401"
    cache_path = tmp_path / "titles.json"
    cache_path.write_text(json.dumps({url: "2005.11401"}), encoding="utf-8")
    calls = 0

    def open_url(_request, timeout: float):
        assert timeout == 5
        nonlocal calls
        calls += 1
        return FakeResponse(
            b"<html><head><title>[2005.11401] Retrieval-Augmented Generation"
            b" for Knowledge-Intensive NLP Tasks</title></head></html>"
        )

    resolver = PageTitleResolver(cache_path=cache_path, open_url=open_url)

    assert resolver.resolve(url) == (
        "[2005.11401] Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks"
    )
    resolver.save()
    assert calls == 1
    assert json.loads(cache_path.read_text(encoding="utf-8")) == {
        "version": 1,
        "entries": {
            url: {
                "title": (
                    "[2005.11401] Retrieval-Augmented Generation for "
                    "Knowledge-Intensive NLP Tasks"
                ),
                "source": "fetched",
            }
        },
    }


def test_fallback_cache_entry_only_retries_when_refresh_is_requested(
    tmp_path: Path,
) -> None:
    url = "https://example.com/some_page"
    cache_path = tmp_path / "titles.json"
    cache_path.write_text(
        json.dumps(
            {
                "version": 1,
                "entries": {
                    url: {"title": "some page", "source": "fallback"},
                },
            }
        ),
        encoding="utf-8",
    )

    offline = PageTitleResolver(
        cache_path=cache_path,
        offline=True,
        open_url=lambda *_args, **_kwargs: pytest.fail("offline lookup fetched URL"),
    )
    assert offline.resolve(url) == "some page"

    cached = PageTitleResolver(
        cache_path=cache_path,
        open_url=lambda *_args, **_kwargs: pytest.fail("cached fallback was fetched"),
    )
    assert cached.resolve(url) == "some page"

    refreshed = PageTitleResolver(
        cache_path=cache_path,
        refresh=True,
        open_url=lambda *_args, **_kwargs: FakeResponse(
            b"<html><head><title>Actual page title</title></head></html>"
        ),
    )
    assert refreshed.resolve(url) == "Actual page title"


def test_failed_refresh_preserves_a_previously_fetched_title(tmp_path: Path) -> None:
    url = "https://example.com/page"
    cache_path = tmp_path / "titles.json"
    cache_path.write_text(
        json.dumps(
            {
                "version": 1,
                "entries": {
                    url: {"title": "Verified title", "source": "fetched"},
                },
            }
        ),
        encoding="utf-8",
    )
    resolver = PageTitleResolver(
        cache_path=cache_path,
        refresh=True,
        open_url=lambda *_args, **_kwargs: (_ for _ in ()).throw(URLError("offline")),
    )

    assert resolver.resolve(url) == "Verified title"
    resolver.save()
    assert json.loads(cache_path.read_text(encoding="utf-8"))["entries"][url] == {
        "title": "Verified title",
        "source": "fetched",
    }


@pytest.mark.parametrize(
    ("failure", "response"),
    [
        (socket.timeout("timed out"), None),
        (URLError("offline"), None),
        (None, FakeResponse(b"plain text", "text/plain")),
        (None, FakeResponse(b"<html><body>No title</body></html>")),
    ],
)
def test_page_title_resolver_uses_deterministic_fallbacks(
    tmp_path: Path,
    failure: Exception | None,
    response: FakeResponse | None,
) -> None:
    def open_url(_request, timeout: float):
        assert timeout == 3
        if failure:
            raise failure
        return response

    resolver = PageTitleResolver(
        cache_path=tmp_path / "titles.json",
        timeout=3,
        open_url=open_url,
    )

    assert resolver.resolve("https://example.com/some_page") == "some page"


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