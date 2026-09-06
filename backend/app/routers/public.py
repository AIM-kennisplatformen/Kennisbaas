"""Public site: read-only routes for visitors without an account (#109).

Everything here is reachable without a token, which is exactly why the surface
is kept this narrow:

* only knowledgebases an admin published are addressable at all;
* an unpublished knowledgebase answers 404, the same as one that never existed,
  so the route cannot be used to discover which knowledgebases exist;
* the visitor's domain pick is applied here, not in the browser, so a domain
  they did not pick is absent from the response rather than hidden in it;
* nothing writes, and no route opens a collaboration session.

The account-authorized routes in ``graph_v2`` are untouched and stay behind
``get_current_user``.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from fastapi import APIRouter, HTTPException, Query, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel
from type_bridge import Database

from app.services.graph_service import GraphService
from app.services.graph_subset import graph_subset_service
from app.services.knowledgebase import KnowledgebaseRecord, knowledgebase_service
from app.services.public_graph import project_graph_to_domains, visible_concept_uuids
from app.services.typedb import typedb_service


router = APIRouter()


class PublicKnowledgebaseResponse(BaseModel):
    slug: str
    name: str
    schema_name: str


class PublicDomainsResponse(BaseModel):
    # The chooser is the first thing a visitor sees, so the way in carries the
    # knowledgebase's name: showing them a slug would be showing them plumbing.
    name: str
    field_name: str | None
    values: list[str]

async def _run_public_read(function: Callable[..., Any], *args: object) -> Any:
    try:
        return await run_in_threadpool(function, *args)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Public graph data is temporarily unavailable.",
        ) from exc


def _validated_domains(
    field_name: str | None,
    catalog_values: list[str],
    requested: list[str],
) -> list[str]:
    allowed = set(catalog_values)
    if any(value not in allowed for value in requested):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unknown public domain selection.",
        )
    if field_name is None:
        return []
    return requested


def _published_or_404(kb_slug: str) -> KnowledgebaseRecord:
    """Resolve a published knowledgebase, or answer as if it did not exist.

    404 rather than 403 on purpose: a visitor may not learn that a
    knowledgebase exists but is private.
    """

    kb = knowledgebase_service.get_published_kb_by_slug(kb_slug)
    if kb is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Knowledgebase '{kb_slug}' was not found.",
        )
    return kb


def _open_published_db(kb: KnowledgebaseRecord):
    """Open a published knowledgebase's graph database for reading only.

    Unlike the account-authorized boundary, this deliberately does NOT create
    the database or register a schema when it is missing. These routes are
    reachable without any credential, and an anonymous GET must never bring a
    database into existence or write a schema. A published knowledgebase whose
    database is missing is simply not readable, and answers 404 like anything
    else the public site cannot serve.
    """

    db_name = typedb_service.config.database_name(kb.slug)
    if not typedb_service.database_exists(db_name):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Knowledgebase '{kb.slug}' was not found.",
        )
    address = f"{typedb_service.config.host}:{typedb_service.config.port}"
    return Database(address=address, database=db_name)


def _read_graph(kb: KnowledgebaseRecord) -> dict[str, list[dict[str, Any]]]:
    with _open_published_db(kb) as db:
        return GraphService(db, kb.schema_name).get_full_graph()


def _domain_field(kb: KnowledgebaseRecord) -> tuple[str | None, list[str]]:
    """The domain axis a visitor picks from, if this knowledgebase has one."""

    try:
        context = graph_subset_service.read_values(kb.kb_id)
    except LookupError:
        return None, []
    payload = context.to_public_dict()
    field_name = payload.get("field_name")
    values = [str(item["value"]) for item in payload.get("values", [])]
    return (str(field_name) if field_name else None), values


@router.get("/public/knowledgebases", response_model=list[PublicKnowledgebaseResponse])
async def list_public_knowledgebases() -> list[PublicKnowledgebaseResponse]:
    """Every knowledgebase a visitor may open. Unpublished ones are not listed."""

    records = await _run_public_read(knowledgebase_service.list_published_kbs)
    return [
        PublicKnowledgebaseResponse(
            slug=record.slug, name=record.name, schema_name=record.schema_name
        )
        for record in records
    ]


@router.get("/public/knowledgebases/{kb_slug}/domains", response_model=PublicDomainsResponse)
async def get_public_domains(kb_slug: str) -> PublicDomainsResponse:
    """The domains a visitor chooses between on the way in."""

    kb = await _run_public_read(_published_or_404, kb_slug)
    field_name, values = await _run_public_read(_domain_field, kb)
    return PublicDomainsResponse(name=kb.name, field_name=field_name, values=values)


@router.get("/public/knowledgebases/{kb_slug}/graph")
async def get_public_graph(
    kb_slug: str,
    domain: list[str] = Query(default_factory=list),
) -> dict[str, list[dict[str, Any]]]:
    """The visitor's projection of a published graph.

    Picking no domain in a knowledgebase that has a domain axis yields an empty
    graph rather than the whole thing: the visitor has to choose.
    """

    kb = await _run_public_read(_published_or_404, kb_slug)
    field_name, values = await _run_public_read(_domain_field, kb)
    selected_domains = _validated_domains(field_name, values, domain)
    graph = await _run_public_read(_read_graph, kb)
    return project_graph_to_domains(graph, field_name, selected_domains)


@router.get("/public/knowledgebases/{kb_slug}/concepts/{concept_uuid}/wiki")
async def get_public_wiki(
    kb_slug: str,
    concept_uuid: str,
    domain: list[str] = Query(default_factory=list),
) -> dict[str, str]:
    """A wiki page, read-only, for a concept the visitor's pick can reach.

    Gated by the same projection as the graph so this route cannot be used to
    read a concept that was projected out of it.
    """

    kb = await _run_public_read(_published_or_404, kb_slug)
    field_name, values = await _run_public_read(_domain_field, kb)
    selected_domains = _validated_domains(field_name, values, domain)
    graph = await _run_public_read(_read_graph, kb)

    if concept_uuid not in visible_concept_uuids(graph, field_name, selected_domains):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Concept '{concept_uuid}' was not found",
        )

    def _wiki() -> str | None:
        with _open_published_db(kb) as db:
            return GraphService(db, kb.schema_name).get_wiki_content(concept_uuid)

    wiki_content = await _run_public_read(_wiki)
    if wiki_content is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Concept '{concept_uuid}' was not found",
        )
    return {"wiki_content": wiki_content}
