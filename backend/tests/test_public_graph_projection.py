"""Domain projection for the public site (#109).

The visitor picks domains on the way in and the server sends only those. This is
the pure half of that rule, kept separate from the routes so the boundary cases
can be stated without standing up an app.
"""

from __future__ import annotations

from app.services.public_graph import project_graph_to_domains


GRAPH = {
    "concepts": [
        {"concept_uuid": "c-jazz", "label": "Jazz", "domain": "music"},
        {"concept_uuid": "c-food", "label": "Stew", "domain": "culinary"},
        {"concept_uuid": "c-both", "label": "Dinner jazz", "domain": ["music", "culinary"]},
        {"concept_uuid": "c-none", "label": "Unfiled"},
    ],
    "arrows": [
        {"arrow_uuid": "a-in", "source_concept_uuid": "c-jazz", "target_concept_uuid": "c-both"},
        {"arrow_uuid": "a-out", "source_concept_uuid": "c-jazz", "target_concept_uuid": "c-food"},
    ],
}


def _uuids(graph):
    return sorted(concept["concept_uuid"] for concept in graph["concepts"])


def test_picking_a_domain_keeps_only_its_concepts_and_the_arrows_between_them():
    projected = project_graph_to_domains(GRAPH, "domain", ["music"])

    assert _uuids(projected) == ["c-both", "c-jazz"]
    # An arrow whose other end was projected away would render as a dangling
    # edge, so it goes with it.
    assert [arrow["arrow_uuid"] for arrow in projected["arrows"]] == ["a-in"]


def test_a_concept_in_several_domains_survives_if_any_of_them_was_picked():
    assert "c-both" in _uuids(project_graph_to_domains(GRAPH, "domain", ["culinary"]))


def test_an_unfiled_concept_is_not_published_by_omission():
    # In the team-scoped app an unfiled concept stays visible so its author can
    # finish it. On the public site that would publish drafts nobody chose to
    # publish, so here the rule inverts: no domain means not shown.
    for chosen in (["music"], ["culinary"], ["music", "culinary"]):
        assert "c-none" not in _uuids(project_graph_to_domains(GRAPH, "domain", chosen))


def test_picking_nothing_yields_nothing_rather_than_everything():
    projected = project_graph_to_domains(GRAPH, "domain", [])

    assert projected == {"concepts": [], "arrows": []}


def test_a_knowledgebase_without_a_domain_field_is_served_whole():
    # Nothing to project by: the knowledgebase has no domain axis at all.
    projected = project_graph_to_domains(GRAPH, None, [])

    assert _uuids(projected) == ["c-both", "c-food", "c-jazz", "c-none"]
    assert len(projected["arrows"]) == 2


def test_an_unknown_domain_matches_nothing_instead_of_falling_through():
    assert project_graph_to_domains(GRAPH, "domain", ["nonexistent"])["concepts"] == []


def test_projection_does_not_mutate_the_graph_it_was_given():
    before = [dict(concept) for concept in GRAPH["concepts"]]

    project_graph_to_domains(GRAPH, "domain", ["music"])

    assert GRAPH["concepts"] == before
