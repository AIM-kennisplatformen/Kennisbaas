"""Reader asset tags and safe embedding for the published-site pages."""

from __future__ import annotations

from app.config import Settings
from app.services import published_site_render as render

MANIFEST = {
    "published.html": {
        "file": "assets/published-abc.js",
        "css": ["assets/published-abc.css"],
        "imports": ["_shared.js"],
        "isEntry": True,
    },
    "_shared.js": {"file": "assets/shared-xyz.js", "css": ["assets/shared-xyz.css"]},
}


def test_manifest_entry_becomes_same_origin_script_style_and_preload_tags() -> None:
    tags = render._manifest_tags(MANIFEST)

    assert '<script type="module" src="/assets/published-abc.js"></script>' in tags.body
    assert 'href="/assets/published-abc.css"' in tags.head
    assert 'href="/assets/shared-xyz.css"' in tags.head
    assert '<link rel="modulepreload" href="/assets/shared-xyz.js">' in tags.head
    assert "://" not in tags.head + tags.body


def test_unreachable_manifest_leaves_the_page_readable_without_a_script() -> None:
    settings = Settings(public_site_asset_mode="manifest", public_site_asset_manifest_url="http://127.0.0.1:9/m.json")
    tags = render.AssetResolver().tags(settings)

    html = render.page(
        title="Site", main_html="<h1>Site</h1>", config={"snapshot_id": "s"}, assets=tags
    )
    assert '<script type="module"' not in html
    assert "<h1>Site</h1>" in html


def test_config_cannot_close_its_script_element() -> None:
    html = render.page(
        title="x", main_html="", config={"title": "</script><script>alert(1)</script>&"}, assets=render.AssetTags()
    )

    assert html.count("<script") == 1
    assert "\\u003c/script\\u003e" in html


def test_vite_dev_mode_loads_client_and_entry_from_same_origin_paths() -> None:
    tags = render.AssetResolver().tags(Settings(public_site_asset_mode="vite-dev"))

    assert 'src="/@vite/client"' in tags.body
    assert 'src="/src/published/main.jsx"' in tags.body
    assert 'from "/@react-refresh"' in tags.body
    assert "__vite_plugin_react_preamble_installed__" in tags.body


def test_none_mode_emits_no_asset_tags() -> None:
    tags = render.AssetResolver().tags(Settings(public_site_asset_mode="none"))

    assert tags == render.AssetTags()


def test_home_and_concept_links_use_the_browser_base_path() -> None:
    config = {"base_path": "/music"}
    group = {"key": "g-musician", "label": "Musician", "count": 1}
    concept = {"uuid": "u-1", "label": "Miles", "type_name": "musician", "type_label": "Musician", "groups": ["g-musician"], "has_article": False}
    home = render.render_home(
        title="Music",
        manifest={"totals": {"concepts": 1, "relationships": 0}},
        group_concepts=[(group, [concept])],
        base_path="/music",
        canonical="https://kennisbaas.test/music",
        config=config,
        assets=render.AssetTags(),
    )
    page = render.render_concept(
        site_title="Music",
        concept={**concept, "fields": [], "wiki_html": ""},
        relationships=[{"label": "member of", "other": {"uuid": "u-2", "label": "Quartet"}}],
        base_path="/music",
        canonical="https://kennisbaas.test/music/concepts/u-1",
        config=config,
        assets=render.AssetTags(),
    )

    assert '<a href="/music/concepts/u-1">Miles</a>' in home
    assert '<nav><a href="/music">Music</a></nav>' in page
    assert '<a href="/music/concepts/u-2">Quartet</a>' in page
    assert render.render_not_found(home_path="/music").count('href="/music"') == 1
    assert "href=" not in render.render_not_found()
