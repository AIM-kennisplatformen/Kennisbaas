"""Executable contracts for the published-site routes.

Published state is created through the production publication path
(`publication_service.reserve_attempt` + `publish_now`) over real TypeDB. The
backend serves a site at `/published/<slug>/...` (the frontend web server adds
the prefix); the pages themselves link to browser paths (`/<slug>/...`).
"""

from __future__ import annotations

import json
import re
import uuid
import xml.etree.ElementTree as ET
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pytest_bdd import given, parsers, scenarios, then, when

from app.routers import published_site
from app.services import publication as publication_module
from app.services import published_site_render as render
from app.services.publication import publication_service


scenarios("../features/published-site-api.feature")

FRONTEND = "https://kennisbaas.test"
BACKEND = "https://api.kennisbaas.test"
SITEMAP_NS = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
SPOOFED = "Spoofed <b>name</b>"
EXTRA_MUSICIANS = ("Ann Hall", "Bob Hill", "Cy Lane")
VITE_MANIFEST = {
    "published.html": {
        "file": "assets/published-abc.js",
        "css": ["assets/published-abc.css"],
        "isEntry": True,
    },
}


def _concept(type_name: str, label: str, description: str = "", **attributes: object) -> dict[str, Any]:
    return {
        "concept_uuid": str(uuid.uuid4()),
        "type_name": type_name,
        "label": label,
        "description": description,
        "position_x": 1.0,
        "position_y": 2.0,
        "attributes": attributes,
    }


@pytest.fixture
def site(
    monkeypatch: pytest.MonkeyPatch,
    real_backend_state: Any,
    real_api_client: TestClient,
) -> SimpleNamespace:
    state = real_backend_state
    settings = state.settings.model_copy(update={
        "frontend_base_url": FRONTEND,
        "backend_public_url": BACKEND,
        "public_site_asset_mode": "manifest",
        "public_site_asset_manifest_url": "http://frontend.test/.vite/manifest.json",
        "publishing_mode": "all",
    })
    monkeypatch.setattr(published_site, "get_settings", lambda: settings)
    monkeypatch.setattr(published_site, "asset_resolver", render.AssetResolver())
    monkeypatch.setattr(render, "_fetch_manifest", lambda _url: VITE_MANIFEST)
    for name, replacement in (
        ("get_settings", lambda: settings),
        ("typedb_service", state.typedb),
        ("knowledgebase_service", state.knowledgebases),
        ("graph_subset_service", state.graph_subsets),
        ("user_registry_service", state.users),
        ("team_membership_service", state.team_memberships),
    ):
        if hasattr(publication_module, name):
            monkeypatch.setattr(publication_module, name, replacement)
    monkeypatch.setattr(publication_service, "_db_name", lambda: settings.registry_database_name, raising=False)
    published_site.snapshot_cache.clear()
    return SimpleNamespace(
        state=state,
        settings=settings,
        editor=real_api_client,
        kbs={},
        concepts={},
        groups={},
        response=None,
        extra={},
    )


def _service_headers(site: SimpleNamespace) -> dict[str, str]:
    return {"Authorization": f"Bearer {site.settings.hocuspocus_service_token}"}


def _checkpoint(site: SimpleNamespace, kb: Any) -> dict[str, Any]:
    response = site.editor.get(f"/internal/knowledgebases/{kb.slug}/graph", headers=_service_headers(site))
    assert response.status_code == 200, response.text
    return response.json()["checkpoint"]


def _apply(site: SimpleNamespace, kb: Any, concepts: list[dict[str, Any]], arrows: list[dict[str, Any]], wikis: list[dict[str, Any]]) -> None:
    checkpoint = _checkpoint(site, kb)
    payload = {
        "format_version": 1,
        "kb_id": checkpoint["kb_id"],
        "data_epoch": checkpoint["data_epoch"],
        "sequence": checkpoint["applied_sequence"] + 1,
        "batch_id": str(uuid.uuid4()),
        "concepts": concepts,
        "arrows": arrows,
        "wikis": wikis,
        "deleted_concepts": [],
        "deleted_arrows": [],
    }
    response = site.editor.post(
        f"/internal/knowledgebases/{kb.slug}/delta", headers=_service_headers(site), json=payload
    )
    assert response.status_code == 200, response.text


def _remember(site: SimpleNamespace, name: str, concepts: list[dict[str, Any]]) -> None:
    site.concepts.setdefault(name, {}).update({c["label"]: c["concept_uuid"] for c in concepts})


def _publish(site: SimpleNamespace, name: str) -> None:
    kb = site.kbs[name]
    reservation = publication_service.reserve_attempt(kb.kb_id, site.state.admin, True)
    publication_service.publish_now(
        kb.slug,
        reservation.attempt_id,
        site.state.admin.user_id,
        {key: _checkpoint(site, kb)[key] for key in ("kb_id", "data_epoch", "applied_sequence")},
    )
    overview = _get(site, name, "/api/overview")
    assert overview.status_code == 200, overview.text
    for group in overview.json()["grouping"]["groups"]:
        site.groups[(name, group["label"])] = group["key"]


def _slug(site: SimpleNamespace, name: str) -> str:
    slug = publication_service.public_slug_for_kb(site.kbs[name].kb_id)
    assert slug, f"{name} has no public slug"
    return slug


def _get(site: SimpleNamespace, name: str, suffix: str = "", **headers: str):
    """A read of ``/published/<slug><suffix>`` (the backend path of a site)."""

    return site.editor.get(f"/published/{_slug(site, name)}{suffix}", headers=headers)


def _html(site: SimpleNamespace) -> str:
    assert site.response is not None
    return site.response.text


def _config(html: str) -> dict[str, Any]:
    match = re.search(r'<script type="application/json" id="published-config">(.*?)</script>', html, re.S)
    assert match, "published-config is missing"
    return json.loads(match.group(1))


def _uuid(site: SimpleNamespace, name: str, label: str) -> str:
    return site.concepts[name][label]


def _locs(text: str, path: str) -> list[str]:
    return [str(loc.text) for loc in ET.fromstring(text).findall(path, SITEMAP_NS)]


def _assert_strict_policy(response: Any) -> None:
    headers = response.headers
    policy = {
        parts[0]: parts[1:]
        for parts in (directive.split() for directive in headers["content-security-policy"].split(";") if directive.strip())
    }
    assert policy["default-src"] == ["'none'"]
    assert policy["script-src"] == ["'self'"]
    assert "'unsafe-inline'" not in policy["script-src"]
    assert policy["connect-src"] == ["'self'", BACKEND]
    assert policy["frame-ancestors"] == ["'none'"]
    assert policy["object-src"] == ["'none'"]
    assert headers["x-content-type-options"] == "nosniff"
    assert headers["x-frame-options"] == "DENY"
    assert headers["referrer-policy"] == "strict-origin-when-cross-origin"
    assert headers["cache-control"] == "no-store"


# ── Background ───────────────────────────────────────────────────────────────


@given("the published-site stack is available")
def stack(site: SimpleNamespace) -> None:
    healthy, detail = site.state.typedb.health_check()
    assert healthy, detail
    publication_service.ensure_registry() if hasattr(publication_service, "ensure_registry") else None
    site.kbs["Music"] = site.state.music
    site.kbs["Movies"] = site.state.knowledgebases.create_kb("Movies", "music")
    for name, kb in site.kbs.items():
        assert publication_service.public_slug_for_kb(kb.kb_id) == name.lower()


@given(parsers.parse('the knowledge bases "Music" and "Movies" each hold shared concepts'))
def seed(site: SimpleNamespace) -> None:
    miles = _concept("musician", "Miles Davis", "Trumpeter", birth_year=1926)
    blue = _concept("song", "Kind of Blue", "Modal jazz album", release_year=1959)
    quartet = _concept("band", "Jazz Quartet", "A small ensemble")
    spoofed = _concept("musician", SPOOFED, "Label with markup")
    extras = [_concept("musician", label, "Session player") for label in EXTRA_MUSICIANS]
    concepts = [miles, blue, quartet, spoofed, *extras]
    arrow = {
        "arrow_uuid": str(uuid.uuid4()),
        "source_concept_uuid": miles["concept_uuid"],
        "target_concept_uuid": quartet["concept_uuid"],
        "label_forward": "member of",
        "label_backward": "has member",
        "description": "",
    }
    wikis = [
        {
            "concept_uuid": miles["concept_uuid"],
            "wiki_content": "A jazz **trumpet** player with a famous embouchure. See [[Kind of Blue]]. <script>alert(1)</script>",
        },
        {"concept_uuid": blue["concept_uuid"], "wiki_content": "A record made by Davis in 1959."},
    ]
    _apply(site, site.kbs["Music"], concepts, [arrow], wikis)
    _remember(site, "Music", concepts)
    theme = _concept("song", "As Time Goes By", "Film theme")
    _apply(site, site.kbs["Movies"], [theme], [], [{"concept_uuid": theme["concept_uuid"], "wiki_content": "Sung in Casablanca."}])
    _remember(site, "Movies", [theme])


# ── Given ────────────────────────────────────────────────────────────────────


@given(parsers.parse('"{name}" is published'))
@given(parsers.parse('"{name}" is published again'))
@when(parsers.parse('"{name}" is published again'))
def published(site: SimpleNamespace, name: str) -> None:
    _publish(site, name)


@given(parsers.parse('a concept "{label}" is added to the shared "{name}" graph afterwards'))
def add_late_concept(site: SimpleNamespace, label: str, name: str) -> None:
    concept = _concept("musician", label, "Added after publishing")
    _apply(site, site.kbs[name], [concept], [], [])
    _remember(site, name, [concept])


@given(parsers.parse('the reader loaded the overview of "{name}"'))
def loaded_overview(site: SimpleNamespace, name: str) -> None:
    response = _get(site, name, "/api/overview")
    assert response.status_code == 200, response.text
    site.extra["old_snapshot"] = response.json()["snapshot_id"]


# ── When ─────────────────────────────────────────────────────────────────────


@when("a reader opens the homepage of an unassigned slug")
def open_unassigned(site: SimpleNamespace) -> None:
    site.response = site.editor.get("/published/nobody-owns-this")


@when(parsers.parse('a reader opens the homepage of "{name}"'))
def open_homepage(site: SimpleNamespace, name: str) -> None:
    site.response = _get(site, name)


@when(parsers.parse('a reader opens the homepage of "{name}" with a trailing slash'))
def open_homepage_with_slash(site: SimpleNamespace, name: str) -> None:
    site.response = site.editor.get(f"/published/{_slug(site, name)}/", follow_redirects=False)


@when(parsers.parse('a reader loads the overview of "{name}"'))
def load_overview(site: SimpleNamespace, name: str) -> None:
    site.response = _get(site, name, "/api/overview")


@when(parsers.parse('a reader opens the concept page of "{label}"'))
def open_concept(site: SimpleNamespace, label: str) -> None:
    site.response = _get(site, "Music", f"/concepts/{_uuid(site, 'Music', label)}")


@when(parsers.parse('a reader opens the sitemap of "{name}"'))
def open_sitemap(site: SimpleNamespace, name: str) -> None:
    site.response = _get(site, name, "/sitemap.xml")


@when("a crawler opens the root robots file")
def open_root_robots(site: SimpleNamespace) -> None:
    site.response = site.editor.get("/published/robots.txt")


@when("a crawler opens the sitemap index")
def open_sitemap_index(site: SimpleNamespace) -> None:
    site.response = site.editor.get("/published/sitemap.xml")


@when("a visitor opens the directory of published sites")
def open_directory(site: SimpleNamespace) -> None:
    site.response = site.editor.get("/published-sites")


@when(parsers.parse('a reader of "{name}" asks for the concept "{label}" of "{other}"'))
def cross_read(site: SimpleNamespace, name: str, label: str, other: str) -> None:
    identity = _uuid(site, other, label)
    site.extra["page"] = _get(site, name, f"/concepts/{identity}")
    site.extra["data"] = _get(site, name, f"/api/concepts/{identity}")


@when("the reader asks for a concept while naming the old snapshot")
def stale_read(site: SimpleNamespace) -> None:
    identity = _uuid(site, "Music", "Miles Davis")
    site.response = _get(site, "Music", f"/api/concepts/{identity}", **{"X-Published-Snapshot": site.extra["old_snapshot"]})


@when(parsers.parse('a reader searches "{name}" for "{query}"'))
def search(site: SimpleNamespace, name: str, query: str) -> None:
    site.response = site.editor.get(f"/published/{_slug(site, name)}/api/search", params={"q": query})


@when(parsers.parse('an admin takes "{name}" down'))
def take_down(site: SimpleNamespace, name: str) -> None:
    publication_service.take_down(site.kbs[name].kb_id)


@when(parsers.parse('the knowledge base "{name}" is renamed to "{new_name}"'))
def rename(site: SimpleNamespace, name: str, new_name: str) -> None:
    site.state.knowledgebases.rename_kb(site.kbs[name].kb_id, new_name)


@when(parsers.parse('a reader pages through the group "{group}" two concepts at a time'))
def page_group(site: SimpleNamespace, group: str) -> None:
    key = site.groups[("Music", group)]
    pages, offset = [], 0
    while True:
        response = site.editor.get(
            f"/published/{_slug(site, 'Music')}/api/groups/{key}", params={"offset": offset, "limit": 2}
        )
        assert response.status_code == 200, response.text
        body = response.json()
        pages.append(body)
        offset += 2
        if offset >= body["total"]:
            break
    site.extra["pages"] = pages
    site.extra["oversized"] = site.editor.get(
        f"/published/{_slug(site, 'Music')}/api/groups/{key}", params={"limit": 1000}
    )


@when(parsers.parse('a reader requests other paths under the slug of "{name}"'))
def other_paths(site: SimpleNamespace, name: str) -> None:
    paths = [
        "/editor",
        "/editor/concepts/anything",
        "/registry/knowledgebases",
        "/robots.txt",
        "/concepts",
        "/concepts/",
        "/concepts/not-a-uuid",
        "/api/nothing",
        "/anything/else",
    ]
    site.extra["others"] = [(path, _get(site, name, path)) for path in paths]


@when(parsers.parse('a reader requests the homepage with the slug "{slug}"'))
def homepage_with_slug(site: SimpleNamespace, slug: str) -> None:
    site.response = site.editor.get(f"/published/{slug}")


@when(parsers.parse('a reader of "{name}" sends a forwarded host, a host header and a query parameter naming "{other}"'))
def spoofed_selectors(site: SimpleNamespace, name: str, other: str) -> None:
    other_slug = _slug(site, other)
    site.response = site.editor.get(
        f"/published/{_slug(site, name)}",
        params={"slug": other_slug, "public_slug": other_slug, "site": other_slug},
        headers={
            "Host": f"{other_slug}.kennisbaas.test",
            "X-Forwarded-Host": f"{other_slug}.kennisbaas.test",
            "X-Published-Slug": other_slug,
        },
    )


@when(parsers.parse('the legacy address of the editor slug "{slug}" is requested'))
def legacy_address(site: SimpleNamespace, slug: str) -> None:
    site.response = site.editor.get(f"/legacy-public/{slug}")


@when("the old anonymous routes are requested")
def old_routes(site: SimpleNamespace) -> None:
    paths = [
        "/public/knowledgebases",
        "/public/knowledgebases/music/graph",
        "/public/knowledgebases/music/domains",
        f"/public/knowledgebases/music/concepts/{uuid.uuid4()}/wiki",
        "/public/knowledgebases/music/changes",
    ]
    site.extra["old"] = [(path, site.editor.get(path)) for path in paths]


# ── Then ─────────────────────────────────────────────────────────────────────


@then("the response is a 404 page that names no knowledge base")
def not_found_page(site: SimpleNamespace) -> None:
    assert site.response.status_code == 404
    assert "Music" not in site.response.text and "Movies" not in site.response.text


@then("the response is never cached")
def never_cached(site: SimpleNamespace) -> None:
    assert site.response.headers["cache-control"] == "no-store"


@then("the response carries a strict content security policy")
def strict_policy(site: SimpleNamespace) -> None:
    _assert_strict_policy(site.response)


@then("every answer carries a strict content security policy")
def every_answer_strict(site: SimpleNamespace) -> None:
    for _path, response in site.extra["others"]:
        _assert_strict_policy(response)


@then(parsers.parse('the page is named "{name}" and says "{text}"'))
def under_construction_page(site: SimpleNamespace, name: str, text: str) -> None:
    assert site.response.status_code == 200
    assert f"<h1>{name}</h1>" in _html(site)
    assert text in _html(site)


@then("the page asks search engines not to index it")
def noindex(site: SimpleNamespace) -> None:
    assert '<meta name="robots" content="noindex">' in _html(site)
    assert site.response.headers["x-robots-tag"] == "noindex"


def _assert_unavailable_content(site: SimpleNamespace, name: str) -> None:
    identity = site.concepts[name][next(iter(site.concepts[name]))]
    group = next(key for (kb, _label), key in site.groups.items() if kb == name) if site.groups else "any"
    assert _get(site, name, f"/concepts/{identity}").status_code == 404
    assert _get(site, name, "/sitemap.xml").status_code == 404
    for path in ("/api/overview", f"/api/groups/{group}", f"/api/concepts/{identity}", "/api/search?q=jazz"):
        response = _get(site, name, path)
        assert response.status_code == 404, path
        assert response.json() == {"error": "UNPUBLISHED"}, path
    assert "Miles Davis" not in _get(site, name).text


@then("none of the knowledge base content is available to the reader")
def nothing_available(site: SimpleNamespace) -> None:
    _assert_unavailable_content(site, "Music")


@then(parsers.parse('the page shows the title "{title}" and links to the concepts "{first}" and "{second}"'))
def homepage_content(site: SimpleNamespace, title: str, first: str, second: str) -> None:
    html = _html(site)
    assert site.response.status_code == 200
    assert f"<h1>{title}</h1>" in html
    for label in (first, second):
        assert f'<a href="/music/concepts/{_uuid(site, "Music", label)}">{label}</a>' in html


@then(parsers.parse('the page names the canonical address of "{name}"'))
def canonical_home(site: SimpleNamespace, name: str) -> None:
    assert f'<link rel="canonical" href="{FRONTEND}/{name.lower()}">' in _html(site)


@then("the page embeds the reader configuration for the published snapshot")
def reader_config(site: SimpleNamespace) -> None:
    config = _config(_html(site))
    active = _get(site, "Music", "/api/overview").json()["snapshot_id"]
    assert config == {
        "snapshot_id": active,
        "title": "Music",
        "public_slug": "music",
        "base_path": "/music",
        "focus_concept_uuid": None,
        "api_base_url": BACKEND,
    }
    assert 'id="published-fallback"' in _html(site) and 'id="published-root"' in _html(site)


@then("the page loads the reader bundle from same-origin asset paths")
def same_origin_assets(site: SimpleNamespace) -> None:
    html = _html(site)
    assert '<script type="module" src="/assets/published-abc.js"></script>' in html
    assert '<link rel="stylesheet" href="/assets/published-abc.css">' in html
    for tag in re.findall(r"<(?:script|link rel=\"stylesheet\")[^>]*>", html):
        assert "://" not in tag, tag


@then(parsers.parse('the page shows the title "{title}", the field "{field}" with value "{value}" and a link to "{link}"'))
def concept_content(site: SimpleNamespace, title: str, field: str, value: str, link: str) -> None:
    html = _html(site)
    assert site.response.status_code == 200
    assert f"<h1>{title}</h1>" in html
    identity = _uuid(site, "Music", title)
    data = _get(site, "Music", f"/api/concepts/{identity}").json()["concept"]
    shown = next(item for item in data["fields"] if item["name"] == "birth_year")
    assert shown["label"] == field and str(shown["value"]) == value
    assert f"<dt>{field}</dt><dd>{value}</dd>" in html
    assert f'href="/music/concepts/{_uuid(site, "Music", link)}"' in html


@then("the article text is readable and no authored script survives")
def article_safe(site: SimpleNamespace) -> None:
    html = _html(site)
    assert "embouchure" in html and "<strong>trumpet</strong>" in html
    assert "<script>alert" not in html
    # No inline executable script: the JSON configuration is the only script
    # element with a body; every other one loads a same-origin bundle.
    scripts = re.findall(r"<script\b([^>]*)>(.*?)</script>", html, re.S)
    assert scripts
    for attributes, body in scripts:
        if body:
            assert attributes.strip() == 'type="application/json" id="published-config"'
        else:
            assert re.fullmatch(r'type="module" src="/assets/[^"]+"', attributes.strip()), attributes


@then("the page declares its canonical concept address")
def canonical_concept(site: SimpleNamespace) -> None:
    identity = _uuid(site, "Music", "Miles Davis")
    assert f'<link rel="canonical" href="{FRONTEND}/music/concepts/{identity}">' in _html(site)
    config = _config(_html(site))
    assert config["focus_concept_uuid"] == identity
    assert config["base_path"] == "/music"


@then(parsers.parse('the article links "{label}" to its concept path under "{base}"'))
def article_wiki_link(site: SimpleNamespace, label: str, base: str) -> None:
    identity = _uuid(site, "Music", label)
    assert re.search(rf'<a [^>]*href="{re.escape(base)}/concepts/{identity}"[^>]*>{re.escape(label)}</a>', _html(site))


@then('the page contains no link into the backend\'s "/published" prefix')
def no_backend_prefix(site: SimpleNamespace) -> None:
    html = _html(site)
    assert "/published/" not in html
    assert 'href="/published' not in html


@then("the concept data carries the same wiki link")
def data_wiki_link(site: SimpleNamespace) -> None:
    miles = _uuid(site, "Music", "Miles Davis")
    blue = _uuid(site, "Music", "Kind of Blue")
    data = _get(site, "Music", f"/api/concepts/{miles}").json()["concept"]
    assert f'href="/music/concepts/{blue}"' in data["wiki_html"]


@then("the heading shows the label as text rather than markup")
def spoof_escaped(site: SimpleNamespace) -> None:
    html = _html(site)
    assert "<h1>Spoofed &lt;b&gt;name&lt;/b&gt;</h1>" in html
    assert "<b>name</b>" not in html
    home = _get(site, "Music").text
    assert "<b>name</b>" not in home and "Spoofed &lt;b&gt;name&lt;/b&gt;" in home


@then(parsers.parse('it lists the homepage and the concept addresses of "{first}" and "{second}"'))
def sitemap_lists(site: SimpleNamespace, first: str, second: str) -> None:
    assert site.response.status_code == 200
    assert site.response.headers["content-type"].startswith("application/xml")
    locs = _locs(site.response.text, "s:url/s:loc")
    assert f"{FRONTEND}/music" in locs
    for label in (first, second):
        assert f"{FRONTEND}/music/concepts/{_uuid(site, 'Music', label)}" in locs
    assert len(locs) == 1 + len(site.concepts["Music"])


@then(parsers.parse('it lists no concept of "{name}"'))
def sitemap_excludes(site: SimpleNamespace, name: str) -> None:
    for identity in site.concepts[name].values():
        assert identity not in site.response.text


@then(parsers.parse('it disallows "{path}" and names the sitemap index'))
def root_robots(site: SimpleNamespace, path: str) -> None:
    assert site.response.status_code == 200
    assert site.response.headers["content-type"].startswith("text/plain")
    lines = site.response.text.splitlines()
    assert "User-agent: *" in lines
    assert f"Disallow: {path}" in lines
    assert f"Sitemap: {FRONTEND}/sitemap.xml" in lines
    assert site.response.headers["cache-control"] == "no-store"


@then(parsers.parse('it lists the sitemap of "{name}" and no sitemap of "{other}"'))
def sitemap_index_lists(site: SimpleNamespace, name: str, other: str) -> None:
    assert site.response.status_code == 200
    assert site.response.headers["content-type"].startswith("application/xml")
    assert ET.fromstring(site.response.text).tag == f"{{{SITEMAP_NS['s']}}}sitemapindex"
    locs = _locs(site.response.text, "s:sitemap/s:loc")
    assert locs == [f"{FRONTEND}/{name.lower()}/sitemap.xml"]
    assert f"{FRONTEND}/{other.lower()}/sitemap.xml" not in locs


@then("the sitemap index lists no sites")
def sitemap_index_empty(site: SimpleNamespace) -> None:
    assert site.response.status_code == 200
    assert _locs(site.response.text, "s:sitemap/s:loc") == []


@then(parsers.parse('the directory lists exactly "{name}" with its snapshot title and public address'))
def directory_lists(site: SimpleNamespace, name: str) -> None:
    assert site.response.status_code == 200
    sites = site.response.json()["sites"]
    assert len(sites) == 1
    entry = sites[0]
    assert {"public_slug", "title", "url", "last_published_at"} <= set(entry)
    assert entry["public_slug"] == name.lower()
    assert entry["title"] == name
    assert entry["url"] == f"{FRONTEND}/{name.lower()}"
    assert entry["last_published_at"]


@then("the directory lists no sites")
def directory_empty(site: SimpleNamespace) -> None:
    assert site.response.status_code == 200
    assert site.response.json() == {"sites": []}


@then("both the page and the data answer that the concept does not exist")
def cross_denied(site: SimpleNamespace) -> None:
    page, data = site.extra["page"], site.extra["data"]
    assert page.status_code == 404 and 'href="/movies"' in page.text
    assert "Miles Davis" not in page.text
    assert data.status_code == 404 and data.json() == {"error": "NOT_FOUND"}


@then("the answer says the snapshot changed and names the active one")
def snapshot_changed(site: SimpleNamespace) -> None:
    assert site.response.status_code == 409
    body = site.response.json()
    assert body["error"] == "SNAPSHOT_CHANGED"
    active = _get(site, "Music", "/api/overview").json()["snapshot_id"]
    assert body["snapshot_id"] == active != site.extra["old_snapshot"]


@then("asking without naming a snapshot returns the active data")
def unconditioned_read(site: SimpleNamespace) -> None:
    identity = _uuid(site, "Music", "Miles Davis")
    response = _get(site, "Music", f"/api/concepts/{identity}")
    assert response.status_code == 200
    assert response.json()["concept"]["label"] == "Miles Davis"
    named = _get(site, "Music", f"/api/concepts/{identity}", **{"X-Published-Snapshot": response.json()["snapshot_id"]})
    assert named.status_code == 200


@then("the search finds nothing")
def finds_nothing(site: SimpleNamespace) -> None:
    assert site.response.status_code == 200
    assert site.response.json()["results"] == []


@then(parsers.parse('the search finds "{label}" once'))
def finds_once(site: SimpleNamespace, label: str) -> None:
    labels = [item["concept"]["label"] for item in site.response.json()["results"]]
    assert labels == [label]


@then(parsers.parse('the homepage of "{name}" is under construction again'))
def under_construction_again(site: SimpleNamespace, name: str) -> None:
    site.response = _get(site, name)
    assert site.response.status_code == 200
    assert f"<h1>{name}</h1>" in site.response.text and "Under construction" in site.response.text
    assert site.response.headers["x-robots-tag"] == "noindex"


@then(parsers.parse('the concept page, the sitemap and every data route of "{name}" are unavailable'))
def everything_unavailable(site: SimpleNamespace, name: str) -> None:
    _assert_unavailable_content(site, name)


@then("the unavailable data routes report the site as unpublished")
def reports_unpublished(site: SimpleNamespace) -> None:
    response = _get(site, "Music", "/api/overview")
    assert response.status_code == 404 and response.json() == {"error": "UNPUBLISHED"}


@then(parsers.parse('the search finds "{label}" once with a snippet containing "{word}"'))
def snippet_found(site: SimpleNamespace, label: str, word: str) -> None:
    results = site.response.json()["results"]
    assert [item["concept"]["label"] for item in results] == [label]
    assert word in results[0]["snippet"].lower()
    assert "<strong>" not in results[0]["snippet"]
    assert set(results[0]["concept"]) == {"uuid", "label", "type_name", "groups", "has_article"}


@then(parsers.parse('the search ranks a title match before a wiki-only match for "{query}"'))
def ranking(site: SimpleNamespace, query: str) -> None:
    response = _get(site, "Music", f"/api/search?q={query}")
    labels = [item["concept"]["label"] for item in response.json()["results"]]
    assert labels == ["Miles Davis", "Kind of Blue"]


@then("the results include concepts of more than one group, each listed once")
def many_groups(site: SimpleNamespace) -> None:
    results = site.response.json()["results"]
    identities = [item["concept"]["uuid"] for item in results]
    assert len(identities) == len(set(identities))
    assert {item["concept"]["label"] for item in results} == {"Miles Davis", "Jazz Quartet", "Kind of Blue"}
    assert len({item["concept"]["type_name"] for item in results}) > 1


@then("every concept of the group is seen exactly once in label order")
def paging_stable(site: SimpleNamespace) -> None:
    pages = site.extra["pages"]
    seen = [item["label"] for page in pages for item in page["concepts"]]
    expected = sorted([SPOOFED, "Miles Davis", *EXTRA_MUSICIANS], key=lambda label: label.lower())
    assert seen == expected
    assert all(len(page["concepts"]) <= 2 and page["limit"] == 2 for page in pages)
    assert all(page["total"] == len(expected) for page in pages)
    assert [page["offset"] for page in pages] == [0, 2, 4]


@then("a page size above the limit is reduced to the maximum")
def oversized_page(site: SimpleNamespace) -> None:
    body = site.extra["oversized"].json()
    assert body["limit"] == 200 and len(body["concepts"]) == body["total"]


@then("every one of them answers 404 and none exposes knowledge base content")
def other_paths_not_found(site: SimpleNamespace) -> None:
    for path, response in site.extra["others"]:
        assert response.status_code == 404, path
        assert "Miles Davis" not in response.text, path
        assert "access-control-allow-origin" not in response.headers, path


@then(parsers.parse("the response status is {status:d}"))
def response_status(site: SimpleNamespace, status: int) -> None:
    assert site.response.status_code == status
    if status == 404:
        assert "Miles Davis" not in site.response.text
        assert "<h1>Music</h1>" not in site.response.text


@then(parsers.parse('the answer is a permanent redirect to "{path}"'))
def permanent_redirect(site: SimpleNamespace, path: str) -> None:
    assert site.response.status_code == 308
    assert site.response.headers["location"] == path


@then(parsers.parse('the reader sees "{name}" and not "{other}"'))
def reader_sees(site: SimpleNamespace, name: str, other: str) -> None:
    assert site.response.status_code == 200
    assert f"<h1>{name}</h1>" in site.response.text
    assert other not in site.response.text


@then(parsers.parse('it returns the canonical address of "{name}" and is never cached'))
def legacy_found(site: SimpleNamespace, name: str) -> None:
    assert site.response.status_code == 200
    assert site.response.json() == {"public_url": f"{FRONTEND}/{name.lower()}"}
    assert site.response.headers["cache-control"] == "no-store"


@then(parsers.parse('the legacy address of the editor slug "{slug}" is not found'))
def legacy_missing(site: SimpleNamespace, slug: str) -> None:
    response = site.editor.get(f"/legacy-public/{slug}")
    assert response.status_code == 404
    assert "public_url" not in response.text


@then("each of them answers 404")
def old_gone(site: SimpleNamespace) -> None:
    for path, response in site.extra["old"]:
        assert response.status_code == 404, path
