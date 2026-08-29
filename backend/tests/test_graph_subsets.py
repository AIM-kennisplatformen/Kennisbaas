from __future__ import annotations

from app.models.demand_domain import DomainName, Problem
from app.models.registry import introspect_concept_type
from app.services.graph_service import GraphService, _get_attribute_info


def test_demand_domain_is_a_multi_valued_optional_attribute() -> None:
    schema = introspect_concept_type(Problem)
    domain = next(attribute for attribute in schema["attributes"] if attribute["name"] == "domain")

    assert domain == {
        "name": "domain",
        "value_type": "string",
        "required": False,
        "multi_valued": True,
    }
    assert schema["form_attributes"] == []
    assert schema["needed_attributes"] == ["domain"]
    assert "owns DomainName @card(0..)" in Problem.to_schema_definition()


def test_graph_service_wraps_each_subset_value() -> None:
    attribute_info = _get_attribute_info(Problem, "domain")
    assert attribute_info == (DomainName, True)

    service = GraphService(db=None, schema_name="demand")
    wrapped = service._wrap_attribute_values(
        Problem,
        {"domain": ["DataOps", "Responsible Data"]},
    )

    assert [item.value for item in wrapped["domain"]] == ["DataOps", "Responsible Data"]