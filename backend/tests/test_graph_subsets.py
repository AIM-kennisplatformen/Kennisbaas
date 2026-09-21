from __future__ import annotations

from app.models.demand_domain import Code, DemandArrow, DomainName, Problem
from app.models.registry import introspect_concept_type
from app.routers.schema import _build_schema_payload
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
    assert schema["form_attributes"] == ["code"]
    assert schema["needed_attributes"] == ["code", "domain"]
    assert "owns DomainName @card(0..)" in Problem.to_schema_definition()


def test_demand_codes_are_needed_schema_attributes() -> None:
    schema = _build_schema_payload("demand")
    problem = next(
        item for item in schema["concept_types"] if item["type_name"] == "problem"
    )
    problem_code = next(
        item for item in problem["attributes"] if item["name"] == "code"
    )
    demand_arrow = next(
        item for item in schema["arrow_types"] if item["type_name"] == "demand_arrow"
    )
    arrow_code = next(
        item for item in demand_arrow["attributes"] if item["name"] == "code"
    )

    assert problem_code == {
        "name": "code",
        "value_type": "string",
        "required": False,
        "multi_valued": False,
        "label": "Code",
    }
    assert problem["needed_attributes"] == ["code", "domain"]
    assert arrow_code == {"name": "code", "value_type": "string", "required": False}
    assert demand_arrow["needed_attributes"] == ["code"]
    assert _get_attribute_info(Problem, "code") == (Code, False)
    assert _get_attribute_info(DemandArrow, "code") == (Code, False)


def test_graph_service_wraps_each_subset_value() -> None:
    attribute_info = _get_attribute_info(Problem, "domain")
    assert attribute_info == (DomainName, True)

    service = GraphService(db=None, schema_name="demand")
    wrapped = service._wrap_attribute_values(
        Problem,
        {"domain": ["DataOps", "Responsible Data"]},
    )

    assert [item.value for item in wrapped["domain"]] == ["DataOps", "Responsible Data"]