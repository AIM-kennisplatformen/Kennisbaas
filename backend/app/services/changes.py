from __future__ import annotations

import base64
import json
import logging
from collections.abc import Callable, Mapping, Sequence
from datetime import datetime, timedelta, timezone
from threading import Event, Thread
from typing import TYPE_CHECKING, Any
from uuid import UUID, uuid4

from pydantic import AwareDatetime, Field, field_validator
from type_bridge.crud.formatting import format_value

from app.backup.write_fence import application_background_gate
from app.models.changes import (
    ActivityActor, ActivityInput, ActivityValue, CapturedAction, ContentInput, GraphAction,
    GraphFieldChange, GraphRecordChange, LabelContribution, LabelGroupSupport, LabelInputCancel,
    LabelInputFact, LabelInputStart, LabelInputState, PositionChange, TypedGroupChange,
    WikiContentChange, validate_activity_inputs,
)
from app.models.schemas import require_graph_schema
from app.services.stream_maintenance import StreamMaintenanceError, retention_barrier

if TYPE_CHECKING:
    from app.services.knowledgebase import KnowledgebaseService
    from app.services.typedb import TypeDBService


logger = logging.getLogger(__name__)


RETENTION = timedelta(days=90)
MOVEMENT_WINDOW = timedelta(seconds=30)
RENAME_WINDOW = timedelta(minutes=2)
WIKI_WINDOW = timedelta(minutes=10)


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def timestamp(value: datetime) -> str:
    return utc(value).isoformat().replace("+00:00", "Z")


def position_summary(category: str, targets: Sequence[Mapping[str, Any]]) -> str:
    verb = "Laid out" if category == "layout" else "Moved"
    subject = targets[0]["label"] if len(targets) == 1 else f"{len(targets)} concepts"
    return f"{verb} {subject}"


class FeedFilters(ActivityValue):
    contributor_id: UUID | None = None
    category: str | None = Field(default=None, min_length=1, max_length=128)

    @field_validator("category")
    @classmethod
    def semantic_category(cls, value: str | None) -> str | None:
        if value is not None:
            value = value.strip()
            if not value:
                raise ValueError("Changes category must not be blank")
        return value

    def condition(self) -> str:
        category = f"$group has activity_category {format_value(self.category)}; " if self.category is not None else ""
        contributor = (
            "$filter_contributor isa activity_contributor, has activity_group_id $identity, "
            f"has activity_user_id {format_value(str(self.contributor_id))}; "
        ) if self.contributor_id is not None else ""
        return category + contributor


class FeedCursor(FeedFilters):
    kb_id: str
    latest_content_at: AwareDatetime
    content_sequence: int = Field(ge=1, strict=True)
    group_id: UUID

    def encode(self) -> str:
        return base64.urlsafe_b64encode(self.model_dump_json().encode()).decode().rstrip("=")

    @classmethod
    def decode(cls, value: str, kb_id: str, filters: FeedFilters) -> FeedCursor:
        try:
            if len(value) > 2048:
                raise ValueError("Cursor is too long")
            raw = base64.b64decode(value + "=" * (-len(value) % 4), altchars=b"-_", validate=True)
            cursor = cls.model_validate_json(raw)
            if cursor.kb_id != kb_id or cursor.contributor_id != filters.contributor_id or cursor.category != filters.category:
                raise ValueError("Cursor belongs to another Changes query")
            return cursor
        except ValueError as exc:
            raise ValueError("Invalid Changes cursor") from exc


class ChangesService:
    """Retained activity in one authorized KB, projected in the graph transaction.

    Actor snapshots are accepted only from the trusted collaboration ingestion
    boundary. Public readers never supply or override an actor.
    """

    def __init__(
        self, db: Any, schema_name: str, kb_id: str,
        *, clock: Callable[[], datetime] | None = None,
    ) -> None:
        self.db = db
        self.schema = require_graph_schema(schema_name)
        self.kb_id = kb_id
        self.clock = clock or utc_now

    def _record(self, model_cls: type[Any], values: dict[str, Any]) -> Any:
        fields = self.schema.fields(model_cls)
        wrapped = {}
        for name, value in values.items():
            spec = fields[name]
            if spec.multi_valued:
                wrapped[name] = tuple(spec.wrapper(item) for item in value)
            else:
                if isinstance(value, datetime):
                    value = utc(value).replace(tzinfo=None)
                wrapped[name] = spec.wrapper(value)
        return model_cls(**wrapped)

    def _complete_group(self, tx: Any, group: Any, revision: int) -> None:
        package = self.schema.package
        groups = package.ActivityGroup.manager(tx)
        if group.activity_visible is not None and not group.activity_visible.value and not group.activity_label_input_id:
            identity = group.activity_group_id.value
            package.ActivityContributor.manager(tx).filter(activity_group_id=identity).delete()
            groups.filter(activity_group_id=identity).delete()
            return
        fields = self.schema.fields(package.ActivityGroup)
        group.activity_status = fields["activity_status"].wrapper("completed")
        group.activity_revision = fields["activity_revision"].wrapper(revision)
        if group.activity_category.value == "wiki":
            group.activity_details_json = fields["activity_details_json"].wrapper("{}")
        groups.update(group)

    def _end_contributor_group(self, tx: Any, action: GraphAction, revision: int) -> None:
        rows = tx.execute(
            f"match $group isa activity_group, has activity_kb_id {format_value(self.kb_id)}, "
            "has activity_group_id $identity, has activity_content_sequence $sequence; "
            'not { $group has activity_category "wiki"; }; '
            "$contributor isa activity_contributor, has activity_group_id $identity, "
            f"has activity_user_id {format_value(action.actor.user_id)}; "
            'sort $sequence desc; limit 1; fetch {"group_id": $identity};'
        )
        if not rows:
            return
        model = self.schema.package.ActivityGroup
        groups = model.manager(tx)
        group = groups.filter(activity_group_id=rows[0]["group_id"]).first()
        if group.activity_status.value != "active":
            return
        self._complete_group(tx, group, revision)

    def _end_other_position_groups(self, tx: Any, action: GraphAction, revision: int) -> None:
        overlap = " or ".join(
            f"{{ $group has activity_target_id {format_value(change.object_id)}; }}"
            for change in action.changes
            if isinstance(change, PositionChange) and change.before != change.after
        )
        rows = tx.execute(
            f"match $group isa activity_group, has activity_kb_id {format_value(self.kb_id)}, "
            'has activity_group_id $identity, has activity_category "movement", '
            'has activity_status "active", has activity_latest_content_at $latest; '
            "$contributor isa activity_contributor, has activity_group_id $identity, "
            "has activity_user_id $user; "
            f"$user != {format_value(action.actor.user_id)}; {overlap}; "
            f"$latest > {format_value(utc(action.occurred_at - MOVEMENT_WINDOW).replace(tzinfo=None))}; "
            'fetch {"group_id": $identity};'
        )
        model = self.schema.package.ActivityGroup
        groups = model.manager(tx)
        for identity in {row["group_id"] for row in rows}:
            group = groups.filter(activity_group_id=identity).first()
            self._complete_group(tx, group, revision)

    def _end_other_label_groups(self, tx: Any, action: GraphAction, revision: int) -> None:
        changed_fields = {
            (change.object_kind, change.object_id, change.property)
            for change in action.changes
            if change.before != change.after and change.property in {"label", "label_forward", "label_backward"}
        }
        if not changed_fields:
            return
        overlap = " or ".join(
            f"{{ $group has activity_target_id {format_value(identity)}; }}"
            for identity in sorted({identity for _, identity, _ in changed_fields})
        )
        rows = tx.execute(
            f"match $group isa activity_group, has activity_kb_id {format_value(self.kb_id)}, "
            'has activity_group_id $identity, has activity_category "rename", '
            'has activity_status "active"; '
            "$contributor isa activity_contributor, has activity_group_id $identity, "
            "has activity_user_id $user; "
            f"$user != {format_value(action.actor.user_id)}; {overlap}; "
            'fetch {"group_id": $identity};'
        )
        groups = self.schema.package.ActivityGroup.manager(tx)
        for identity in {row["group_id"] for row in rows}:
            group = groups.filter(activity_group_id=identity).first()
            grouped_fields = {
                (change["object_kind"], change["object_id"], change["property"])
                for change in json.loads(group.activity_details_json.value)["changes"]
            }
            if changed_fields & grouped_fields:
                self._complete_group(tx, group, revision)

    def _continuing_graph_group(self, tx: Any, action: GraphAction, category: str) -> Any | None:
        rows = tx.execute(
            f"match $group isa activity_group, has activity_kb_id {format_value(self.kb_id)}, "
            "has activity_group_id $identity, has activity_content_sequence $sequence; "
            'not { $group has activity_category "wiki"; }; '
            "$contributor isa activity_contributor, has activity_group_id $identity, "
            f"has activity_user_id {format_value(action.actor.user_id)}; "
            'sort $sequence desc; limit 1; fetch {"group_id": $identity};'
        )
        if not rows:
            return None
        group = self.schema.package.ActivityGroup.manager(tx).filter(activity_group_id=rows[0]["group_id"]).first()
        window = MOVEMENT_WINDOW if category == "movement" else RENAME_WINDOW
        if (
            group.activity_status.value != "active"
            or group.activity_category.value != category
            or group.activity_command_kind.value != action.command_kind
            or {target.value for target in group.activity_target_id} != set(action.target_ids)
            or utc(action.occurred_at) >= utc(group.activity_latest_content_at.value) + window
        ):
            return None
        if category == "rename":
            previous_fields = {
                (change["object_kind"], change["object_id"], change["property"])
                for change in json.loads(group.activity_details_json.value)["changes"]
            }
            current_fields = {
                (change.object_kind, change.object_id, change.property)
                for change in action.changes
                if not isinstance(change, WikiContentChange) and change.before != change.after
            }
            if previous_fields != current_fields:
                return None
        return group

    def _continue_graph_group(
        self, tx: Any, group: Any, action: GraphAction, sequence: int, revision: int,
    ) -> None:
        details = json.loads(group.activity_details_json.value)
        movement = group.activity_category.value == "movement"
        changes = {
            (change["object_kind"], change["object_id"], change["property"]): change
            for change in details["changes"]
        }
        for change in action.changes:
            if isinstance(change, WikiContentChange) or (not movement and change.before == change.after):
                continue
            field = (change.object_kind, change.object_id, change.property)
            original = changes.get(field)
            values = change.model_dump(mode="json") if original is None else dict(original)
            if movement:
                values["after"] = change.after.model_dump(mode="json")
                values["displacement"] = {
                    "x": change.after.x - values["before"]["x"],
                    "y": change.after.y - values["before"]["y"],
                }
            else:
                values["after"] = change.after
            changes[field] = values
        details["changes"] = list(changes.values())
        package = self.schema.package
        fields = self.schema.fields(package.ActivityGroup)
        for name, value in {
            "activity_details_json": json.dumps(details, separators=(",", ":")),
            "activity_visible": any(change["before"] != change["after"] for change in changes.values()),
            "activity_latest_content_at": utc(action.occurred_at).replace(tzinfo=None),
            "activity_content_sequence": sequence,
            "activity_revision": revision,
            "activity_expires_at": utc(action.occurred_at + RETENTION).replace(tzinfo=None),
        }.items():
            setattr(group, name, fields[name].wrapper(value))
        package.ActivityGroup.manager(tx).update(group)
        contributors = package.ActivityContributor.manager(tx)
        contributor = contributors.filter(activity_contributor_id=f"{group.activity_group_id.value}:{action.actor.user_id}").first()
        contributor.activity_latest_content_at = group.activity_latest_content_at
        contributor.activity_content_sequence = group.activity_content_sequence
        contributors.update(contributor)

    def revision(self, tx: Any) -> int:
        stream = self.schema.package.ActivityStream.manager(tx).filter(activity_kb_id=self.kb_id).first()
        return stream.activity_revision.value if stream is not None else 0

    def project(self, tx: Any, actions: Sequence[CapturedAction], *, deleted_wiki_ids: set[str] | None = None) -> int:
        """Read legacy actions in memory without changing accepted payload bytes."""
        inputs = [ContentInput(
            **action.model_dump(exclude={"action_ordinal"}),
            kind="action", capture_ordinal=action.action_ordinal,
        ) for action in actions]
        return self._project_ordered_inputs(tx, inputs, deleted_wiki_ids=deleted_wiki_ids)

    def project_inputs(self, tx: Any, inputs: Sequence[ActivityInput], *, deleted_wiki_ids: set[str] | None = None) -> int:
        """Project format 3 in the caller's content/checkpoint transaction."""
        return self._project_ordered_inputs(tx, validate_activity_inputs(list(inputs)), deleted_wiki_ids=deleted_wiki_ids)

    def _project_ordered_inputs(
        self, tx: Any, inputs: Sequence[ActivityInput], *, deleted_wiki_ids: set[str] | None = None,
    ) -> int:
        if not inputs:
            return self.revision(tx)
        package = self.schema.package
        streams = package.ActivityStream.manager(tx)
        stream = streams.filter(activity_kb_id=self.kb_id).first()
        if stream is None:
            stream = self._record(package.ActivityStream, {
                "activity_kb_id": self.kb_id,
                "activity_content_sequence": 0,
                "activity_revision": 0,
                "activity_capture_ordinal": 0,
            })
            streams.insert(stream)
        source = stream.activity_capture_id.value if stream.activity_capture_id else None
        ordinal = stream.activity_capture_ordinal.value
        sequence = stream.activity_content_sequence.value
        revision = stream.activity_revision.value
        wiki_owners = set(deleted_wiki_ids or ())
        index = 0
        while index < len(inputs):
            item = inputs[index]
            capture_id = str(item.capture_id)
            if capture_id != source:
                if item.capture_ordinal != 1:
                    raise ValueError("A new activity capture source must begin at ordinal 1")
                source, ordinal = capture_id, 0
            if item.capture_ordinal <= ordinal:
                index += 1
                continue
            if item.capture_ordinal != ordinal + 1:
                raise ValueError("Activity capture ordinals must be continuous")
            ordinal = item.capture_ordinal
            if isinstance(item, ContentInput):
                # A pending prefix can write a wiki and then delete its concept,
                # leaving no final wiki value in the sparse persistence arrays.
                # Keep only ephemeral ownership evidence, never historical text.
                wiki_owners.update(change.object_id for change in item.changes if isinstance(change, WikiContentChange))
                following = inputs[index + 1] if index + 1 < len(inputs) else None
                if isinstance(following, LabelInputCancel) and following.restoration.result == "applied":
                    record = self._find_label_input(tx, str(following.label_input_id), item.occurred_at)
                    if record is not None:
                        self._validate_input_owner(record, item)
                        self._validate_input_owner(record, following)
                    sequence += 1
                    revision += 1
                    pure_cancel = False
                    if record is not None:
                        state = LabelInputState.model_validate_json(record.activity_label_input_state_json.value)
                        pure_cancel = not state.intervened and following.restoration.value == state.before
                        self._mark_input_interference(tx, item, str(item.label_input_id))
                        self._finish_label_input(tx, record, revision, cancel=True)
                    if not pure_cancel:
                        self._apply_action(tx, item, sequence, revision)
                    ordinal = following.capture_ordinal
                    index += 2
                    continue
                if any(change.before != change.after for change in item.changes):
                    record = self._find_label_input(tx, str(item.label_input_id), item.occurred_at) if item.label_input_id is not None else None
                    label_input_id = None
                    if record is not None:
                        self._validate_input_owner(record, item)
                        label_input_id = str(item.label_input_id)
                        self._update_activity(tx, record, {
                            "activity_latest_content_at": item.occurred_at,
                            "activity_expires_at": item.occurred_at + RETENTION,
                        })
                    sequence += 1
                    revision += 1
                    self._apply_action(tx, item, sequence, revision, label_input_id=label_input_id, wiki_owners=wiki_owners)
                    # Absorb only removal in this deletion intent. A later action
                    # in the accepted prefix cannot erase earlier wiki writing.
                    deleted_in_action = {
                        change.object_id for change in item.changes
                        if isinstance(change, GraphRecordChange) and change.object_kind == "concept" and change.after is None
                    }
                    for change in item.changes:
                        if isinstance(change, WikiContentChange) and change.before != change.after and change.object_id not in deleted_in_action:
                            self._apply_wiki_change(tx, item, change, sequence, revision)
                    wiki_owners.difference_update(
                        change.object_id for change in item.changes
                        if isinstance(change, GraphRecordChange) and change.object_kind == "concept" and change.after is None
                    )
            elif isinstance(item, LabelInputStart):
                following = inputs[index + 1]
                if not isinstance(following, ContentInput):
                    raise ValueError("A label-input start requires its first content action")
                self._start_label_input(tx, item, following)
            else:
                if isinstance(item, LabelInputCancel) and item.restoration.result == "applied":
                    raise ValueError("A restoration/cancel pair cannot be partially applied")
                record = self._find_label_input(tx, str(item.label_input_id), item.occurred_at)
                if record is not None:
                    self._validate_input_owner(record, item)
                    cancel = isinstance(item, LabelInputCancel) and item.restoration.result == "unchanged"
                    _, affected = self._finish_label_input(tx, record, revision + int(cancel), cancel=cancel)
                    if cancel and affected:
                        revision += 1
            index += 1
        fields = self.schema.fields(package.ActivityStream)
        for name, value in {
            "activity_capture_id": source,
            "activity_capture_ordinal": ordinal,
            "activity_content_sequence": sequence,
            "activity_revision": revision,
        }.items():
            setattr(stream, name, fields[name].wrapper(value))
        streams.update(stream)
        return revision

    def _start_label_input(self, tx: Any, start: LabelInputStart, first: ContentInput) -> None:
        inputs = self.schema.package.ActivityLabelInput.manager(tx)
        identity = str(start.label_input_id)
        if inputs.filter(activity_label_input_id=identity).first() is not None:
            raise ValueError("A label input cannot be started twice")
        # Rebuild the accepted capture timeline: a later input in this prefix
        # can renew a start that predates the projection wall clock.
        inputs.insert(self._record(self.schema.package.ActivityLabelInput, {
            "activity_label_input_id": identity, "activity_kb_id": self.kb_id,
            "activity_user_id": start.actor.user_id, "activity_capture_id": str(start.capture_id),
            "activity_room_generation": start.room_generation, "activity_target_id": start.object_id,
            "activity_object_kind": start.object_kind, "activity_property": start.property,
            "activity_label_input_state_json": LabelInputState(
                before=start.before, intervened=start.intervened_before_first_edit,
            ).model_dump_json(),
            "activity_latest_content_at": first.occurred_at,
            "activity_expires_at": first.occurred_at + RETENTION,
        }))

    def _apply_wiki_change(
        self, tx: Any, action: GraphAction, change: WikiContentChange, sequence: int, revision: int,
    ) -> None:
        rows = tx.execute(
            f"match $group isa activity_group, has activity_kb_id {format_value(self.kb_id)}, "
            'has activity_category "wiki", has activity_group_id $identity, '
            f"has activity_target_id {format_value(change.object_id)}, has activity_content_sequence $sequence; "
            'sort $sequence desc; limit 1; fetch {"group_id": $identity};'
        )
        package = self.schema.package
        groups = package.ActivityGroup.manager(tx)
        group = groups.filter(activity_group_id=rows[0]["group_id"]).first() if rows else None
        if group is not None and (
            group.activity_status.value != "active"
            or utc(action.occurred_at) >= utc(group.activity_latest_content_at.value) + WIKI_WINDOW
            or utc(action.occurred_at) >= utc(group.activity_expires_at.value)
        ):
            if group.activity_status.value == "active":
                self._complete_group(tx, group, revision)
            group = None
        if group is None:
            group_id = str(uuid4())
            group = self._record(package.ActivityGroup, {
                "activity_group_id": group_id,
                "activity_kb_id": self.kb_id,
                "activity_category": "wiki",
                "activity_command_kind": "wiki-edit",
                "activity_target_id": [change.object_id],
                "activity_targets_json": json.dumps([{
                    "object_id": change.object_id, "object_kind": "wiki", "label": change.label,
                }], separators=(",", ":")),
                "activity_details_json": json.dumps({
                    "before": change.before.sha256, "after": change.after.sha256,
                }, separators=(",", ":")),
                "activity_summary": f"Edited the wiki text of {change.label}",
                "activity_first_content_at": action.occurred_at,
                "activity_latest_content_at": action.occurred_at,
                "activity_content_sequence": sequence,
                "activity_revision": revision,
                "activity_status": "active",
                "activity_visible": True,
                "activity_expires_at": action.occurred_at + RETENTION,
            })
            groups.insert(group)
        else:
            aggregate = json.loads(group.activity_details_json.value)
            aggregate["after"] = change.after.sha256
            self._update_activity(tx, group, {
                "activity_details_json": json.dumps(aggregate, separators=(",", ":")),
                "activity_visible": aggregate["before"] != aggregate["after"],
                "activity_latest_content_at": action.occurred_at,
                "activity_content_sequence": sequence,
                "activity_revision": revision,
                "activity_expires_at": action.occurred_at + RETENTION,
            })
        # One historical snapshot per stable account, with only that writer's
        # content marker renewed. Other participants are not fresh contributors.
        contributor_id = f"{group.activity_group_id.value}:{action.actor.user_id}"
        contributors = package.ActivityContributor.manager(tx)
        contributor = contributors.filter(activity_contributor_id=contributor_id).first()
        if contributor is None:
            contributors.insert(self._record(package.ActivityContributor, {
                "activity_contributor_id": contributor_id,
                "activity_group_id": group.activity_group_id.value,
                "activity_user_id": action.actor.user_id,
                "activity_name": action.actor.name,
                "activity_avatar_initials": action.actor.avatar.initials,
                "activity_avatar_color": action.actor.avatar.color,
                "activity_first_content_at": action.occurred_at,
                "activity_latest_content_at": action.occurred_at,
                "activity_content_sequence": sequence,
            }))
        else:
            self._update_activity(tx, contributor, {
                "activity_latest_content_at": action.occurred_at,
                "activity_content_sequence": sequence,
            })

    def _apply_action(
        self, tx: Any, action: GraphAction, sequence: int, revision: int,
        *, label_input_id: str | None = None, wiki_owners: set[str] | None = None,
    ) -> Any | None:
        # Mixed wiki transactions keep their real graph effects and execution
        # identity here. Wiki aggregates are projected separately, never as graph details.
        effective = [change for change in action.changes
                     if not isinstance(change, WikiContentChange) and change.before != change.after]
        self._mark_input_interference(tx, action, label_input_id)
        self._end_other_label_groups(tx, action, revision)
        movement = bool(effective) and all(isinstance(change, PositionChange) for change in effective)
        rename = bool(effective) and all(
            isinstance(change, GraphFieldChange) and (
                (change.object_kind == "concept" and change.property == "label")
                or (change.object_kind == "arrow" and change.property in {"label_forward", "label_backward"})
            ) for change in effective
        )
        records = [change for change in effective if isinstance(change, GraphRecordChange)]
        lifecycle_kind = None
        if records and all(change.before is None and change.after is not None for change in records):
            lifecycle_kind = "create"
        elif records and all(change.before is not None and change.after is None for change in records):
            lifecycle_kind = "delete"
        lifecycle = lifecycle_kind is not None
        if lifecycle:
            # A real wiki-binding transaction retains its raw wiki-edit kind
            # and execution identity. Only its graph snapshots enter this row.
            effective = records
        if not effective:
            self._end_contributor_group(tx, action, revision)
            return None
        if any(isinstance(change, PositionChange) for change in effective):
            self._end_other_position_groups(tx, action, revision)
        if lifecycle:
            category = "creation" if lifecycle_kind == "create" else "deletion"
        elif any(isinstance(change, TypedGroupChange) for change in effective):
            category = "type-change"
        elif any(change.object_kind == "arrow" and change.property == "flipped_direction" for change in effective):
            category = "direction"
        elif movement:
            category = "layout" if action.command_kind == "layout" else "movement"
        else:
            category = "rename" if rename else "property"
        groupable = category in {"movement", "rename"}
        group = self._continuing_graph_group(tx, action, category) if groupable else None
        support = None
        if group is not None:
            if group.activity_label_support_json is not None:
                support = LabelGroupSupport.model_validate_json(group.activity_label_support_json.value)
            elif label_input_id is not None:
                support = LabelGroupSupport(committed=self._group_label_contribution(tx, group))
            self._continue_graph_group(tx, group, action, sequence, revision)
        else:
            self._end_contributor_group(tx, action, revision)
            group_id = str(uuid4())
            # Keep zero-position members privately: later movement must retain
            # their original baseline/label, not rehydrate current graph values.
            retained = [change for change in action.changes if isinstance(change, PositionChange)] if movement else effective
            targets = [{
                "object_id": change.object_id, "object_kind": change.object_kind, "label": change.label,
            } for change in retained]
            if lifecycle_kind == "delete":
                targets.extend({"object_id": change.object_id, "object_kind": "wiki", "label": change.label}
                               for change in effective if change.object_kind == "concept" and change.object_id in (wiki_owners or ()))
            targets = list({(target["object_kind"], target["object_id"]): target for target in targets}.values())
            changes = []
            for change in retained:
                values = change.model_dump(mode="json")
                if movement:
                    values["displacement"] = {
                        "x": change.after.x - change.before.x,
                        "y": change.after.y - change.before.y,
                    }
                changes.append(values)
            details = {"changes": changes}
            if not groupable:
                details.update(action_id=str(action.action_id), command_id=str(action.command_id), target_ids=action.target_ids)
            if lifecycle:
                concepts = sum(target["object_kind"] == "concept" for target in targets)
                arrows = sum(target["object_kind"] == "arrow" for target in targets)
                primary = next((target for target in targets if target["object_kind"] == "concept"), targets[0])
                verb = "Created" if lifecycle_kind == "create" else "Deleted"
                subject = primary["label"] if concepts == 1 or (concepts == 0 and arrows == 1) else f"{concepts} concepts" if concepts else f"{arrows} arrows"
                summary = f"{verb} {subject}" + (" and connected content" if len(targets) > 1 else "")
            elif movement:
                summary = position_summary(category, targets)
            else:
                verb = {"movement": "Moved", "rename": "Renamed", "property": "Updated",
                        "type-change": "Changed type of", "direction": "Changed direction of"}[category]
                summary = f"{verb} {targets[0]['label']}" if len(targets) == 1 else f"{verb} {len(targets)} objects"
            group = self._record(self.schema.package.ActivityGroup, {
                "activity_group_id": group_id,
                "activity_kb_id": self.kb_id,
                "activity_category": category,
                "activity_command_kind": action.command_kind,
                "activity_target_id": action.target_ids,
                "activity_targets_json": json.dumps(targets, separators=(",", ":")),
                "activity_details_json": json.dumps(details, separators=(",", ":")),
                "activity_summary": summary,
                "activity_first_content_at": action.occurred_at,
                "activity_latest_content_at": action.occurred_at,
                "activity_content_sequence": sequence,
                "activity_revision": revision,
                "activity_status": "active" if groupable else "completed",
                "activity_visible": True,
                "activity_expires_at": action.occurred_at + RETENTION,
            })
            self.schema.package.ActivityGroup.manager(tx).insert(group)
            self.schema.package.ActivityContributor.manager(tx).insert(self._record(self.schema.package.ActivityContributor, {
                "activity_contributor_id": f"{group_id}:{action.actor.user_id}",
                "activity_group_id": group_id,
                "activity_user_id": action.actor.user_id,
                "activity_name": action.actor.name,
                "activity_avatar_initials": action.actor.avatar.initials,
                "activity_avatar_color": action.actor.avatar.color,
                "activity_first_content_at": action.occurred_at,
                "activity_latest_content_at": action.occurred_at,
                "activity_content_sequence": sequence,
            }))
        if label_input_id is not None or support is not None:
            support = support or LabelGroupSupport()
            change, = effective
            contribution = LabelContribution(
                change=change, actor=action.actor, first_content_at=action.occurred_at,
                latest_content_at=action.occurred_at, first_order=sequence, content_sequence=sequence,
            )
            if label_input_id is None:
                support.committed = self._merge_label_contributions(support.committed, contribution)
            else:
                support.inputs[label_input_id] = self._merge_label_contributions(
                    support.inputs.get(label_input_id), contribution,
                )
            self._recompute_label_group(tx, group, support, revision)
        return group

    def _update_activity(self, tx: Any, model: Any, values: dict[str, Any]) -> None:
        fields = self.schema.fields(type(model))
        for name, value in values.items():
            spec = fields[name]
            if value is None:
                wrapped = None
            elif spec.multi_valued:
                wrapped = tuple(spec.wrapper(item) for item in value)
            else:
                if isinstance(value, datetime):
                    value = utc(value).replace(tzinfo=None)
                wrapped = spec.wrapper(value)
            setattr(model, name, wrapped)
        type(model).manager(tx).update(model)

    def _delete_activity_group(self, tx: Any, group: Any) -> None:
        identity = group.activity_group_id.value
        self.schema.package.ActivityContributor.manager(tx).filter(activity_group_id=identity).delete()
        self.schema.package.ActivityGroup.manager(tx).filter(activity_group_id=identity).delete()

    @staticmethod
    def _merge_label_contributions(
        first: LabelContribution | None, second: LabelContribution,
    ) -> LabelContribution:
        if first is None:
            return second
        earliest = first if first.first_order <= second.first_order else second
        latest = first if first.content_sequence >= second.content_sequence else second
        return LabelContribution(
            change=earliest.change.model_copy(update={"after": latest.change.after}),
            actor=earliest.actor, first_content_at=earliest.first_content_at,
            latest_content_at=latest.latest_content_at, first_order=earliest.first_order,
            content_sequence=latest.content_sequence,
        )

    def _group_label_contribution(self, tx: Any, group: Any) -> LabelContribution:
        change, = json.loads(group.activity_details_json.value)["changes"]
        contributor = self.schema.package.ActivityContributor.manager(tx).filter(
            activity_group_id=group.activity_group_id.value,
        ).first()
        if contributor is None:
            raise ValueError("A retained label group is missing its contributor")
        return LabelContribution(
            change=GraphFieldChange.model_validate(change),
            actor=ActivityActor.model_validate({
                "user_id": contributor.activity_user_id.value, "name": contributor.activity_name.value,
                "avatar": {"initials": contributor.activity_avatar_initials.value,
                           "color": contributor.activity_avatar_color.value},
            }),
            first_content_at=utc(group.activity_first_content_at.value),
            latest_content_at=utc(group.activity_latest_content_at.value),
            # An old group's latest sequence precedes every new part. No older
            # action sequence is invented when adopting its committed baseline.
            first_order=group.activity_content_sequence.value,
            content_sequence=group.activity_content_sequence.value,
        )

    def _recompute_label_group(
        self, tx: Any, group: Any, support: LabelGroupSupport, revision: int,
    ) -> None:
        aggregate = support.committed
        for contribution in support.inputs.values():
            aggregate = self._merge_label_contributions(aggregate, contribution)
        if aggregate is None or utc(aggregate.latest_content_at + RETENTION) <= utc(self.clock()):
            self._delete_activity_group(tx, group)
            return
        change = aggregate.change
        visible = change.before != change.after
        if not visible and not support.inputs and group.activity_status.value == "completed":
            self._delete_activity_group(tx, group)
            return
        self._update_activity(tx, group, {
            "activity_targets_json": json.dumps([{
                "object_id": change.object_id, "object_kind": change.object_kind, "label": change.label,
            }], separators=(",", ":")),
            "activity_details_json": json.dumps({"changes": [change.model_dump(mode="json")]}, separators=(",", ":")),
            "activity_summary": f"Renamed {change.label}",
            "activity_visible": visible,
            "activity_first_content_at": aggregate.first_content_at,
            "activity_latest_content_at": aggregate.latest_content_at,
            "activity_content_sequence": aggregate.content_sequence,
            "activity_revision": revision,
            "activity_expires_at": aggregate.latest_content_at + RETENTION,
            "activity_label_input_id": list(support.inputs),
            "activity_label_support_json": support.model_dump_json() if support.inputs else None,
        })
        contributor = self.schema.package.ActivityContributor.manager(tx).filter(
            activity_contributor_id=f"{group.activity_group_id.value}:{aggregate.actor.user_id}",
        ).first()
        if contributor is None:
            raise ValueError("A retained label group is missing its contributor")
        self._update_activity(tx, contributor, {
            "activity_name": aggregate.actor.name,
            "activity_avatar_initials": aggregate.actor.avatar.initials,
            "activity_avatar_color": aggregate.actor.avatar.color,
            "activity_first_content_at": aggregate.first_content_at,
            "activity_latest_content_at": aggregate.latest_content_at,
            "activity_content_sequence": aggregate.content_sequence,
        })

    def _input_groups(self, tx: Any, identity: str, limit: int | None = None) -> list[Any]:
        bound = f"limit {limit}; " if limit is not None else ""
        rows = tx.execute(
            f"match $group isa activity_group, has activity_kb_id {format_value(self.kb_id)}, "
            "has activity_group_id $identity, "
            f"has activity_label_input_id {format_value(identity)}; "
            f'sort $identity asc; {bound}fetch {{"group_id": $identity}};'
        )
        groups = self.schema.package.ActivityGroup.manager(tx)
        return [groups.filter(activity_group_id=row["group_id"]).first() for row in rows]

    def _finish_label_input(
        self, tx: Any, record: Any, revision: int, *, cancel: bool, limit: int | None = None,
    ) -> tuple[bool, int]:
        identity = record.activity_label_input_id.value
        groups = self._input_groups(tx, identity, limit)
        for group in groups:
            if group.activity_label_support_json is None:
                raise ValueError("An input association is missing its private aggregate")
            support = LabelGroupSupport.model_validate_json(group.activity_label_support_json.value)
            contribution = support.inputs.pop(identity, None)
            if contribution is None:
                raise ValueError("An input association is missing its contribution")
            if not cancel:
                support.committed = self._merge_label_contributions(support.committed, contribution)
            self._recompute_label_group(tx, group, support, revision)
        finished = not self._input_groups(tx, identity, 1)
        if finished:
            self.schema.package.ActivityLabelInput.manager(tx).filter(activity_label_input_id=identity).delete()
        return finished, len(groups)

    def _find_label_input(self, tx: Any, identity: str, at: datetime) -> Any | None:
        record = self.schema.package.ActivityLabelInput.manager(tx).filter(activity_label_input_id=identity).first()
        if record is not None and (
            record.activity_kb_id.value != self.kb_id
            or utc(record.activity_expires_at.value) <= utc(at)
        ):
            return None
        return record

    @staticmethod
    def _validate_input_owner(record: Any, item: ContentInput | LabelInputFact) -> None:
        if record.activity_user_id.value != item.actor.user_id or record.activity_capture_id.value != str(item.capture_id):
            raise ValueError("Label input ownership does not match the captured input")
        if isinstance(item, ContentInput):
            change, = item.changes
            field = (change.object_kind, change.object_id, change.property)
        else:
            if record.activity_room_generation.value != item.room_generation:
                raise ValueError("Label input belongs to another room generation")
            field = (item.object_kind, item.object_id, item.property)
        if field != (record.activity_object_kind.value, record.activity_target_id.value, record.activity_property.value):
            raise ValueError("Label input is bound to another scalar field")

    def _mark_input_interference(self, tx: Any, action: GraphAction, own_input: str | None) -> None:
        changed = [change for change in action.changes if change.before != change.after and (
            (change.object_kind, change.property) in {
                ("concept", "label"), ("arrow", "label_forward"), ("arrow", "label_backward"),
            } or change.property == "record"
        )]
        for change in changed:
            property_filter = "" if change.property == "record" else (
                f"has activity_property {format_value(change.property)}, "
            )
            rows = tx.execute(
                f"match $input isa activity_label_input, has activity_kb_id {format_value(self.kb_id)}, "
                f"has activity_target_id {format_value(change.object_id)}, "
                f"has activity_object_kind {format_value(change.object_kind)}, {property_filter}"
                "has activity_label_input_id $identity; "
                'fetch {"input_id": $identity};'
            )
            for row in rows:
                if row["input_id"] == own_input:
                    continue
                record = self._find_label_input(tx, row["input_id"], action.occurred_at)
                if record is None:
                    continue
                state = LabelInputState.model_validate_json(record.activity_label_input_state_json.value)
                if not state.intervened:
                    state.intervened = True
                    self._update_activity(tx, record, {"activity_label_input_state_json": state.model_dump_json()})

    def _expired_input_checkpoint(self, cutoff: datetime) -> dict[str, Any] | None:
        """Find only current-source expiry work; obsolete sources need no barrier."""
        with self.db.transaction("read") as tx:
            activity = self.schema.package.ActivityStream.manager(tx).filter(activity_kb_id=self.kb_id).first()
            if activity is None:
                return None
            source = activity.activity_capture_id.value if activity.activity_capture_id else None
            source_filter = f"has activity_capture_id {format_value(source)}, " if source is not None else ""
            rows = tx.execute(
                f"match $input isa activity_label_input, has activity_kb_id {format_value(self.kb_id)}, "
                f"{source_filter}has activity_label_input_id $identity, has activity_expires_at $expiry; "
                f"$expiry <= {format_value(utc(cutoff).replace(tzinfo=None))}; "
                'limit 1; fetch {"input_id": $identity};'
            )
            if not rows:
                return None
            stream = self.schema.package.GraphStream.manager(tx).filter(stream_kb_id=self.kb_id).first()
            if stream is None:
                raise StreamMaintenanceError("Input expiry requires a graph stream checkpoint")
            return {"kb_id": self.kb_id, "data_epoch": stream.data_epoch.value,
                    "applied_sequence": stream.applied_sequence.value}

    def _covers_retention_barrier(self, checkpoint: Mapping[str, Any], sequence: int) -> bool:
        with self.db.transaction("read") as tx:
            stream = self.schema.package.GraphStream.manager(tx).filter(stream_kb_id=self.kb_id).first()
            return bool(stream is not None and stream.data_epoch.value == checkpoint["data_epoch"]
                        and stream.applied_sequence.value >= sequence)

    def _purge_label_inputs_batch(self, cutoff: datetime, batch_size: int, *, allow_expiry: bool) -> tuple[int, int]:
        with self.db.transaction("write") as tx:
            streams = self.schema.package.ActivityStream.manager(tx)
            stream = streams.filter(activity_kb_id=self.kb_id).first()
            if stream is None:
                return 0, 0
            source = stream.activity_capture_id.value if stream.activity_capture_id else None
            expired = f"$expiry <= {format_value(utc(cutoff).replace(tzinfo=None))};"
            conditions = [expired] if allow_expiry else []
            if source is not None:
                conditions.append(f"$capture != {format_value(source)};")
            if not conditions:
                return 0, 0
            condition = conditions[0] if len(conditions) == 1 else " or ".join(f"{{ {part} }}" for part in conditions) + ";"
            rows = tx.execute(
                f"match $input isa activity_label_input, has activity_kb_id {format_value(self.kb_id)}, "
                "has activity_label_input_id $identity, has activity_expires_at $expiry, "
                f"has activity_capture_id $capture; {condition} "
                f'sort $identity asc; limit {batch_size}; fetch {{"input_id": $identity}};'
            )
            removed = compacted = 0
            revision = stream.activity_revision.value + 1
            inputs = self.schema.package.ActivityLabelInput.manager(tx)
            for row in rows:
                remaining = batch_size - compacted
                if remaining == 0:
                    break
                record = inputs.filter(activity_label_input_id=row["input_id"]).first()
                finished, count = self._finish_label_input(tx, record, revision, cancel=False, limit=remaining)
                removed += int(finished)
                compacted += count
            if removed or compacted:
                self._update_activity(tx, stream, {"activity_revision": revision})
            return removed, compacted

    def _purge_expired_batch(self, cutoff: datetime, batch_size: int) -> tuple[int, int]:
        # The sweep holds the same KB lock as graph projection and maintenance.
        # Bound both group and contributor deletions; a large contributor set
        # can drain over several transactions while its already-expired row is hidden.
        with self.db.transaction("write") as tx:
            rows = tx.execute(
                f"match $group isa activity_group, has activity_kb_id {format_value(self.kb_id)}, "
                "has activity_group_id $identity, has activity_expires_at $expiry; "
                f"$expiry <= {format_value(utc(cutoff).replace(tzinfo=None))}; "
                f'sort $identity asc; limit {batch_size}; fetch {{"group_id": $identity}};'
            )
            groups = self.schema.package.ActivityGroup.manager(tx)
            contributors = self.schema.package.ActivityContributor.manager(tx)
            removed_groups = removed_contributors = 0
            for row in rows:
                remaining = batch_size - removed_contributors
                if remaining == 0:
                    break
                identity = row["group_id"]
                contributor_rows = tx.execute(
                    "match $contributor isa activity_contributor, "
                    f"has activity_group_id {format_value(identity)}, has activity_contributor_id $identity; "
                    f'limit {remaining}; fetch {{"contributor_id": $identity}};'
                )
                for contributor in contributor_rows:
                    removed_contributors += contributors.filter(
                        activity_contributor_id=contributor["contributor_id"],
                    ).delete()
                if contributors.filter(activity_group_id=identity).first() is None:
                    # Non-independent owned details expire with their group.
                    removed_groups += groups.filter(activity_group_id=identity).delete()
            if removed_groups or removed_contributors:
                streams = self.schema.package.ActivityStream.manager(tx)
                stream = streams.filter(activity_kb_id=self.kb_id).first()
                if stream is None:
                    raise ValueError("Retained activity is missing its KB ordering metadata")
                revision = self.schema.fields(self.schema.package.ActivityStream)["activity_revision"]
                stream.activity_revision = revision.wrapper(stream.activity_revision.value + 1)
                streams.update(stream)
        return removed_groups, removed_contributors

    def existing_target_ids(self, tx: Any, object_kind: str, identities: set[str]) -> set[str]:
        """Read identity/ownership only, in bounded queries on the caller's KB transaction."""
        root, key = ("arrow", "arrow_uuid") if object_kind == "arrow" else ("concept", "concept_uuid")
        owned_wiki = "has wiki_content $content, " if object_kind == "wiki" else ""
        ordered = sorted(identities)
        found = set()
        for offset in range(0, len(ordered), 100):
            requested = " or ".join(
                f"{{ $identity == {format_value(identity)}; }}" for identity in ordered[offset:offset + 100]
            )
            rows = tx.execute(
                f"match $record isa {root}, {owned_wiki}has {key} $identity; {requested}; "
                'fetch {"object_id": $identity};'
            )
            found.update(row["object_id"] for row in rows)
        return found

    def _add_target_availability(self, tx: Any, items: list[dict[str, Any]]) -> None:
        requested: dict[str, set[str]] = {}
        for entry in items:
            for target in entry["targets"]:
                requested.setdefault(target["object_kind"], set()).add(target["object_id"])
        available = {kind: self.existing_target_ids(tx, kind, identities) for kind, identities in requested.items()}
        for entry in items:
            entry["target_availability"] = [
                {"object_id": target["object_id"], "object_kind": target["object_kind"],
                 "available": target["object_id"] in available[target["object_kind"]]}
                for target in entry["targets"]
            ]

    def read(
        self, *, account_id: str, limit: int = 50, cursor: str | None = None,
        contributor_id: str | None = None, category: str | None = None,
    ) -> dict[str, Any]:
        if not 1 <= limit <= 100:
            raise ValueError("Changes page size must be between 1 and 100")
        filters = FeedFilters(contributor_id=contributor_id, category=category)
        after = FeedCursor.decode(cursor, self.kb_id, filters) if cursor is not None else None
        now = utc(self.clock())
        with self.db.transaction("read") as tx:
            stream = self.schema.package.ActivityStream.manager(tx).filter(activity_kb_id=self.kb_id).first()
            revision = stream.activity_revision.value if stream is not None else 0
            condition = ""
            if after is not None:
                time = format_value(utc(after.latest_content_at).replace(tzinfo=None))
                sequence = after.content_sequence
                identity = format_value(str(after.group_id))
                condition = (
                    f"{{ $latest < {time}; }} or "
                    f"{{ $latest == {time}; $sequence < {sequence}; }} or "
                    f"{{ $latest == {time}; $sequence == {sequence}; $identity < {identity}; }};"
                )
            rows = tx.execute(
                f"match {self._retained_match(now)} "
                "$group has activity_latest_content_at $latest, has activity_content_sequence $sequence; "
                f"{filters.condition()} {condition} "
                f"sort $latest desc, $sequence desc, $identity desc; limit {limit + 1}; "
                'fetch {"group_id": $identity};'
            )
            items = []
            groups = self.schema.package.ActivityGroup.manager(tx)
            for row in rows[:limit]:
                group = groups.filter(activity_group_id=row["group_id"]).first()
                items.append(self._entry(tx, group, now))
            self._add_target_availability(tx, items)
            next_cursor = None
            if len(rows) > limit:
                last = items[-1]
                next_cursor = FeedCursor(
                    kb_id=self.kb_id, **filters.model_dump(),
                    latest_content_at=last["latest_content_at"],
                    content_sequence=last["content_sequence"], group_id=last["group_id"],
                ).encode()
            head_snapshot = None
            if after is None and filters.contributor_id is None and filters.category is None:
                head_snapshot = {"account_id": account_id,
                                 "latest_other_content_sequence": self._other_content_sequence(tx, now, account_id)}
            return {"kb_id": self.kb_id, "revision": revision, "items": items,
                    "next_cursor": next_cursor, "head_snapshot": head_snapshot}

    def read_entries(
        self, group_ids: Sequence[str], *, contributor_id: str | None = None, category: str | None = None,
    ) -> dict[str, Any]:
        if not 1 <= len(group_ids) <= 100:
            raise ValueError("Changes refresh requires between 1 and 100 group identities")
        filters = FeedFilters(contributor_id=contributor_id, category=category)
        identities = list(dict.fromkeys(str(UUID(identity)) for identity in group_ids))
        requested = " or ".join(
            f"{{ $group has activity_group_id {format_value(identity)}; }}" for identity in identities
        )
        now = utc(self.clock())
        with self.db.transaction("read") as tx:
            stream = self.schema.package.ActivityStream.manager(tx).filter(activity_kb_id=self.kb_id).first()
            revision = stream.activity_revision.value if stream is not None else 0
            rows = tx.execute(
                f"match {self._retained_match(now)} {filters.condition()} {requested}; "
                f'limit {len(identities)}; fetch {{"group_id": $identity}};'
            )
            found = {row["group_id"] for row in rows}
            groups = self.schema.package.ActivityGroup.manager(tx)
            items = [
                self._entry(tx, groups.filter(activity_group_id=identity).first(), now)
                for identity in identities if identity in found
            ]
            self._add_target_availability(tx, items)
            return {
                "kb_id": self.kb_id, "revision": revision, "items": items,
                "missing_ids": [identity for identity in identities if identity not in found],
            }

    def _retained_match(
        self, now: datetime, *, group: str = "$group", identity: str = "$identity", expiry: str = "$expiry",
    ) -> str:
        return (
            f"{group} isa activity_group, has activity_kb_id {format_value(self.kb_id)}, "
            f"has activity_group_id {identity}, has activity_expires_at {expiry}; "
            f"not {{ {group} has activity_visible false; }}; "
            f"{expiry} > {format_value(now.replace(tzinfo=None))}; "
        )

    def _other_content_sequence(self, tx: Any, now: datetime, account_id: str) -> int:
        # A later own edit can advance the group without advancing its other contributors.
        rows = tx.execute(
            f"match {self._retained_match(now)} "
            "$contributor isa activity_contributor, has activity_group_id $identity, "
            "has activity_user_id $user, has activity_content_sequence $sequence; "
            f"$user != {format_value(account_id)}; "
            'reduce $latest = max($sequence); fetch {"sequence": $latest};'
        )
        return (rows[0]["sequence"] or 0) if rows else 0

    def read_summary(self, account_id: str) -> dict[str, Any]:
        now = utc(self.clock())
        with self.db.transaction("read") as tx:
            revision = self.revision(tx)
            latest_other = self._other_content_sequence(tx, now, account_id)
            expiry = tx.execute(
                f"match {self._retained_match(now)} "
                'reduce $earliest = min($expiry); fetch {"expiry": $earliest};'
            )
            next_expiry = expiry[0]["expiry"] if expiry else None
            return {"kb_id": self.kb_id, "account_id": account_id, "revision": revision,
                    "latest_other_content_sequence": latest_other,
                    "next_expiry_at": timestamp(datetime.fromisoformat(next_expiry)) if next_expiry is not None else None}

    def read_filters(self) -> dict[str, Any]:
        now = utc(self.clock())
        with self.db.transaction("read") as tx:
            revision = self.revision(tx)
            retained = self._retained_match(now)
            categories = tx.execute(
                f"match {retained} $group has activity_category $category; "
                'select $category; distinct; fetch {"category": $category};'
            )
            newer = self._retained_match(now, group="$newer_group", identity="$newer_identity", expiry="$newer_expiry")
            rows = tx.execute(
                f"match {retained} "
                "$contributor isa activity_contributor, has activity_group_id $identity, "
                "has activity_user_id $user, has activity_name $name, "
                "has activity_avatar_initials $initials, has activity_avatar_color $color, "
                "has activity_latest_content_at $latest, has activity_content_sequence $sequence; "
                f"not {{ {newer} "
                "$newer_contributor isa activity_contributor, has activity_group_id $newer_identity, "
                "has activity_user_id $user, has activity_latest_content_at $newer_latest, "
                "has activity_content_sequence $newer_sequence; "
                "{ $newer_latest > $latest; } or "
                "{ $newer_latest == $latest; $newer_sequence > $sequence; } or "
                "{ $newer_latest == $latest; $newer_sequence == $sequence; $newer_identity > $identity; }; }; "
                'fetch {"user_id": $user, "name": $name, "initials": $initials, "color": $color};'
            )
            # The database selects one presentation per account using that
            # contributor's own freshness, not another shared participant's edit.
            contributors = [{
                "user_id": row["user_id"], "name": row["name"],
                "avatar": {"initials": row["initials"], "color": row["color"]},
            } for row in rows]
            return {
                "kb_id": self.kb_id, "revision": revision,
                "contributors": sorted(contributors, key=lambda actor: (actor["name"].casefold(), actor["user_id"])),
                "categories": sorted(row["category"] for row in categories),
            }

    def _entry(self, tx: Any, group: Any, now: datetime) -> dict[str, Any]:
        group_id = group.activity_group_id.value
        contributors = self.schema.package.ActivityContributor.manager(tx).filter(activity_group_id=group_id).all()
        status = group.activity_status.value
        category = group.activity_category.value
        window = MOVEMENT_WINDOW if category == "movement" else RENAME_WINDOW
        # Deadline completion is presentation, not an interruption fence: a
        # qualifying action may have been captured before this read arrived.
        if (
            status == "active" and category in {"movement", "rename"}
            and now >= utc(group.activity_latest_content_at.value) + window
        ):
            status = "completed"
        # Wiki hashes are private grouping support, never public text details.
        details = {} if category == "wiki" else json.loads(group.activity_details_json.value)
        targets = json.loads(group.activity_targets_json.value)
        summary = group.activity_summary.value
        if category in {"movement", "layout"}:
            # Public counts/details describe meaningful net effects only. The
            # stored target IDs and zero-member baselines remain unchanged.
            details["changes"] = [change for change in details["changes"] if change["before"] != change["after"]]
            targets = [{"object_id": change["object_id"], "object_kind": change["object_kind"], "label": change["label"]}
                       for change in details["changes"]]
            summary = position_summary(category, targets)
        return {
            "group_id": group_id,
            "kb_id": group.activity_kb_id.value,
            "category": group.activity_category.value,
            "command_kind": group.activity_command_kind.value,
            "targets": targets,
            "contributors": [{
                "user_id": contributor.activity_user_id.value,
                "name": contributor.activity_name.value,
                "avatar": {
                    "initials": contributor.activity_avatar_initials.value,
                    "color": contributor.activity_avatar_color.value,
                },
                "first_content_at": timestamp(contributor.activity_first_content_at.value),
                "latest_content_at": timestamp(contributor.activity_latest_content_at.value),
                "last_content_sequence": contributor.activity_content_sequence.value,
            } for contributor in contributors],
            "summary": summary,
            "details": details,
            "first_content_at": timestamp(group.activity_first_content_at.value),
            "latest_content_at": timestamp(group.activity_latest_content_at.value),
            "content_sequence": group.activity_content_sequence.value,
            "revision": group.activity_revision.value,
            "status": status,
            "expires_at": timestamp(group.activity_expires_at.value),
        }


def sweep_expired(
    *, knowledgebases: KnowledgebaseService, typedb: TypeDBService,
    clock: Callable[[], datetime] | None = None, batch_size: int = 100,
    stop_event: Event | None = None,
) -> dict[str, Any]:
    """Sweep bounded history and support without loading collaborative graph content."""
    # Imported at execution time because GraphService projects through this module.
    from app.services.graph_service import graph_stream_lock

    if not 1 <= batch_size <= 1000:
        raise ValueError("Retention batch size must be between 1 and 1000")
    cutoff = utc((clock or utc_now)())
    result: dict[str, Any] = {
        "removed_groups": 0, "removed_contributors": 0,
        "removed_label_inputs": 0, "compacted_input_groups": 0, "failures": [],
    }
    for kb in knowledgebases.list_kbs():
        if stop_event is not None and stop_event.is_set():
            break
        try:
            checkpoint: dict[str, Any] | None = None
            barrier: tuple[datetime, int] | None = None
            name = typedb.config.database_name(kb.slug)
            try:
                with graph_stream_lock(kb.kb_id):
                    if not typedb.database_exists(name):
                        continue
                    with typedb.open_database(name) as db:
                        service = ChangesService(db, kb.schema_name, kb.kb_id, clock=clock)
                        checkpoint = service._expired_input_checkpoint(cutoff)
                if checkpoint is not None:
                    # This may project accepted input renewals through this API.
                    # Never wait with the graph lock or a TypeDB transaction held.
                    barrier = retention_barrier(kb.slug, checkpoint)
            except StreamMaintenanceError as exc:
                logger.warning("Deferring Changes input expiry for %s: %s", kb.slug, exc)
            while stop_event is None or not stop_event.is_set():
                # Recheck the epoch and covered checkpoint for every bounded batch.
                # Without a barrier, a newly inserted expired current-source input
                # must not turn a no-candidate observation into permission to purge.
                with graph_stream_lock(kb.kb_id):
                    if not typedb.database_exists(name):
                        break
                    with typedb.open_database(name) as db:
                        service = ChangesService(db, kb.schema_name, kb.kb_id, clock=clock)
                        allow_expiry = (checkpoint is not None and barrier is not None
                                        and service._covers_retention_barrier(checkpoint, barrier[1]))
                        input_cutoff = barrier[0] if allow_expiry and barrier is not None else cutoff
                        groups, contributors = service._purge_expired_batch(cutoff, batch_size)
                        inputs, compacted = service._purge_label_inputs_batch(
                            input_cutoff, batch_size, allow_expiry=allow_expiry,
                        )
                result["removed_groups"] += groups
                result["removed_contributors"] += contributors
                result["removed_label_inputs"] += inputs
                result["compacted_input_groups"] += compacted
                if groups == 0 and contributors == 0 and inputs == 0 and compacted == 0:
                    break
        except Exception as exc:
            logger.exception("Changes retention failed for knowledgebase %s (%s)", kb.kb_id, kb.slug)
            result["failures"].append({"kb_id": kb.kb_id, "slug": kb.slug, "error": str(exc)})
    return result


class ChangesRetentionWorker:
    """Own one synchronous startup/periodic sweep thread through backend shutdown."""

    def __init__(
        self, *, knowledgebases: KnowledgebaseService, typedb: TypeDBService,
        interval_seconds: float = 300, clock: Callable[[], datetime] | None = None,
    ) -> None:
        if interval_seconds <= 0:
            raise ValueError("Retention sweep interval must be positive")
        self.knowledgebases = knowledgebases
        self.typedb = typedb
        self.interval_seconds = interval_seconds
        self.clock = clock
        self._stop = Event()
        self._thread = Thread(target=self._run, name="changes-retention", daemon=False)

    def start(self) -> None:
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        self._thread.join()

    def _run(self) -> None:
        while not self._stop.is_set():
            try:
                with application_background_gate() as acquired:
                    if acquired:
                        sweep_expired(
                            knowledgebases=self.knowledgebases, typedb=self.typedb,
                            clock=self.clock, stop_event=self._stop,
                        )
            except Exception:
                logger.exception("Changes retention could not enumerate registered knowledgebases")
            if self._stop.wait(self.interval_seconds):
                break
