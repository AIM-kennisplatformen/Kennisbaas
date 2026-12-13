"""Published site: the anonymous, read-only reader routes (plans/published-site-contracts.md).

The frontend web server forwards a site's browser paths to this router with a
``/published`` prefix (``/<slug>/concepts/<uuid>`` becomes
``/published/<slug>/concepts/<uuid>``). Only the path's slug selects a site;
no header or query parameter can select another. Every request first asks the
registry (``resolve_site``) which snapshot is active and only then touches the
in-process cache; no route reads the live graph. Every link the pages render is
a browser path (``/<slug>/...``), never a ``/published/...`` one.

``GET /published-sites`` (anonymous directory) and the editor API's
``GET /legacy-public/{editor_slug}`` also live here: the latter only maps an
old editor slug to the canonical public address.
"""

from __future__ import annotations

import html.parser
import logging
import re
import threading
from collections import OrderedDict, defaultdict
from collections.abc import Callable
from typing import Any
from urllib.parse import quote, urlsplit
from uuid import UUID
from xml.sax.saxutils import escape as xml_escape

from fastapi import APIRouter, HTTPException, status
from fastapi.concurrency import run_in_threadpool
from starlette.requests import Request
from starlette.responses import JSONResponse, RedirectResponse, Response

from app.config import get_settings
from app.services import published_site_render as render
from app.services.publication import (
    RESERVED_PUBLIC_LABELS,
    LoadedSnapshot,
    SiteResolution,
    is_valid_public_slug,
    publication_service,
)

logger = logging.getLogger(__name__)

SNAPSHOT_HEADER = "x-published-snapshot"
SMALL_GRAPH_LIMIT = 150
DEFAULT_GROUP_LIMIT = 60
MAX_GROUP_LIMIT = 200
DEFAULT_SEARCH_LIMIT = 20
MAX_SEARCH_LIMIT = 50
MAX_QUERY_LENGTH = 200
MAX_QUERY_TOKENS = 8
SNAPSHOT_CACHE_SIZE = 4


# ── Security headers ─────────────────────────────────────────────────────────


def _backend_origin() -> str:
    parts = urlsplit(get_settings().backend_public_url.strip())
    if parts.scheme not in {"http", "https"} or not parts.netloc:
        return ""
    return f"{parts.scheme}://{parts.netloc}"


def _content_security_policy() -> str:
    settings = get_settings()
    dev = settings.public_site_asset_mode == "vite-dev"
    # Vite's dev client and the React refresh preamble are inline/websocket
    # based; the relaxation exists for local development only.
    script_src = "'self' 'unsafe-inline'" if dev else "'self'"
    connect_src = " ".join(part for part in ("'self'", _backend_origin(), "ws: wss:" if dev else "") if part)
    return "; ".join((
        "default-src 'none'",
        f"script-src {script_src}",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: https:",
        "font-src 'self'",
        f"connect-src {connect_src}",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'",
        "object-src 'none'",
    ))


def _security_headers() -> dict[str, str]:
    return {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "Content-Security-Policy": _content_security_policy(),
    }


def _frontend_origin() -> str:
    return get_settings().frontend_base_url.rstrip("/")


def _base_path(slug: str) -> str:
    """The site's browser path (the slug is a validated, URL-safe label)."""

    return f"/{slug}"


def _public_url(slug: str) -> str:
    return _frontend_origin() + _base_path(slug)


def _usable_slug(value: str) -> str | None:
    return value if is_valid_public_slug(value) and value not in RESERVED_PUBLIC_LABELS else None


# ── Snapshot cache and read model ────────────────────────────────────────────


def _label_key(summary: dict[str, Any]) -> tuple[str, str]:
    return (str(summary["label"]).lower(), str(summary["uuid"]))


def _summary(concept: dict[str, Any]) -> dict[str, Any]:
    return {
        "uuid": concept["uuid"],
        "label": concept["label"],
        "type_name": concept["type_name"],
        "groups": list(concept["groups"]),
        "has_article": bool(concept["has_article"]),
    }


class SnapshotIndex:
    """Immutable lookup structures over one ready snapshot."""

    def __init__(self, loaded: LoadedSnapshot) -> None:
        self.snapshot_id = loaded.snapshot_id
        self.manifest: dict[str, Any] = loaded.manifest
        self.concepts: dict[str, dict[str, Any]] = {c["uuid"]: c for c in loaded.concepts}
        self.summaries: dict[str, dict[str, Any]] = {
            uuid: _summary(concept) for uuid, concept in self.concepts.items()
        }
        self.ordered: list[dict[str, Any]] = sorted(self.summaries.values(), key=_label_key)
        self.group_keys: list[str] = [g["key"] for g in self.manifest["grouping"]["groups"]]
        self.groups: dict[str, list[dict[str, Any]]] = {key: [] for key in self.group_keys}
        for summary in self.ordered:
            for key in summary["groups"]:
                if key in self.groups:
                    self.groups[key].append(summary)
        self.relationships: list[dict[str, Any]] = loaded.relationships
        self.by_endpoint: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for rel in self.relationships:
            self.by_endpoint[rel["source_uuid"]].append(rel)
            if rel["target_uuid"] != rel["source_uuid"]:
                self.by_endpoint[rel["target_uuid"]].append(rel)
        self._searchable = [
            (summary["uuid"], str(summary["label"]).lower(), str(self.concepts[summary["uuid"]]["search_text"]))
            for summary in self.ordered
        ]
        self._group_links: list[dict[str, Any]] | None = None
        self._outside: dict[str, list[dict[str, Any]]] = {}

    def group_links(self) -> list[dict[str, Any]]:
        """Unique relationships between two different groups, per group pair."""

        if self._group_links is None:
            order = {key: index for index, key in enumerate(self.group_keys)}
            pairs: dict[tuple[str, str], int] = defaultdict(int)
            for rel in self.relationships:
                source = self.summaries.get(rel["source_uuid"])
                target = self.summaries.get(rel["target_uuid"])
                if source is None or target is None:
                    continue
                seen: set[tuple[str, str]] = set()
                for a in source["groups"]:
                    for b in target["groups"]:
                        if a == b or a not in order or b not in order:
                            continue
                        seen.add((a, b) if order[a] < order[b] else (b, a))
                for pair in seen:
                    pairs[pair] += 1
            self._group_links = [
                {"from": a, "to": b, "count": count}
                for (a, b), count in sorted(pairs.items(), key=lambda p: (order[p[0][0]], order[p[0][1]]))
            ]
        return self._group_links

    def outside_links(self, group: str) -> list[dict[str, Any]]:
        """Unique relationships leaving ``group``, counted per other group."""

        cached = self._outside.get(group)
        if cached is not None:
            return cached
        order = {key: index for index, key in enumerate(self.group_keys)}
        counts: dict[str, int] = defaultdict(int)
        for rel in self.relationships:
            source = self.summaries.get(rel["source_uuid"])
            target = self.summaries.get(rel["target_uuid"])
            if source is None or target is None:
                continue
            for inside, other in ((source, target), (target, source)):
                if group in inside["groups"] and group not in other["groups"]:
                    for key in other["groups"]:
                        counts[key] += 1
                    break
        result = [
            {"group": key, "count": count}
            for key, count in sorted(counts.items(), key=lambda item: order.get(item[0], len(order)))
        ]
        self._outside[group] = result
        return result

    def neighbours(self, uuid: str) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        for rel in self.by_endpoint.get(uuid, ()):
            outgoing = rel["source_uuid"] == uuid
            other = self.summaries.get(rel["target_uuid"] if outgoing else rel["source_uuid"])
            if other is None:
                continue
            items.append({
                "uuid": rel["uuid"],
                "type_name": rel["type_name"],
                "direction": "outgoing" if outgoing else "incoming",
                "label": rel["label_forward"] if outgoing else rel["label_backward"],
                "other": other,
            })
        items.sort(key=lambda item: (str(item["label"]).lower(), _label_key(item["other"]), item["uuid"]))
        return items

    def search(self, query: str, limit: int) -> list[dict[str, Any]]:
        tokens = _tokens(query)
        if not tokens:
            return []
        hits: list[tuple[int, str, str]] = []
        for uuid, label, text in self._searchable:
            if all(token in label or token in text for token in tokens):
                if all(token in label for token in tokens):
                    rank = 0
                elif any(token in label for token in tokens):
                    rank = 1
                else:
                    rank = 2
                hits.append((rank, label, uuid))
        hits.sort()
        return [
            {"concept": self.summaries[uuid], "snippet": _snippet(self.concepts[uuid], tokens)}
            for _rank, _label, uuid in hits[:limit]
        ]


def _tokens(query: str) -> list[str]:
    tokens = re.findall(r"\w+", query[:MAX_QUERY_LENGTH].lower())
    unique = list(dict.fromkeys(tokens))
    return unique[:MAX_QUERY_TOKENS]


class _PlainText(html.parser.HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []

    def handle_data(self, data: str) -> None:
        self.parts.append(data)

    def handle_endtag(self, tag: str) -> None:
        self.parts.append(" ")


def plain_text(wiki_html: str) -> str:
    parser = _PlainText()
    parser.feed(wiki_html)
    parser.close()
    return " ".join("".join(parser.parts).split())


def _snippet(concept: dict[str, Any], tokens: list[str]) -> str:
    text = plain_text(str(concept.get("wiki_html") or ""))
    lowered = text.lower()
    positions = [pos for pos in (lowered.find(token) for token in tokens) if pos >= 0]
    if not positions:
        fallback = str(concept.get("description") or "") or text
        return fallback[:200]
    position = min(positions)
    start = max(0, position - 60)
    if start:
        start = text.rfind(" ", 0, start) + 1 or start
    end = min(len(text), position + 140)
    return ("…" if start else "") + text[start:end].strip() + ("…" if end < len(text) else "")


class SnapshotCache:
    """Small LRU of indexes by snapshot id (ids are unique and immutable)."""

    def __init__(self, size: int) -> None:
        self._size = size
        self._lock = threading.Lock()
        self._items: OrderedDict[str, SnapshotIndex] = OrderedDict()

    def get(self, snapshot_id: str) -> SnapshotIndex | None:
        with self._lock:
            index = self._items.get(snapshot_id)
            if index is not None:
                self._items.move_to_end(snapshot_id)
            return index

    def put(self, index: SnapshotIndex) -> None:
        with self._lock:
            self._items[index.snapshot_id] = index
            self._items.move_to_end(index.snapshot_id)
            while len(self._items) > self._size:
                self._items.popitem(last=False)

    def clear(self) -> None:
        with self._lock:
            self._items.clear()


snapshot_cache = SnapshotCache(SNAPSHOT_CACHE_SIZE)
asset_resolver = render.AssetResolver()


class _Unavailable(Exception):
    """The datastore could not answer; reported as 503, never as 404."""


def _resolve_and_load(slug: str | None) -> tuple[SiteResolution, SnapshotIndex | None]:
    if slug is None:
        return SiteResolution(kind="unknown", title=None, snapshot_id=None, kb_id=None, public_slug=None), None
    try:
        for _attempt in range(2):
            resolution = publication_service.resolve_site(slug)
            if resolution.kind != "published":
                return resolution, None
            assert resolution.snapshot_id is not None
            index = snapshot_cache.get(resolution.snapshot_id)
            if index is None:
                try:
                    index = SnapshotIndex(publication_service.load_snapshot(resolution.snapshot_id))
                except LookupError:
                    # Replaced or withdrawn between the two reads: look again.
                    continue
                snapshot_cache.put(index)
            return resolution, index
    except Exception as exc:
        logger.error("Published-site read failed: %s", type(exc).__name__, exc_info=True)
        raise _Unavailable from exc
    raise _Unavailable


async def _site(request: Request) -> tuple[str | None, SiteResolution, SnapshotIndex | None]:
    slug = _usable_slug(request.path_params["slug"])
    resolution, index = await run_in_threadpool(_resolve_and_load, slug)
    return slug, resolution, index


# ── Responses ────────────────────────────────────────────────────────────────


def _html(body: str, status_code: int = 200, *, noindex: bool = False) -> Response:
    headers = _security_headers()
    if noindex:
        headers["X-Robots-Tag"] = "noindex"
    return Response(body, status_code=status_code, media_type="text/html", headers=headers)


def _json(content: object, status_code: int = 200, headers: dict[str, str] | None = None) -> JSONResponse:
    return JSONResponse(content, status_code=status_code, headers={**_security_headers(), **(headers or {})})


def _text(
    body: str, status_code: int = 200, media_type: str = "text/plain", headers: dict[str, str] | None = None
) -> Response:
    return Response(body, status_code=status_code, media_type=media_type, headers={**_security_headers(), **(headers or {})})


def _unavailable(*, api: bool) -> Response:
    headers = {"Retry-After": "5"}
    if api:
        return _json({"error": "UNAVAILABLE"}, 503, headers)
    response = _html(render.render_unavailable(), 503, noindex=True)
    response.headers.update(headers)
    return response


def _config(index: SnapshotIndex, slug: str, focus: str | None) -> dict[str, Any]:
    return {
        "snapshot_id": index.snapshot_id,
        "title": index.manifest["title"],
        "public_slug": slug,
        "base_path": _base_path(slug),
        "focus_concept_uuid": focus,
        "api_base_url": get_settings().backend_public_url.rstrip("/"),
    }


async def _assets() -> render.AssetTags:
    return await run_in_threadpool(asset_resolver.tags, get_settings())


# ── HTML routes ──────────────────────────────────────────────────────────────


async def home(request: Request) -> Response:
    try:
        slug, resolution, index = await _site(request)
    except _Unavailable:
        return _unavailable(api=False)
    if resolution.kind == "unknown":
        return _html(render.render_not_found(), 404, noindex=True)
    if resolution.kind == "under_construction":
        return _html(render.render_under_construction(str(resolution.title)), noindex=True)
    assert index is not None and slug is not None
    groups = index.manifest["grouping"]["groups"]
    body = render.render_home(
        title=index.manifest["title"],
        manifest=index.manifest,
        group_concepts=[(group, index.groups[group["key"]]) for group in groups],
        base_path=_base_path(slug),
        canonical=_public_url(slug),
        config=_config(index, slug, None),
        assets=await _assets(),
    )
    return _html(body)


async def home_trailing_slash(request: Request) -> Response:
    slug = _usable_slug(request.path_params["slug"])
    if slug is None:
        return _html(render.render_not_found(), 404, noindex=True)
    return RedirectResponse(_base_path(slug), status_code=308, headers=_security_headers())


def _parse_uuid(value: str) -> str | None:
    try:
        return str(UUID(value))
    except ValueError:
        return None


async def concept_page(request: Request) -> Response:
    try:
        slug, resolution, index = await _site(request)
    except _Unavailable:
        return _unavailable(api=False)
    if resolution.kind != "published":
        return _html(render.render_not_found(), 404, noindex=True)
    assert index is not None and slug is not None
    uuid = _parse_uuid(request.path_params["uuid"])
    concept = index.concepts.get(uuid) if uuid else None
    if concept is None:
        return _html(render.render_not_found(home_path=_base_path(slug)), 404, noindex=True)
    body = render.render_concept(
        site_title=index.manifest["title"],
        concept=concept,
        relationships=index.neighbours(concept["uuid"]),
        base_path=_base_path(slug),
        canonical=f"{_public_url(slug)}/concepts/{quote(concept['uuid'])}",
        config=_config(index, slug, concept["uuid"]),
        assets=await _assets(),
    )
    return _html(body)


async def sitemap(request: Request) -> Response:
    try:
        slug, resolution, index = await _site(request)
    except _Unavailable:
        return _unavailable(api=False)
    if resolution.kind != "published":
        return _html(render.render_not_found(), 404, noindex=True)
    assert index is not None and slug is not None
    base = _public_url(slug)
    lastmod = xml_escape(str(index.manifest.get("captured_at", "")))
    lastmod_tag = f"<lastmod>{lastmod}</lastmod>" if lastmod else ""
    urls = [base] + [f"{base}/concepts/{quote(summary['uuid'])}" for summary in index.ordered]
    body = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
        + "".join(f"<url><loc>{xml_escape(url)}</loc>{lastmod_tag}</url>" for url in urls)
        + "</urlset>"
    )
    return _text(body, media_type="application/xml")


async def root_robots(_request: Request) -> Response:
    # Under-construction pages stay crawlable so their noindex is seen.
    lines = ["User-agent: *", "Disallow: /*/editor", f"Sitemap: {_frontend_origin()}/sitemap.xml"]
    return _text("\n".join(lines) + "\n")


async def _published_sites() -> list[dict[str, Any]]:
    return await run_in_threadpool(publication_service.list_published_sites)


async def root_sitemap(_request: Request) -> Response:
    try:
        sites = await _published_sites()
    except Exception as exc:  # noqa: BLE001 - reported as 503, never as an empty index
        logger.error("Published-site sitemap index failed: %s", type(exc).__name__, exc_info=True)
        return _text("Temporarily unavailable\n", 503, headers={"Retry-After": "5"})
    entries = "".join(
        f"<sitemap><loc>{xml_escape(_public_url(site['public_slug']))}/sitemap.xml</loc></sitemap>" for site in sites
    )
    body = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + entries + "</sitemapindex>"
    )
    return _text(body, media_type="application/xml")


async def published_sites_directory(_request: Request) -> Response:
    """Anonymous directory of the published sites, for the editor's signed-out landing page."""

    try:
        sites = await _published_sites()
    except Exception as exc:  # noqa: BLE001 - reported as 503, never as an empty directory
        logger.error("Published-site directory failed: %s", type(exc).__name__, exc_info=True)
        return _unavailable(api=True)
    return _json({"sites": sites})


# ── JSON routes ──────────────────────────────────────────────────────────────


def _api(build: Callable[[Request, SnapshotIndex], Response | dict[str, Any]]):
    async def endpoint(request: Request) -> Response:
        try:
            _slug, resolution, index = await _site(request)
        except _Unavailable:
            return _unavailable(api=True)
        if resolution.kind == "unknown":
            return _json({"error": "NOT_FOUND"}, 404)
        if resolution.kind != "published":
            return _json({"error": "UNPUBLISHED"}, 404)
        assert index is not None
        expected = request.headers.get(SNAPSHOT_HEADER)
        if expected is not None and expected != index.snapshot_id:
            return _json({"error": "SNAPSHOT_CHANGED", "snapshot_id": index.snapshot_id}, 409)
        result = await run_in_threadpool(build, request, index)
        return result if isinstance(result, Response) else _json(result)

    return endpoint


def _int_param(request: Request, name: str, default: int) -> int | None:
    raw = request.query_params.get(name)
    if raw is None:
        return default
    try:
        return int(raw)
    except ValueError:
        return None


def _bad_request() -> Response:
    return _json({"error": "BAD_REQUEST"}, 400)


def _overview(_request: Request, index: SnapshotIndex) -> dict[str, Any]:
    manifest = index.manifest
    small = manifest["totals"]["concepts"] <= SMALL_GRAPH_LIMIT
    return {
        "snapshot_id": index.snapshot_id,
        "title": manifest["title"],
        "grouping": manifest["grouping"],
        "totals": manifest["totals"],
        "types": manifest["types"],
        "small": small,
        "concepts": index.ordered if small else None,
        "group_links": index.group_links(),
    }


def _group(request: Request, index: SnapshotIndex) -> Response | dict[str, Any]:
    key = request.path_params["key"]
    concepts = index.groups.get(key)
    if concepts is None:
        return _json({"error": "NOT_FOUND"}, 404)
    offset = _int_param(request, "offset", 0)
    limit = _int_param(request, "limit", DEFAULT_GROUP_LIMIT)
    if offset is None or limit is None or offset < 0 or limit < 1:
        return _bad_request()
    limit = min(limit, MAX_GROUP_LIMIT)
    return {
        "snapshot_id": index.snapshot_id,
        "group": next(g for g in index.manifest["grouping"]["groups"] if g["key"] == key),
        "total": len(concepts),
        "offset": offset,
        "limit": limit,
        "concepts": concepts[offset : offset + limit],
        "outside_links": index.outside_links(key),
    }


def _concept(request: Request, index: SnapshotIndex) -> Response | dict[str, Any]:
    uuid = _parse_uuid(request.path_params["uuid"])
    concept = index.concepts.get(uuid) if uuid else None
    if concept is None:
        return _json({"error": "NOT_FOUND"}, 404)
    return {
        "snapshot_id": index.snapshot_id,
        "concept": {key: value for key, value in concept.items() if key != "search_text"},
        "relationships": index.neighbours(concept["uuid"]),
    }


def _search(request: Request, index: SnapshotIndex) -> Response | dict[str, Any]:
    query = request.query_params.get("q", "")
    limit = _int_param(request, "limit", DEFAULT_SEARCH_LIMIT)
    if limit is None or limit < 1:
        return _bad_request()
    limit = min(limit, MAX_SEARCH_LIMIT)
    return {
        "snapshot_id": index.snapshot_id,
        "query": query[:MAX_QUERY_LENGTH],
        "results": index.search(query, limit),
    }


# ── Unknown paths ────────────────────────────────────────────────────────────


async def unknown_path(request: Request) -> Response:
    rest = request.path_params["rest"]
    if rest == "api" or rest.startswith("api/"):
        return _json({"error": "NOT_FOUND"}, 404)
    return _html(render.render_not_found(), 404, noindex=True)


def _read_only(endpoint: Callable[[Request], Any]) -> Callable[[Request], Any]:
    """Answer any method but GET/HEAD with a 405 that carries the security headers."""

    async def guarded(request: Request) -> Response:
        if request.method not in {"GET", "HEAD"}:
            return _text("Method not allowed\n", 405, headers={"Allow": "GET, HEAD"})
        return await endpoint(request)

    return guarded


_ALL_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]

router = APIRouter()

# Order matters: the fixed ``/published/robots.txt`` and ``/published/sitemap.xml``
# must precede ``/published/{slug}``, and the catch-all comes last.
for _path, _endpoint in (
    ("/published/robots.txt", root_robots),
    ("/published/sitemap.xml", root_sitemap),
    ("/published/{slug}", home),
    ("/published/{slug}/", home_trailing_slash),
    ("/published/{slug}/concepts/{uuid}", concept_page),
    ("/published/{slug}/sitemap.xml", sitemap),
    ("/published/{slug}/api/overview", _api(_overview)),
    ("/published/{slug}/api/groups/{key}", _api(_group)),
    ("/published/{slug}/api/concepts/{uuid}", _api(_concept)),
    ("/published/{slug}/api/search", _api(_search)),
    ("/published/{slug}/{rest:path}", unknown_path),
    ("/published-sites", published_sites_directory),
):
    router.add_route(_path, _read_only(_endpoint), methods=_ALL_METHODS, include_in_schema=False)


# ── Legacy editor-slug redirect helper ───────────────────────────────────────

legacy_router = APIRouter()


@legacy_router.get("/legacy-public/{editor_slug}")
def legacy_public_address(editor_slug: str) -> JSONResponse:
    """The canonical address for an old ``/public/<editor-slug>`` link."""

    headers = {"Cache-Control": "no-store"}
    try:
        public_url = publication_service.public_url_for_editor_slug(editor_slug)
    except Exception as exc:
        logger.error("Legacy public lookup failed: %s", type(exc).__name__, exc_info=True)
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Temporarily unavailable.",
            headers=headers,
        ) from exc
    if public_url is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Not found.", headers=headers)
    return JSONResponse({"public_url": public_url}, headers=headers)
