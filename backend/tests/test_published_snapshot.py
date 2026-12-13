"""Snapshot format of the published site: pure functions, no TypeDB."""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone

import pytest

from app.models.schemas import get_graph_schema
from app.services import published_snapshot as ps
from app.services.published_snapshot import (
    SnapshotIntegrityError,
    SnapshotTooLargeError,
    build_snapshot,
    live_content_digest,
    render_markdown,
)

DEMAND = get_graph_schema("demand").to_payload()
MUSIC = get_graph_schema("music").to_payload()
CATALOG = ["Data Quality", "Data Spaces", "DataOps"]
SLUG = "data-quality"
CHECKPOINT = {"kb_id": "kb-1", "data_epoch": 3, "applied_sequence": 41}
CAPTURED_AT = datetime(2026, 12, 11, 10, 0, tzinfo=timezone.utc)


def concept(uuid, label, type_name="problem", **extra):
    return {
        "concept_uuid": uuid,
        "label": label,
        "type_name": type_name,
        "description": extra.pop("description", None),
        "wiki_content": extra.pop("wiki_content", None),
        "is_unplaced": False,
        "position_x": 1.0,
        "position_y": 2.0,
        "created_at": "2026-01-01T00:00:00",
        "updated_at": "2026-01-02T00:00:00",
        **extra,
    }


def arrow(uuid, source, target, **extra):
    return {
        "arrow_uuid": uuid,
        "type_name": extra.pop("type_name", "demand_arrow"),
        "source_concept_uuid": source,
        "target_concept_uuid": target,
        "label_forward": extra.pop("label_forward", "solves"),
        "label_backward": extra.pop("label_backward", "is solved by"),
        "description": None,
        "flipped_direction": False,
        **extra,
    }


def build(graph, *, schema=DEMAND, catalog=CATALOG, title="Data Quality", **kwargs):
    return build_snapshot(
        snapshot_id="snap-1",
        kb_id="kb-1",
        public_slug=SLUG,
        title=title,
        schema_payload=schema,
        subset_catalog=catalog,
        graph=graph,
        checkpoint=CHECKPOINT,
        captured_at=CAPTURED_AT,
        **kwargs,
    )


def by_uuid(built):
    return {c["uuid"]: c for c in built.concepts}


def group(built, key):
    return next(g for g in built.manifest["grouping"]["groups"] if g["key"] == key)


# ── grouping ────────────────────────────────────────────────


def test_subset_grouping_counts_multi_subset_concept_once_in_totals_and_once_per_group():
    graph = {
        "concepts": [
            concept("a", "Alpha", domain=["Data Quality"]),
            concept("b", "Beta", domain=["Data Quality", "Data Spaces"]),
            concept("c", "Gamma", domain=["Data Spaces"]),
        ],
        "arrows": [arrow("r1", "a", "b")],
    }

    built = build(graph)

    grouping = built.manifest["grouping"]
    assert grouping["mode"] == "subset"
    assert grouping["field_name"] == "domain"
    # Catalog order, with the empty catalog value still listed.
    assert [(g["label"], g["count"]) for g in grouping["groups"]] == [
        ("Data Quality", 2),
        ("Data Spaces", 2),
        ("DataOps", 0),
    ]
    assert built.manifest["totals"] == {"concepts": 3, "relationships": 1}
    assert len(built.concepts) == 3
    quality, spaces = group(built, "g-data-quality")["key"], group(built, "g-data-spaces")["key"]
    assert by_uuid(built)["b"]["groups"] == [quality, spaces]


def test_no_subset_group_appears_only_when_some_concept_has_no_catalog_value():
    filed = {"concepts": [concept("a", "Alpha", domain=["Data Quality"])], "arrows": []}
    assert "no-subset" not in [g["key"] for g in build(filed).manifest["grouping"]["groups"]]

    unfiled = {
        "concepts": [
            concept("a", "Alpha", domain=["Data Quality"]),
            concept("b", "Beta", domain=[]),
            concept("c", "Gamma"),
            concept("d", "Delta", domain=["Retired subset"]),
        ],
        "arrows": [],
    }
    built = build(unfiled)

    groups = built.manifest["grouping"]["groups"]
    assert groups[-1] == {"key": "no-subset", "label": "No subset", "count": 3}
    assert by_uuid(built)["b"]["groups"] == ["no-subset"]
    assert by_uuid(built)["d"]["groups"] == ["no-subset"]


def test_subset_values_match_the_catalog_case_insensitively_and_accept_a_scalar():
    graph = {"concepts": [concept("a", "Alpha", domain="data QUALITY")], "arrows": []}

    built = build(graph)

    assert by_uuid(built)["a"]["groups"] == ["g-data-quality"]


def test_type_grouping_when_the_schema_has_no_subset_field():
    graph = {
        "concepts": [
            concept("s1", "Yesterday", "song"),
            concept("s2", "Help", "song"),
            concept("g1", "Jazz", "genre"),
        ],
        "arrows": [arrow("r1", "s1", "g1", type_name="generic_arrow")],
    }

    built = build(graph, schema=MUSIC, catalog=[])

    grouping = built.manifest["grouping"]
    assert grouping["mode"] == "type"
    assert grouping["field_name"] is None
    # Schema order, only the types present.
    assert [(g["label"], g["count"]) for g in grouping["groups"]] == [("Song", 2), ("Genre", 1)]
    keys = [g["key"] for g in grouping["groups"]]
    assert len(set(keys)) == 2 and all(k.startswith("g-") for k in keys)
    assert by_uuid(built)["s1"]["groups"] == [group(built, "g-song")["key"]]
    assert built.manifest["types"]["song"] == {
        "label": "Song",
        "color": "#2196F3",
        "bg_color": "#E3F2FD",
        "icon": "🎵",
    }
    assert set(built.manifest["types"]) == {"song", "genre"}


# ── records ─────────────────────────────────────────────────


def test_fields_follow_attribute_order_with_multivalued_lists_and_nulls_omitted():
    graph = {
        "concepts": [
            concept("a", "Alpha", domain=["Data Quality", "Data Spaces"], code="P-1"),
            concept("b", "Beta", "solution", domain=["Data Spaces"], solution_kind=None, code=None),
            concept("c", "Gamma", domain=[], code=""),
        ],
        "arrows": [arrow("r1", "a", "b", code="R-9")],
    }

    built = build(graph)

    records = by_uuid(built)
    assert records["a"]["fields"] == [
        {"name": "domain", "label": "Domain", "value": ["Data Quality", "Data Spaces"]},
        {"name": "code", "label": "Code", "value": "P-1"},
    ]
    assert records["b"]["fields"] == [{"name": "domain", "label": "Domain", "value": ["Data Spaces"]}]
    assert records["c"]["fields"] == []
    assert records["a"]["type_label"] == "Problem"
    relationship = built.relationships[0]
    assert relationship == {
        "uuid": "r1",
        "type_name": "demand_arrow",
        "source_uuid": "a",
        "target_uuid": "b",
        "label_forward": "solves",
        "label_backward": "is solved by",
        "flipped_direction": False,
        "description": "",
        "fields": [{"name": "code", "label": "Code", "value": "R-9"}],
    }


def test_concepts_without_a_name_get_a_neutral_label_and_every_concept_is_kept():
    graph = {
        "concepts": [
            concept("a", None, is_unplaced=True),
            concept("b", "  ", "unidentified_flying_concept"),
            concept("c", "Real"),
        ],
        "arrows": [],
    }

    built = build(graph)

    records = by_uuid(built)
    assert records["a"]["label"] == "Untitled concept" and records["a"]["label_is_fallback"] is True
    assert records["b"]["label"] == "Untitled concept"
    assert records["c"]["label_is_fallback"] is False
    assert built.manifest["totals"]["concepts"] == 3


def test_concepts_are_ordered_by_label_then_uuid_whatever_the_input_order():
    concepts = [concept("z", "beta"), concept("y", "Alpha"), concept("b", "Beta"), concept("a", "Beta")]

    built = build({"concepts": concepts, "arrows": []})
    reversed_built = build({"concepts": concepts[::-1], "arrows": []})

    assert [c["uuid"] for c in built.concepts] == ["y", "a", "b", "z"]
    assert reversed_built.concepts == built.concepts


def test_search_text_is_lowercase_plain_text_of_label_description_fields_and_wiki():
    wiki = "## Story\n\nSee [[Beta|Beta]] and **bold** `code` <b>raw</b>\n"
    graph = {
        "concepts": [
            concept("a", "Alpha", description="Short DESCRIPTION", wiki_content=wiki, domain=["Data Spaces"], code="P-1"),
            concept("b", "Beta"),
        ],
        "arrows": [],
    }

    record = by_uuid(build(graph))["a"]

    text = record["search_text"]
    assert text == text.lower()
    for expected in ("alpha", "short description", "data spaces", "p-1", "story", "beta", "bold", "code"):
        assert expected in text
    assert "**" not in text and "##" not in text and "[[" not in text
    assert record["has_article"] is True
    assert by_uuid(build(graph))["b"]["has_article"] is False


def test_placeholder_only_wiki_is_not_an_article():
    graph = {"concepts": [concept("a", "Alpha", wiki_content="## Notes\n\n\u200b\n\n\u200b\n")], "arrows": []}

    record = by_uuid(build(graph))["a"]

    assert "\u200b" not in record["wiki_html"] and "<p></p>" not in record["wiki_html"]
    assert record["wiki_html"].count("<p>") == 0
    assert "<h2>Notes</h2>" in record["wiki_html"]


def test_manifest_carries_title_schema_checkpoint_digest_and_capture_time():
    graph = {"concepts": [concept("a", "Alpha")], "arrows": []}

    built = build(graph, title="  Data Quality  ")

    manifest = built.manifest
    assert manifest["format"] == 1
    assert manifest["snapshot_id"] == "snap-1" and manifest["kb_id"] == "kb-1"
    assert manifest["public_slug"] == "data-quality" and manifest["title"] == "Data Quality"
    assert manifest["schema_name"] == "demand"
    assert manifest["captured_at"] == "2026-12-11T10:00:00Z"
    assert manifest["checkpoint"] == CHECKPOINT
    assert manifest["content_digest"] == built.content_digest
    assert built.content_digest.startswith("sha256:")
    json.dumps(manifest)


# ── integrity and limits ────────────────────────────────────


def test_relationship_with_a_missing_endpoint_is_an_integrity_error():
    graph = {"concepts": [concept("a", "Alpha")], "arrows": [arrow("r1", "a", "ghost")]}

    with pytest.raises(SnapshotIntegrityError):
        build(graph)


def test_duplicate_concept_identity_is_an_integrity_error():
    graph = {"concepts": [concept("a", "Alpha"), concept("a", "Again")], "arrows": []}

    with pytest.raises(SnapshotIntegrityError):
        build(graph)


def test_too_many_records_raise(monkeypatch):
    monkeypatch.setattr(ps, "MAX_RECORDS", 3)
    graph = {
        "concepts": [concept("a", "Alpha"), concept("b", "Beta")],
        "arrows": [arrow("r1", "a", "b"), arrow("r2", "b", "a")],
    }

    with pytest.raises(SnapshotTooLargeError):
        build(graph)


def test_payload_size_limit_raises(monkeypatch):
    monkeypatch.setattr(ps, "MAX_PAYLOAD_BYTES", 2000)
    graph = {"concepts": [concept("a", "Alpha", wiki_content="word " * 1000)], "arrows": []}

    with pytest.raises(SnapshotTooLargeError):
        build(graph)


# ── markdown safety ─────────────────────────────────────────


def none(_target):
    return None


def render(markdown, resolve=none, *, public_slug=SLUG):
    return render_markdown(markdown, resolve, public_slug=public_slug)


@pytest.mark.parametrize(
    "markdown",
    [
        "<script>alert(1)</script>",
        "text <img src=x onerror=alert(1)> text",
        '<a href="javascript:alert(1)" onclick="alert(1)">x</a>',
        "[x](javascript:alert(1))",
        "[x](JaVaScRiPt:alert(1))",
        "[x](java\tscript:alert(1))",
        "[x](data:text/html;base64,PHNjcmlwdD4=)",
        "[x](vbscript:msgbox(1))",
        "[x](//evil.example/x)",
        "[x](/relative)",
        "![x](http://evil.example/track.png)",
        "<iframe src=//evil.example></iframe>",
        "<https://example.com><script>alert(1)</script>",
        "<style>body{}</style>",
        "<!-- c --><svg onload=alert(1)>",
    ],
)
def test_dangerous_markup_never_reaches_the_output(markdown):
    html = render(markdown, none)

    lowered = html.lower()
    assert "<script" not in lowered and "<img" not in lowered and "<iframe" not in lowered
    assert "<style" not in lowered and "<svg" not in lowered and "<b " not in lowered
    assert 'href="javascript' not in lowered and 'href="data' not in lowered
    assert 'href="vbscript' not in lowered and 'href="//' not in lowered and 'href="/relative' not in lowered
    # Anything that survives as a tag is one the renderer emitted itself.
    tags = set(re.findall(r"<\s*([a-z0-9]+)", lowered))
    assert tags <= {"p", "a", "em", "strong", "code", "pre", "h1", "h2", "h3", "ul", "ol", "li", "blockquote", "hr", "br"}


def test_attribute_injection_through_link_destinations_and_text_is_neutralised():
    html = render('[click](http://example.com/" onmouseover="alert(1))\n\n[a"b](https://example.com/?q=<x>)', none)

    assert 'onmouseover="' not in html
    assert "<x>" not in html
    # The destination with a space is not a link at all: it stays escaped text.
    assert "[click](http://example.com/&quot; onmouseover=&quot;alert(1))" in html
    assert html.count("<a ") == 1


def test_allowed_links_survive_and_external_ones_are_not_followed_for_ranking():
    html = render(
        "[web](https://example.com/a) [mail](mailto:a@example.com) [plain](http://example.com) [concept](/data-quality/concepts/abc-123) [bare](/concepts/abc-123) [foreign](/other/concepts/abc-123)\n\n<https://example.com/auto>",
        none,
    )

    assert 'href="https://example.com/a"' in html
    assert 'href="mailto:a@example.com"' in html
    assert 'href="http://example.com"' in html
    assert 'href="/data-quality/concepts/abc-123"' in html
    assert 'href="/concepts/' not in html and 'href="/other/' not in html
    assert 'href="https://example.com/auto"' in html
    assert 'rel="noopener noreferrer nofollow ugc"' in html


def test_only_the_sites_own_concept_prefix_is_an_internal_link():
    html = render("[own](/other/concepts/abc) [mine](/data-quality/concepts/abc)", public_slug="other")

    assert 'href="/other/concepts/abc"' in html
    assert 'href="/data-quality/concepts/abc"' not in html
    assert "[mine](/data-quality/concepts/abc)" in html


def test_wiki_links_resolve_case_insensitively_with_display_text():
    labels = {"alpha beta": "uuid-1"}

    def resolve(target):
        return labels.get(target.strip().casefold())

    html = render("See [[Alpha Beta]], [[shown text|ALPHA beta]] and [[Missing]].", resolve)

    assert '<a href="/data-quality/concepts/uuid-1">Alpha Beta</a>' in html
    assert '<a href="/data-quality/concepts/uuid-1">shown text</a>' in html
    assert "Missing" in html and html.count("<a ") == 2
    assert "[[" not in html


def test_unresolved_wiki_links_stay_escaped_text_using_the_display_text():
    html = render("[[Shown <b>|Nope]] and [[<script>alert(1)</script>]]", none)

    assert "<a " not in html and "<script" not in html and "<b>" not in html
    assert "Shown &lt;b&gt;" in html
    assert "&lt;script&gt;" in html


def test_wiki_link_splits_on_the_last_pipe():
    seen = []

    def resolve(target):
        seen.append(target)
        return "u1"

    html = render("[[a|b|c]]", resolve)

    assert seen == ["c"]
    assert '<a href="/data-quality/concepts/u1">a|b</a>' in html


def test_a_resolver_result_that_is_not_a_plain_identity_is_not_linked():
    html = render("[[x]]", lambda _t: 'a"><script>')

    assert "<a " not in html and "<script" not in html


def test_wiki_links_inside_a_built_snapshot_point_at_concept_pages():
    graph = {
        "concepts": [
            concept("a", "Alpha", wiki_content="Related: [[beta]] and [[Nothing here]]"),
            concept("b", "Beta"),
        ],
        "arrows": [],
    }

    html = by_uuid(build(graph))["a"]["wiki_html"]

    assert '<a href="/data-quality/concepts/b">beta</a>' in html
    assert "Nothing here" in html and "[[" not in html


def test_the_public_slug_does_not_change_the_digest():
    graph = {"concepts": [concept("a", "Alpha", wiki_content="Hello [[Beta]]"), concept("b", "Beta")], "arrows": []}

    other = build_snapshot(
        snapshot_id="snap-1",
        kb_id="kb-1",
        public_slug="other-slug",
        title="Data Quality",
        schema_payload=DEMAND,
        subset_catalog=CATALOG,
        graph=graph,
        checkpoint=CHECKPOINT,
        captured_at=CAPTURED_AT,
    )

    assert other.content_digest == build(graph).content_digest
    assert 'href="/other-slug/concepts/b"' in by_uuid(other)["a"]["wiki_html"]


def test_markdown_basics_render():
    html = render("# T\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n~~gone~~", none)

    assert "<h1>T</h1>" in html and "<li>one</li>" in html
    assert "<table>" in html and "<s>gone</s>" in html


# ── digest ──────────────────────────────────────────────────


def _graph(**changes):
    first = concept("a", "Alpha", wiki_content="Hello [[Beta]]", domain=["Data Quality"], code="P-1")
    second = concept("b", "Beta", "solution", domain=["Data Spaces"])
    first.update(changes.get("a", {}))
    second.update(changes.get("b", {}))
    return {"concepts": [first, second], "arrows": [arrow("r1", "b", "a", **changes.get("r1", {}))]}


def test_equal_content_with_different_positions_timestamps_and_input_order_has_equal_digest():
    original = _graph()
    moved = _graph(
        a={"position_x": 900.0, "position_y": -5.0, "updated_at": "2030-01-01T00:00:00", "is_unplaced": True},
        b={"created_at": "1999-01-01T00:00:00"},
    )
    moved["concepts"].reverse()
    later = build_snapshot(
        snapshot_id="other",
        kb_id="kb-1",
        public_slug="data-quality",
        title="Data Quality",
        schema_payload=DEMAND,
        subset_catalog=CATALOG,
        graph=original,
        checkpoint={"kb_id": "kb-1", "data_epoch": 9, "applied_sequence": 99},
        captured_at=datetime(2031, 1, 1, tzinfo=timezone.utc),
    )

    digest = build(original).content_digest

    assert build(moved).content_digest == digest
    assert later.content_digest == digest
    kwargs = dict(title="Data Quality", schema_payload=DEMAND, subset_catalog=CATALOG)
    assert live_content_digest(graph=moved, **kwargs) == digest
    assert live_content_digest(graph=original, **kwargs) == digest


@pytest.mark.parametrize(
    "changes",
    [
        {"a": {"wiki_content": "Hello again [[Beta]]"}},
        {"a": {"label": "Alpha 2"}},
        {"a": {"description": "now described"}},
        {"a": {"code": "P-2"}},
        {"a": {"domain": ["Data Spaces"]}},
        {"b": {"type_name": "problem"}},
        {"r1": {"label_forward": "fixes"}},
        {"r1": {"source_concept_uuid": "a", "target_concept_uuid": "b"}},
        {"r1": {"flipped_direction": True}},
    ],
)
def test_any_content_change_changes_the_digest(changes):
    assert build(_graph(**changes)).content_digest != build(_graph()).content_digest


def test_title_catalog_and_removed_content_change_the_digest():
    base = build(_graph()).content_digest
    kwargs = dict(schema_payload=DEMAND, graph=_graph())

    assert live_content_digest(title="Other", subset_catalog=CATALOG, **kwargs) != base
    assert live_content_digest(title="Data Quality", subset_catalog=CATALOG[:2], **kwargs) != base
    assert live_content_digest(title="Data Quality", subset_catalog=CATALOG, schema_payload=DEMAND, graph={"concepts": [], "arrows": []}) != base


def test_live_digest_equals_the_built_digest_for_the_same_content():
    graph = _graph()

    assert (
        live_content_digest(title="Data Quality", schema_payload=DEMAND, subset_catalog=CATALOG, graph=graph)
        == build(graph).content_digest
    )
