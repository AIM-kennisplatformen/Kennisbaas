"""Point-in-time snapshot format of a published site.

Pure functions only: a captured graph plus schema and subset information go in,
a self-contained, sanitized snapshot comes out. Nothing here touches TypeDB or
the network. The format is described in ``plans/published-site-contracts.md``
("Snapshot format").

Wiki text is authored data, never trusted HTML: raw HTML is disabled, only
``http``/``https``/``mailto`` links and the site's own ``/<public-slug>/concepts/<id>`` links survive
and images are reduced to their alt text.
"""

from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime, timezone
from functools import lru_cache, partial
from typing import Any

from markdown_it import MarkdownIt
from markdown_it.rules_core import StateCore
from markdown_it.rules_inline import StateInline
from markdown_it.token import Token

from app.models.schemas import field_label

SNAPSHOT_FORMAT = 1
DIGEST_VERSION = 1
MAX_RECORDS = 10_000
MAX_PAYLOAD_BYTES = 64 * 1024 * 1024

FALLBACK_LABEL = "Untitled concept"
NO_SUBSET_KEY = "no-subset"
NO_SUBSET_LABEL = "No subset"

_DEFAULT_DISPLAY = {"icon": "🛸", "color": "#607D8B", "bg_color": "#ECEFF1"}
_ARROW_BASE_FIELDS = frozenset({"label_forward", "label_backward", "description", "flipped_direction"})


class SnapshotIntegrityError(ValueError):
    """The captured graph is not self-consistent (e.g. a dangling relationship)."""


class SnapshotTooLargeError(ValueError):
    """The graph exceeds the record count or payload size a snapshot may hold."""


@dataclass(frozen=True)
class BuiltSnapshot:
    manifest: dict[str, Any]
    concepts: list[dict[str, Any]]
    relationships: list[dict[str, Any]]
    content_digest: str


def canonical_json(value: Any) -> str:
    """Sorted-key, compact JSON: the one serialization used for digests and storage."""

    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False)


# ── Markdown ────────────────────────────────────────────────

_WIKI_LINK = re.compile(r"\[\[([^\]]+)\]\]")
_SAFE_IDENTITY = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]*$")
_EXTERNAL_LINK = re.compile(r"^(?:https?://[^/?#\s]+|mailto:\S)", re.IGNORECASE)
_URL_CONTROL = re.compile(r"[\x00-\x20\x7f-\x9f]")
_EXTERNAL_REL = "noopener noreferrer nofollow ugc"


def _internal_prefix(public_slug: str) -> str:
    return f"/{public_slug}/concepts/"


def _validate_link(public_slug: str, url: str) -> bool:
    # Browsers drop tabs and newlines inside a scheme, so judge the URL without them.
    compact = _URL_CONTROL.sub("", url)
    prefix = _internal_prefix(public_slug)
    if compact.startswith(prefix) and _SAFE_IDENTITY.match(compact[len(prefix) :]):
        return True
    return bool(_EXTERNAL_LINK.match(compact))


def _split_wiki_link(content: str) -> tuple[str, str | None]:
    """``(target, display text or None)``; the last ``|`` splits, as in the editor."""

    cut = content.rfind("|")
    if cut == -1:
        return content.strip(), None
    before, after = content[:cut].strip(), content[cut + 1 :].strip()
    if before and after:
        return after, before
    return (before or after), None


def _wiki_link_rule(state: StateInline, silent: bool) -> bool:
    if state.src[state.pos : state.pos + 2] != "[[":
        return False
    match = _WIKI_LINK.match(state.src, state.pos)
    if match is None or match.end() > state.posMax:
        return False
    if not silent:
        target, display = _split_wiki_link(match.group(1))
        text = display or target
        resolve = state.env.get("resolve_wiki_link")
        identity = resolve(target) if resolve and target else None
        if identity is not None and not (isinstance(identity, str) and _SAFE_IDENTITY.match(identity)):
            identity = None
        if identity is not None:
            opener = state.push("link_open", "a", 1)
            opener.attrs = {"href": f"{_internal_prefix(state.env['public_slug'])}{identity}"}
            opener.markup = "wikilink"
        token = state.push("text", "", 0)
        token.content = text
        if identity is not None:
            state.push("link_close", "a", -1)
    state.pos = match.end()
    return True


def _cleanup_rule(public_slug: str) -> Callable[[StateCore], None]:
    """Images become their alt text; external links get a non-endorsing ``rel``."""

    prefix = _internal_prefix(public_slug)

    def cleanup(state: StateCore) -> None:
        for block in state.tokens:
            if not block.children:
                continue
            children: list[Token] = []
            for token in block.children:
                if token.type == "image":
                    replacement = Token("text", "", 0)
                    replacement.content = token.content
                    children.append(replacement)
                    continue
                if token.type == "link_open" and not str(token.attrGet("href") or "").startswith(prefix):
                    token.attrSet("rel", _EXTERNAL_REL)
                children.append(token)
            block.children = children

    return cleanup


@lru_cache(maxsize=256)
def _parser(public_slug: str) -> MarkdownIt:
    """The renderer for one site: only that site's own ``/<slug>/concepts/<id>`` links are internal."""

    parser = MarkdownIt("commonmark", {"html": False, "linkify": False, "typographer": False})
    parser.enable(["table", "strikethrough"])
    parser.validateLink = partial(_validate_link, public_slug)
    parser.inline.ruler.before("link", "wiki_link", _wiki_link_rule)
    parser.core.ruler.push("published_cleanup", _cleanup_rule(public_slug))
    return parser


def _clean_wiki(markdown: Any) -> str:
    """Wiki text without the zero-width placeholders the templates use for blank lines."""

    if not isinstance(markdown, str):
        return ""
    return markdown.replace("\r\n", "\n").replace("\r", "\n").replace("\u200b", "").strip()


def _plain_text(tokens: list[Token]) -> str:
    pieces: list[str] = []
    for token in tokens:
        if token.type == "inline":
            inline: list[str] = []
            for child in token.children or ():
                if child.type in {"text", "code_inline"}:
                    inline.append(child.content)
                elif child.type in {"softbreak", "hardbreak"}:
                    inline.append(" ")
            pieces.append("".join(inline))
        elif token.type in {"fence", "code_block"}:
            pieces.append(token.content)
    return " ".join(" ".join(pieces).split())


def _render(markdown: str, resolve_wiki_link: Callable[[str], str | None], *, public_slug: str) -> tuple[str, str]:
    """``(sanitized html, plain text)`` for already-cleaned wiki text."""

    parser = _parser(public_slug)
    env: dict[str, Any] = {"resolve_wiki_link": resolve_wiki_link, "public_slug": public_slug}
    tokens = parser.parse(markdown, env)
    return parser.renderer.render(tokens, parser.options, env), _plain_text(tokens)


def render_markdown(markdown: str, resolve_wiki_link: Callable[[str], str | None], *, public_slug: str) -> str:
    """Sanitized HTML for wiki markdown.

    ``resolve_wiki_link`` receives the link target and returns the target
    concept's identity, or ``None``; unresolved links render as escaped text.
    Resolved links point at ``/<public_slug>/concepts/<identity>``.
    """

    return _render(_clean_wiki(markdown), resolve_wiki_link, public_slug=public_slug)[0]


# ── Records ─────────────────────────────────────────────────


def _slug(text: str) -> str:
    ascii_text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii").lower()
    return re.sub(r"[^a-z0-9]+", "-", ascii_text).strip("-")


def _group_key(label: str, taken: set[str]) -> str:
    base = "g-" + (_slug(label) or hashlib.sha1(label.encode("utf-8")).hexdigest()[:8])
    key, counter = base, 1
    while key in taken or key == NO_SUBSET_KEY:
        counter += 1
        key = f"{base}-{counter}"
    taken.add(key)
    return key


def _scalar(value: Any) -> Any:
    if isinstance(value, datetime):
        return _iso(value)
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, (bool, int, float, str)):
        return value
    return str(value)


def _present(value: Any) -> bool:
    return value is not None and not (isinstance(value, str) and not value.strip())


def _fields(descriptors: list[dict[str, Any]], source: dict[str, Any], skip: frozenset[str] = frozenset()) -> list[dict[str, Any]]:
    fields = []
    for descriptor in descriptors:
        name = descriptor["name"]
        if name in skip:
            continue
        raw = source.get(name)
        if descriptor.get("multi_valued") or isinstance(raw, (list, tuple, set)):
            values = [_scalar(item) for item in (raw if isinstance(raw, (list, tuple, set)) else [raw]) if _present(item)]
            if not values:
                continue
            value: Any = values
        elif _present(raw):
            value = _scalar(raw)
        else:
            continue
        fields.append({"name": name, "label": descriptor.get("label") or field_label(name), "value": value})
    return fields


def _text(value: Any) -> str:
    return value if isinstance(value, str) else ""


def _iso(moment: datetime | str) -> str:
    if isinstance(moment, str):
        return moment
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return moment.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _subset_values(raw: Any) -> list[str]:
    items = raw if isinstance(raw, (list, tuple, set)) else [raw]
    return [item.strip() for item in items if isinstance(item, str) and item.strip()]


def _require(record: dict[str, Any], key: str, kind: str) -> str:
    value = record.get(key)
    if not isinstance(value, str) or not value:
        raise SnapshotIntegrityError(f"{kind} without {key}")
    return value


@dataclass
class _Prepared:
    """Everything derived without rendering: enough to digest, not yet to publish."""

    title: str
    schema_name: str
    grouping: dict[str, Any]
    types: dict[str, dict[str, str]]
    concepts: list[dict[str, Any]]  # contract payloads minus the rendered parts
    wiki: dict[str, str]  # uuid -> cleaned wiki markdown
    relationships: list[dict[str, Any]]


def _prepare(
    *,
    title: str,
    schema_payload: dict[str, Any],
    subset_catalog: list[str] | tuple[str, ...],
    graph: dict[str, Any],
) -> _Prepared:
    raw_concepts = list(graph.get("concepts") or ())
    raw_arrows = list(graph.get("arrows") or ())
    if len(raw_concepts) + len(raw_arrows) > MAX_RECORDS:
        raise SnapshotTooLargeError(f"more than {MAX_RECORDS} records")

    concept_types = {t["type_name"]: t for t in schema_payload.get("concept_types", ())}
    arrow_types = {t["type_name"]: t for t in schema_payload.get("arrow_types", ())}
    subset_field = schema_payload.get("graph_subset_field") or None

    concepts: list[dict[str, Any]] = []
    wiki: dict[str, str] = {}
    seen: set[str] = set()
    for raw in raw_concepts:
        uuid = _require(raw, "concept_uuid", "concept")
        if uuid in seen:
            raise SnapshotIntegrityError(f"duplicate concept {uuid}")
        seen.add(uuid)
        type_name = _require(raw, "type_name", "concept")
        schema_type = concept_types.get(type_name)
        label = _text(raw.get("label")).strip()
        concepts.append(
            {
                "uuid": uuid,
                "type_name": type_name,
                "type_label": type_name.replace("_", " ").title() if schema_type is None else _type_label(type_name),
                "label": label or FALLBACK_LABEL,
                "label_is_fallback": not label,
                "description": _text(raw.get("description")).strip(),
                "groups": [],
                "fields": _fields(schema_type["attributes"], raw) if schema_type else [],
                "has_article": False,
                "_subsets": _subset_values(raw.get(subset_field)) if subset_field else [],
            }
        )
        wiki[uuid] = _clean_wiki(raw.get("wiki_content"))
        concepts[-1]["has_article"] = bool(wiki[uuid])
    concepts.sort(key=lambda c: (c["label"].casefold(), c["uuid"]))

    # Grouping: by subset when the schema defines a subset field, else by type.
    groups: list[dict[str, Any]] = []
    taken: set[str] = set()
    if subset_field:
        catalog: dict[str, tuple[str, str]] = {}
        for value in subset_catalog:
            value = value.strip() if isinstance(value, str) else ""
            if value and value.casefold() not in catalog:
                catalog[value.casefold()] = (_group_key(value, taken), value)
        counts: dict[str, int] = {}
        for concept in concepts:
            matched = {catalog[v.casefold()][0] for v in concept["_subsets"] if v.casefold() in catalog}
            concept["groups"] = [key for key, _ in catalog.values() if key in matched] or [NO_SUBSET_KEY]
            for key in concept["groups"]:
                counts[key] = counts.get(key, 0) + 1
        groups = [{"key": key, "label": label, "count": counts.get(key, 0)} for key, label in catalog.values()]
        if NO_SUBSET_KEY in counts:
            groups.append({"key": NO_SUBSET_KEY, "label": NO_SUBSET_LABEL, "count": counts[NO_SUBSET_KEY]})
        grouping = {"mode": "subset", "field_name": subset_field, "groups": groups}
    else:
        present = {c["type_name"] for c in concepts}
        ordered = [name for name in concept_types if name in present] + sorted(present - set(concept_types))
        keys = {name: _group_key(_type_label(name) if name in concept_types else name, taken) for name in ordered}
        for concept in concepts:
            concept["groups"] = [keys[concept["type_name"]]]
        counts_by_type = {name: sum(1 for c in concepts if c["type_name"] == name) for name in ordered}
        groups = [{"key": keys[n], "label": _type_label(n), "count": counts_by_type[n]} for n in ordered]
        grouping = {"mode": "type", "field_name": None, "groups": groups}
    for concept in concepts:
        del concept["_subsets"]

    types = {}
    for name in sorted({c["type_name"] for c in concepts}):
        schema_type = concept_types.get(name)
        display = {**_DEFAULT_DISPLAY, **(schema_type.get("display") or {})} if schema_type else _DEFAULT_DISPLAY
        types[name] = {"label": _type_label(name), **{k: display[k] for k in ("color", "bg_color", "icon")}}
    for concept in concepts:
        concept["type_label"] = types[concept["type_name"]]["label"]

    by_uuid = {c["uuid"]: c for c in concepts}
    relationships: list[dict[str, Any]] = []
    arrow_seen: set[str] = set()
    for raw in raw_arrows:
        uuid = _require(raw, "arrow_uuid", "relationship")
        if uuid in arrow_seen:
            raise SnapshotIntegrityError(f"duplicate relationship {uuid}")
        arrow_seen.add(uuid)
        source = _require(raw, "source_concept_uuid", "relationship")
        target = _require(raw, "target_concept_uuid", "relationship")
        if source not in by_uuid or target not in by_uuid:
            raise SnapshotIntegrityError(f"relationship {uuid} has an endpoint outside the snapshot")
        type_name = _require(raw, "type_name", "relationship")
        schema_type = arrow_types.get(type_name)
        relationships.append(
            {
                "uuid": uuid,
                "type_name": type_name,
                "source_uuid": source,
                "target_uuid": target,
                "label_forward": _text(raw.get("label_forward")),
                "label_backward": _text(raw.get("label_backward")),
                "flipped_direction": bool(raw.get("flipped_direction")),
                "description": _text(raw.get("description")).strip(),
                "fields": _fields(schema_type["attributes"], raw, _ARROW_BASE_FIELDS) if schema_type else [],
            }
        )
    relationships.sort(
        key=lambda r: (
            by_uuid[r["source_uuid"]]["label"].casefold(),
            by_uuid[r["target_uuid"]]["label"].casefold(),
            r["type_name"],
            r["uuid"],
        )
    )

    return _Prepared(
        title=title.strip(),
        schema_name=_text(schema_payload.get("schema_name")),
        grouping=grouping,
        types=types,
        concepts=concepts,
        wiki=wiki,
        relationships=relationships,
    )


def _type_label(type_name: str) -> str:
    return type_name.replace("_", " ").title()


def _digest(prepared: _Prepared) -> str:
    """Digest of the content readers can see; positions, timestamps and ids of the snapshot are not in it."""

    content = {
        "digest_version": DIGEST_VERSION,
        "title": prepared.title,
        "schema_name": prepared.schema_name,
        "grouping": prepared.grouping,
        "concepts": [{**c, "wiki": prepared.wiki[c["uuid"]]} for c in prepared.concepts],
        "relationships": prepared.relationships,
    }
    return "sha256:" + hashlib.sha256(canonical_json(content).encode("utf-8")).hexdigest()


def live_content_digest(
    *,
    title: str,
    schema_payload: dict[str, Any],
    subset_catalog: list[str] | tuple[str, ...],
    graph: dict[str, Any],
) -> str:
    """Digest of live content, equal to a snapshot's ``content_digest`` when nothing readable changed."""

    return _digest(_prepare(title=title, schema_payload=schema_payload, subset_catalog=subset_catalog, graph=graph))


def build_snapshot(
    *,
    snapshot_id: str,
    kb_id: str,
    public_slug: str,
    title: str,
    schema_payload: dict[str, Any],
    subset_catalog: list[str] | tuple[str, ...],
    graph: dict[str, Any],
    checkpoint: dict[str, Any],
    captured_at: datetime | str,
) -> BuiltSnapshot:
    prepared = _prepare(title=title, schema_payload=schema_payload, subset_catalog=subset_catalog, graph=graph)
    digest = _digest(prepared)

    # Wiki links resolve by label; on a repeated label the first concept in order wins.
    targets: dict[str, str] = {}
    for concept in prepared.concepts:
        if not concept["label_is_fallback"]:
            targets.setdefault(concept["label"].casefold(), concept["uuid"])

    def resolve(target: str) -> str | None:
        return targets.get(target.strip().casefold())

    manifest: dict[str, Any] = {
        "format": SNAPSHOT_FORMAT,
        "snapshot_id": snapshot_id,
        "kb_id": kb_id,
        "public_slug": public_slug,
        "title": prepared.title,
        "schema_name": prepared.schema_name,
        "captured_at": _iso(captured_at),
        "checkpoint": dict(checkpoint),
        "grouping": prepared.grouping,
        "totals": {"concepts": len(prepared.concepts), "relationships": len(prepared.relationships)},
        "types": prepared.types,
        "content_digest": digest,
    }

    size = len(canonical_json(manifest).encode("utf-8"))
    concepts: list[dict[str, Any]] = []
    for concept in prepared.concepts:
        wiki_html, wiki_text = (
            _render(prepared.wiki[concept["uuid"]], resolve, public_slug=public_slug)
            if prepared.wiki[concept["uuid"]]
            else ("", "")
        )
        field_text = [
            str(item).lower() if not isinstance(item, bool) else str(item).lower()
            for field in concept["fields"]
            for item in (field["value"] if isinstance(field["value"], list) else [field["value"]])
        ]
        search_text = " ".join(
            " ".join(part.split())
            for part in (concept["label"], concept["description"], *field_text, wiki_text)
            if part
        ).lower()
        record = {**concept, "wiki_html": wiki_html, "search_text": search_text}
        size += len(canonical_json(record).encode("utf-8"))
        if size > MAX_PAYLOAD_BYTES:
            raise SnapshotTooLargeError("snapshot payload exceeds the size limit")
        concepts.append(record)
    for relationship in prepared.relationships:
        size += len(canonical_json(relationship).encode("utf-8"))
        if size > MAX_PAYLOAD_BYTES:
            raise SnapshotTooLargeError("snapshot payload exceeds the size limit")

    return BuiltSnapshot(manifest=manifest, concepts=concepts, relationships=prepared.relationships, content_digest=digest)
