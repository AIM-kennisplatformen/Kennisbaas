from types import SimpleNamespace

from app.services.graph_service import _arrow_to_response, _concept_to_response


class LegacyConcept:
    flags = SimpleNamespace(name="legacy-concept")

    def to_dict(self) -> dict[str, object]:
        return {
            "concept_uuid": "legacy-concept-uuid",
            "label": "Legacy concept",
        }


class LegacyArrow:
    flags = SimpleNamespace(name="legacy-arrow")

    def __init__(self) -> None:
        self.arrow_uuid = SimpleNamespace(value="legacy-arrow-uuid")
        self.source = SimpleNamespace(concept_uuid=SimpleNamespace(value="source-uuid"))
        self.target = SimpleNamespace(concept_uuid=SimpleNamespace(value="target-uuid"))

    @classmethod
    def get_all_attributes(cls) -> dict[str, object]:
        return {"arrow_uuid": object()}


def test_legacy_concept_without_is_unplaced_normalizes_to_false() -> None:
    legacy_records = [LegacyConcept()]

    responses = [_concept_to_response(record) for record in legacy_records]

    assert responses == [{
        "concept_uuid": "legacy-concept-uuid",
        "label": "Legacy concept",
        "type_name": "legacy-concept",
        "is_unplaced": False,
    }]


def test_legacy_arrow_without_flipped_direction_preserves_exact_role_ids() -> None:
    legacy_records = [LegacyArrow()]

    responses = [_arrow_to_response(record) for record in legacy_records]

    assert responses == [{
        "arrow_uuid": "legacy-arrow-uuid",
        "type_name": "legacy-arrow",
        "source_concept_uuid": "source-uuid",
        "target_concept_uuid": "target-uuid",
        "flipped_direction": False,
    }]
