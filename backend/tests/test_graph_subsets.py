from __future__ import annotations

from app.models.schemas import require_graph_schema
from app.services.graph_service import GraphService


def _type(payload: dict, key: str, type_name: str) -> dict:
    return next(item for item in payload[key] if item["type_name"] == type_name)


def _attribute(type_payload: dict, name: str) -> dict:
    return next(item for item in type_payload["attributes"] if item["name"] == name)


def test_demand_domain_is_a_multi_valued_optional_attribute() -> None:
    problem = _type(require_graph_schema("demand").to_payload(), "concept_types", "problem")

    assert _attribute(problem, "domain") == {
        "name": "domain",
        "value_type": "string",
        "required": False,
        "multi_valued": True,
        "label": "Domain",
    }
    assert problem["form_attributes"] == ["code"]
    assert problem["needed_attributes"] == ["code", "domain"]


def test_demand_codes_are_needed_schema_attributes() -> None:
    payload = require_graph_schema("demand").to_payload()
    problem = _type(payload, "concept_types", "problem")
    demand_arrow = _type(payload, "arrow_types", "demand_arrow")

    assert _attribute(problem, "code") == {
        "name": "code",
        "value_type": "string",
        "required": False,
        "multi_valued": False,
        "label": "Code",
    }
    assert problem["needed_attributes"] == ["code", "domain"]
    assert _attribute(demand_arrow, "code") == {
        "name": "code",
        "value_type": "string",
        "required": False,
        "persisted_required": False,
        "multi_valued": False,
    }
    assert demand_arrow["needed_attributes"] == ["code"]
    assert _attribute(demand_arrow, "description")["required"] is False
    assert _attribute(demand_arrow, "description")["persisted_required"] is True


def test_graph_service_builds_one_stored_value_per_subset_value() -> None:
    service = GraphService(db=None, schema_name="demand")
    problem = service._concept_from_payload(
        {
            "concept_uuid": "p-1",
            "type_name": "problem",
            "label": "Problem",
            "domain": ["DataOps", "Responsible Data"],
        }
    )

    assert [item.value for item in problem.domain] == ["DataOps", "Responsible Data"]
