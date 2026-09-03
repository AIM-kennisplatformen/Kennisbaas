"""Graph shaping for the public site (#109).

The public routes serve a knowledgebase to visitors who have no account, no
team, and therefore no membership to project the graph by. The visitor picks
domains on the way in instead, and this module turns that pick into the payload.

The projection runs here rather than in the browser on purpose: a visitor must
not be able to read a domain they did not pick by looking at the response.
"""

from __future__ import annotations

from typing import Any


# The placeholder type the app gives a concept that has not been typed yet.
UNIDENTIFIED_TYPE = "unidentified_flying_concept"
# The marker the app writes into a label it has not been given yet.
LABEL_PLACEHOLDER = "????"


def is_draft_concept(concept: dict[str, Any]) -> bool:
    """Whether this concept is still being made and must stay off the public site.

    #109 lists unfinished nodes among the things a visitor may not see:
    publishing a knowledgebase is a decision about the knowledgebase, not a
    decision to expose every half-made concept inside it.

    Only the domain-independent checks the app's own validateNode applies are
    used here — no type, the placeholder type, a missing or placeholder label,
    or a concept that was never placed on the canvas. The schema-driven checks
    are deliberately left out, and so is has_wiki: a concept with no article
    yet is not a draft, it is a perfectly good node to click through.
    """

    if concept.get("is_unplaced") is True:
        return True

    type_name = concept.get("type_name")
    if not type_name or type_name == UNIDENTIFIED_TYPE:
        return True

    label = concept.get("label")
    if not label or LABEL_PLACEHOLDER in str(label):
        return True

    return False


def _domain_values(concept: dict[str, Any], field_name: str) -> list[str]:
    raw = concept.get(field_name)
    if isinstance(raw, list):
        return [str(value) for value in raw]
    if raw in (None, ""):
        return []
    return [str(raw)]


def project_graph_to_domains(
    graph: dict[str, list[dict[str, Any]]],
    field_name: str | None,
    chosen_domains: list[str],
) -> dict[str, list[dict[str, Any]]]:
    """Cut a graph down to the domains a visitor picked.

    A knowledgebase without a domain field has no axis to project by and is
    served whole. Otherwise a concept survives when it carries at least one of
    the chosen domains.

    Note the deliberate difference from the team-scoped projection in the app,
    which keeps concepts that carry *no* domain so their author can finish them:
    on the public site that would publish drafts nobody chose to publish, so an
    unfiled concept is left out instead.

    Concepts still being made are dropped first, whatever the pick — see
    {@link is_draft_concept}. That rule holds even when there is no domain axis,
    or a knowledgebase without domains would publish its drafts.

    Arrows follow their endpoints: an arrow with an end outside the projection
    would render as an edge into nothing.
    """

    concepts = [
        dict(concept)
        for concept in graph.get("concepts", [])
        if not is_draft_concept(concept)
    ]
    arrows = [dict(arrow) for arrow in graph.get("arrows", [])]

    if field_name:
        allowed = {str(value) for value in chosen_domains}
        concepts = [
            concept
            for concept in concepts
            if any(value in allowed for value in _domain_values(concept, field_name))
        ]

    kept_uuids = {str(concept.get("concept_uuid")) for concept in concepts}
    arrows = [
        arrow
        for arrow in arrows
        if str(arrow.get("source_concept_uuid")) in kept_uuids
        and str(arrow.get("target_concept_uuid")) in kept_uuids
    ]
    return {"concepts": concepts, "arrows": arrows}


def visible_concept_uuids(
    graph: dict[str, list[dict[str, Any]]],
    field_name: str | None,
    chosen_domains: list[str],
) -> set[str]:
    """The concepts a visitor with this pick may address by uuid.

    The wiki route uses this so a concept that was projected out of the graph
    cannot be read through its own endpoint instead.
    """

    projected = project_graph_to_domains(graph, field_name, chosen_domains)
    return {str(concept.get("concept_uuid")) for concept in projected["concepts"]}
