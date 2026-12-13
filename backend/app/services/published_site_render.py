"""Server-rendered HTML for the published site, plus the reader asset tags.

Everything authored (titles, labels, field values, snippets) is escaped here;
the only string inserted raw is a concept's ``wiki_html``, which the snapshot
builder already sanitized.
"""

from __future__ import annotations

import html
import json
import logging
import threading
import time
import urllib.request
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from app.config import Settings

logger = logging.getLogger(__name__)

# Homepage lists at most this many concepts per group; the sitemap and the
# interactive reader reach the rest.
HOME_GROUP_LINK_LIMIT = 100

_MANIFEST_ENTRY = "published.html"
_MANIFEST_TTL_SECONDS = 60.0
_MANIFEST_FAILURE_TTL_SECONDS = 5.0
_MANIFEST_TIMEOUT_SECONDS = 2.0

_STYLE = (
    "body{font:16px/1.5 system-ui,sans-serif;margin:0;color:#1b1f24;background:#fff}"
    "main{max-width:52rem;margin:0 auto;padding:1.5rem 1rem}"
    "a{color:#0b57d0}h1{margin:.25rem 0 .75rem}"
    ".type{margin:0;color:#5b6470;font-size:.875rem;text-transform:uppercase}"
    "dt{font-weight:600;margin-top:.5rem}dd{margin:0}"
    "ul{padding-left:1.25rem}"
)


def e(value: object) -> str:
    return html.escape(str(value), quote=True)


def json_for_script(value: object) -> str:
    """JSON safe inside a ``<script>`` element: no tag or entity can end it."""

    return (
        json.dumps(value, ensure_ascii=False, separators=(",", ":"))
        .replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("&", "\\u0026")
        .replace("\u2028", "\\u2028")
        .replace("\u2029", "\\u2029")
    )


@dataclass(frozen=True)
class AssetTags:
    head: str = ""
    body: str = ""


class AssetResolver:
    """Reader bundle tags per ``public_site_asset_mode``.

    Tags always point at same-origin paths (the edge routes ``/assets/*`` to the
    frontend). ``manifest`` reads the Vite manifest from the frontend over the
    network and caches it briefly; a failed fetch yields no tags (the HTML stays
    readable) and is retried soon without blocking every request on a dead frontend.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._cached: tuple[str, float, AssetTags] | None = None

    def tags(self, settings: Settings) -> AssetTags:
        mode = settings.public_site_asset_mode
        if mode == "vite-dev":
            return _vite_dev_tags()
        if mode != "manifest":
            return AssetTags()
        url = settings.public_site_asset_manifest_url
        now = time.monotonic()
        with self._lock:
            cached = self._cached
        if cached is not None and cached[0] == url and cached[1] > now:
            return cached[2]
        try:
            tags = _manifest_tags(_fetch_manifest(url))
            ttl = _MANIFEST_TTL_SECONDS
        except Exception as exc:  # noqa: BLE001 - the page must still render
            logger.warning("Published-site asset manifest unavailable: %s", type(exc).__name__)
            tags = AssetTags()
            ttl = _MANIFEST_FAILURE_TTL_SECONDS
        with self._lock:
            self._cached = (url, now + ttl, tags)
        return tags

    def reset(self) -> None:
        with self._lock:
            self._cached = None


def _fetch_manifest(url: str) -> Mapping[str, Any]:
    if not url.startswith(("http://", "https://")):
        raise ValueError("manifest URL must be http(s)")
    with urllib.request.urlopen(url, timeout=_MANIFEST_TIMEOUT_SECONDS) as response:  # noqa: S310
        manifest = json.loads(response.read(2_000_000))
    if not isinstance(manifest, dict):
        raise ValueError("manifest is not an object")
    return manifest


def _manifest_tags(manifest: Mapping[str, Any]) -> AssetTags:
    entry = manifest[_MANIFEST_ENTRY]
    css: list[str] = []
    preload: list[str] = []
    seen: set[str] = set()

    def visit(chunk: Mapping[str, Any]) -> None:
        for path in chunk.get("css", ()):
            if path not in css:
                css.append(path)
        for key in chunk.get("imports", ()):
            if key in seen or key not in manifest:
                continue
            seen.add(key)
            imported = manifest[key]
            preload.append(imported["file"])
            visit(imported)

    visit(entry)
    head = "".join(f'<link rel="stylesheet" href="{e(f"/{path}")}">' for path in css)
    head += "".join(f'<link rel="modulepreload" href="{e(f"/{path}")}">' for path in preload)
    body = f'<script type="module" src="{e(f"/{entry["file"]}")}"></script>'
    return AssetTags(head=head, body=body)


def _vite_dev_tags() -> AssetTags:
    refresh = json_for_script("/@react-refresh")
    preamble = (
        f"import RefreshRuntime from {refresh};"
        "RefreshRuntime.injectIntoGlobalHook(window);"
        "window.$RefreshReg$=()=>{};"
        "window.$RefreshSig$=()=>(type)=>type;"
        "window.__vite_plugin_react_preamble_installed__=true;"
    )
    body = (
        f'<script type="module">{preamble}</script>'
        '<script type="module" src="/@vite/client"></script>'
        '<script type="module" src="/src/published/main.jsx"></script>'
    )
    return AssetTags(body=body)


def page(
    *,
    title: str,
    main_html: str,
    canonical: str | None = None,
    noindex: bool = False,
    config: Mapping[str, Any] | None = None,
    assets: AssetTags | None = None,
) -> str:
    """One complete document. ``main_html`` must already be escaped HTML."""

    head = f"<title>{e(title)}</title>"
    if noindex:
        head += '<meta name="robots" content="noindex">'
    if canonical:
        head += f'<link rel="canonical" href="{e(canonical)}">'
    head += f"<style>{_STYLE}</style>"
    body = ""
    if config is not None:
        head += (assets.head if assets else "")
        body += f'<script type="application/json" id="published-config">{json_for_script(config)}</script>'
    body += f'<main id="published-fallback">{main_html}</main>'
    if config is not None:
        body += '<div id="published-root"></div>' + (assets.body if assets else "")
    return (
        '<!doctype html><html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        f"{head}</head><body>{body}</body></html>"
    )


def render_under_construction(name: str) -> str:
    return page(
        title=f"{name} – Under construction",
        noindex=True,
        main_html=f"<h1>{e(name)}</h1><p>Under construction</p>",
    )


def render_not_found(*, home_path: str | None = None) -> str:
    link = f'<p><a href="{e(home_path)}">Back to the homepage</a></p>' if home_path else ""
    return page(
        title="Page not found",
        noindex=True,
        main_html=f"<h1>Page not found</h1><p>This page does not exist.</p>{link}",
    )


def render_unavailable() -> str:
    return page(
        title="Temporarily unavailable",
        noindex=True,
        main_html="<h1>Temporarily unavailable</h1><p>Please try again in a moment.</p>",
    )


def render_home(
    *,
    title: str,
    manifest: Mapping[str, Any],
    group_concepts: Sequence[tuple[Mapping[str, Any], Sequence[Mapping[str, Any]]]],
    base_path: str,
    canonical: str,
    config: Mapping[str, Any],
    assets: AssetTags,
) -> str:
    totals = manifest.get("totals", {})
    parts = [
        f"<h1>{e(title)}</h1>",
        f"<p>{e(totals.get('concepts', 0))} concepts, {e(totals.get('relationships', 0))} relationships.</p>",
    ]
    for group, summaries in group_concepts:
        shown = summaries[:HOME_GROUP_LINK_LIMIT]
        parts.append(f"<section><h2>{e(group['label'])} ({e(group['count'])})</h2><ul>")
        parts.extend(
            f'<li><a href="{e(base_path)}/concepts/{e(item["uuid"])}">{e(item["label"])}</a></li>' for item in shown
        )
        parts.append("</ul>")
        if len(summaries) > len(shown):
            parts.append(
                f'<p>and {len(summaries) - len(shown)} more (see <a href="{e(base_path)}/sitemap.xml">the sitemap</a>).</p>'
            )
        parts.append("</section>")
    return page(title=title, main_html="".join(parts), canonical=canonical, config=config, assets=assets)


def _field_value(value: object) -> str:
    if isinstance(value, (list, tuple)):
        return "<ul>" + "".join(f"<li>{e(item)}</li>" for item in value) + "</ul>"
    return e(value)


def render_concept(
    *,
    site_title: str,
    concept: Mapping[str, Any],
    relationships: Iterable[Mapping[str, Any]],
    base_path: str,
    canonical: str,
    config: Mapping[str, Any],
    assets: AssetTags,
) -> str:
    parts = [
        f'<nav><a href="{e(base_path)}">{e(site_title)}</a></nav>',
        f'<article><p class="type">{e(concept["type_label"])}</p><h1>{e(concept["label"])}</h1>',
    ]
    if concept.get("description"):
        parts.append(f"<p>{e(concept['description'])}</p>")
    fields = concept.get("fields") or []
    if fields:
        parts.append("<dl>")
        for field in fields:
            parts.append(f"<dt>{e(field['label'])}</dt><dd>{_field_value(field['value'])}</dd>")
        parts.append("</dl>")
    if concept.get("wiki_html"):
        parts.append(f'<section class="article">{concept["wiki_html"]}</section>')
    links = list(relationships)
    if links:
        parts.append("<section><h2>Relationships</h2><ul>")
        for link in links:
            other = link["other"]
            parts.append(
                f'<li>{e(link["label"])} <a href="{e(base_path)}/concepts/{e(other["uuid"])}">{e(other["label"])}</a></li>'
            )
        parts.append("</ul></section>")
    parts.append("</article>")
    return page(
        title=f"{concept['label']} – {site_title}",
        main_html="".join(parts),
        canonical=canonical,
        config=config,
        assets=assets,
    )
