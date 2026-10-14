from collections.abc import Sequence
from datetime import date, datetime
from ._runtime import AttributeBase as _Attribute, DoubleAttributeBase as _DoubleAttribute, EntityBase as _Entity, FieldDescriptor as _FieldDescriptor, ReferenceBase as _Reference, RelationBase as _Relation, RoleDescriptor as _RoleDescriptor
from ._query import BoundVar as _BoundVar, SubtypeBoundVar as _SubtypeBoundVar

class Concept(_Entity):
    concept_uuid: _FieldDescriptor[Concept, ConceptUuid, ConceptUuid, ConceptUuid]
    created_at: _FieldDescriptor[Concept, CreatedAt, CreatedAt, CreatedAt]
    description: _FieldDescriptor[Concept, Description, Description, Description]
    is_unplaced: _FieldDescriptor[Concept, IsUnplaced, IsUnplaced | None, IsUnplaced | None]
    label_value: _FieldDescriptor[Concept, LabelValue, LabelValue, LabelValue]
    position_x: _FieldDescriptor[Concept, PositionX, PositionX, PositionX]
    position_y: _FieldDescriptor[Concept, PositionY, PositionY, PositionY]
    updated_at: _FieldDescriptor[Concept, UpdatedAt, UpdatedAt, UpdatedAt]
    wiki_content: _FieldDescriptor[Concept, WikiContent, WikiContent | None, WikiContent | None]

class ConceptRef(_Reference):
    @property
    def concept_uuid(self) -> ConceptUuid: ...
    def __init__(self, iid: str, *, concept_uuid: ConceptUuid) -> None:
        ...

class Arrow(_Relation):
    arrow_uuid: _FieldDescriptor[Arrow, ArrowUuid, ArrowUuid, ArrowUuid]
    created_at: _FieldDescriptor[Arrow, CreatedAt, CreatedAt, CreatedAt]
    description: _FieldDescriptor[Arrow, Description, Description, Description]
    flipped_direction: _FieldDescriptor[Arrow, FlippedDirection, FlippedDirection | None, FlippedDirection | None]
    label_backward: _FieldDescriptor[Arrow, LabelBackward, LabelBackward, LabelBackward]
    label_forward: _FieldDescriptor[Arrow, LabelForward, LabelForward, LabelForward]
    updated_at: _FieldDescriptor[Arrow, UpdatedAt, UpdatedAt, UpdatedAt]
    source: _RoleDescriptor[Arrow, Problem | Solution | UnidentifiedFlyingConcept, _BoundVar[Problem] | _BoundVar[Solution] | _BoundVar[UnidentifiedFlyingConcept] | _SubtypeBoundVar[Concept] | _SubtypeBoundVar[Problem] | _SubtypeBoundVar[Solution] | _SubtypeBoundVar[UnidentifiedFlyingConcept], Problem | Solution | UnidentifiedFlyingConcept | None, Problem | Solution | UnidentifiedFlyingConcept | None]
    target: _RoleDescriptor[Arrow, Problem | Solution | UnidentifiedFlyingConcept, _BoundVar[Problem] | _BoundVar[Solution] | _BoundVar[UnidentifiedFlyingConcept] | _SubtypeBoundVar[Concept] | _SubtypeBoundVar[Problem] | _SubtypeBoundVar[Solution] | _SubtypeBoundVar[UnidentifiedFlyingConcept], Problem | Solution | UnidentifiedFlyingConcept | None, Problem | Solution | UnidentifiedFlyingConcept | None]

class ArrowRef(_Reference):
    @property
    def arrow_uuid(self) -> ArrowUuid: ...
    def __init__(self, iid: str, *, arrow_uuid: ArrowUuid) -> None:
        ...

class ArrowUuid(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class Code(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class ConceptUuid(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class CreatedAt(_Attribute):
    @property
    def value(self) -> datetime: ...
    def __init__(self, value: datetime) -> None: ...

class Description(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class Domain(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class FlippedDirection(_Attribute):
    @property
    def value(self) -> bool: ...
    def __init__(self, value: bool) -> None: ...

class IsUnplaced(_Attribute):
    @property
    def value(self) -> bool: ...
    def __init__(self, value: bool) -> None: ...

class LabelBackward(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class LabelForward(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class LabelValue(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class PositionX(_DoubleAttribute):
    @property
    def value(self) -> float: ...
    def __init__(self, value: float) -> None: ...

class PositionY(_DoubleAttribute):
    @property
    def value(self) -> float: ...
    def __init__(self, value: float) -> None: ...

class SolutionKind(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class UpdatedAt(_Attribute):
    @property
    def value(self) -> datetime: ...
    def __init__(self, value: datetime) -> None: ...

class WikiContent(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class Problem(Concept):
    code: _FieldDescriptor[Problem, Code, Code | None, Code | None]
    domain: _FieldDescriptor[Problem, Domain, tuple[Domain, ...], Sequence[Domain]]
    def __init__(self, *, code: Code | None = None, concept_uuid: ConceptUuid, created_at: CreatedAt, description: Description, domain: Sequence[Domain] = (), is_unplaced: IsUnplaced | None = None, label_value: LabelValue, position_x: PositionX, position_y: PositionY, updated_at: UpdatedAt, wiki_content: WikiContent | None = None) -> None:
        ...

class ProblemRef(ConceptRef):
    @property
    def concept_uuid(self) -> ConceptUuid: ...
    def __init__(self, iid: str, *, concept_uuid: ConceptUuid) -> None:
        ...

class Solution(Concept):
    code: _FieldDescriptor[Solution, Code, Code | None, Code | None]
    domain: _FieldDescriptor[Solution, Domain, tuple[Domain, ...], Sequence[Domain]]
    solution_kind: _FieldDescriptor[Solution, SolutionKind, SolutionKind | None, SolutionKind | None]
    def __init__(self, *, code: Code | None = None, concept_uuid: ConceptUuid, created_at: CreatedAt, description: Description, domain: Sequence[Domain] = (), is_unplaced: IsUnplaced | None = None, label_value: LabelValue, position_x: PositionX, position_y: PositionY, solution_kind: SolutionKind | None = None, updated_at: UpdatedAt, wiki_content: WikiContent | None = None) -> None:
        ...

class SolutionRef(ConceptRef):
    @property
    def concept_uuid(self) -> ConceptUuid: ...
    def __init__(self, iid: str, *, concept_uuid: ConceptUuid) -> None:
        ...

class UnidentifiedFlyingConcept(Concept):
    def __init__(self, *, concept_uuid: ConceptUuid, created_at: CreatedAt, description: Description, is_unplaced: IsUnplaced | None = None, label_value: LabelValue, position_x: PositionX, position_y: PositionY, updated_at: UpdatedAt, wiki_content: WikiContent | None = None) -> None:
        ...

class UnidentifiedFlyingConceptRef(ConceptRef):
    @property
    def concept_uuid(self) -> ConceptUuid: ...
    def __init__(self, iid: str, *, concept_uuid: ConceptUuid) -> None:
        ...

class DemandArrow(Arrow):
    code: _FieldDescriptor[DemandArrow, Code, Code | None, Code | None]
    def __init__(self, *, arrow_uuid: ArrowUuid, code: Code | None = None, created_at: CreatedAt, description: Description, flipped_direction: FlippedDirection | None = None, label_backward: LabelBackward, label_forward: LabelForward, updated_at: UpdatedAt, source: Problem | Solution | UnidentifiedFlyingConcept | None = None, target: Problem | Solution | UnidentifiedFlyingConcept | None = None) -> None:
        ...

class DemandArrowRef(ArrowRef):
    @property
    def arrow_uuid(self) -> ArrowUuid: ...
    def __init__(self, iid: str, *, arrow_uuid: ArrowUuid) -> None:
        ...
