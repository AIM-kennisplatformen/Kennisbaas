from datetime import datetime

from app.services.graph_service import _arrow_to_response, _concept_to_response
from app.typebridge.generated import music_models as M

_NOW = datetime(2026, 1, 1)


def _musician(concept_uuid: str) -> M.Musician:
    return M.Musician(
        concept_uuid=M.ConceptUuid(concept_uuid),
        label_value=M.LabelValue("Legacy concept"),
        description=M.Description(""),
        position_x=M.PositionX(0.0),
        position_y=M.PositionY(0.0),
        created_at=M.CreatedAt(_NOW),
        updated_at=M.UpdatedAt(_NOW),
    )


def test_concept_without_is_unplaced_normalizes_to_false() -> None:
    response = _concept_to_response(_musician("legacy-concept-uuid"))

    assert response["is_unplaced"] is False
    assert response["label"] == "Legacy concept"
    assert response["type_name"] == "musician"


def test_arrow_without_flipped_direction_preserves_exact_role_ids() -> None:
    arrow = M.GenericArrow(
        arrow_uuid=M.ArrowUuid("legacy-arrow-uuid"),
        source=_musician("source-uuid"),
        target=_musician("target-uuid"),
        label_forward=M.LabelForward(""),
        label_backward=M.LabelBackward(""),
        description=M.Description(""),
        created_at=M.CreatedAt(_NOW),
        updated_at=M.UpdatedAt(_NOW),
    )

    response = _arrow_to_response(arrow)

    assert response["type_name"] == "generic_arrow"
    assert response["source_concept_uuid"] == "source-uuid"
    assert response["target_concept_uuid"] == "target-uuid"
    assert response["flipped_direction"] is False
