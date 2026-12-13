"""Graph topology checks shared by every importer.

Separate from decoding on purpose: a schema-only import never needs the graph,
so a shape-valid but inconsistent graph must not fail it. Call these only for
an import that will use the graph.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from typing import Any

from .errors import Issue, TransferError
from .limits import MAX_ISSUES

# (code, path parts, message) -> issue
IssueFactory = Callable[[str, Sequence[str | int], str], Issue]


def graph_topology_issues(
    graph: Mapping[str, Any], make: IssueFactory, base: Sequence[str | int] = ("graph",)
) -> tuple[list[Issue], bool]:
    """Check a shape-valid ``graph`` section.

    Reports duplicate concept and arrow IDs, endpoints that are not concepts in
    the file, self-arrows, and more than one arrow per unordered concept pair.
    Returns at most :data:`MAX_ISSUES` issues and whether more were found.
    """

    issues: list[Issue] = []
    full = False

    def add(code: str, parts: Sequence[str | int], message: str) -> None:
        nonlocal full
        if len(issues) >= MAX_ISSUES:
            full = True
        else:
            issues.append(make(code, [*base, *parts], message))

    concept_index: dict[str, int] = {}
    for index, concept in enumerate(graph.get("concepts", ())):
        concept_id = concept["id"]
        if concept_id in concept_index:
            add(
                "duplicate_id",
                ("concepts", index, "id"),
                f"Concept id '{concept_id}' is already used by concepts[{concept_index[concept_id]}].",
            )
        else:
            concept_index[concept_id] = index

    arrow_index: dict[str, int] = {}
    pair_index: dict[frozenset[str], int] = {}
    for index, arrow in enumerate(graph.get("arrows", ())):
        arrow_id = arrow["id"]
        if arrow_id in arrow_index:
            add(
                "duplicate_id",
                ("arrows", index, "id"),
                f"Arrow id '{arrow_id}' is already used by arrows[{arrow_index[arrow_id]}].",
            )
        else:
            arrow_index[arrow_id] = index
        source, target = arrow["source"], arrow["target"]
        for end, concept_id in (("source", source), ("target", target)):
            if concept_id not in concept_index:
                add(
                    "missing_endpoint",
                    ("arrows", index, end),
                    f"Arrow {end} '{concept_id}' is not a concept in this file.",
                )
        if source == target:
            add("self_arrow", ("arrows", index), "An arrow cannot connect a concept to itself.")
            continue
        pair = frozenset((source, target))
        if pair in pair_index:
            add(
                "duplicate_arrow",
                ("arrows", index),
                f"arrows[{pair_index[pair]}] already connects these two concepts.",
            )
        else:
            pair_index[pair] = index
    return issues, full


def topology_issues(document: Any) -> tuple[list[Issue], bool]:
    """Topology issues of a decoded ``Document``, located in the uploaded file."""

    graph = document.value.get("graph")
    if graph is None:
        return [], False
    return graph_topology_issues(graph, document.locations.issue)


def check_topology(document: Any) -> None:
    """Raise ``TransferError`` (422) when the document's graph is inconsistent."""

    issues, truncated = topology_issues(document)
    if issues:
        raise TransferError(issues, truncated=truncated)
