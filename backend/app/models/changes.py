from __future__ import annotations

from typing import Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator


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
    object_kind: Literal["concept"]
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


class CapturedAction(ActivityValue):
    action_id: UUID
    capture_id: UUID
    action_ordinal: int = Field(ge=1, strict=True)
    command_id: UUID
    command_kind: Literal["move", "set-field", "wiki-edit", "create", "delete"]
    target_ids: list[str] = Field(min_length=1)
    actor: ActivityActor
    occurred_at: AwareDatetime
    changes: list[PositionChange | GraphFieldChange | TypedGroupChange | GraphRecordChange | WikiContentChange] = Field(min_length=1)

    @model_validator(mode="after")
    def action_targets(self) -> CapturedAction:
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
            if self.command_kind == "move" and not isinstance(change, PositionChange):
                raise ValueError("Movement actions require atomic position changes")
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
