from __future__ import annotations

from fastapi.testclient import TestClient
from pytest_bdd import scenarios, then, when


scenarios("../features/graph-subsets-api.feature")


@when("the Demand schema is requested through the API")
def request_demand_schema(api_client: TestClient, api_scenario_state: dict[str, object]) -> None:
    response = api_client.get("/schema/concept-types", params={"schema_name": "demand"})
    assert response.status_code == 200
    api_scenario_state["schema"] = response.json()


@then('the schema subset field should be "domain"')
def subset_field(api_scenario_state: dict[str, object]) -> None:
    assert api_scenario_state["schema"]["graph_subset_field"] == "domain"


@then("the subset field should allow multiple values")
def subset_is_multi(api_scenario_state: dict[str, object]) -> None:
    concept_types = api_scenario_state["schema"]["concept_types"]
    fields = [
        attribute
        for concept_type in concept_types
        for attribute in concept_type.get("attributes", [])
        if attribute.get("name") == "domain"
    ]
    assert fields
    assert all(field.get("multi_valued") is True for field in fields)
