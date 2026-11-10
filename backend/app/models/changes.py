from __future__ import annotations

from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, TypeAdapter, model_validator


class ActivityValue(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class PositionValue(ActivityValue):
    x: float
    y: float


class ContributorAvatar(ActivityValue):
    initials: str = Field(min_length=1, max_length=2)
    color: Literal[
        "#14B8A6", "#FF6B6B", "#8B5CF6", "#F59E0B", "#6366F1", "#10B981",
        "#F43F5E", "#0EA5E9", "#F97316", "#D946EF", "#84CC16", "#06B6D4",
        "#EF4444", "#A855F7", "#22C55E", "#3B82F6",
    ]


class ActivityActor(ActivityValue):
    user_id: str = Field(min_length=1)
    name: str = Field(min_length=1)
    avatar: ContributorAvatar


class PositionChange(ActivityValue):
    object_id: str = Field(min_length=1)
    object_kind: Literal["concept"]
    label: str
    property: Literal["position"]
    before: PositionValue
    after: PositionValue


GraphScalar = str | int | float | bool | None
GraphFieldValue = GraphScalar | list[GraphScalar]


class GraphFieldChange(ActivityValue):
    object_id: str = Field(min_length=1)
    object_kind: Literal["concept", "arrow"]
    label: str
    property: str = Field(min_length=1)
    before: GraphFieldValue
    after: GraphFieldValue

    @model_validator(mode="after")
    def logical_field(self) -> GraphFieldChange:
        if self.property in {
            "position", "position_x", "position_y", "typed", "type_name", "record",
            "wiki_content", "content", "has_wiki", "created_at", "updated_at",
        }:
            raise ValueError("This property is not an independently editable graph field")
        return self


class TypedGroupChange(ActivityValue):
    object_id: str = Field(min_length=1)
    object_kind: Literal["concept", "arrow"]
    label: str
    property: Literal["typed"]
    before: dict[str, GraphFieldValue]
    after: dict[str, GraphFieldValue]

    @model_validator(mode="after")
    def typed_values(self) -> TypedGroupChange:
        for value in (self.before, self.after):
            type_name = value.get("type_name")
            if not isinstance(type_name, str) or not type_name.strip():
                raise ValueError("A typed-group snapshot requires its type name")
            if set(value) & {
                "concept_uuid", "arrow_uuid", "label", "description", "position_x", "position_y",
                "is_unplaced", "wiki_content", "has_wiki", "created_at", "updated_at",
                "source_concept_uuid", "target_concept_uuid", "label_forward", "label_backward", "flipped_direction",
            }:
                raise ValueError("Typed-group snapshots contain only type and subtype fields")
        return self


class GraphRecordChange(ActivityValue):
    object_id: str = Field(min_length=1)
    object_kind: Literal["concept", "arrow"]
    label: str
    property: Literal["record"]
    before: dict[str, GraphFieldValue] | None
    after: dict[str, GraphFieldValue] | None

    @model_validator(mode="after")
    def graph_snapshot(self) -> GraphRecordChange:
        identity = "concept_uuid" if self.object_kind == "concept" else "arrow_uuid"
        for value in (self.before, self.after):
            if value is None:
                continue
            if value.get(identity) != self.object_id:
                raise ValueError("Graph snapshots must preserve the changed object's identity")
            if "wiki_content" in value or "has_wiki" in value:
                raise ValueError("Graph snapshots cannot archive wiki text or derived metadata")
        return self


class ContentFingerprint(ActivityValue):
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")


class WikiContentChange(ActivityValue):
    # The existing concept UUID also identifies its wiki content view.
    object_id: str = Field(min_length=1)
    object_kind: Literal["wiki"]
    label: str
    property: Literal["content"]
    before: ContentFingerprint
    after: ContentFingerprint


class GraphAction(ActivityValue):
    action_id: UUID
    command_id: UUID
    command_kind: Literal["move", "layout", "set-field", "wiki-edit", "create", "delete"]
    target_ids: list[str] = Field(min_length=1)
    actor: ActivityActor
    occurred_at: AwareDatetime
    changes: list[PositionChange | GraphFieldChange | TypedGroupChange | GraphRecordChange | WikiContentChange] = Field(min_length=1)

    @model_validator(mode="after")
    def action_targets(self) -> Self:
        if any(not target.strip() for target in self.target_ids):
            raise ValueError("Action target identities must not be empty")
        if len(set(self.target_ids)) != len(self.target_ids):
            raise ValueError("Action target identities must be unique")
        fields = [(change.object_kind, change.object_id, change.property) for change in self.changes]
        if len(set(fields)) != len(fields):
            raise ValueError("An action contains each atomic logical property once")
        targets = set(self.target_ids)
        for change in self.changes:
            if change.object_id in targets:
                continue
            if (
                self.command_kind != "delete"
                or not isinstance(change, GraphRecordChange)
                or change.object_kind != "arrow"
                or change.before is None
                or not any(
                    isinstance(endpoint, str) and endpoint in targets
                    for endpoint in (change.before.get("source_concept_uuid"), change.before.get("target_concept_uuid"))
                )
            ):
                raise ValueError("Only incident deletion arrows may fall outside the original target set")
        if self.command_kind == "wiki-edit" and not any(isinstance(change, WikiContentChange) for change in self.changes):
            raise ValueError("Wiki actions require compact content fingerprints")
        for change in self.changes:
            if self.command_kind in {"move", "layout"} and not isinstance(change, PositionChange):
                raise ValueError("Movement and layout actions require atomic position changes")
            if self.command_kind == "set-field" and not isinstance(change, (GraphFieldChange, TypedGroupChange)):
                raise ValueError("Set-field actions require graph field or atomic typed-group changes")
            if self.command_kind == "wiki-edit" and isinstance(change, GraphRecordChange) and (
                (change.before is None) == (change.after is None)
            ):
                raise ValueError("Wiki commands may carry only actual graph creation or deletion effects")
            if self.command_kind == "create" and (
                not isinstance(change, GraphRecordChange) or change.before is not None or change.after is None
            ):
                raise ValueError("Create actions require new graph records with no before value")
            if self.command_kind == "delete" and (
                not isinstance(change, GraphRecordChange) or change.before is None or change.after is not None
            ):
                raise ValueError("Delete actions require removed graph records with no after value")
        return self


class CapturedAction(GraphAction):
    capture_id: UUID
    action_ordinal: int = Field(ge=1, strict=True)


class ContentInput(GraphAction):
    kind: Literal["action"]
    capture_id: UUID
    capture_ordinal: int = Field(ge=1, strict=True)
    label_input_id: UUID | None = None

    @model_validator(mode="after")
    def scoped_label(self) -> Self:
        if self.label_input_id is not None:
            if self.command_kind != "set-field" or len(self.changes) != 1 or len(self.target_ids) != 1:
                raise ValueError("A label input changes exactly one scalar field")
            change = self.changes[0]
            if not isinstance(change, GraphFieldChange) or (change.object_kind, change.property) not in {
                ("concept", "label"), ("arrow", "label_forward"), ("arrow", "label_backward"),
            } or not isinstance(change.before, str) or not isinstance(change.after, str):
                raise ValueError("Label inputs require actual string label values")
        return self


class LabelInputFact(ActivityValue):
    capture_id: UUID
    capture_ordinal: int = Field(ge=1, strict=True)
    actor: ActivityActor
    occurred_at: AwareDatetime
    label_input_id: UUID
    room_generation: str = Field(min_length=1)
    object_id: str = Field(min_length=1)
    object_kind: Literal["concept", "arrow"]
    property: Literal["label", "label_forward", "label_backward"]

    @model_validator(mode="after")
    def label_field(self) -> Self:
        if (self.object_kind == "concept") != (self.property == "label"):
            raise ValueError("The label property must belong to the declared object kind")
        return self


class LabelInputStart(LabelInputFact):
    kind: Literal["label-input-start"]
    before: str
    intervened_before_first_edit: bool = Field(strict=True)


class LabelInputCommit(LabelInputFact):
    kind: Literal["label-input-commit"]


class LabelRestoration(ActivityValue):
    result: Literal["applied", "unchanged", "rejected"]
    action_id: UUID | None
    value: str | None

    @model_validator(mode="after")
    def observed_result(self) -> Self:
        if self.result == "applied":
            if self.action_id is None or self.value is None:
                raise ValueError("Applied restoration requires its action and observed string")
        elif self.action_id is not None or (self.result == "unchanged" and self.value is None):
            raise ValueError("Only applied restoration has an action; unchanged restoration has a string")
        return self


class LabelInputCancel(LabelInputFact):
    kind: Literal["label-input-cancel"]
    restoration: LabelRestoration


ActivityInput = Annotated[
    ContentInput | LabelInputStart | LabelInputCommit | LabelInputCancel,
    Field(discriminator="kind"),
]
_activity_inputs = TypeAdapter(list[ActivityInput])


def matches_label_input(action: ContentInput, fact: LabelInputFact) -> bool:
    if action.label_input_id != fact.label_input_id or action.actor.user_id != fact.actor.user_id:
        return False
    change, = action.changes
    return (change.object_kind, change.object_id, change.property) == (
        fact.object_kind, fact.object_id, fact.property,
    )


def validate_activity_inputs(inputs: list[ActivityInput]) -> list[ActivityInput]:
    for index, item in enumerate(inputs):
        if index:
            previous = inputs[index - 1]
            if item.capture_id == previous.capture_id and item.capture_ordinal != previous.capture_ordinal + 1:
                raise ValueError("Activity inputs must preserve capture order")
        if isinstance(item, LabelInputStart):
            following = inputs[index + 1] if index + 1 < len(inputs) else None
            if not isinstance(following, ContentInput) or not matches_label_input(following, item) or (
                following.capture_id != item.capture_id or following.capture_ordinal != item.capture_ordinal + 1
                or following.changes[0].before == following.changes[0].after
            ):
                raise ValueError("A deferred label-input start requires its first effective action")
            if not item.intervened_before_first_edit and following.changes[0].before != item.before:
                raise ValueError("A changed input baseline requires recorded interference")
        if isinstance(item, LabelInputCancel) and item.restoration.result == "applied":
            preceding = inputs[index - 1] if index else None
            if not isinstance(preceding, ContentInput) or not matches_label_input(preceding, item) or (
                preceding.capture_id != item.capture_id or preceding.capture_ordinal + 1 != item.capture_ordinal
                or preceding.action_id != item.restoration.action_id
                or preceding.changes[0].after != item.restoration.value
                or preceding.changes[0].before == preceding.changes[0].after
            ):
                raise ValueError("Applied cancellation requires its adjacent restoration action")
    return inputs


def parse_activity_inputs(values: object) -> list[ActivityInput]:
    return validate_activity_inputs(_activity_inputs.validate_python(values))


class LabelInputState(ActivityValue):
    before: str
    intervened: bool


class LabelContribution(ActivityValue):
    change: GraphFieldChange
    actor: ActivityActor
    first_content_at: AwareDatetime
    latest_content_at: AwareDatetime
    first_order: int = Field(ge=1)
    content_sequence: int = Field(ge=1)


class LabelGroupSupport(ActivityValue):
    committed: LabelContribution | None = None
    inputs: dict[str, LabelContribution] = Field(default_factory=dict)
